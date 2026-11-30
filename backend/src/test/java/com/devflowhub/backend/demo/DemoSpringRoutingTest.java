package com.devflowhub.backend.demo;

import com.devflowhub.backend.domain.ProjectMembershipStatus;
import com.devflowhub.backend.entity.Task;
import com.devflowhub.backend.repository.TaskRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.SharedEntityManagerCreator;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.Objects;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Real PostgreSQL Spring/JPA proof; never activates the application's runtime configuration. */
@EnabledIfEnvironmentVariable(named = "DEVFLOW_TEST_PUBLIC_DEMO", matches = "true")
class DemoSpringRoutingTest {
    @Test
    void routesExistingTaskRepositoryAndJdbcWithOneScopedDataSource() throws Exception {
        var registry = new DemoLeaseRegistry(Clock.systemUTC(), Duration.ofMinutes(15), 2);
        for (var slot : DemoLeaseRegistry.Slot.values()) {
            assertThat(registry.finishReset(registry.beginReset(slot).orElseThrow(), true)).isTrue();
        }
        var a = registry.allocate().orElseThrow();
        var b = registry.allocate().orElseThrow();
        var router = new DemoRoutingDataSource(registry, source("a"), source("b"));
        assertThatThrownBy(router::getConnection).isInstanceOf(SQLException.class)
                .hasMessage("Demo routing context is required");
        assertThatThrownBy(() -> router.getConnection("postgres", "not-used"))
                .isInstanceOf(SQLException.class);

        var jdbc = new JdbcTemplate(router);
        var jdbcTx = new TransactionTemplate(new DataSourceTransactionManager(router));
        assertThat(router.<String>inLease(a, () -> jdbcTx.execute(status ->
                jdbc.queryForObject("SELECT current_database()", String.class))))
                .isEqualTo("devflow_public_demo_a");
        assertThat(router.<String>inLease(b, () -> jdbcTx.execute(status ->
                jdbc.queryForObject("SELECT current_database()", String.class))))
                .isEqualTo("devflow_public_demo_b");
        assertThatThrownBy(() -> router.inLease(a, () -> router.inLease(b, () -> null)))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(router::getConnection).isInstanceOf(SQLException.class);

        var factory = new LocalContainerEntityManagerFactoryBean();
        factory.setDataSource(router);
        factory.setPersistenceUnitName("demo-routing-proof");
        factory.setPackagesToScan(Task.class.getPackageName());
        factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
        // The fixture script has already applied the canonical schema to both databases.
        // No default connection may be used for metadata or schema work at boot.
        factory.setJpaPropertyMap(Map.of(
                "hibernate.dialect", "org.hibernate.dialect.PostgreSQLDialect",
                "hibernate.boot.allow_jdbc_metadata_access", "false",
                "hibernate.hbm2ddl.auto", "none",
                "hibernate.cache.use_second_level_cache", "false",
                "hibernate.cache.use_query_cache", "false"));
        factory.afterPropertiesSet();
        try {
            var emf = Objects.requireNonNull(factory.getObject());
            var manager = new JpaTransactionManager(emf);
            manager.setDataSource(router);
            manager.afterPropertiesSet();
            var jpaTx = new TransactionTemplate(manager);
            var shared = SharedEntityManagerCreator.createSharedEntityManager(emf);
            var tasks = new JpaRepositoryFactory(shared).getRepository(TaskRepository.class);

            String initialB = router.inLease(b, () -> jpaTx.execute(status -> {
                assertThat(jdbc.queryForObject("SELECT current_database()", String.class))
                        .isEqualTo("devflow_public_demo_b");
                return visibleTask(tasks, jdbc).getDescription();
            }));
            String initialA = router.inLease(a, () -> jpaTx.execute(status -> visibleTask(tasks, jdbc).getDescription()));
            router.inLease(a, () -> jpaTx.execute(status -> {
                assertThat(jdbc.queryForObject("SELECT current_database()", String.class))
                        .isEqualTo("devflow_public_demo_a");
                var task = visibleTask(tasks, jdbc);
                task.setDescription("spring-jpa-a-only");
                tasks.saveAndFlush(task);
                return null;
            }));
            assertThat(router.<String>inLease(a, () -> jpaTx.execute(status ->
                    visibleTask(tasks, jdbc).getDescription()))).isEqualTo("spring-jpa-a-only");
            assertThat(router.<String>inLease(b, () -> jpaTx.execute(status ->
                    visibleTask(tasks, jdbc).getDescription()))).isEqualTo(initialB);

            assertThatThrownBy(() -> router.inLease(b, () -> jpaTx.execute(status -> {
                var task = visibleTask(tasks, jdbc);
                task.setDescription("spring-jpa-must-rollback");
                tasks.saveAndFlush(task);
                throw new IllegalStateException("intentional rollback");
            }))).isInstanceOf(IllegalStateException.class).hasMessage("intentional rollback");
            assertThat(router.<String>inLease(b, () -> jpaTx.execute(status ->
                    visibleTask(tasks, jdbc).getDescription()))).isEqualTo(initialB);

            // Preserve the fixture for other independently ordered focused tests.
            router.inLease(a, () -> jpaTx.execute(status -> {
                var task = visibleTask(tasks, jdbc);
                task.setDescription(initialA);
                tasks.saveAndFlush(task);
                return null;
            }));
            assertThatThrownBy(router::getConnection).isInstanceOf(SQLException.class);
            assertThat(registry.revoke(a)).isTrue();
            assertThatThrownBy(() -> router.inLease(a, () -> jpaTx.execute(status -> tasks.count())))
                    .isInstanceOf(IllegalStateException.class).hasMessage("Demo lease unavailable");
            assertThat(registry.beginReset(a.slot())).isPresent();
        } finally {
            factory.destroy();
        }
    }

    private static Task visibleTask(TaskRepository tasks, JdbcTemplate jdbc) {
        Long visitor = jdbc.queryForObject(
                "SELECT id FROM collaborators WHERE email = ?", Long.class, "visitor@workspace.example");
        var visible = tasks.findAccessibleByCollaboratorIdAndStatus(visitor, ProjectMembershipStatus.ACTIVE);
        assertThat(visible).hasSize(16);
        assertThat(visible).noneMatch(task -> "Restricted platform review".equals(task.getTitle()));
        return visible.stream().filter(task -> "Review release checklist".equals(task.getTitle()))
                .findFirst().orElseThrow();
    }

    private static DataSource source(String suffix) {
        String password = System.getenv("DEVFLOW_TEST_SLOT_" + suffix.toUpperCase(java.util.Locale.ROOT) + "_PASSWORD");
        if (password == null || password.isBlank()) throw new IllegalStateException("Missing disposable slot credentials");
        return new DriverManagerDataSource(
                "jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_" + suffix,
                "devflow_public_app_" + suffix, password);
    }
}
