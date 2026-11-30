package com.devflowhub.backend.service;

import com.devflowhub.backend.entity.Attachment;
import com.devflowhub.backend.exception.InvalidOperationException;
import com.devflowhub.backend.exception.ResourceNotFoundException;
import com.devflowhub.backend.repository.AttachmentRepository;
import com.devflowhub.backend.storage.ObjectStorage;
import com.devflowhub.backend.storage.AttachmentScanPolicy;
import com.devflowhub.backend.storage.ObjectStorageException;
import com.devflowhub.backend.storage.ObjectStorageNotFoundException;
import com.devflowhub.backend.storage.ObjectStorageObject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.charset.CharacterCodingException;
import java.util.Locale;
import java.util.UUID;

@Service
public class AttachmentFileService {
    private static final Logger LOG = LoggerFactory.getLogger(AttachmentFileService.class);
    public static final int MAX_BYTES = 10 * 1024 * 1024;
    private final AttachmentService attachments;
    private final DocumentService documents;
    private final AttachmentRepository repository;
    private final ObjectStorage storage;
    private final AttachmentScanPolicy scanPolicy;

    public AttachmentFileService(AttachmentService attachments, DocumentService documents,
                                 AttachmentRepository repository, ObjectStorage storage, AttachmentScanPolicy scanPolicy) {
        this.attachments = attachments;
        this.documents = documents;
        this.repository = repository;
        this.storage = storage;
        this.scanPolicy = scanPolicy;
    }

    @Transactional
    public Attachment upload(Long documentId, MultipartFile file) {
        documents.getRequiredForManagement(documentId);
        scanPolicy.requireEnabled();
        if (file == null || file.isEmpty() || file.getSize() > MAX_BYTES) {
            throw new InvalidOperationException("Choose a non-empty file of at most 10 MB.");
        }
        String filename = safeFilename(file.getOriginalFilename());
        byte[] bytes;
        try (var stream = file.getInputStream()) {
            bytes = stream.readNBytes(MAX_BYTES + 1);
        } catch (IOException exception) {
            throw new InvalidOperationException("The file could not be read.");
        }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) {
            throw new InvalidOperationException("Choose a non-empty file of at most 10 MB.");
        }
        String contentType = detectType(filename, bytes);
        scanPolicy.verify(bytes);
        String key = "upload-" + UUID.randomUUID();
        // Register rollback compensation before writing; keys are generated only on the server.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    try { storage.delete(key); }
                    catch (RuntimeException exception) { LOG.warn("Could not clean up rolled-back attachment", exception); }
                }
            }
        });
        Attachment attachment = new Attachment();
        attachment.setDocumentId(documentId);
        attachment.setOriginalFilename(filename);
        attachment.setStorageKey(key);
        attachment.setContentType(contentType);
        attachment.setSizeBytes((long) bytes.length);
        // Reserve metadata and quota before writing the file; the DB trigger holds the advisory lock.
        Attachment saved = repository.saveAndFlush(attachment);
        try {
            storage.put(key, new ByteArrayInputStream(bytes));
        } catch (ObjectStorageException exception) {
            throw new InvalidOperationException("The file could not be stored.");
        }
        return saved;
    }

    @Transactional
    public void delete(Long id) {
        Attachment attachment = attachments.getRequired(id);
        documents.getRequiredForManagement(attachment.getDocumentId());
        // PostgreSQL queues the storage object in the same transaction, including cascades.
        repository.delete(attachment);
    }

    public record Download(String filename, byte[] bytes) {}

    @Transactional(readOnly = true)
    public Download download(Long id) {
        Attachment attachment = attachments.getRequired(id);
        scanPolicy.requireEnabled();
        if (attachment.getSizeBytes() == null || attachment.getSizeBytes() > MAX_BYTES) {
            throw new ResourceNotFoundException("Attachment content not available.");
        }
        try (ObjectStorageObject object = storage.get(attachment.getStorageKey())) {
            byte[] bytes = object.content().readNBytes(MAX_BYTES + 1);
            if (bytes.length > MAX_BYTES || bytes.length != attachment.getSizeBytes()) {
                throw new ResourceNotFoundException("Attachment content not available.");
            }
            scanPolicy.verify(bytes);
            return new Download(safeFilename(attachment.getOriginalFilename()), bytes);
        } catch (ObjectStorageNotFoundException exception) {
            throw new ResourceNotFoundException("Attachment content not available.");
        } catch (IOException | ObjectStorageException exception) {
            throw new InvalidOperationException("The attachment could not be read.");
        }
    }

    static String safeFilename(String filename) {
        if (filename == null || filename.isBlank() || filename.length() > 255 ||
                filename.contains("/") || filename.contains("\\") ||
                filename.codePoints().anyMatch(c -> Character.isISOControl(c) || Character.getType(c) == Character.FORMAT) ||
                filename.equals(".") || filename.equals("..")) {
            throw new InvalidOperationException("Invalid attachment filename.");
        }
        return filename.trim();
    }

    // Extension and basic file signatures are a format screen, not malware detection.
    static String detectType(String filename, byte[] bytes) {
        String lower = filename.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".pdf") && starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
        if (lower.endsWith(".png") && starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
        if ((lower.endsWith(".jpg") || lower.endsWith(".jpeg")) && starts(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg";
        if (lower.endsWith(".docx") && starts(bytes, 0x50, 0x4b, 0x03, 0x04)) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (lower.endsWith(".txt")) {
            try {
                String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
                if (text.codePoints().noneMatch(c -> Character.isISOControl(c) && c != '\n' && c != '\r' && c != '\t')) return "text/plain";
            } catch (CharacterCodingException ignored) {
                // Invalid UTF-8 is not accepted as plain text.
            }
        }
        throw new InvalidOperationException("Unsupported file or file signature. Use PDF, PNG, JPEG, DOCX or UTF-8 TXT.");
    }

    private static boolean starts(byte[] bytes, int... signature) {
        if (bytes.length < signature.length) return false;
        for (int i = 0; i < signature.length; i++) {
            if (Byte.toUnsignedInt(bytes[i]) != signature[i]) return false;
        }
        return true;
    }
}
