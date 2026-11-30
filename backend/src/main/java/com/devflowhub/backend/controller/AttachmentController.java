package com.devflowhub.backend.controller;

import com.devflowhub.backend.dto.AttachmentMetadataResponse;
import com.devflowhub.backend.service.AttachmentService;
import com.devflowhub.backend.service.AttachmentFileService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.multipart.MultipartFile;
import java.nio.charset.StandardCharsets;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
public class AttachmentController {

    private final AttachmentService attachmentService;
    private final AttachmentFileService files;

    public AttachmentController(
            AttachmentService attachmentService, AttachmentFileService files
    ) {
        this.attachmentService = attachmentService;
        this.files = files;
    }

    @PostMapping(value = "/api/documents/{documentId}/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<AttachmentMetadataResponse> upload(
            @PathVariable Long documentId, @RequestParam("file") MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(AttachmentMetadataResponse.from(files.upload(documentId, file)));
    }

    @DeleteMapping("/api/attachments/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        files.delete(id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/api/attachments/{id}/content")
    public ResponseEntity<byte[]> download(@PathVariable Long id) {
        var file = files.download(id);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(file.bytes().length)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(file.filename(), StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(file.bytes());
    }

    @GetMapping("/api/attachments/{id}")
    public AttachmentMetadataResponse findById(
            @PathVariable Long id
    ) {
        return AttachmentMetadataResponse.from(
                attachmentService.getRequired(id)
        );
    }

    @GetMapping("/api/documents/{documentId}/attachments")
    public List<AttachmentMetadataResponse> findByDocumentId(
            @PathVariable Long documentId
    ) {
        return attachmentService
                .findByDocumentId(documentId)
                .stream()
                .map(AttachmentMetadataResponse::from)
                .toList();
    }
}