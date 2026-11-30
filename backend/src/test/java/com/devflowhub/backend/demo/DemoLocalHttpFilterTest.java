package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import jakarta.servlet.FilterChain;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class DemoLocalHttpFilterTest {
    private final DemoSessionAccess sessions = mock(DemoSessionAccess.class);
    private final DemoLocalHttpFilter filter = new DemoLocalHttpFilter(sessions);
    private final FilterChain chain = mock(FilterChain.class);

    @Test
    void rejectsUnknownLengthTransferEncodingBeforeAuthentication() throws Exception {
        var request = request("POST", "/api/tasks");
        request.addHeader("Transfer-Encoding", "chunked");
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, chain);
        assertThat(response.getStatus()).isEqualTo(411);
        verifyNoInteractions(sessions, chain);
    }

    @Test
    void rejectsLargeOrNonJsonBodiesBeforeAuthentication() throws Exception {
        var large = request("POST", "/api/tasks");
        large.setContent(new byte[32769]);
        large.setContentType("application/json");
        var response = new MockHttpServletResponse();
        filter.doFilter(large, response, chain);
        assertThat(response.getStatus()).isEqualTo(413);

        var text = request("PUT", "/api/tasks/1");
        text.setContent(new byte[]{1});
        text.setContentType("text/plain");
        response = new MockHttpServletResponse();
        filter.doFilter(text, response, chain);
        assertThat(response.getStatus()).isEqualTo(415);
        verifyNoInteractions(sessions, chain);
    }

    @Test
    void mapsBudgetExhaustionTo429AndAllowsExplicitExit() throws Exception {
        doThrow(new DemoSessionAccess.BudgetExceeded()).when(sessions)
                .inHttpSession(eq("demo-token"), eq(true), any());
        var write = request("PATCH", "/api/tasks/1/status");
        write.addHeader("Authorization", "Bearer demo-token");
        var response = new MockHttpServletResponse();
        filter.doFilter(write, response, chain);
        assertThat(response.getStatus()).isEqualTo(429);

        var end = request("POST", "/api/demo/session/end");
        end.addHeader("Authorization", "Bearer demo-token");
        response = new MockHttpServletResponse();
        filter.doFilter(end, response, chain);
        assertThat(response.getStatus()).isEqualTo(204);
        verify(sessions).endSession("demo-token");
        verifyNoInteractions(chain);
    }

    @Test
    void validSaturatedSessionReturnsRetryable429Not401() throws Exception {
        doThrow(new DemoRoutingDataSource.LeaseBusy()).when(sessions)
                .inHttpSession(eq("demo-token"), eq(false), any());
        var request = request("GET", "/api/tasks");
        request.addHeader("Authorization", "Bearer demo-token");
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, chain);
        assertThat(response.getStatus()).isEqualTo(429);
        assertThat(response.getHeader("Retry-After")).isEqualTo("1");
        verifyNoInteractions(chain);
    }

    @Test
    void lostOwnershipReturns503InsteadOfAuthenticationFailure() throws Exception {
        doThrow(new DemoExclusiveOwnership.OwnershipUnavailable()).when(sessions)
                .inHttpSession(eq("demo-token"), eq(false), any());
        var request = request("GET", "/api/tasks");
        request.addHeader("Authorization", "Bearer demo-token");
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, chain);
        assertThat(response.getStatus()).isEqualTo(503);
        verifyNoInteractions(chain);
    }

    private static MockHttpServletRequest request(String method, String path) {
        var request = new MockHttpServletRequest(method, path);
        request.setServletPath(path);
        return request;
    }
}
