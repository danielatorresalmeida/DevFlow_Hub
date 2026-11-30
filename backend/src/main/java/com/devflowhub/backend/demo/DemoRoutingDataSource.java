package com.devflowhub.backend.demo;

import org.springframework.jdbc.datasource.AbstractDataSource;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Objects;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

/**
 * Synchronous demo routing. Each physical, unpooled connection holds a shared
 * reset fence until close. A scope tracks its connections and rejects leaked
 * resources. Do not substitute pooled data sources without adapting this contract.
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
    private final ThreadLocal<Scope> context = new ThreadLocal<>();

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
        try (var scope = new Scope(lease, registry.acquireForScope(lease))) {
            context.set(scope);
            try {
                return work.get();
            } finally {
                context.remove();
            }
        }
    }

    @Override
    public Connection getConnection() throws SQLException {
        var scope = context.get();
        if (scope == null) throw new SQLException("Demo routing context is required");
        ownershipCheck.run();
        var slot = scope.permit.slot();
        DataSource source = switch (slot) {
            case A -> slotA;
            case B -> slotB;
        };
        Connection connection = source.getConnection();
        scope.connections.add(connection);
        try {
            DemoSlotTransactions.verifyIdentity(connection, slot);
            try (var statement = connection.createStatement();
                 var rows = statement.executeQuery("SELECT pg_try_advisory_lock_shared(483917605)")) {
                if (!rows.next() || !rows.getBoolean(1)) {
                    throw new SQLException("Demo slot reset fence is unavailable");
                }
            }
            // Recheck after obtaining the fence, before exposing the connection.
            ownershipCheck.run();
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

    private final class Scope implements AutoCloseable {
        private final DemoLeaseRegistry.Lease lease;
        private final DemoLeaseRegistry.Permit permit;
        private final List<Connection> connections = new ArrayList<>();

        private Scope(DemoLeaseRegistry.Lease lease, DemoLeaseRegistry.Permit permit) {
            this.lease = lease;
            this.permit = permit;
        }

        @Override
        public void close() {
            boolean escaped = false;
            boolean uncertain = TransactionSynchronizationManager.isActualTransactionActive()
                    || TransactionSynchronizationManager.isSynchronizationActive()
                    || !TransactionSynchronizationManager.getResourceMap().isEmpty();
            for (Connection connection : connections) {
                try {
                    if (connection.isClosed()) continue;
                    escaped = true;
                    // Closing a physical PostgreSQL session rolls back unfinished
                    // work and releases its session-scoped shared advisory lock.
                    connection.close();
                    if (!connection.isClosed()) uncertain = true;
                } catch (SQLException | RuntimeException failure) {
                    uncertain = true;
                    try { connection.close(); } catch (SQLException | RuntimeException ignored) {
                        // Retain the permit below; recovery requires operator action.
                    }
                }
            }
            if (escaped || uncertain) registry.revoke(lease);
            if (!uncertain) permit.close();
            // An uncertain close retains its in-flight permit until process
            // restart. Do not allow this slot to reset based on an assumption.
            if (escaped || uncertain) throw new ResourceFailure();
        }
    }

    static final class ResourceFailure extends IllegalStateException {
        ResourceFailure() { super("Demo database resource cleanup could not be verified"); }
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        throw new SQLException("Caller-selected database credentials are not supported");
    }
}
