package com.devflowhub.backend.demo;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.scheduling.annotation.EnableScheduling;

import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.Properties;
import java.util.UUID;

/**
 * Opt-in, loopback-only validation profile. HTTP stays closed.
 * These unpooled data sources are intentionally restricted to the two
 * pre-provisioned disposable databases; normal Boot configuration is unchanged.
 */
@Configuration(proxyBeanMethods = false)
@Profile({"demo-validation", "demo-hosted"})
@EnableScheduling
class DemoRuntimeConfiguration {
    record Targets(DriverManagerDataSource appA, DriverManagerDataSource appB,
                   DemoSlotReset.Target resetA, DemoSlotReset.Target resetB) {}

    @Bean
    Targets demoTargets(Environment env) {
        boolean hosted = env.matchesProfiles("demo-hosted");
        if (hosted && (env.matchesProfiles("demo-validation")
                || !env.getProperty("app.demo.hosted.enabled", Boolean.class, false))) {
            throw new IllegalStateException("Hosted demo requires explicit isolated deployment opt-in");
        }
        if (!env.getProperty("app.demo.enabled", Boolean.class, false)
                || !(hosted ? "0.0.0.0" : "127.0.0.1").equals(env.getProperty("server.address"))
                || !"false".equals(env.getProperty("storage.object.cleanup.enabled"))
                || !"disabled".equals(env.getProperty("storage.object.file-mode"))
                || !"false".equals(env.getProperty("app.bootstrap-admin.enabled"))
                || !"false".equals(env.getProperty("spring.jpa.open-in-view"))
                || !"none".equals(env.getProperty("spring.jpa.hibernate.ddl-auto"))
                || !"never".equals(env.getProperty("spring.sql.init.mode"))) {
            throw new IllegalStateException("Unsafe demo-validation profile configuration");
        }
        var appA = source(env, "a", "app");
        var appB = source(env, "b", "app");
        var targets = new Targets(appA, appB,
                new DemoSlotReset.Target(source(env, "a", "reset"), marker(env, "a")),
                new DemoSlotReset.Target(source(env, "b", "reset"), marker(env, "b")));
        if (hosted) {
            DemoHostedGuard.verify(targets.resetA(), DemoLeaseRegistry.Slot.A);
            DemoHostedGuard.verify(targets.resetB(), DemoLeaseRegistry.Slot.B);
        }
        return targets;
    }

    @Bean
    DemoLeaseRegistry demoLeaseRegistry(Environment env) {
        return new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 6,
                env.getProperty("app.demo.http.max-requests", Integer.class, 600),
                env.getProperty("app.demo.http.max-writes", Integer.class, 120));
    }

    @Bean(destroyMethod = "close")
    DemoExclusiveOwnership demoExclusiveOwnership(Targets targets) throws java.sql.SQLException {
        return new DemoExclusiveOwnership(targets.appA(), targets.appB());
    }

    @Bean
    DemoRoutingDataSource dataSource(DemoLeaseRegistry registry, Targets targets,
                                     DemoExclusiveOwnership ownership) throws java.sql.SQLException {
        try (var a = targets.appA().getConnection(); var b = targets.appB().getConnection()) {
            DemoSlotTransactions.verifyIdentity(a, DemoLeaseRegistry.Slot.A);
            DemoSlotTransactions.verifyIdentity(b, DemoLeaseRegistry.Slot.B);
        }
        return new DemoRoutingDataSource(registry, targets.appA(), targets.appB(), ownership::assertHeld);
    }

    @Bean
    DemoSlotReset demoSlotReset(DemoLeaseRegistry registry, Targets targets) throws IOException {
        return new DemoSlotReset(registry, targets.resetA(), targets.resetB());
    }

    @Bean
    DemoMaintenance demoMaintenance(DemoLeaseRegistry registry, DemoSlotReset reset,
                                    DemoExclusiveOwnership ownership) {
        return new DemoMaintenance(registry, reset, ownership::assertHeld);
    }

    @Bean
    DemoSessionTokens demoSessionTokens(Environment env) {
        byte[] key = Base64.getDecoder().decode(required(env, "app.demo.jwt.secret"));
        byte[] normal = Base64.getDecoder().decode(required(env, "security.jwt.secret"));
        String issuer = required(env, "app.demo.jwt.issuer");
        if (Arrays.equals(key, normal) || issuer.equals(required(env, "security.jwt.issuer"))) {
            throw new IllegalStateException("Demo JWT identity must differ from ordinary JWT identity");
        }
        return new DemoSessionTokens(new SecretKeySpec(key, "HmacSHA256"), issuer, Clock.systemUTC());
    }

    @Bean
    DemoSessionAccess demoSessionAccess(DemoLeaseRegistry registry, DemoRoutingDataSource router,
                                        DemoSessionTokens tokens) {
        return new DemoSessionAccess(registry, router, tokens, Clock.systemUTC());
    }

    private static DriverManagerDataSource source(Environment env, String suffix, String type) {
        String prefix = "app.demo.slot-" + suffix;
        String url = required(env, prefix + ".url");
        String allowed = env.matchesProfiles("demo-hosted")
                ? "jdbc:postgresql://db:5432/devflow_public_demo_" + suffix
                : "jdbc:postgresql://127\\.0\\.0\\.1:[0-9]{1,5}/devflow_public_demo_" + suffix;
        if (!url.matches(allowed)) {
            throw new IllegalStateException("Demo URL must target the allowlisted slot");
        }
        var source = new DriverManagerDataSource(url, "devflow_public_" + type + "_" + suffix,
                required(env, prefix + "." + type + "-password"));
        var properties = new Properties();
        properties.setProperty("connectTimeout", "5");
        properties.setProperty("socketTimeout", "40");
        source.setConnectionProperties(properties);
        return source;
    }

    private static UUID marker(Environment env, String suffix) {
        return UUID.fromString(required(env, "app.demo.slot-" + suffix + ".marker"));
    }

    private static String required(Environment env, String name) {
        String value = env.getProperty(name);
        if (value == null || value.isBlank()) throw new IllegalStateException("Missing demo configuration: " + name);
        return value;
    }
}
