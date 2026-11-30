package com.devflowhub.backend.demo;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Bounded, process-local prototype. All slots start quarantined on restart.
 * Not a Spring bean: no public endpoint or runtime database routing is enabled.
 * Lease values must come from verified credentials at the future HTTP boundary.
 */
final class DemoLeaseRegistry {
    enum Slot { A, B }
    enum State { READY, LEASED, DRAINING, RESETTING, QUARANTINED }

    record Lease(Slot slot, UUID id, UUID generation, Instant expiresAt) {}
    record ResetTicket(Slot slot, UUID generation) {}

    private static final class Entry {
        State state = State.QUARANTINED;
        UUID generation;
        Lease lease;
        int inFlight;
    }

    private final EnumMap<Slot, Entry> entries = new EnumMap<>(Slot.class);
    private final Clock clock;
    private final Duration ttl;
    private final int maxInFlightPerSlot;

    DemoLeaseRegistry(Clock clock, Duration ttl, int maxInFlightPerSlot) {
        this.clock = Objects.requireNonNull(clock);
        this.ttl = Objects.requireNonNull(ttl);
        if (ttl.compareTo(Duration.ofSeconds(1)) < 0 || ttl.getNano() != 0
                || ttl.compareTo(Duration.ofHours(1)) > 0) {
            throw new IllegalArgumentException("Invalid demo lease duration");
        }
        if (maxInFlightPerSlot < 1 || maxInFlightPerSlot > 64) {
            throw new IllegalArgumentException("Invalid per-slot request capacity");
        }
        this.maxInFlightPerSlot = maxInFlightPerSlot;
        for (Slot slot : Slot.values()) entries.put(slot, new Entry());
    }

    synchronized Optional<Lease> allocate() {
        Instant now = clock.instant();
        for (Slot slot : Slot.values()) {
            Entry entry = entries.get(slot);
            expire(entry, now);
            if (entry.state == State.READY) {
                entry.lease = new Lease(slot, UUID.randomUUID(), entry.generation, now.plus(ttl).truncatedTo(java.time.temporal.ChronoUnit.SECONDS));
                entry.state = State.LEASED;
                return Optional.of(entry.lease);
            }
        }
        return Optional.empty();
    }

    synchronized Optional<Permit> acquire(Lease lease) {
        if (lease == null || lease.slot() == null) return Optional.empty();
        Entry entry = entries.get(lease.slot());
        expire(entry, clock.instant());
        if (entry.state != State.LEASED || !lease.equals(entry.lease)
                || entry.inFlight >= maxInFlightPerSlot) {
            return Optional.empty();
        }
        entry.inFlight++;
        return Optional.of(new Permit(lease.slot()));
    }

    synchronized boolean revoke(Lease lease) {
        if (lease == null || lease.slot() == null) return false;
        Entry entry = entries.get(lease.slot());
        expire(entry, clock.instant());
        if (entry.state != State.LEASED || !lease.equals(entry.lease)) return false;
        entry.state = State.DRAINING;
        return true;
    }

    synchronized State state(Slot slot) {
        Entry entry = entries.get(Objects.requireNonNull(slot));
        expire(entry, clock.instant());
        return entry.state;
    }

    synchronized Optional<ResetTicket> beginReset(Slot slot) {
        Entry entry = entries.get(Objects.requireNonNull(slot));
        expire(entry, clock.instant());
        if ((entry.state != State.DRAINING && entry.state != State.QUARANTINED)
                || entry.inFlight != 0) return Optional.empty();
        entry.state = State.RESETTING;
        entry.lease = null;
        entry.generation = UUID.randomUUID();
        return Optional.of(new ResetTicket(slot, entry.generation));
    }

    /** Caller must verify the complete seed and exclusive reset before success. */
    synchronized boolean finishReset(ResetTicket ticket, boolean verified) {
        if (ticket == null || ticket.slot() == null) return false;
        Entry entry = entries.get(ticket.slot());
        if (entry.state != State.RESETTING || !entry.generation.equals(ticket.generation())) {
            return false;
        }
        entry.state = verified ? State.READY : State.QUARANTINED;
        return true;
    }

    private void expire(Entry entry, Instant now) {
        if (entry.state == State.LEASED && !now.isBefore(entry.lease.expiresAt())) {
            entry.state = State.DRAINING;
        }
    }

    final class Permit implements AutoCloseable {
        private final Slot slot;
        private boolean closed;

        private Permit(Slot slot) { this.slot = slot; }

        Slot slot() { return slot; }

        @Override
        public void close() {
            synchronized (DemoLeaseRegistry.this) {
                if (!closed) {
                    entries.get(slot).inFlight--;
                    closed = true;
                }
            }
        }
    }
}
