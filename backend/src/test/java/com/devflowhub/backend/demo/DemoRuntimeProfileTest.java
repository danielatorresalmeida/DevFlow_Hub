package com.devflowhub.backend.demo;

import com.devflowhub.backend.BackendApplication;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.jdbc.core.JdbcTemplate;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Full Boot startup on the disposable CI service, never in the normal test suite. */
@EnabledIfEnvironmentVariable(named = "DEVFLOW_TEST_PUBLIC_DEMO", matches = "true")
class DemoRuntimeProfileTest {
    @Test
    void bootsClosedProfileAndAutomaticallyRestoresRevokedSlot() throws Exception {
        try (ConfigurableApplicationContext context = new SpringApplicationBuilder(BackendApplication.class)
                .profiles("demo-validation")
                .initializers(application -> application.getEnvironment().getPropertySources()
                        .addFirst(new MapPropertySource("disposable-demo-test", configuration())))
                .run()) {
            var registry = context.getBean(DemoLeaseRegistry.class);
            var sessions = context.getBean(DemoSessionAccess.class);
            var tokens = context.getBean(DemoSessionTokens.class);
            var jdbc = context.getBean(JdbcTemplate.class);

            awaitReady(registry, DemoLeaseRegistry.Slot.A);
            awaitReady(registry, DemoLeaseRegistry.Slot.B);

            int port = context.getEnvironment().getRequiredProperty("local.server.port", Integer.class);
            HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
            for (String path : new String[]{"/api/projects", "/api/auth/login", "/api/demo/session"}) {
                var response = http.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                        .timeout(Duration.ofSeconds(5))
                        .method(path.equals("/api/projects") ? "GET" : "POST", HttpRequest.BodyPublishers.noBody())
                        .build(), HttpResponse.BodyHandlers.discarding());
                assertThat(response.statusCode()).isIn(401, 403);
            }

            var a = sessions.allocate().orElseThrow();
            var b = sessions.allocate().orElseThrow();
            sessions.inSession(a.accessToken(), visitor -> {
                jdbc.update("UPDATE tasks SET description='scheduled-reset-canary' WHERE title='Review release checklist'");
                return null;
            });
            assertThat(sessions.<String>inSession(b.accessToken(), visitor ->
                    jdbc.queryForObject("SELECT description FROM tasks WHERE title='Review release checklist'", String.class)))
                    .isEqualTo("Review the acceptance checklist and document open risks.");
            assertThat(registry.revoke(tokens.decode(a.accessToken()).lease())).isTrue();
            awaitReady(registry, DemoLeaseRegistry.Slot.A);
            assertThat(registry.state(DemoLeaseRegistry.Slot.B)).isEqualTo(DemoLeaseRegistry.State.LEASED);

            var replacement = sessions.allocate().orElseThrow();
            assertThat(sessions.<String>inSession(replacement.accessToken(), visitor ->
                    jdbc.queryForObject("SELECT description FROM tasks WHERE title='Review release checklist'", String.class)))
                    .isEqualTo("Review the acceptance checklist and document open risks.");
            assertThatThrownBy(() -> sessions.inSession(a.accessToken(), visitor -> null))
                    .isInstanceOf(IllegalStateException.class);
        }
    }

    private static void awaitReady(DemoLeaseRegistry registry, DemoLeaseRegistry.Slot slot) throws InterruptedException {
        Instant limit = Instant.now().plusSeconds(30);
        while (Instant.now().isBefore(limit)) {
            if (registry.state(slot) == DemoLeaseRegistry.State.READY) return;
            Thread.sleep(100);
        }
        throw new AssertionError("Scheduled reset did not prepare slot " + slot);
    }

    private static Map<String, Object> configuration() {
        Map<String, Object> props = new HashMap<>();
        props.put("app.demo.enabled", "true");
        props.put("server.port", "0");
        props.put("app.demo.reset.initial-delay-ms", "100");
        props.put("app.demo.reset.interval-ms", "250");
        props.put("app.demo.jwt.secret", randomKey());
        props.put("security.jwt.secret", randomKey());
        for (String suffix : new String[]{"a", "b"}) {
            String prefix = "app.demo.slot-" + suffix;
            String env = "DEVFLOW_TEST_SLOT_" + suffix.toUpperCase(java.util.Locale.ROOT);
            props.put(prefix + ".url", "jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_" + suffix);
            props.put(prefix + ".app-password", required(env + "_PASSWORD"));
            props.put(prefix + ".reset-password", required(env + "_RESET_PASSWORD"));
            props.put(prefix + ".marker", required(env + "_MARKER"));
        }
        return props;
    }

    private static String randomKey() {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        return Base64.getEncoder().encodeToString(key);
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalStateException("Missing disposable test configuration");
        return value;
    }
}
