package com.nexivail.backend;

import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.io.ClassPathResource;

import static org.assertj.core.api.Assertions.assertThat;

class BackendConfigurationTest {
    @Test
    void defaultsKeepHttpLocalAndExposeOnlyHealthStatus() throws Exception {
        var config = new YamlPropertySourceLoader()
                .load("backend-defaults", new ClassPathResource("application.yml")).getFirst();

        assertThat(config.getProperty("server.address")).isEqualTo("127.0.0.1");
        assertThat(config.getProperty("management.endpoints.web.exposure.include")).isEqualTo("health");
        assertThat(config.getProperty("management.endpoint.health.show-details")).isEqualTo("never");
        assertThat(config.getProperty("spring.jpa.hibernate.ddl-auto")).isEqualTo("validate");
        assertThat(config.getProperty("spring.flyway.clean-disabled")).isEqualTo(true);
    }
}
