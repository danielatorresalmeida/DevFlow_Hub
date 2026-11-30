package com.devflowhub.backend.demo;

import org.springframework.jdbc.datasource.AbstractDataSource;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * Internal synchronous Spring routing prototype. No default target and no Spring
 * bean registration. Only trusted, verified leases may enter the scope.
 * The caller must complete all transactions and release every resource before
 * leaving the scope; asynchronous work and escaped JDBC/JPA resources are unsupported.
 */
final class DemoRoutingDataSource extends AbstractDataSource {
    static final class LeaseUnavailable extends IllegalStateException {
        LeaseUnavailable() { super("Demo lease unavailable"); }
    }

    static final class LeaseBusy extends IllegalStateException {
        LeaseBusy() { super("Demo session is busy"); }
    }

    private final DemoLeaseRegistry registry;
    private final DataSource slotA;
    private final DataSource slotB;
    private final Runnable ownershipCheck;
    private final ThreadLocal<DemoLeaseRegistry.Slot> context = new ThreadLocal<>();

    DemoRoutingDataSource(DemoLeaseRegistry registry, DataSource slotA, DataSource slotB) {
        this(registry, slotA, slotB, () -> {});
    }

    DemoRoutingDataSource(DemoLeaseRegistry registry, DataSource slotA, DataSource slotB, Runnable ownershipCheck) {
        this.registry = Objects.requireNonNull(registry);
        this.ownershipCheck = Objects.requireNonNull(ownershipCheck);
        this.slotA = Objects.requireNonNull(slotA);
        this.slotB = Objects.requireNonNull(slotB);
        if (slotA == slotB) throw new IllegalArgumentException("Slot data sources must be distinct");
    }

    <T> T inLease(DemoLeaseRegistry.Lease lease, Supplier<T> work) {
        Objects.requireNonNull(work);
        if (context.get() != null || TransactionSynchronizationManager.isActualTransactionActive()
                || TransactionSynchronizationManager.isSynchronizationActive()
                || !TransactionSynchronizationManager.getResourceMap().isEmpty()) {
            throw new IllegalStateException("Demo scope must start before any transaction");
        }
        ownershipCheck.run();
        try (var permit = registry.acquireForScope(lease)) {
            context.set(permit.slot());
            try {
                return work.get();
            } finally {
                context.remove();
            }
        }
    }

    @Override
    public Connection getConnection() throws SQLException {
        var slot = context.get();
        if (slot == null) throw new SQLException("Demo routing context is required");
        DataSource source = switch (slot) {
            case A -> slotA;
            case B -> slotB;
        };
        Connection connection = source.getConnection();
        try {
            DemoSlotTransactions.verifyIdentity(connection, slot);
            return connection;
        } catch (SQLException | RuntimeException | Error failure) {
            try {
                connection.close();
            } catch (SQLException closeFailure) {
                failure.addSuppressed(closeFailure);
            }
            throw failure;
        }
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        throw new SQLException("Caller-selected database credentials are not supported");
    }
}
