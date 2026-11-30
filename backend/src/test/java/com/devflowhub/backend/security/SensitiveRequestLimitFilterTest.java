package com.devflowhub.backend.security;

import org.junit.jupiter.api.Test;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import static org.assertj.core.api.Assertions.assertThat;

class SensitiveRequestLimitFilterTest {
    @Test
    void separatesKeysAndBlocksAtLimit() {
        var filter = new SensitiveRequestLimitFilter(Clock.fixed(Instant.EPOCH, ZoneOffset.UTC));
        assertThat(filter.allow("first", 2)).isTrue();
        assertThat(filter.allow("first", 2)).isTrue();
        assertThat(filter.allow("first", 2)).isFalse();
        assertThat(filter.allow("second", 2)).isTrue();
    }
}
