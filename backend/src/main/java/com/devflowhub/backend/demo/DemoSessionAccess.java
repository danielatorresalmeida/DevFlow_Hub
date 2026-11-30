package com.devflowhub.backend.demo;

import com.devflowhub.backend.domain.SystemRole;
import com.devflowhub.backend.dto.AuthenticatedCollaboratorResponse;
import com.devflowhub.backend.dto.LoginResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtException;

import java.time.Clock;
import java.time.Duration;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;
import java.util.function.BiFunction;
import org.springframework.security.oauth2.jwt.Jwt;

/**
 * Internal authentication boundary for the synchronous demo prototype.
 * Not a Spring bean or public controller. Allocation and reset orchestration,
 * rate limits and the HTTP security chain must be wired separately.
 */
final class DemoSessionAccess {
    static final class BudgetExceeded extends RuntimeException {
        BudgetExceeded() { super("Demo session request limit reached"); }
    }

    private final DemoLeaseRegistry registry;
    private final DemoRoutingDataSource router;
    private final DemoSessionTokens tokens;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    DemoSessionAccess(DemoLeaseRegistry registry, DemoRoutingDataSource router,
                      DemoSessionTokens tokens, Clock clock) {
        this.registry = Objects.requireNonNull(registry);
        this.router = Objects.requireNonNull(router);
        this.tokens = Objects.requireNonNull(tokens);
        this.clock = Objects.requireNonNull(clock);
        this.jdbc = new JdbcTemplate(router);
    }

    Optional<LoginResponse> allocate() {
        var allocation = registry.allocate();
        if (allocation.isEmpty()) return Optional.empty();
        var lease = allocation.orElseThrow();
        try {
            return Optional.of(router.inLease(lease, () -> {
                var visitor = visitor();
                String token = tokens.issue(lease, visitor.id());
                long seconds = Duration.between(clock.instant(), lease.expiresAt()).toSeconds();
                if (seconds <= 0) throw new JwtException("Demo session expired");
                return new LoginResponse(token, "Bearer", seconds, visitor);
            }));
        } catch (RuntimeException | Error failure) {
            registry.revoke(lease);
            throw failure;
        }
    }

    <T> T inSession(String token, Function<AuthenticatedCollaboratorResponse, T> work) {
        Objects.requireNonNull(work);
        return inAuthenticatedSession(token, (jwt, visitor) -> work.apply(visitor));
    }

    <T> T inAuthenticatedSession(String token, BiFunction<Jwt, AuthenticatedCollaboratorResponse, T> work) {
        Objects.requireNonNull(work);
        return inVerifiedSession(tokens.verify(token), work);
    }

    <T> T inHttpSession(String token, boolean write, BiFunction<Jwt, AuthenticatedCollaboratorResponse, T> work) {
        Objects.requireNonNull(work);
        var verified = tokens.verify(token);
        switch (registry.charge(verified.identity().lease(), write)) {
            case UNAVAILABLE -> throw new DemoRoutingDataSource.LeaseUnavailable();
            case LIMIT_REACHED -> throw new BudgetExceeded();
            case ACCEPTED -> { return inVerifiedSession(verified, work); }
        }
        throw new IllegalStateException("Unknown demo request budget state");
    }

    void endSession(String token) {
        var verified = tokens.verify(token);
        inVerifiedSession(verified, (jwt, visitor) -> {
            if (!registry.revoke(verified.identity().lease())) throw new DemoRoutingDataSource.LeaseUnavailable();
            return null;
        });
    }

    private <T> T inVerifiedSession(DemoSessionTokens.Verified verified,
                                    BiFunction<Jwt, AuthenticatedCollaboratorResponse, T> work) {
        var identity = verified.identity();
        return router.inLease(identity.lease(), () -> {
            var visitor = visitor();
            if (visitor.id().longValue() != identity.collaboratorId()) {
                throw new JwtException("Invalid demo visitor");
            }
            return work.apply(verified.jwt(), visitor);
        });
    }

    private AuthenticatedCollaboratorResponse visitor() {
        var rows = jdbc.query("""
                SELECT id, name, email, role FROM collaborators
                WHERE email = ? AND active = TRUE AND system_role = 'USER'
                """, (rs, row) -> new AuthenticatedCollaboratorResponse(
                rs.getLong("id"), rs.getString("name"), rs.getString("email"),
                rs.getString("role"), SystemRole.USER, true),
                "visitor@workspace.example");
        if (rows.size() != 1) throw new JwtException("Demo visitor unavailable");
        return rows.getFirst();
    }
}
