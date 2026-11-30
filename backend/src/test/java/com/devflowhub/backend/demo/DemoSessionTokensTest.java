package com.devflowhub.backend.demo;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import javax.crypto.spec.SecretKeySpec;
import java.time.*;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

class DemoSessionTokensTest {
    private static final String ISSUER = "https://demo.example.test";
    private final MutableClock clock = new MutableClock();
    private final SecretKeySpec key = key();
    private final DemoSessionTokens tokens = new DemoSessionTokens(key, ISSUER, clock);
    private final DemoLeaseRegistry registry = new DemoLeaseRegistry(clock, Duration.ofMinutes(15), 1);

    @Test
    void roundTripsExactLeaseAndRejectsExpiryAtBoundary() {
        var slot = DemoLeaseRegistry.Slot.A;
        registry.finishReset(registry.beginReset(slot).orElseThrow(), true);
        var lease = registry.allocate().orElseThrow();
        var token = tokens.issue(lease, 12);
        assertThat(tokens.decode(token)).isEqualTo(new DemoSessionTokens.Identity(lease, 12));
        clock.now = lease.expiresAt();
        assertThatThrownBy(() -> tokens.decode(token)).isInstanceOf(JwtException.class);
    }

    @Test
    void rejectsWrongSecretIssuerAudienceAndTampering() {
        registry.finishReset(registry.beginReset(DemoLeaseRegistry.Slot.A).orElseThrow(), true);
        var lease = registry.allocate().orElseThrow();
        String valid = tokens.issue(lease, 1);
        assertThatThrownBy(() -> new DemoSessionTokens(key(), ISSUER, clock).decode(valid))
                .isInstanceOf(JwtException.class);
        assertThatThrownBy(() -> new DemoSessionTokens(key, "https://other.example.test", clock).decode(valid))
                .isInstanceOf(JwtException.class);
        String[] parts = valid.split("\\.");
        parts[2] = (parts[2].startsWith("A") ? "B" : "A") + parts[2].substring(1);
        assertThatThrownBy(() -> tokens.decode(String.join(".", parts))).isInstanceOf(JwtException.class);

        // A normal signed token with the same issuer still has no demo audience or lease.
        var normal = NimbusJwtEncoder.withSecretKey(key).algorithm(MacAlgorithm.HS256).build()
                .encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(),
                        JwtClaimsSet.builder().issuer(ISSUER).subject("1")
                                .issuedAt(clock.instant()).expiresAt(lease.expiresAt())
                                .id(UUID.randomUUID().toString()).build())).getTokenValue();
        assertThatThrownBy(() -> tokens.decode(normal)).isInstanceOf(JwtException.class);
    }

    private static SecretKeySpec key() {
        byte[] bytes = new byte[32];
        new java.security.SecureRandom().nextBytes(bytes);
        return new SecretKeySpec(bytes, "HmacSHA256");
    }

    private static final class MutableClock extends Clock {
        Instant now = Instant.parse("2026-11-30T12:00:00.123456Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(now, zone); }
        @Override public Instant instant() { return now; }
    }
}
