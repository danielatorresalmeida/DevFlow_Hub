package com.devflowhub.backend.security;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import jakarta.servlet.FilterChain;
import static org.mockito.Mockito.*;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import static org.assertj.core.api.Assertions.assertThat;

class SensitiveRequestLimitFilterTest {
    @Test
    void returns429BeforeLoginHandlerAndIgnoresSpoofedForwardingHeaders() throws Exception {
        var filter = new SensitiveRequestLimitFilter(Clock.fixed(Instant.EPOCH, ZoneOffset.UTC));
        FilterChain chain = mock(FilterChain.class);
        for (int i = 0; i < 61; i++) {
            var request = new MockHttpServletRequest("POST", "/api/auth/login");
            request.setServletPath("/api/auth/login");
            request.setRemoteAddr("127.0.0.1");
            request.addHeader("X-Forwarded-For", "192.0.2." + i);
            var response = new MockHttpServletResponse();
            filter.doFilter(request, response, chain);
            assertThat(response.getStatus()).isEqualTo(i < 60 ? 200 : 429);
            if (i == 60) assertThat(response.getHeader("Retry-After")).isEqualTo("60");
        }
        verify(chain, times(60)).doFilter(any(), any());
    }

    @Test
    void separatesKeysAndBlocksAtLimit() {
        var filter = new SensitiveRequestLimitFilter(Clock.fixed(Instant.EPOCH, ZoneOffset.UTC));
        assertThat(filter.allow("first", 2)).isTrue();
        assertThat(filter.allow("first", 2)).isTrue();
        assertThat(filter.allow("first", 2)).isFalse();
        assertThat(filter.allow("second", 2)).isTrue();
    }
}
