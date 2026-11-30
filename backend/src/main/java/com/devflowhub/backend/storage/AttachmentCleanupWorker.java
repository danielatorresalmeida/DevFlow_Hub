package com.devflowhub.backend.storage;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import jakarta.annotation.PostConstruct;
import com.devflowhub.backend.config.ObjectStorageProperties;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Instant;
import java.time.Duration;
import java.io.IOException;

@Component
@EnableScheduling
@ConditionalOnProperty(name = "storage.object.cleanup.enabled", havingValue = "true", matchIfMissing = true)
public class AttachmentCleanupWorker {
    private static final Logger LOG = LoggerFactory.getLogger(AttachmentCleanupWorker.class);
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final ObjectStorage storage;
    private final Path root;

    public AttachmentCleanupWorker(JdbcTemplate jdbc, PlatformTransactionManager manager, ObjectStorage storage, ObjectStorageProperties properties) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
        this.storage = storage;
        this.root = properties.local().rootDirectory().toAbsolutePath().normalize();
    }

    @PostConstruct
    void verifySchema() {
        // Fail closed on outdated PostgreSQL schemas: run database/devflow_hub.sql first.
        Integer count = jdbc.queryForObject("""
                SELECT count(*) FROM pg_trigger
                WHERE tgrelid = 'attachments'::regclass
                AND tgname IN ('trg_attachment_cleanup', 'trg_attachment_quota')
                AND tgenabled IN ('O', 'A')
                """, Integer.class);
        if (count == null || count != 2) throw new IllegalStateException("Apply the current database/devflow_hub.sql before starting DevFlow Hub.");
        jdbc.queryForObject("SELECT count(*) FROM attachment_cleanup_queue", Long.class);
    }

    @Scheduled(fixedDelayString = "${storage.object.cleanup.interval-ms:5000}")
    public void processQueue() {
        try {
            for (int i = 0; i < 20; i++) {
                if (!Boolean.TRUE.equals(transactions.execute(status -> cleanOne()))) break;
            }
        } catch (RuntimeException failure) {
            LOG.warn("Attachment cleanup queue processing failed", failure);
        }
    }

    @Scheduled(fixedDelayString = "${storage.object.reconcile.interval-ms:3600000}", initialDelayString = "${storage.object.reconcile.initial-delay-ms:60000}")
    public void reconcileOrphans() {
        // Only generated keys in the dedicated local root, never legacy files or symlinks.
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(root)) return;
        Instant cutoff = Instant.now().minus(Duration.ofHours(24));
        try (var files = Files.list(root)) {
            var candidates = files.filter(path -> path.getFileName().toString().matches(
                            "upload-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))
                    .filter(path -> oldRegularFile(path, cutoff)).toList();
            for (Path path : candidates) {
                if (transactions.execute(status -> {
                    // Same lock as quota reservation; a live upload cannot be mistaken for an orphan.
                    jdbc.query("SELECT pg_advisory_xact_lock(483917602)", rs -> {});
                    if (!oldRegularFile(path, cutoff)) return false;
                    String key = path.getFileName().toString();
                    try {
                        return jdbc.update("""
                            INSERT INTO attachment_cleanup_queue (storage_key, size_bytes)
                            SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM attachments WHERE storage_key = ?)
                            ON CONFLICT (storage_key) DO NOTHING
                            """, key, Files.size(path), key) > 0;
                    } catch (IOException failure) {
                        LOG.warn("Could not inspect orphan candidate", failure);
                        return false;
                    }
                }) == Boolean.TRUE) {
                    LOG.info("Queued unreferenced managed attachment for cleanup");
                }
            }
        } catch (IOException | RuntimeException failure) {
            LOG.warn("Attachment orphan reconciliation failed", failure);
        }
    }

    private boolean oldRegularFile(Path path, Instant cutoff) {
        try {
            return Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) &&
                    Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS).toInstant().isBefore(cutoff);
        } catch (IOException failure) {
            return false;
        }
    }

    private boolean cleanOne() {
        var keys = jdbc.queryForList("""
                SELECT storage_key FROM attachment_cleanup_queue
                WHERE next_attempt_at <= CURRENT_TIMESTAMP
                ORDER BY queued_at, storage_key LIMIT 1 FOR UPDATE SKIP LOCKED
                """, String.class);
        if (keys.isEmpty()) return false;
        String key = keys.getFirst();
        if (!key.matches("upload-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")) {
            LOG.warn("Unexpected key in attachment cleanup queue; manual review required");
            postpone(key);
            return true;
        }
        if (Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM attachments WHERE storage_key = ?)", Boolean.class, key))) {
            LOG.warn("Cleanup queue contains a referenced attachment; manual review required");
            postpone(key);
            return true;
        }
        try {
            // Idempotent: if the previous attempt deleted the file before a DB rollback, retry safely.
            storage.delete(key);
            jdbc.update("DELETE FROM attachment_cleanup_queue WHERE storage_key = ?", key);
        } catch (ObjectStorageException failure) {
            LOG.warn("Attachment file cleanup failed; will retry", failure);
            postpone(key);
        }
        return true;
    }

    private void postpone(String key) {
        jdbc.update("UPDATE attachment_cleanup_queue SET next_attempt_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes' WHERE storage_key = ?", key);
    }
}
