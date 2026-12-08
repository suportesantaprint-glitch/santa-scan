package br.com.santaprint.embedded;

import java.io.IOException;
import java.io.InputStream;

/** One foreground operation; no silent retry after an ambiguous upload. */
public final class PanelCapture {
    private final PanelScanner scanner;
    private final CaptureClient client;
    private boolean running;
    public PanelCapture(PanelScanner scanner, CaptureClient client) {
        if (scanner == null || client == null) throw new IllegalArgumentException("Dependências obrigatórias.");
        this.scanner = scanner; this.client = client;
    }
    public void scanAndSend(String code, PanelScanner.Options options, boolean operatorConfirmed) throws IOException {
        if (!operatorConfirmed || options == null) throw new IllegalArgumentException("Confirmação e configuração obrigatórias.");
        synchronized (this) {
            if (running) throw new IllegalStateException("Já existe uma digitalização em andamento.");
            running = true;
        }
        try (InputStream pdf = scanner.scan(options)) {
            client.upload(code, pdf);
        } finally {
            synchronized (this) { running = false; }
        }
    }
}
