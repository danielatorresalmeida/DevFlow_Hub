package com.devflowhub.backend.demo;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.AsyncContext;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;

/** Explicit local API allowlist; not suitable for public hosting without further gates. */
final class DemoLocalHttpFilter extends OncePerRequestFilter {
    private static final long MAX_BODY_BYTES = 32 * 1024;
    private final DemoSessionAccess sessions;
    private final DefaultBearerTokenResolver bearer = new DefaultBearerTokenResolver();

    DemoLocalHttpFilter(DemoSessionAccess sessions) { this.sessions = sessions; }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        response.setHeader("Cache-Control", "no-store");
        String path = request.getServletPath();
        String method = request.getMethod();
        boolean allocate = "POST".equals(method) && "/api/demo/session".equals(path);
        boolean end = "POST".equals(method) && "/api/demo/session/end".equals(path);
        if (!allocate && !end && !allowed(method, path)) {
            reject(response, 403, "Operation is unavailable in the demo.");
            return;
        }
        if (!validateBody(request, response, allocate || end)) return;
        if (allocate) {
            chain.doFilter(synchronous(request), response);
            return;
        }
        String token;
        try {
            token = bearer.resolve(request);
        } catch (org.springframework.security.core.AuthenticationException failure) {
            reject(response, 401, "Authentication is required.");
            return;
        }
        if (token == null) {
            reject(response, 401, "Authentication is required.");
            return;
        }
        try {
            if (end) {
                sessions.endSession(token);
                response.setStatus(204);
                return;
            }
            sessions.inHttpSession(token, !"GET".equals(method), (jwt, visitor) -> {
                var security = SecurityContextHolder.createEmptyContext();
                security.setAuthentication(new JwtAuthenticationToken(jwt, List.of()));
                SecurityContextHolder.setContext(security);
                try {
                    chain.doFilter(synchronous(request), response);
                    return null;
                } catch (IOException failure) {
                    throw new UncheckedIOException(failure);
                } catch (ServletException failure) {
                    throw new DispatchFailure(failure);
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
        } catch (DemoExclusiveOwnership.OwnershipUnavailable | DemoRoutingDataSource.ResourceFailure failure) {
            if (!response.isCommitted()) reject(response, 503, "Demo database is temporarily unavailable.");
        } catch (DemoRoutingDataSource.LeaseBusy failure) {
            response.setHeader("Retry-After", "1");
            if (!response.isCommitted()) reject(response, 429, "Demo session is busy. Please try again.");
        } catch (DemoSessionAccess.BudgetExceeded failure) {
            if (!response.isCommitted()) reject(response, 429, "Demo session request limit reached.");
        } catch (JwtException | DemoRoutingDataSource.LeaseUnavailable failure) {
            if (!response.isCommitted()) reject(response, 401, "Authentication is required.");
        } catch (UncheckedIOException failure) {
            throw failure.getCause();
        } catch (DispatchFailure failure) {
            throw (ServletException) failure.getCause();
        }
    }

    // Local HTTP/1.1 validation only: reject unknown-length transfer encodings
    // and non-JSON bodies rather than buffering unbounded user content.
    private static boolean validateBody(HttpServletRequest request, HttpServletResponse response,
                                        boolean bodyless) throws IOException {
        if (request.getHeader("Transfer-Encoding") != null) {
            reject(response, 411, "A fixed request content length is required.");
            return false;
        }
        long length = request.getContentLengthLong();
        if (length > MAX_BODY_BYTES) {
            reject(response, 413, "Demo request body is too large.");
            return false;
        }
        if (length > 0) {
            if (bodyless || "GET".equals(request.getMethod()) || "DELETE".equals(request.getMethod())) {
                reject(response, 400, "A request body is not permitted.");
                return false;
            }
            try {
                var type = org.springframework.http.MediaType.parseMediaType(request.getContentType());
                if (org.springframework.http.MediaType.APPLICATION_JSON.includes(type)) return true;
            } catch (IllegalArgumentException ignored) {
                // Missing or malformed media type is rejected below.
            }
            reject(response, 415, "Only JSON request bodies are supported.");
            return false;
        }
        return true;
    }

    private static boolean allowed(String method, String path) {
        if ("GET".equals(method)) {
            return path.matches("/api/(dashboard|projects|tasks|collaborators|internal-programs)")
                    || path.matches("/api/(projects|tasks|collaborators|internal-programs|documents|attachments)/[0-9]+")
                    || path.matches("/api/projects/[0-9]+/(members|documents)")
                    || path.matches("/api/tasks/[0-9]+/(documents|timer|total-time)")
                    || path.matches("/api/documents/[0-9]+/attachments");
        }
        if ("POST".equals(method)) {
            return path.matches("/api/(projects|tasks|documents)")
                    || path.matches("/api/projects/[0-9]+/(members|ownership-transfer)")
                    || path.matches("/api/tasks/[0-9]+/(start-timer|pause-timer|resume-timer|complete)");
        }
        if ("PUT".equals(method) || "DELETE".equals(method)) {
            return path.matches("/api/(projects|tasks|documents)/[0-9]+")
                    || ("DELETE".equals(method) && path.matches("/api/projects/[0-9]+/members/[0-9]+"));
        }
        return "PATCH".equals(method) && (path.matches("/api/tasks/[0-9]+/status")
                || path.matches("/api/projects/[0-9]+/members/[0-9]+"));
    }

    private static HttpServletRequest synchronous(HttpServletRequest request) {
        return new HttpServletRequestWrapper(request) {
            @Override public boolean isAsyncSupported() { return false; }
            @Override public AsyncContext startAsync() { throw new IllegalStateException("Demo async dispatch is disabled"); }
            @Override public AsyncContext startAsync(ServletRequest req, ServletResponse res) {
                throw new IllegalStateException("Demo async dispatch is disabled");
            }
        };
    }

    private static void reject(HttpServletResponse response, int status, String message) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        response.getWriter().write("{\"message\":\"" + message + "\"}");
    }

    private static final class DispatchFailure extends RuntimeException {
        DispatchFailure(ServletException cause) { super(cause); }
    }
}
