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

@Component
@EnableScheduling
@ConditionalOnProperty(name = "storage.object.cleanup.enabled", havingValue = "true", matchIfMissing = true)
public class AttachmentCleanupWorker {
    private static final Logger LOG = LoggerFactory.getLogger(AttachmentCleanupWorker.class);
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final ObjectStorage storage;

    public AttachmentCleanupWorker(JdbcTemplate jdbc, PlatformTransactionManager manager, ObjectStorage storage) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
        this.storage = storage;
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
