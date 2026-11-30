package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

class DemoRoutingDataSourceTest {
    @Test
    void rejectsUnscopedNestedAndAsynchronousAccessWithoutFallback() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        for (var slot : DemoLeaseRegistry.Slot.values()) {
            assertThat(registry.finishReset(registry.beginReset(slot).orElseThrow(), true)).isTrue();
        }
        var a = registry.allocate().orElseThrow();
        var b = registry.allocate().orElseThrow();
        DataSource sourceA = mock(DataSource.class);
        DataSource sourceB = mock(DataSource.class);
        var router = new DemoRoutingDataSource(registry, sourceA, sourceB);

        assertThatThrownBy(router::getConnection).isInstanceOf(SQLException.class);
        assertThatThrownBy(() -> router.inLease(a, () -> {
            assertThatThrownBy(() -> router.inLease(b, () -> null))
                    .isInstanceOf(IllegalStateException.class);
            try (var executor = Executors.newSingleThreadExecutor()) {
                var result = executor.submit(() -> {
                    assertThatThrownBy(router::getConnection).isInstanceOf(SQLException.class);
                    return true;
                });
                assertThat(result.get()).isTrue();
            } catch (Exception failure) {
                throw new IllegalStateException(failure);
            }
            throw new IllegalStateException("scope failure");
        })).isInstanceOf(IllegalStateException.class).hasMessage("scope failure");
        assertThatThrownBy(router::getConnection).isInstanceOf(SQLException.class);
        assertThat(router.<String>inLease(b, () -> "next scope")).isEqualTo("next scope");

        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThatThrownBy(() -> router.inLease(a, () -> null))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("Demo scope must start before any transaction");
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
        assertThat(registry.revoke(a)).isTrue();
        assertThat(registry.beginReset(a.slot())).isPresent();
        verifyNoInteractions(sourceA, sourceB);
    }
}
