package br.com.santaprint.scan;

import java.io.*;
import java.net.*;
import java.util.*;
import javax.net.ssl.*;
import org.json.JSONObject;

/** One operator per in-memory session. The printer never receives a PDF. */
final class Gateway {
    private static final String BASE = "https://santa-scan-gateway.suporte-santaprint.workers.dev/api/ricoh";
    private static final String ACCEPT = "application/vnd.santascan.ricoh+json";
    private final Map<String,String> cookies = new HashMap<>();

    static final class Problem extends IOException {
        final int status;
        Problem(int status, String message) { super(message); this.status = status; }
    }

    private void acceptCookies(HttpURLConnection connection) {
        for (Map.Entry<String,List<String>> entry : connection.getHeaderFields().entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(entry.getKey())) continue;
            for (String header : entry.getValue()) {
                for (String part : header.split(",\\s*(?=santa_ricoh)")) {
                    String[] pair = part.split(";", 2)[0].trim().split("=", 2);
                    if (pair.length != 2 || !pair[0].matches("santa_ricoh(_login)?")) continue;
                    if (pair[1].matches("[a-zA-Z0-9_.-]{1,200}")) cookies.put(pair[0], pair[1]);
                    else cookies.remove(pair[0]);
                }
            }
        }
    }

    private static byte[] encode(Map<String,String> fields) throws IOException {
        StringBuilder out = new StringBuilder();
        for (Map.Entry<String,String> item : fields.entrySet()) {
            if (out.length() > 0) out.append('&');
            out.append(URLEncoder.encode(item.getKey(), "UTF-8")).append('=')
                .append(URLEncoder.encode(item.getValue(), "UTF-8"));
        }
        return out.toString().getBytes("UTF-8");
    }

    JSONObject call(String path, Map<String,String> form) throws Exception {
        if (!path.matches("(|/login|/logout|/home|/prepare|/uploads/[A-Za-z0-9_-]{43})"))
            throw new IOException("Rota inválida");
        HttpsURLConnection http = (HttpsURLConnection) new URL(BASE + path).openConnection();
        try {
            http.setInstanceFollowRedirects(false);
            http.setSSLSocketFactory(new PanelTls());
            http.setUseCaches(false);
            http.setConnectTimeout(12000);
            http.setReadTimeout(path.startsWith("/uploads/") ? 100000 : 20000);
            http.setRequestProperty("Accept", ACCEPT);
            StringBuilder auth = new StringBuilder();
            for (Map.Entry<String,String> item : cookies.entrySet()) {
                if (auth.length() > 0) auth.append("; ");
                auth.append(item.getKey()).append('=').append(item.getValue());
            }
            if (auth.length() > 0) http.setRequestProperty("Cookie", auth.toString());
            if (form != null) {
                byte[] data = encode(form);
                http.setRequestMethod("POST");
                http.setDoOutput(true);
                http.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                http.setFixedLengthStreamingMode(data.length);
                OutputStream stream = http.getOutputStream();
                try { stream.write(data); } finally { stream.close(); Arrays.fill(data, (byte) 0); }
            }
            int status = http.getResponseCode();
            acceptCookies(http);
            if (status == 404 || (status >= 300 && status < 400) ||
                http.getContentType() == null || !http.getContentType().startsWith("application/json"))
                throw new Problem(status, "O painel da Ricoh ainda não está disponível no servidor. Verifique a publicação.");
            InputStream in = status < 400 ? http.getInputStream() : http.getErrorStream();
            if (in == null) throw new IOException();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try {
                byte[] buf = new byte[4096];
                int count;
                while ((count = in.read(buf)) != -1) {
                    if (out.size() + count > 1024 * 1024) throw new IOException();
                    out.write(buf, 0, count);
                }
            } finally { in.close(); }
            JSONObject result = new JSONObject(out.toString("UTF-8"));
            if (status >= 400) throw new Problem(status, result.optString("error", "Operação indisponível."));
            return result;
        } finally { http.disconnect(); }
    }
}
