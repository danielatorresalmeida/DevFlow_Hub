package com.devflowhub.backend.demo;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;

/**
 * Local validation ownership guard. Keep a dedicated PostgreSQL session lock
 * in each slot for the lifetime of the Boot process. Never reconnect silently.
 * This is not a distributed fencing protocol.
 */
final class DemoExclusiveOwnership implements AutoCloseable {
    static final class OwnershipUnavailable extends IllegalStateException {
        OwnershipUnavailable() { super("Demo runtime ownership unavailable"); }
    }

    private final Connection a;
    private final Connection b;
    private boolean failed;

    DemoExclusiveOwnership(DataSource sourceA, DataSource sourceB) throws SQLException {
        Connection first = lock(sourceA, DemoLeaseRegistry.Slot.A);
        try {
            b = lock(sourceB, DemoLeaseRegistry.Slot.B);
        } catch (SQLException | RuntimeException | Error failure) {
            try { first.close(); } catch (SQLException closeFailure) { failure.addSuppressed(closeFailure); }
            throw failure;
        }
        a = first;
    }

    private static Connection lock(DataSource source, DemoLeaseRegistry.Slot slot) throws SQLException {
        Connection connection = source.getConnection();
        try {
            DemoSlotTransactions.verifyIdentity(connection, slot);
            try (var statement = connection.createStatement();
                 var rows = statement.executeQuery("SELECT pg_try_advisory_lock(483917604)")) {
                if (!rows.next() || !rows.getBoolean(1)) {
                    throw new SQLException("Demo slot already has a runtime owner");
                }
            }
            return connection;
        } catch (SQLException | RuntimeException | Error failure) {
            try { connection.close(); } catch (SQLException closeFailure) { failure.addSuppressed(closeFailure); }
            throw failure;
        }
    }

    synchronized void assertHeld() {
        if (!failed) {
            try {
                failed = !a.isValid(2) || !b.isValid(2);
            } catch (SQLException failure) {
                failed = true;
            }
        }
        if (failed) throw new OwnershipUnavailable();
    }

    @Override
    public synchronized void close() throws SQLException {
        failed = true;
        try (a; b) {
            // Closing the dedicated sessions releases their advisory locks.
        }
    }
}
