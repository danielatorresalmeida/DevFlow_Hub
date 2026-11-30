package com.devflowhub.backend.demo;

import com.devflowhub.backend.dto.LoginResponse;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import java.time.Clock;
import java.util.Map;

/** Local-only allocation endpoint; disabled unless the explicit HTTP test switch is set. */
@RestController
@Profile({"demo-validation", "demo-hosted"})
@ConditionalOnProperty(name = "app.demo.http.enabled", havingValue = "true")
class DemoLocalSessionController {
    private final DemoSessionAccess sessions;
    private long window = Long.MIN_VALUE;
    private int attempts;

    DemoLocalSessionController(DemoSessionAccess sessions) { this.sessions = sessions; }

    @PostMapping("/api/demo/session")
    ResponseEntity<?> allocate(@RequestHeader(value = "X-DevFlow-Demo", required = false) String confirmation) {
        // Non-simple browser header prevents unsolicited cross-origin form submissions.
        if (!"1".equals(confirmation)) return ResponseEntity.status(403).cacheControl(CacheControl.noStore())
                .body(Map.of("message", "Demo request confirmation is required."));
        if (!allow()) return unavailable();
        try {
            return sessions.allocate().<ResponseEntity<?>>map(session ->
                    ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(session))
                    .orElseGet(this::unavailable);
        } catch (DemoExclusiveOwnership.OwnershipUnavailable | DemoRoutingDataSource.ResourceFailure failure) {
            return ResponseEntity.status(503).cacheControl(CacheControl.noStore())
                    .body(Map.of("message", "Demo database is temporarily unavailable."));
        }
    }

    private synchronized boolean allow() {
        long current = Clock.systemUTC().millis() / 60000;
        if (window != current) { window = current; attempts = 0; }
        return ++attempts <= 12;
    }

    private ResponseEntity<?> unavailable() {
        return ResponseEntity.status(429).cacheControl(CacheControl.noStore())
                .header("Retry-After", "30")
                .body(Map.of("message", "Demo capacity is currently unavailable."));
    }
}
