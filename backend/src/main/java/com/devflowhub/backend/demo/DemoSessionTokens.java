package com.devflowhub.backend.demo;

import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;

import javax.crypto.SecretKey;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Internal demo token codec. Construct with a separate demo-only secret and issuer.
 * A decoded token is not an access permit: the registry must still acquire its lease.
 * Deliberately not registered as a normal application encoder/decoder.
 */
final class DemoSessionTokens {
    private static final String AUDIENCE = "devflow-public-demo";
    private final Clock clock;
    private final String issuer;
    private final NimbusJwtEncoder encoder;
    private final NimbusJwtDecoder decoder;

    record Identity(DemoLeaseRegistry.Lease lease, long collaboratorId) {}
    record Verified(Jwt jwt, Identity identity) {}

    DemoSessionTokens(SecretKey secret, String issuer, Clock clock) {
        this.clock = Objects.requireNonNull(clock);
        if (issuer == null || issuer.isBlank()) throw new IllegalArgumentException("Demo issuer required");
        this.issuer = issuer;
        Objects.requireNonNull(secret);
        if (secret.getEncoded() == null || secret.getEncoded().length < 32) {
            throw new IllegalArgumentException("Demo JWT secret must contain at least 32 bytes");
        }
        encoder = NimbusJwtEncoder.withSecretKey(secret).algorithm(MacAlgorithm.HS256).build();
        decoder = NimbusJwtDecoder.withSecretKey(secret).macAlgorithm(MacAlgorithm.HS256).build();
        var timestamps = new JwtTimestampValidator(Duration.ZERO);
        timestamps.setClock(clock);
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                timestamps, new JwtIssuerValidator(issuer)));
    }

    String issue(DemoLeaseRegistry.Lease lease, long collaboratorId) {
        Objects.requireNonNull(lease);
        Instant now = clock.instant();
        if (collaboratorId <= 0 || !now.isBefore(lease.expiresAt())) {
            throw new IllegalArgumentException("Invalid demo token identity");
        }
        var claims = JwtClaimsSet.builder()
                .issuer(issuer)
                .audience(List.of(AUDIENCE))
                .subject(Long.toString(collaboratorId))
                .issuedAt(now)
                .expiresAt(lease.expiresAt())
                .id(lease.id().toString())
                .claim("demo_slot", lease.slot().name())
                .claim("demo_generation", lease.generation().toString())
                .build();
        return encoder.encode(JwtEncoderParameters.from(
                JwsHeader.with(MacAlgorithm.HS256).type("JWT").build(), claims)).getTokenValue();
    }

    Identity decode(String token) {
        return verify(token).identity();
    }

    Verified verify(String token) {
        if (token == null || token.isBlank()) throw new JwtException("Demo token required");
        Jwt jwt = decoder.decode(token);
        try {
            Instant now = clock.instant();
            if (!List.of(AUDIENCE).equals(jwt.getAudience()) || jwt.getIssuedAt() == null
                    || jwt.getIssuedAt().isAfter(now) || jwt.getExpiresAt() == null
                    || !now.isBefore(jwt.getExpiresAt())
                    || !jwt.getIssuedAt().isBefore(jwt.getExpiresAt())) {
                throw new IllegalArgumentException("Invalid demo token claims");
            }
            long subject = Long.parseLong(jwt.getSubject());
            if (subject <= 0) throw new IllegalArgumentException("Invalid subject");
            var lease = new DemoLeaseRegistry.Lease(
                    DemoLeaseRegistry.Slot.valueOf(jwt.getClaimAsString("demo_slot")),
                    UUID.fromString(jwt.getId()),
                    UUID.fromString(jwt.getClaimAsString("demo_generation")),
                    jwt.getExpiresAt());
            return new Verified(jwt, new Identity(lease, subject));
        } catch (RuntimeException invalidClaims) {
            throw new JwtException("Invalid demo token claims", invalidClaims);
        }
    }
}
