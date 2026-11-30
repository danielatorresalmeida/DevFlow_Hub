package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;

import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.A;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.Slot.B;
import static com.devflowhub.backend.demo.DemoLeaseRegistry.State.QUARANTINED;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class DemoMaintenanceTest {
    @Test
    void boundsFailedResetAttemptsWithoutMakingSlotAvailable() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        var reset = mock(DemoSlotReset.class);
        when(reset.resetIfEligible(A)).thenThrow(new SQLException("synthetic reset failure"));
        when(reset.resetIfEligible(B)).thenReturn(false);
        var maintenance = new DemoMaintenance(registry, reset);
        for (int i = 0; i < 5; i++) maintenance.tick();
        verify(reset, times(3)).resetIfEligible(A);
        verify(reset, times(5)).resetIfEligible(B);
        assertThat(registry.state(A)).isEqualTo(QUARANTINED);
        assertThat(registry.allocate()).isEmpty();
    }

    @Test
    void refusesConfigurationWithoutExplicitOptIn() {
        var env = new MockEnvironment();
        assertThatThrownBy(() -> new DemoRuntimeConfiguration().demoTargets(env))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Unsafe demo-validation profile configuration");
    }
}
