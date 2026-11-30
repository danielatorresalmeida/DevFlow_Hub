package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;

import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.A;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.B;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.State.QUARANTINED;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.State.READY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Real disposable PostgreSQL slots, run after the other routing proofs. */
@EnabledIfEnvironmentVariable(named = "DEVFLOW_TEST_PUBLIC_DEMO", matches = "true")
class DemoSlotResetTest {
    @Test
    void resetsOnlyDrainedVerifiedSlotAndRejectsOldLeases() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        var targetA = target("a");
        var targetB = target("b");
        var reset = new DemoSlotReset(registry, targetA, targetB);
        var appA = new JdbcTemplate(source("a", "app"));
        var appB = new JdbcTemplate(source("b", "app"));

        String originalB = appB.queryForObject(
                "SELECT description FROM tasks WHERE title='Review release checklist'", String.class);
        appA.update("UPDATE tasks SET description='visitor-modified-a' WHERE title='Review release checklist'");
        appA.update("INSERT INTO tasks (title, status, priority) VALUES ('temporary visitor task','PENDING','LOW')");

        // A wrong marker cannot clear data, and leaves the slot unavailable.
        var wrongMarker = new DemoSlotReset(registry,
                new DemoSlotReset.Target(targetA.source(), UUID.randomUUID()), targetB);
        assertThatThrownBy(() -> wrongMarker.resetIfEligible(A))
                .isInstanceOf(SQLException.class).hasMessage("Demo reset marker mismatch");
        assertThat(registry.state(A)).isEqualTo(QUARANTINED);
        assertThat(appA.queryForObject("SELECT count(*) FROM tasks", Long.class)).isEqualTo(18L);

        assertThat(reset.resetIfEligible(A)).isTrue();
        assertThat(registry.state(A)).isEqualTo(READY);
        assertThat(appA.queryForObject("SELECT count(*) FROM tasks", Long.class)).isEqualTo(17L);
        assertThat(appA.queryForObject(
                "SELECT description FROM tasks WHERE title='Review release checklist'", String.class))
                .isEqualTo("Review the acceptance checklist and document open risks.");
        assertThat(appA.queryForObject("SELECT count(*) FROM collaborators WHERE system_role='ADMIN'", Long.class))
                .isZero();
        assertThat(appB.queryForObject(
                "SELECT description FROM tasks WHERE title='Review release checklist'", String.class))
                .isEqualTo(originalB);
        assertThat(registry.state(B)).isEqualTo(QUARANTINED);

        var old = registry.allocate().orElseThrow();
        assertThat(old.slot()).isEqualTo(A);
        assertThat(reset.resetIfEligible(A)).isFalse();
        try (var permit = registry.acquire(old).orElseThrow()) {
            assertThat(registry.revoke(old)).isTrue();
            assertThat(reset.resetIfEligible(A)).isFalse();
        }
        appA.update("DELETE FROM documents WHERE title='Release brief'");
        assertThat(reset.resetIfEligible(A)).isTrue();
        assertThat(appA.queryForObject("SELECT count(*) FROM documents", Long.class)).isEqualTo(8L);
        var replacement = registry.allocate().orElseThrow();
        assertThat(replacement.generation()).isNotEqualTo(old.generation());
        assertThat(registry.acquire(old)).isEmpty();
        assertThat(registry.revoke(replacement)).isTrue();

        // Unexpected file metadata must not be silently erased.
        appA.update("""
                INSERT INTO attachments (document_id, original_filename, storage_key, size_bytes)
                SELECT id, 'unexpected.txt', 'unexpected/test', 1 FROM documents WHERE title='Release brief'
                """);
        assertThatThrownBy(() -> reset.resetIfEligible(A))
                .isInstanceOf(SQLException.class).hasMessage("Unexpected attachment state in demo slot");
        assertThat(registry.state(A)).isEqualTo(QUARANTINED);
        assertThat(appA.queryForObject("SELECT count(*) FROM attachments", Long.class)).isEqualTo(1L);
        appA.update("DELETE FROM attachments WHERE storage_key='unexpected/test'");
        assertThat(reset.resetIfEligible(A)).isTrue();

