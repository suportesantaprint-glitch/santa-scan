package br.com.santaprint.scan;

import java.io.IOException;
import java.net.InetAddress;
import java.net.Socket;
import java.util.Arrays;
import javax.net.ssl.*;

/** API 17 supports TLS 1.2 but leaves it disabled. Keep system trust and hostname checks. */
final class PanelTls extends SSLSocketFactory {
    private final SSLSocketFactory delegate = HttpsURLConnection.getDefaultSSLSocketFactory();
    private Socket secure(Socket socket) {
        SSLSocket ssl = (SSLSocket) socket;
        boolean modern = Arrays.asList(ssl.getSupportedProtocols()).contains("TLSv1.3");
        ssl.setEnabledProtocols(modern ? new String[]{"TLSv1.3","TLSv1.2"} : new String[]{"TLSv1.2"});
        return ssl;
    }
    @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
    @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }
    @Override public Socket createSocket() throws IOException { return secure(delegate.createSocket()); }
    @Override public Socket createSocket(Socket s,String host,int port,boolean close) throws IOException {
        return secure(delegate.createSocket(s,host,port,close));
    }
    @Override public Socket createSocket(String host,int port) throws IOException {
        return secure(delegate.createSocket(host,port));
    }
    @Override public Socket createSocket(String host,int port,InetAddress local,int localPort) throws IOException {
        return secure(delegate.createSocket(host,port,local,localPort));
    }
    @Override public Socket createSocket(InetAddress host,int port) throws IOException {
        return secure(delegate.createSocket(host,port));
    }
    @Override public Socket createSocket(InetAddress host,int port,InetAddress local,int localPort) throws IOException {
        return secure(delegate.createSocket(host,port,local,localPort));
    }
}
