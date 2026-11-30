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

    @Test
    void localHttpSessionsUseExistingControllersWithoutCrossSlotWrites() throws Exception {
        var properties = configuration();
        properties.put("app.demo.http.enabled", "true");
        properties.put("app.demo.http.max-writes", "1");
        try (ConfigurableApplicationContext context = new SpringApplicationBuilder(BackendApplication.class)
                .profiles("demo-validation")
                .initializers(application -> application.getEnvironment().getPropertySources()
                        .addFirst(new MapPropertySource("disposable-demo-http-test", properties)))
                .run()) {
            var registry = context.getBean(DemoLeaseRegistry.class);
            var targets = context.getBean(DemoRuntimeConfiguration.Targets.class);
            assertThatThrownBy(() -> {
                try (var ignored = new DemoExclusiveOwnership(targets.appA(), targets.appB())) {
                    throw new AssertionError("Second runtime unexpectedly acquired ownership");
                }
            }).isInstanceOf(java.sql.SQLException.class).hasMessage("Demo slot already has a runtime owner");

            awaitReady(registry, DemoLeaseRegistry.Slot.A);
            awaitReady(registry, DemoLeaseRegistry.Slot.B);
            int port = context.getEnvironment().getRequiredProperty("local.server.port", Integer.class);
            assertThat(request(port, "GET", "/api/projects", null, null, false).statusCode()).isEqualTo(401);
            assertThat(request(port, "POST", "/api/demo/session", null, null, false).statusCode()).isEqualTo(403);
            var first = request(port, "POST", "/api/demo/session", null, null, true);
            var second = request(port, "POST", "/api/demo/session", null, null, true);
            assertThat(first.statusCode()).isEqualTo(200);
            assertThat(second.statusCode()).isEqualTo(200);
            String a = token(first.body());
            String b = token(second.body());
            assertThat(a).isNotEqualTo(b);
            assertThat(request(port, "POST", "/api/demo/session", null, null, true).statusCode()).isEqualTo(429);

            var projects = request(port, "GET", "/api/projects", a, null, false);
            assertThat(projects.statusCode()).isEqualTo(200);
            assertThat(projects.body()).contains("Product Release", "API Reliability", "Design System")
                    .doesNotContain("Platform Sandbox");
            assertThat(request(port, "GET", "/api/tasks", a, null, false).body())
                    .contains("Review release checklist").doesNotContain("Restricted platform review");
            for (String path : new String[]{"/api/dashboard", "/api/collaborators", "/api/internal-programs"}) {
                assertThat(request(port, "GET", path, a, null, false).statusCode()).isEqualTo(200);
            }

            var sessions = context.getBean(DemoSessionAccess.class);
            var jdbc = context.getBean(JdbcTemplate.class);
            Long taskA = sessions.inSession(a, visitor -> jdbc.queryForObject(
                    "SELECT id FROM tasks WHERE title='Review release checklist'", Long.class));
            Long taskB = sessions.inSession(b, visitor -> jdbc.queryForObject(
                    "SELECT id FROM tasks WHERE title='Review release checklist'", Long.class));
            Long hidden = sessions.inSession(a, visitor -> jdbc.queryForObject(
                    "SELECT id FROM projects WHERE name='Platform Sandbox'", Long.class));
            Long doc = sessions.inSession(a, visitor -> jdbc.queryForObject(
                    "SELECT id FROM documents WHERE title='Release brief'", Long.class));
            Long project = sessions.inSession(a, visitor -> jdbc.queryForObject(
                    "SELECT id FROM projects WHERE name='Product Release'", Long.class));
            assertThat(request(port, "GET", "/api/projects/" + hidden, a, null, false).statusCode()).isEqualTo(404);
            assertThat(request(port, "GET", "/api/documents/" + doc, a, null, false).statusCode()).isEqualTo(200);
            assertThat(request(port, "GET", "/api/projects/" + project + "/members", a, null, false).statusCode()).isEqualTo(200);
            assertThat(request(port, "PATCH", "/api/tasks/" + taskA + "/status", a,
                    "{\"status\":\"COMPLETED\"}", false).statusCode()).isEqualTo(200);
            assertThat(request(port, "GET", "/api/tasks/" + taskA, a, null, false).body()).contains("COMPLETED");
            assertThat(request(port, "GET", "/api/tasks/" + taskB, b, null, false).body()).contains("REVIEW");
            assertThat(request(port, "PATCH", "/api/tasks/" + taskA + "/status", a,
                    "{\"status\":\"REVIEW\"}", false).statusCode()).isEqualTo(429);
            assertThat(request(port, "PATCH", "/api/tasks/" + taskB + "/status", b,
                    "{\"status\":\"COMPLETED\"}", false).statusCode()).isEqualTo(200);
            assertThat(request(port, "POST", "/api/auth/login", a, "{}", false).statusCode()).isEqualTo(403);
            assertThat(request(port, "PUT", "/api/auth/change-password", a, "{}", false).statusCode()).isEqualTo(403);
            assertThat(request(port, "POST", "/api/collaborators", a, "{}", false).statusCode()).isEqualTo(403);
            assertThat(request(port, "POST", "/api/documents/" + doc + "/attachments", a, null, false).statusCode()).isEqualTo(403);
            assertThat(request(port, "GET", "/api/attachments/1/content", a, null, false).statusCode()).isEqualTo(403);
            assertThat(request(port, "GET", "/api/projects", "invalid-token", null, false).statusCode()).isEqualTo(401);
            assertThat(request(port, "POST", "/api/tasks", a,
                    "{\"description\":\"" + "x".repeat(32768) + "\"}", false).statusCode()).isEqualTo(413);
            assertThat(request(port, "POST", "/api/demo/session/end", null, null, false).statusCode()).isEqualTo(401);
            assertThat(request(port, "POST", "/api/demo/session/end", a, "{}", false).statusCode()).isEqualTo(400);
            assertThat(request(port, "POST", "/api/demo/session/end", a, null, false).statusCode()).isEqualTo(204);
            assertThat(request(port, "GET", "/api/projects", a, null, false).statusCode()).isEqualTo(401);
            assertThat(request(port, "GET", "/api/projects", b, null, false).statusCode()).isEqualTo(200);
            awaitReady(registry, DemoLeaseRegistry.Slot.A);
            var next = request(port, "POST", "/api/demo/session", null, null, true);
            assertThat(next.statusCode()).isEqualTo(200);
            String nextToken = token(next.body());
            Long nextTask = sessions.inSession(nextToken, visitor -> jdbc.queryForObject(
                    "SELECT id FROM tasks WHERE title='Review release checklist'", Long.class));
            var restored = request(port, "GET", "/api/tasks/" + nextTask, nextToken, null, false);
            assertThat(restored.statusCode()).isEqualTo(200);
            assertThat(restored.body()).contains("Review release checklist", "REVIEW");
            assertThat(request(port, "GET", "/api/projects", a, null, false).statusCode()).isEqualTo(401);
        }
    }

    private static HttpResponse<String> request(int port, String method, String path, String token,
                                                String body, boolean confirmation) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(10));
        if (token != null) builder.header("Authorization", "Bearer " + token);
        if (confirmation) builder.header("X-DevFlow-Demo", "1");
        if (body != null) builder.header("Content-Type", "application/json");
        builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(body));
        return HttpClient.newHttpClient().send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static String token(String json) {
        var match = java.util.regex.Pattern.compile("\"accessToken\"\\s*:\\s*\"([^\"]+)\"").matcher(json);
        if (!match.find()) throw new AssertionError("Missing session token");
        return match.group(1);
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
