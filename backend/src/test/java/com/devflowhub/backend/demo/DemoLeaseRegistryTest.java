package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import static org.assertj.core.api.Assertions.assertThat;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.*;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.State.*;

class DemoLeaseRegistryTest {
    private final MutableClock clock = new MutableClock();
    private final DemoLeaseRegistry registry = new DemoLeaseRegistry(clock, Duration.ofMinutes(15), 1);

    @Test
    void startsQuarantinedAndOnlyVerifiedResetMakesSlotAvailable() {
        assertThat(registry.state(A)).isEqualTo(QUARANTINED);
        assertThat(registry.allocate()).isEmpty();
        var ticket = registry.beginReset(A).orElseThrow();
        assertThat(registry.beginReset(A)).isEmpty();
        assertThat(registry.allocate()).isEmpty();
        assertThat(registry.finishReset(ticket, false)).isTrue();
        assertThat(registry.state(A)).isEqualTo(QUARANTINED);
        var retry = registry.beginReset(A).orElseThrow();
        assertThat(registry.finishReset(ticket, true)).isFalse();
        assertThat(registry.finishReset(retry, true)).isTrue();
        assertThat(registry.allocate()).isPresent();
    }

    @Test
    void allocationIsBoundedAndAtomic() throws Exception {
        ready(A);
        ready(B);
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(3)) {
            var a = executor.submit(() -> { start.await(); return registry.allocate(); });
            var b = executor.submit(() -> { start.await(); return registry.allocate(); });
            var c = executor.submit(() -> { start.await(); return registry.allocate(); });
            start.countDown();
            var leases = java.util.stream.Stream.of(a.get(), b.get(), c.get())
                    .flatMap(java.util.Optional::stream).toList();
            assertThat(leases).hasSize(2);
            assertThat(leases.stream().map(DemoLeaseRegistry.Lease::slot).toList())
                    .containsExactlyInAnyOrder(A, B);
        }
    }

    @Test
    void expiredLeaseDrainsBeforeResetAndCannotBeReused() {
        ready(A);
        var lease = registry.allocate().orElseThrow();
        try (var permit = registry.acquire(lease).orElseThrow()) {
            assertThat(registry.acquire(lease)).isEmpty();
            clock.now = lease.expiresAt();
            assertThat(registry.state(A)).isEqualTo(DRAINING);
            assertThat(registry.acquire(lease)).isEmpty();
            assertThat(registry.beginReset(A)).isEmpty();
            assertThat(registry.allocate()).isEmpty();
        }
        ready(A);
        var replacement = registry.allocate().orElseThrow();
        assertThat(replacement.generation()).isNotEqualTo(lease.generation());
        assertThat(registry.acquire(lease)).isEmpty();
        try (var permit = registry.acquire(replacement).orElseThrow()) {
            assertThat(permit.slot()).isEqualTo(A);
        }
    }

    @Test
    void rejectsForgedSlotAndGenerationAndSupportsRevocation() {
        ready(A);
        ready(B);
        var lease = registry.allocate().orElseThrow();
        var wrongSlot = new DemoLeaseRegistry.Lease(B, lease.id(), lease.generation(), lease.expiresAt());
        assertThat(registry.acquire(wrongSlot)).isEmpty();
        var wrongGeneration = new DemoLeaseRegistry.Lease(A, lease.id(), java.util.UUID.randomUUID(), lease.expiresAt());
        assertThat(registry.acquire(wrongGeneration)).isEmpty();
        assertThat(registry.revoke(wrongGeneration)).isFalse();
        var permit = registry.acquire(lease).orElseThrow();
        assertThat(registry.revoke(lease)).isTrue();
        assertThat(registry.beginReset(A)).isEmpty();
        permit.close();
        permit.close();
        assertThat(registry.beginReset(A)).isPresent();
    }

    @Test
    void requestBudgetsAreIndependentAndResetWithNewGeneration() {
        var limited = new DemoLeaseRegistry(clock, Duration.ofMinutes(15), 2, 3, 1);
        for (var slot : DemoLeaseRegistry.Slot.values()) {
            limited.finishReset(limited.beginReset(slot).orElseThrow(), true);
        }
        var a = limited.allocate().orElseThrow();
        var b = limited.allocate().orElseThrow();
        assertThat(limited.charge(a, true)).isEqualTo(DemoLeaseRegistry.Charge.ACCEPTED);
        assertThat(limited.charge(a, true)).isEqualTo(DemoLeaseRegistry.Charge.LIMIT_REACHED);
        assertThat(limited.charge(a, false)).isEqualTo(DemoLeaseRegistry.Charge.ACCEPTED);
        assertThat(limited.charge(a, false)).isEqualTo(DemoLeaseRegistry.Charge.ACCEPTED);
        assertThat(limited.charge(a, false)).isEqualTo(DemoLeaseRegistry.Charge.LIMIT_REACHED);
        assertThat(limited.charge(b, true)).isEqualTo(DemoLeaseRegistry.Charge.ACCEPTED);
        assertThat(limited.revoke(a)).isTrue();
        assertThat(limited.charge(a, false)).isEqualTo(DemoLeaseRegistry.Charge.UNAVAILABLE);
        limited.finishReset(limited.beginReset(A).orElseThrow(), true);
        var next = limited.allocate().orElseThrow();
        assertThat(limited.charge(next, true)).isEqualTo(DemoLeaseRegistry.Charge.ACCEPTED);
        assertThat(limited.charge(a, true)).isEqualTo(DemoLeaseRegistry.Charge.UNAVAILABLE);
    }

    @Test
    void distinguishesSaturationFromRevokedLease() {
        var limited = new DemoLeaseRegistry(clock, Duration.ofMinutes(15), 1);
        limited.finishReset(limited.beginReset(A).orElseThrow(), true);
        var lease = limited.allocate().orElseThrow();
        try (var permit = limited.acquireForScope(lease)) {
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> limited.acquireForScope(lease))
                    .isInstanceOf(DemoRoutingDataSource.LeaseBusy.class);
            limited.revoke(lease);
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> limited.acquireForScope(lease))
                    .isInstanceOf(DemoRoutingDataSource.LeaseUnavailable.class);
        }
    }

    private void ready(DemoLeaseRegistry.Slot slot) {
        assertThat(registry.finishReset(registry.beginReset(slot).orElseThrow(), true)).isTrue();
    }

    private static final class MutableClock extends Clock {
        Instant now = Instant.parse("2026-11-30T12:00:00Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(now, zone); }
        @Override public Instant instant() { return now; }
    }
}
