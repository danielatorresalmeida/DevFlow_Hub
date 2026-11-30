package com.devflowhub.backend.storage;

import com.devflowhub.backend.exception.InvalidOperationException;
import org.junit.jupiter.api.Test;
import java.net.ServerSocket;
import java.net.InetAddress;
import java.io.DataInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.*;

class AttachmentScanPolicyTest {
    @Test
    void disabledModeBlocksTransfers() {
        assertThatThrownBy(() -> new AttachmentScanPolicy("disabled", 3310).verify(new byte[]{1}))
                .isInstanceOf(InvalidOperationException.class);
    }

    @Test
    void trustedLocalModeAllowsFixtures() {
        assertThatCode(() -> new AttachmentScanPolicy("trusted-local", 3310).verify(new byte[]{1}))
                .doesNotThrowAnyException();
    }

    @Test
    void acceptsOnlyExplicitCleanReply() throws Exception {
        checkReply("stream: OK", true);
        checkReply("stream: Test FOUND", false);
        checkReply("stream: ERROR", false);
    }

    private void checkReply(String reply, boolean clean) throws Exception {
        try (var server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            var task = new FutureTask<Void>(() -> {
                try (var client = server.accept()) {
                    client.setSoTimeout(3000);
                    var in = new DataInputStream(client.getInputStream());
                    assertThat(new String(in.readNBytes(8), StandardCharsets.US_ASCII)).isEqualTo("zINSTREAM".substring(0, 8));
                    assertThat(in.readByte()).isEqualTo((byte) 'M');
                    assertThat(in.readByte()).isZero();
                    assertThat(in.readInt()).isEqualTo(3);
                    assertThat(in.readNBytes(3)).containsExactly((byte)1, (byte)2, (byte)3);
                    assertThat(in.readInt()).isZero();
                    client.getOutputStream().write(reply.getBytes(StandardCharsets.US_ASCII));
                    client.getOutputStream().write(0);
                    client.getOutputStream().flush();
                }
                return null;
            });
            Thread.ofVirtual().start(task);
            var policy = new AttachmentScanPolicy("clamd", server.getLocalPort());
            if (clean) assertThatCode(() -> policy.verify(new byte[]{1,2,3})).doesNotThrowAnyException();
            else assertThatThrownBy(() -> policy.verify(new byte[]{1,2,3})).isInstanceOf(InvalidOperationException.class);
            task.get(5, TimeUnit.SECONDS);
        }
    }
}
