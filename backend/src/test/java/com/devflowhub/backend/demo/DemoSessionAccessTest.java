package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.JwtException;

import javax.crypto.spec.SecretKeySpec;
import javax.sql.DataSource;
import java.time.Clock;
import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@EnabledIfEnvironmentVariable(named = "DEVFLOW_TEST_PUBLIC_DEMO", matches = "true")
class DemoSessionAccessTest {
    @Test
    void allocatesIndependentVisitorSessionsAndChecksSignedSubjectBeforeWork() {
        var clock = Clock.systemUTC();
        var registry = new DemoLeaseRegistry(clock, Duration.ofMinutes(15), 2);
        var router = new DemoRoutingDataSource(registry, source("a"), source("b"));
        byte[] key = new byte[32];
        new java.security.SecureRandom().nextBytes(key);
        var tokens = new DemoSessionTokens(new SecretKeySpec(key, "HmacSHA256"),
                "https://demo.example.test", clock);
        var sessions = new DemoSessionAccess(registry, router, tokens, clock);
        assertThat(sessions.allocate()).isEmpty();
        for (var slot : DemoLeaseRegistry.Slot.values()) {
            assertThat(registry.finishReset(registry.beginReset(slot).orElseThrow(), true)).isTrue();
        }

        var a = sessions.allocate().orElseThrow();
        var b = sessions.allocate().orElseThrow();
        assertThat(sessions.allocate()).isEmpty();
        assertThat(a.accessToken()).isNotEqualTo(b.accessToken());
        assertThat(a.collaborator().email()).isEqualTo("visitor@workspace.example");
        assertThat(a.collaborator().systemRole().name()).isEqualTo("USER");
        assertThat(a.expiresIn()).isBetween(1L, 900L);
        var jdbc = new JdbcTemplate(router);
        assertThat(sessions.<String>inSession(a.accessToken(), visitor ->
                jdbc.queryForObject("SELECT current_database()", String.class)))
                .isEqualTo("devflow_public_demo_a");
        assertThat(sessions.<String>inSession(b.accessToken(), visitor ->
                jdbc.queryForObject("SELECT current_database()", String.class)))
                .isEqualTo("devflow_public_demo_b");

        var leaseA = tokens.decode(a.accessToken()).lease();
        var invalidSubject = tokens.issue(leaseA, Long.MAX_VALUE);
        assertThatThrownBy(() -> sessions.inSession(invalidSubject, visitor -> {
            throw new AssertionError("Wrong visitor must not execute work");
        })).isInstanceOf(JwtException.class);
        assertThat(registry.revoke(leaseA)).isTrue();
        assertThatThrownBy(() -> sessions.inSession(a.accessToken(), visitor -> null))
                .isInstanceOf(IllegalStateException.class);
        assertThat(sessions.<String>inSession(b.accessToken(), visitor ->
                jdbc.queryForObject("SELECT current_database()", String.class)))
                .isEqualTo("devflow_public_demo_b");
    }

    private static DataSource source(String suffix) {
        String password = System.getenv("DEVFLOW_TEST_SLOT_" + suffix.toUpperCase(java.util.Locale.ROOT) + "_PASSWORD");
        if (password == null || password.isBlank()) throw new IllegalStateException("Missing disposable slot credentials");
        return new DriverManagerDataSource(
                "jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_" + suffix,
                "devflow_public_app_" + suffix, password);
    }
}
