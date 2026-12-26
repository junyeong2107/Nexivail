package com.nexivail.backend.threat;

import com.nexivail.backend.NexivailApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.sql.DriverManager;
import java.time.Duration;
import java.time.LocalDateTime;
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
    void upgradesAnIsolatedV1SchemaAndRetainsAccountData() throws SQLException {
        // 통합 구성에서 검증된 루프백 URL의 스키마명만 바꾼다. 일반 시험 DB는 비우지 않는다.
        var config = configuration();
        String schema = System.getenv().getOrDefault("NEXIVAIL_TEST_UPGRADE_SCHEMA", "nexivail_upgrade_test");
        if (!schema.matches("nexivail_upgrade_test(?:_[a-z0-9]{1,32})?")) {
            throw new IllegalArgumentException("The upgrade test requires a dedicated nexivail_upgrade_test schema");
        }
        String url = ((String) config.get("spring.flyway.url"))
                .replaceFirst("/nexivail_test(?=\\?|$)", "/" + schema);
        String user = (String) config.get("spring.flyway.user");
        String password = (String) config.get("spring.flyway.password");
        var v1 = Flyway.configure().dataSource(url, user, password).target("1").load();
        assertThat(v1.info().applied()).as("Dedicated upgrade fixture must be empty").isEmpty();
        assertThat(v1.migrate().migrationsExecuted).isEqualTo(1);
        try (var connection = DriverManager.getConnection(url, user, password);
                var sql = connection.createStatement()) {
            sql.executeUpdate("INSERT INTO users(issuer,subject) VALUES ('nexivail-test','upgrade-fixture')");
            var current = Flyway.configure().dataSource(url, user, password).load();
            assertThat(current.migrate().migrationsExecuted).isEqualTo(1);
            assertThat(current.info().applied()).hasSize(2);
            try (var results = sql.executeQuery("SELECT subject FROM users WHERE issuer='nexivail-test'")) {
                assertThat(results.next()).isTrue();
                assertThat(results.getString(1)).isEqualTo("upgrade-fixture");
                assertThat(results.next()).isFalse();
            }
            assertThat(current.migrate().migrationsExecuted).isZero();
        }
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
    void enforcesAccountAndDeviceConstraints() {
        new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            String issuer = "fixture-" + UUID.randomUUID();
            String insert = "INSERT INTO users(issuer, subject) VALUES (?, ?)";
            jdbc.update(insert, issuer, "Subject");
            jdbc.update(insert, issuer, "subject");
            rejectsSql(1062, () -> jdbc.update(insert, issuer, "Subject"));
            rejectsSql(1048, () -> jdbc.update(insert, issuer, null));
            long user = jdbc.queryForObject("SELECT id FROM users WHERE issuer=? AND subject='Subject'", Long.class, issuer);
            long other = jdbc.queryForObject("SELECT id FROM users WHERE issuer=? AND subject='subject'", Long.class, issuer);
            assertThat(user).isNotEqualTo(other);
            assertThat(jdbc.queryForObject("SELECT created_at FROM users WHERE id=?", LocalDateTime.class, user)).isNotNull();
            assertThat(jdbc.queryForObject("SELECT deleted_at FROM users WHERE id=?", LocalDateTime.class, user)).isNull();
            jdbc.update("UPDATE users SET deleted_at=UTC_TIMESTAMP(6) WHERE id=?", user);
            assertThat(jdbc.queryForObject("SELECT deleted_at FROM users WHERE id=?", LocalDateTime.class, user)).isNotNull();

            String device = "INSERT INTO devices(user_id, installation_id) VALUES (?, 'fixture')";
            jdbc.update(device, user);
            jdbc.update(device, other);
            rejectsSql(1062, () -> jdbc.update(device, user));
            rejectsSql(1452, () -> jdbc.update(device, Long.MAX_VALUE));
            rejectsSql(1451, () -> jdbc.update("DELETE FROM users WHERE id=?", user));
        });
    }

    @Test
    void enforcesSourceAndVersionConstraints() {
        new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            String slug = "fixture-" + UUID.randomUUID();
            String sourceInsert = "INSERT INTO threat_sources(slug, name) VALUES (?, ?)";
            jdbc.update(sourceInsert, slug, "Fixture");
            rejectsSql(1048, () -> jdbc.update(sourceInsert, slug + "-null", null));
            rejectsSql(1406, () -> jdbc.update(sourceInsert, "x".repeat(65), "Fixture"));
            long source = jdbc.queryForObject("SELECT id FROM threat_sources WHERE slug=?", Long.class, slug);
            String insert = "INSERT INTO threat_data_versions(source_id, channel, version, sha256) VALUES (?, 'test', ?, ?)";
            jdbc.update(insert, source, "v1", "a".repeat(64));
            rejectsSql(1062, () -> jdbc.update(insert, source, "v1", "b".repeat(64)));
            for (String invalid : new String[] {"a".repeat(63), "g".repeat(64), "A".repeat(64), "a".repeat(63) + "\n"}) {
                rejectsSql(3819, () -> jdbc.update(insert, source, "invalid", invalid));
            }
            rejectsSql(1406, () -> jdbc.update(insert, source, "long", "a".repeat(65)));
            assertThat(jdbc.queryForObject("SELECT created_at FROM threat_data_versions WHERE source_id=?",
                    LocalDateTime.class, source)).isNotNull();
            assertThat(jdbc.queryForObject("SELECT published_at FROM threat_data_versions WHERE source_id=?",
                    LocalDateTime.class, source)).isNull();
            jdbc.update("UPDATE threat_data_versions SET published_at=UTC_TIMESTAMP(6) WHERE source_id=?", source);
            assertThat(jdbc.queryForObject("SELECT published_at FROM threat_data_versions WHERE source_id=?",
                    LocalDateTime.class, source)).isNotNull();
            rejectsSql(1451, () -> jdbc.update("DELETE FROM threat_sources WHERE id=?", source));
        });
    }

    @Test
    void rejectsDdlAndOtherSchemaButDocumentsTestHistoryAccess() {
        rejectsSql(1142, () -> jdbc.execute("CREATE TABLE nexivail_permission_probe(id INT)"));
        rejectsSql(1142, () -> jdbc.execute("ALTER TABLE users DROP COLUMN missing_probe_column"));
        rejectsSql(1142, () -> jdbc.execute("DROP TABLE IF EXISTS nexivail_permission_probe"));
        rejectsSql(1142, () -> jdbc.queryForList("SELECT id FROM nexivail_dev.users"));
        // 현재 격리 테스트 계정의 스키마 DML 권한을 검증하되 이력 행은 변경하지 않는다.
        assertThat(jdbc.update("UPDATE flyway_schema_history SET description='probe' WHERE 1=0")).isZero();
    }

    private static void rejectsSql(int code, Runnable statement) {
        assertThatThrownBy(statement::run).rootCause().isInstanceOfSatisfying(SQLException.class,
                error -> assertThat(error.getErrorCode()).isEqualTo(code));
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
