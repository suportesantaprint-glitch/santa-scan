package br.com.santaprint.embedded;

import java.io.IOException;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URL;
import java.util.Arrays;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Vendor-independent transport. The device SDK supplies the scanned PDF. */
public final class CaptureClient {
    public static final int MAX_PDF_BYTES = 3 * 1024 * 1024;
    private static final Pattern ID = Pattern.compile("[a-f0-9]{32}");
    private static final Pattern SECRET = Pattern.compile("[a-f0-9]{64}");
    private final URI origin;
    private final String deviceId;
    private final String deviceSecret;
    private final Transport transport;

    interface Transport {
        int send(URL url, String deviceId, String deviceSecret, String captureSecret, byte[] pdf) throws IOException;
    }

    public CaptureClient(String origin, String deviceId, String deviceSecret) {
        this(origin, deviceId, deviceSecret, new HttpsTransport());
    }

    CaptureClient(String origin, String deviceId, String deviceSecret, Transport transport) {
        this.origin = parseOrigin(origin);
        if (!valid(ID, deviceId) || !valid(SECRET, deviceSecret) || transport == null) {
            throw new IllegalArgumentException("Credencial de equipamento inválida.");
        }
        this.deviceId = deviceId;
        this.deviceSecret = deviceSecret;
        this.transport = transport;
    }

    private static boolean valid(Pattern pattern, String value) {
        return value != null && pattern.matcher(value).matches();
    }

    private static URI parseOrigin(String value) {
        try {
            URI uri = URI.create(value);
            String path = uri.getRawPath();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
                (path != null && !path.isEmpty() && !"/".equals(path)) ||
                (uri.getPort() != -1 && (uri.getPort() < 1 || uri.getPort() > 65535))) {
                throw new IllegalArgumentException();
            }
            return uri;
        } catch (RuntimeException ex) {
            // Never echo an invalid URL, which may contain a credential.
            throw new IllegalArgumentException("Origem HTTPS inválida.");
        }
    }

    private static int port(URI uri) {
        return uri.getPort() == -1 ? 443 : uri.getPort();
    }

    private String[] parsePairing(String code) {
        String[] parts = code == null ? new String[0] : code.trim().split("\\|", -1);
        if (parts.length != 3 || !valid(ID, parts[1]) || !valid(SECRET, parts[2])) {
            throw new IllegalArgumentException("Código de captura inválido.");
        }
        URI candidate = parseOrigin(parts[0]);
        if (!origin.getHost().equalsIgnoreCase(candidate.getHost()) || port(origin) != port(candidate)) {
            throw new IllegalArgumentException("Código não pertence ao servidor configurado.");
        }
        return parts;
    }

    /** Does not close the supplied stream. Call only after operator confirmation. */
    public void upload(String pairingCode, InputStream pdf) throws IOException {
        String[] pair = parsePairing(pairingCode);
        if (pdf == null) throw new IllegalArgumentException("PDF ausente.");
        byte[] bytes = readPdf(pdf);
        try {
            URL endpoint = origin.resolve("/api/capture/inbox/" + pair[1]).toURL();
            int status = transport.send(endpoint, deviceId, deviceSecret, pair[2], bytes);
            if (status != 201) throw new CaptureRejectedException(status);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    private static byte[] readPdf(InputStream input) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int count;
        while ((count = input.read(chunk)) != -1) {
            if (count == 0) {
                int single = input.read();
                if (single == -1) break;
                if (buffer.size() >= MAX_PDF_BYTES) throw new IOException("PDF acima do limite de 3 MiB.");
                buffer.write(single);
            } else {
                if (count > MAX_PDF_BYTES - buffer.size()) throw new IOException("PDF acima do limite de 3 MiB.");
                buffer.write(chunk, 0, count);
            }
        }
        byte[] bytes = buffer.toByteArray();
        if (bytes.length < 5 || bytes[0] != '%' || bytes[1] != 'P' || bytes[2] != 'D' ||
            bytes[3] != 'F' || bytes[4] != '-') {
            throw new IOException("O scanner não retornou um PDF válido.");
        }
        return bytes;
    }

    public static final class CaptureRejectedException extends IOException {
        private static final long serialVersionUID = 1L;
        private final int status;
        CaptureRejectedException(int status) {
            super(status == 403 || status == 409 ? "Captura recusada, expirada ou já utilizada." :
                status == 413 ? "PDF acima do limite." :
                "Servidor recusou a captura (HTTP " + status + ").");
            this.status = status;
        }
        public int getStatus() { return status; }
    }

    private static final class HttpsTransport implements Transport {
        @Override
        public int send(URL url, String id, String secret, String pair, byte[] pdf) throws IOException {
            HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(120000);
                conn.setRequestMethod("PUT");
                conn.setRequestProperty("Content-Type", "application/pdf");
                conn.setRequestProperty("X-Capture-Secret", pair);
                conn.setRequestProperty("X-Embedded-Device", id);
                conn.setRequestProperty("X-Embedded-Secret", secret);
                conn.setUseCaches(false);
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(pdf.length);
                try (OutputStream out = conn.getOutputStream()) { out.write(pdf); }
                return conn.getResponseCode();
            } finally { conn.disconnect(); }
        }
    }
}
