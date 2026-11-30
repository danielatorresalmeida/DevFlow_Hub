package com.devflowhub.backend.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Clock;
import java.util.HashMap;
import java.util.Map;

/** Bounded, process-local fixed-window limits. Proxy limits are still required for public hosting. */
public class SensitiveRequestLimitFilter extends OncePerRequestFilter {
    private final Clock clock;
    private final Map<String, Integer> counts = new HashMap<>();
    private long window = Long.MIN_VALUE;
    private static final int MAX_KEYS = 10000;

    public SensitiveRequestLimitFilter() {
        this(Clock.systemUTC());
    }

    SensitiveRequestLimitFilter(Clock clock) {
        this.clock = clock;
    }

    synchronized boolean allow(String key, int limit) {
        long minute = clock.millis() / 60000;
        if (minute != window) {
            counts.clear();
            window = minute;
        }
        if (!counts.containsKey(key) && counts.size() >= MAX_KEYS) return false;
        int count = counts.getOrDefault(key, 0);
        if (count >= limit) return false;
        counts.put(key, count + 1);
        return true;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        String path = request.getServletPath();
        String method = request.getMethod();
        String key = null;
        int limit = 0;
        if ("POST".equals(method) && "/api/auth/login".equals(path)) {
            // Do not trust caller-supplied forwarding headers.
            key = "login:" + request.getRemoteAddr();
            limit = 60;
        } else if (path.matches("/api/documents/[^/]+/attachments") && "POST".equals(method)
                || path.matches("/api/attachments/[^/]+(/content)?") && ("DELETE".equals(method) || "GET".equals(method))) {
            var auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth instanceof JwtAuthenticationToken jwt && jwt.isAuthenticated()) {
                boolean reading = "GET".equals(method);
                key = (reading ? "file-read:" : "file-write:") + jwt.getToken().getSubject();
                limit = reading ? 120 : 30;
            }
        }
        if (key != null && !allow(key, limit)) {
            response.setStatus(429);
            response.setHeader("Retry-After", Long.toString(60 - (clock.millis() / 1000 % 60)));
            response.setHeader("Cache-Control", "no-store");
            response.setContentType("application/json");
            response.getWriter().write("{\"message\":\"Too many requests. Try again shortly.\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
