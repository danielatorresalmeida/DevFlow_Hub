package com.devflowhub.backend.demo;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Objects;

/**
 * Internal JDBC proof of concept, deliberately not registered with Spring.
 * No default data source and no externally supplied database locator.
 * A permit remains held until the transaction and connection are closed.
 * Callbacks must be synchronous and must not retain JDBC resources.
 */
final class DemoSlotTransactions {
    @FunctionalInterface
    interface Work<T> {
        T run(Connection connection) throws SQLException;
    }

    private final DemoLeaseRegistry registry;
    private final DataSource slotA;
    private final DataSource slotB;

    DemoSlotTransactions(DemoLeaseRegistry registry, DataSource slotA, DataSource slotB) {
        this.registry = Objects.requireNonNull(registry);
        this.slotA = Objects.requireNonNull(slotA);
        this.slotB = Objects.requireNonNull(slotB);
        if (slotA == slotB) throw new IllegalArgumentException("Slot data sources must be distinct");
    }

    <T> T execute(DemoLeaseRegistry.Lease lease, Work<T> work) throws SQLException {
        Objects.requireNonNull(work);
        try (var permit = registry.acquire(lease)
                .orElseThrow(() -> new SQLException("Demo lease unavailable"))) {
            var slot = permit.slot();
            var source = switch (slot) {
                case A -> slotA;
                case B -> slotB;
            };
            try (Connection connection = source.getConnection()) {
                connection.setAutoCommit(false);
                try {
                    verifyIdentity(connection, slot);
                    T result = work.run(connection);
                    connection.commit();
                    return result;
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
    }

    private void verifyIdentity(Connection connection, DemoLeaseRegistry.Slot slot) throws SQLException {
        String suffix = switch (slot) {
            case A -> "a";
            case B -> "b";
        };
        String database = "devflow_public_demo_" + suffix;
        String role = "devflow_public_app_" + suffix;
        try (var statement = connection.createStatement();
             var rows = statement.executeQuery("SELECT current_database(), current_user, session_user")) {
            if (!rows.next() || !database.equals(rows.getString(1))
                    || !role.equals(rows.getString(2)) || !role.equals(rows.getString(3))) {
                throw new SQLException("Demo slot database identity mismatch");
            }
        }
    }
}