        // The application role is not permitted to inspect the protected marker.
        assertThatThrownBy(() -> appA.queryForObject(
                "SELECT marker FROM devflow_demo_control.slot_identity", UUID.class))
                .isInstanceOf(org.springframework.dao.DataAccessException.class);
    }

    @Test
    void physicalConnectionFenceBlocksIndependentResetAndEscapedConnectionIsClosed() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        var otherRegistry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        var targetA = target("a");
        var targetB = target("b");
        var reset = new DemoSlotReset(registry, targetA, targetB);
        var otherReset = new DemoSlotReset(otherRegistry, targetA, targetB);
        assertThat(reset.resetIfEligible(A)).isTrue();
        var lease = registry.allocate().orElseThrow();
        var router = new DemoRoutingDataSource(registry, source("a", "app"), source("b", "app"));
        var escaped = new java.sql.Connection[1];

        assertThatThrownBy(() -> router.inLease(lease, () -> {
            try {
                escaped[0] = router.getConnection();
                // Simulate a different process registry trying to restore while
                // the old physical connection is still present.
                assertThatThrownBy(() -> otherReset.resetIfEligible(A))
                        .isInstanceOf(SQLException.class)
                        .hasMessage("Demo slot still has fenced database connections");
                assertThat(otherRegistry.state(A)).isEqualTo(QUARANTINED);
                assertThat(escaped[0].isClosed()).isFalse();
                return null;
            } catch (SQLException failure) {
                throw new IllegalStateException(failure);
            }
        })).isInstanceOf(DemoRoutingDataSource.ResourceFailure.class);

        assertThat(escaped[0].isClosed()).isTrue();
        assertThat(registry.acquire(lease)).isEmpty();
        assertThat(reset.resetIfEligible(A)).isTrue();
        assertThat(registry.state(A)).isEqualTo(READY);
    }

    @Test
    void closedRuntimeOwnershipCannotAdmitNewWorkOrReconnect() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        registry.finishReset(registry.beginReset(A).orElseThrow(), true);
        var lease = registry.allocate().orElseThrow();
        var sourceA = source("a", "app");
        var sourceB = source("b", "app");
        var owner = new DemoExclusiveOwnership(sourceA, sourceB);
        var router = new DemoRoutingDataSource(registry, sourceA, sourceB, owner::assertHeld);
        owner.close();
        assertThatThrownBy(() -> router.inLease(lease, () -> {
            throw new AssertionError("Lost owner must not admit new work");
        })).isInstanceOf(DemoExclusiveOwnership.OwnershipUnavailable.class);
        try (var replacement = new DemoExclusiveOwnership(sourceA, sourceB)) {
            replacement.assertHeld();
            assertThatThrownBy(owner::assertHeld)
                    .isInstanceOf(DemoExclusiveOwnership.OwnershipUnavailable.class);
        }
    }

    private static DemoSlotReset.Target target(String suffix) {
        return new DemoSlotReset.Target(source(suffix, "reset"), UUID.fromString(
                required("DEVFLOW_TEST_SLOT_" + suffix.toUpperCase(java.util.Locale.ROOT) + "_MARKER")));
    }

    private static DataSource source(String suffix, String role) {
        String prefix = "DEVFLOW_TEST_SLOT_" + suffix.toUpperCase(java.util.Locale.ROOT);
        String password = required(prefix + (role.equals("reset") ? "_RESET_PASSWORD" : "_PASSWORD"));
        return new DriverManagerDataSource(
                "jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_" + suffix,
                "devflow_public_" + role + "_" + suffix, password);
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalStateException("Missing disposable reset configuration");
        return value;
    }
}
