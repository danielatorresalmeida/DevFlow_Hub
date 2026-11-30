package com.devflowhub.backend.storage;

import com.devflowhub.backend.exception.InvalidOperationException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.FutureTask;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

@Component
public class AttachmentScanPolicy {
    private final String mode;
    private final int port;
    private final Semaphore slots = new Semaphore(2);

    public AttachmentScanPolicy(@Value("${storage.object.file-mode:disabled}") String mode,
                                @Value("${storage.object.clamd-port:3310}") int port) {
        if (!java.util.Set.of("disabled", "trusted-local", "clamd").contains(mode)) {
            throw new IllegalStateException("Unsupported attachment file mode");
        }
        if (port < 1 || port > 65535) throw new IllegalStateException("Invalid scanner port");
        this.mode = mode;
        this.port = port;
    }

    public void requireEnabled() {
        if ("disabled".equals(mode)) throw new InvalidOperationException("File transfers are disabled in this environment.");
    }

    public void verify(byte[] bytes) {
        requireEnabled();
        if ("trusted-local".equals(mode)) return;
        if (!slots.tryAcquire()) throw new InvalidOperationException("File scanner is busy. Try again later.");
        try (Socket socket = new Socket()) {
            FutureTask<String> scan = new FutureTask<>(() -> scan(socket, bytes));
            Thread.ofVirtual().start(scan);
            String result;
            try {
                result = scan.get(20, TimeUnit.SECONDS);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                throw unavailable();
            } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException exception) {
                throw unavailable();
            } finally {
                scan.cancel(true);
            }
            if ("stream: OK".equals(result)) return;
            if (result.endsWith(" FOUND")) throw new InvalidOperationException("The file was rejected by the malware scanner.");
            throw unavailable();
        } catch (IOException exception) {
            throw unavailable();
        } finally {
            slots.release();
        }
    }

    private String scan(Socket socket, byte[] bytes) throws IOException {
        // Clamd TCP is unauthenticated: only connect over loopback.
        socket.connect(new InetSocketAddress("127.0.0.1", port), 2000);
        socket.setSoTimeout(15000);
        var out = new DataOutputStream(socket.getOutputStream());
        out.write("zINSTREAM".getBytes(StandardCharsets.US_ASCII));
        out.writeByte(0);
        for (int offset = 0; offset < bytes.length;) {
            int length = Math.min(8192, bytes.length - offset);
            out.writeInt(length);
            out.write(bytes, offset, length);
            offset += length;
        }
        out.writeInt(0);
        out.flush();
        var result = new ByteArrayOutputStream();
        var in = socket.getInputStream();
        for (int i = 0; i < 2048; i++) {
            int value = in.read();
            if (value == 0) return result.toString(StandardCharsets.US_ASCII);
            if (value < 0) break;
            result.write(value);
        }
        throw new IOException("Incomplete scan response");
    }

    private InvalidOperationException unavailable() {
        return new InvalidOperationException("File scanner unavailable. File transfer was blocked.");
    }
}
