package com.devflowhub.backend.demo;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;

import java.sql.SQLException;
import java.util.EnumMap;
import java.util.Objects;

/**
 * Local validation-profile scheduler. One bounded attempt per slot per tick.
 * A failed slot remains quarantined; three consecutive failures require restart
 * after operator investigation. Never log credentials, markers or token data.
 */
final class DemoMaintenance {
    private static final Logger LOG = LoggerFactory.getLogger(DemoMaintenance.class);
    private static final int MAX_FAILURES = 3;
    private final DemoLeaseRegistry registry;
    private final DemoSlotReset reset;
    private final Runnable ownershipCheck;
    private final EnumMap<DemoLeaseRegistry.Slot, Integer> failures =
            new EnumMap<>(DemoLeaseRegistry.Slot.class);

    DemoMaintenance(DemoLeaseRegistry registry, DemoSlotReset reset) {
        this(registry, reset, () -> {});
    }

    DemoMaintenance(DemoLeaseRegistry registry, DemoSlotReset reset, Runnable ownershipCheck) {
        this.registry = Objects.requireNonNull(registry);
        this.ownershipCheck = Objects.requireNonNull(ownershipCheck);
        this.reset = Objects.requireNonNull(reset);
    }

    @Scheduled(initialDelayString = "${app.demo.reset.initial-delay-ms:1000}",
               fixedDelayString = "${app.demo.reset.interval-ms:30000}")
    synchronized void tick() {
        ownershipCheck.run();
        for (var slot : DemoLeaseRegistry.Slot.values()) {
            var state = registry.state(slot);
            if (state != DemoLeaseRegistry.State.QUARANTINED
                    && state != DemoLeaseRegistry.State.DRAINING) continue;
            if (failures.getOrDefault(slot, 0) >= MAX_FAILURES) continue;
            try {
                if (reset.resetIfEligible(slot)) {
                    failures.remove(slot);
                    LOG.info("Demo slot {} restored and ready", slot);
                }
            } catch (SQLException | RuntimeException failure) {
                int count = failures.merge(slot, 1, Integer::sum);
                LOG.warn("Demo slot {} reset failed (attempt {} of {}); remains unavailable",
                        slot, count, MAX_FAILURES);
            }
        }
    }
}
