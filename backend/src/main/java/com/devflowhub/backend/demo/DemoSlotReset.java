package com.devflowhub.backend.demo;

import javax.sql.DataSource;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Objects;
import java.util.UUID;

/**
 * Internal maintenance operation. No Spring bean, scheduler or HTTP endpoint.
 * Only dedicated reset credentials and an externally provisioned slot identity
 * may reset a disposable database. A slot never becomes READY on failure.
 */
final class DemoSlotReset {
    record Target(DataSource source, UUID marker) {
        Target {
            Objects.requireNonNull(source);
            Objects.requireNonNull(marker);
        }
    }

    private static final String TABLES = """
            public.attachments, public.attachment_cleanup_queue, public.documents,
            public.tasks, public.project_memberships, public.internal_programs,
            public.projects, public.collaborators
            """;

    private final DemoLeaseRegistry registry;
    private final Target a;
    private final Target b;
    private final String fixture;

    DemoSlotReset(DemoLeaseRegistry registry, Target a, Target b) throws IOException {
        this.registry = Objects.requireNonNull(registry);
        this.a = Objects.requireNonNull(a);
        this.b = Objects.requireNonNull(b);
        if (a.source() == b.source() || a.marker().equals(b.marker())) {
            throw new IllegalArgumentException("Reset targets must be independent");
        }
        try (var stream = DemoSlotReset.class.getResourceAsStream("/demo/public-demo-fixture.sql")) {
            if (stream == null) throw new IOException("Missing canonical demo fixture");
            fixture = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    /** Returns false for a live or draining-with-in-flight slot. */
    boolean resetIfEligible(DemoLeaseRegistry.Slot slot) throws SQLException {
        var ticket = registry.beginReset(slot);
        if (ticket.isEmpty()) return false;
        boolean verified = false;
        try {
            restore(slot, switch (slot) { case A -> a; case B -> b; });
            verified = true;
            return true;
        } finally {
            if (!registry.finishReset(ticket.orElseThrow(), verified)) {
                throw new IllegalStateException("Demo reset ticket no longer valid");
            }
        }
    }

    private void restore(DemoLeaseRegistry.Slot slot, Target target) throws SQLException {
        try (Connection connection = target.source().getConnection()) {
            connection.setAutoCommit(false);
            try {
                try (var statement = connection.createStatement()) {
                    statement.execute("SET LOCAL lock_timeout = '5s'");
                    statement.execute("SET LOCAL statement_timeout = '30s'");
                    statement.execute("SET LOCAL search_path = pg_catalog, public");
                }
                verifyTarget(connection, slot, target.marker());
                // Serialise reset transactions in this database, even across processes.
                // This is not a process-wide lease lock; hosted runtime still needs exclusive ownership.
                try (var statement = connection.createStatement();
                     var rows = statement.executeQuery("SELECT pg_try_advisory_xact_lock(483917603)")) {
                    if (!rows.next() || !rows.getBoolean(1)) {
                        throw new SQLException("Another demo reset transaction is active");
                    }
                }
                // The runtime's physical connections hold shared session locks.
                // This exclusive transaction lock prevents restoration until all
                // cooperating physical connections from earlier work have closed.
                try (var statement = connection.createStatement();
                     var rows = statement.executeQuery("SELECT pg_try_advisory_xact_lock(483917605)")) {
                    if (!rows.next() || !rows.getBoolean(1)) {
                        throw new SQLException("Demo slot still has fenced database connections");
                    }
                }
                try (var statement = connection.createStatement()) {
                    statement.execute("LOCK TABLE " + TABLES + " IN ACCESS EXCLUSIVE MODE");
                    // Unexpected attachment state must be investigated, not silently discarded.
                    try (var rows = statement.executeQuery("""
                            SELECT EXISTS (SELECT 1 FROM public.attachments)
                                OR EXISTS (SELECT 1 FROM public.attachment_cleanup_queue)
                            """)) {
                        if (!rows.next() || rows.getBoolean(1)) {
                            throw new SQLException("Unexpected attachment state in demo slot");
                        }
                    }
                    // No CASCADE: unknown dependent tables must cause failure, not deletion.
                    // Keep identity sequences increasing; old JWTs are rejected by generation.
                    statement.execute("TRUNCATE TABLE " + TABLES + " CONTINUE IDENTITY RESTRICT");
                    statement.execute(fixture);
                }
                connection.commit();
            } catch (SQLException | RuntimeException | Error failure) {
                try {
                    connection.rollback();
                } catch (SQLException rollbackFailure) {
                    failure.addSuppressed(rollbackFailure);
                }
                throw failure;
            }
        }
    }

    private void verifyTarget(Connection connection, DemoLeaseRegistry.Slot slot, UUID marker)
            throws SQLException {
        String suffix = switch (slot) { case A -> "a"; case B -> "b"; };
        String database = "devflow_public_demo_" + suffix;
        String role = "devflow_public_reset_" + suffix;
        try (var statement = connection.createStatement();
             var rows = statement.executeQuery("SELECT current_database(), current_user, session_user")) {
            if (!rows.next() || !database.equals(rows.getString(1))
                    || !role.equals(rows.getString(2)) || !role.equals(rows.getString(3))) {
                throw new SQLException("Demo reset database identity mismatch");
            }
        }
        try (var statement = connection.prepareStatement("""
                SELECT marker, database_name FROM devflow_demo_control.slot_identity WHERE singleton
                """); var rows = statement.executeQuery()) {
            if (!rows.next() || !marker.equals(rows.getObject(1, UUID.class))
                    || !database.equals(rows.getString(2)) || rows.next()) {
                throw new SQLException("Demo reset marker mismatch");
            }
        }
    }
}
