package com.nexivail.backend.threat;

import com.nexivail.backend.NexivailApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Tag("mysql")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MySqlFoundationTest {
    private ConfigurableApplicationContext context;
    private JdbcTemplate jdbc;
    private ThreatSourceRepository sources;
    private ThreatCatalog catalog;
    private PlatformTransactionManager transactions;
    private Flyway flyway;
    private int port;

    @BeforeAll
    void startBackend() {
        context = new SpringApplicationBuilder(NexivailApplication.class)
                .profiles("mysql-test").properties(configuration()).run("--server.port=0");
        jdbc = context.getBean(JdbcTemplate.class);
        sources = context.getBean(ThreatSourceRepository.class);
        catalog = context.getBean(ThreatCatalog.class);
        transactions = context.getBean(PlatformTransactionManager.class);
        flyway = context.getBean(Flyway.class);
        port = context.getEnvironment().getRequiredProperty("local.server.port", Integer.class);
    }

    @AfterAll
    void stopBackend() {
        if (context != null) context.close();
    }

    private static Map<String, Object> configuration() {
        String url = required("NEXIVAIL_TEST_DB_URL");
        if (!url.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]{1,5}/nexivail_test(?:\\?[^#]*)?")) {
            throw new IllegalArgumentException("Integration tests require a loopback nexivail_test JDBC URL");
        }
        return Map.of(
                "spring.datasource.url", url,
                "spring.datasource.username", required("NEXIVAIL_TEST_DB_USER"),
                "spring.datasource.password", required("NEXIVAIL_TEST_DB_PASSWORD"),
                "spring.flyway.url", url,
                "spring.flyway.user", required("NEXIVAIL_TEST_MIGRATION_USER"),
                "spring.flyway.password", required("NEXIVAIL_TEST_MIGRATION_PASSWORD"));
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalStateException("Missing " + name);
        return value;
    }

    @Test
    void startsWithMySqlAndAppliedMigrationsAndExposesHealthOnly() throws Exception {
        assertThat(jdbc.queryForObject("SELECT DATABASE()", String.class)).isEqualTo("nexivail_test");
        assertThat(jdbc.queryForList("SHOW DATABASES LIKE 'nexivail_dev'", String.class)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT VERSION()", String.class)).startsWith("8.4.");
        assertThat(jdbc.queryForObject("SELECT @@session.time_zone", String.class)).isEqualTo("+00:00");
        assertThat(jdbc.queryForList("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE()",
                String.class)).contains("users", "devices", "threat_sources", "threat_data_versions", "flyway_schema_history");
        assertThat(flyway.info().applied()).hasSize(2);
        assertThat(flyway.migrate().migrationsExecuted).isZero();
        try (var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()) {
            var health = get(http, "/actuator/health");
            assertThat(health.statusCode()).isEqualTo(200);
            var response = JsonMapper.builder().build().readTree(health.body());
            assertThat(response.path("status").asString()).isEqualTo("UP");
            assertThat(response.has("details")).isFalse();
            assertThat(response.has("components")).isFalse();
            assertThat(get(http, "/actuator/env").statusCode()).isEqualTo(404);
        }
    }

    private HttpResponse<String> get(HttpClient client, String path) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5)).GET().build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void savesAndReadsThroughJpaAndRollsBackTheTransaction() {
        String slug = "fixture-" + UUID.randomUUID();
        new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            sources.saveAndFlush(new ThreatSource(slug, "Synthetic test fixture"));
            assertThat(catalog.sourceName(slug)).contains("Synthetic test fixture");
            transaction.setRollbackOnly();
        });
        assertThat(catalog.sourceName(slug)).isEmpty();
    }

    @Test
    void rejectsDuplicateSources() {
        var slug = "fixture-" + UUID.randomUUID();
        assertThatThrownBy(() -> new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            sources.saveAndFlush(new ThreatSource(slug, "First"));
            sources.saveAndFlush(new ThreatSource(slug, "Duplicate"));
        })).isInstanceOf(DataIntegrityViolationException.class);
        assertThat(catalog.sourceName(slug)).isEmpty();
    }

    @Test
    void rejectsAnOrphanThreatVersion() {
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO threat_data_versions(source_id, channel, version, sha256)
                VALUES (?, 'test', 'fixture-1', ?)
                """, Long.MAX_VALUE, "0".repeat(64))).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void startupFailsWhenTheMigrationAccountCannotAuthenticate() {
        assertThatThrownBy(() -> {
            try (var context = new SpringApplicationBuilder(NexivailApplication.class)
                    .profiles("mysql-test").web(WebApplicationType.NONE)
                    .properties(configuration())
                    .run(
                            "--spring.flyway.user=never_created",
                            "--spring.flyway.password=invalid",
                            "--spring.flyway.connect-retries=0",
                            "--spring.main.banner-mode=off")) {
                throw new AssertionError("Startup succeeded with invalid migration credentials");
            }
        }).hasStackTraceContaining("Access denied");
    }
}
