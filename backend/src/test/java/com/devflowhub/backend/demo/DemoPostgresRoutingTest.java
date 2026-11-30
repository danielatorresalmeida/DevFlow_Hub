package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;

import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.A;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.B;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Real PostgreSQL proof, enabled only by the disposable CI fixture script. */
@EnabledIfEnvironmentVariable(named = "DEVFLOW_TEST_PUBLIC_DEMO", matches = "true")
class DemoPostgresRoutingTest {
    @Test
    void routesTransactionsAndRejectsCrossWiredSourcesAndRevokedLeases() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        for (var slot : DemoLeaseRegistry.Slot.values()) {
            assertThat(registry.finishReset(registry.beginReset(slot).orElseThrow(), true)).isTrue();
        }
        var a = registry.allocate().orElseThrow();
        var b = registry.allocate().orElseThrow();
        assertThat(a.slot()).isEqualTo(A);
        assertThat(b.slot()).isEqualTo(B);
        var sourceA = source("a");
        var sourceB = source("b");
        var routing = new DemoSlotTransactions(registry, sourceA, sourceB);

        assertThat(routing.<String>execute(a, DemoPostgresRoutingTest::canary)).isEqualTo("slot-a-only");
        assertThat(routing.<String>execute(b, DemoPostgresRoutingTest::canary)).isEqualTo("slot-b-only");

        routing.execute(a, connection -> {
            changeCanary(connection, "routed-a-only");
            return null;
        });
        assertThat(routing.<String>execute(a, DemoPostgresRoutingTest::canary)).isEqualTo("routed-a-only");
        assertThat(routing.<String>execute(b, DemoPostgresRoutingTest::canary)).isEqualTo("slot-b-only");

        assertThatThrownBy(() -> routing.execute(b, connection -> {
            changeCanary(connection, "must-rollback");
            throw new SQLException("intentional rollback");
        })).isInstanceOf(SQLException.class).hasMessage("intentional rollback");
        assertThat(routing.<String>execute(b, DemoPostgresRoutingTest::canary)).isEqualTo("slot-b-only");

        var wrong = new DemoSlotTransactions(registry, sourceB, sourceA);
        assertThatThrownBy(() -> wrong.execute(a, connection -> {
            throw new AssertionError("Work must not run on the wrong database");
        })).isInstanceOf(SQLException.class).hasMessage("Demo slot database identity mismatch");

        assertThat(registry.revoke(a)).isTrue();
        assertThatThrownBy(() -> routing.execute(a, DemoPostgresRoutingTest::canary))
                .isInstanceOf(SQLException.class).hasMessage("Demo lease unavailable");
        assertThat(registry.beginReset(A)).isPresent();
        assertThat(routing.<String>execute(b, DemoPostgresRoutingTest::canary)).isEqualTo("slot-b-only");
    }

    private static DataSource source(String suffix) {
        String password = System.getenv("DEVFLOW_TEST_SLOT_" + suffix.toUpperCase(java.util.Locale.ROOT) + "_PASSWORD");
        if (password == null || password.isBlank()) throw new IllegalStateException("Missing disposable slot credentials");
        return new DriverManagerDataSource(
                "jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_" + suffix,
                "devflow_public_app_" + suffix, password);
    }

    private static String canary(Connection connection) throws SQLException {
        try (var statement = connection.prepareStatement("SELECT description FROM tasks WHERE title = ?")) {
            statement.setString(1, "Review release checklist");
            try (var rows = statement.executeQuery()) {
                if (!rows.next()) throw new SQLException("Missing fixture task");
                String value = rows.getString(1);
                if (rows.next()) throw new SQLException("Duplicate fixture task");
                return value;
            }
        }
    }

    private static void changeCanary(Connection connection, String value) throws SQLException {
        try (var statement = connection.prepareStatement("UPDATE tasks SET description = ? WHERE title = ?")) {
            statement.setString(1, value);
            statement.setString(2, "Review release checklist");
            if (statement.executeUpdate() != 1) throw new SQLException("Unexpected fixture update count");
        }
    }
}
