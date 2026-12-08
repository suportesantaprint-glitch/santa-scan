package br.com.santaprint.embedded;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;

public final class CaptureClientTest {
    private static String repeat(char c, int n) { char[] a = new char[n]; Arrays.fill(a, c); return new String(a); }
    private static final String ID = repeat('a', 32), DEVICE = repeat('b', 64), SECRET = repeat('c', 64);
    private static final String ORIGIN = "https://capture.example.test";
    private static final String CODE = ORIGIN + "|" + ID + "|" + SECRET;
    private static final byte[] PDF = "%PDF-1.4\\n%%EOF".getBytes(StandardCharsets.US_ASCII);
    private static ByteArrayInputStream pdf() { return new ByteArrayInputStream(PDF); }
    interface Case { void run() throws Exception; }
    static void check(boolean result) { if (!result) throw new AssertionError("Check failed"); }
    static void rejects(Class<? extends Exception> expected, Case run) throws Exception {
        try { run.run(); } catch (Exception e) {
            if (expected.isInstance(e)) return;
            throw new AssertionError("Unexpected exception", e);
        }
        throw new AssertionError("Expected rejection");
    }
    public static void main(String[] args) throws Exception {
        AtomicInteger calls = new AtomicInteger();
        CaptureClient client = new CaptureClient(ORIGIN, ID, DEVICE, (url, id, secret, pair, data) -> {
            check(url.toString().equals(ORIGIN + "/api/capture/inbox/" + ID));
            check(ID.equals(id) && DEVICE.equals(secret) && SECRET.equals(pair));
            check(Arrays.equals(PDF, data)); calls.incrementAndGet(); return 201;
        });
        client.upload(CODE, pdf());
        check(calls.get() == 1);
        rejects(IllegalArgumentException.class, () -> client.upload("https://other.example.test|" + ID + "|" + SECRET, pdf()));
        rejects(IllegalArgumentException.class, () -> client.upload("https://capture.example.test:8443|" + ID + "|" + SECRET, pdf()));
        rejects(IllegalArgumentException.class, () -> client.upload("http://capture.example.test|" + ID + "|" + SECRET, pdf()));
        rejects(IllegalArgumentException.class, () -> client.upload(ORIGIN + "/path|" + ID + "|" + SECRET, pdf()));
        rejects(IllegalArgumentException.class, () -> client.upload(ORIGIN + "|" + ID + "|bad", pdf()));
        rejects(IllegalArgumentException.class, () -> new CaptureClient("https://user:secret@capture.example.test", ID, DEVICE));
        rejects(IOException.class, () -> client.upload(CODE, new ByteArrayInputStream(new byte[5])));
        byte[] big = new byte[CaptureClient.MAX_PDF_BYTES + 1]; System.arraycopy(PDF, 0, big, 0, PDF.length);
        rejects(IOException.class, () -> client.upload(CODE, new ByteArrayInputStream(big)));
        check(calls.get() == 1);
        for (int code : new int[] {302, 403, 409, 413, 503}) {
            CaptureClient bad = new CaptureClient(ORIGIN, ID, DEVICE, (u, i, s, p, d) -> code);
            try { bad.upload(CODE, pdf()); throw new AssertionError("Expected status failure"); }
            catch (CaptureClient.CaptureRejectedException e) { check(e.getStatus() == code); }
        }
        AtomicInteger scans = new AtomicInteger();
        PanelCapture panel = new PanelCapture(opts -> { scans.incrementAndGet(); return pdf(); }, client);
        PanelScanner.Options options = new PanelScanner.Options(PanelScanner.Source.DUPLEX, PanelScanner.Color.GRAYSCALE, 300);
        rejects(IllegalArgumentException.class, () -> panel.scanAndSend(CODE, options, false));
        check(scans.get() == 0);
        panel.scanAndSend(CODE, options, true);
        check(scans.get() == 1 && calls.get() == 2);
        System.out.println("Embedded Java core: all transport and workflow checks passed.");
    }
}
