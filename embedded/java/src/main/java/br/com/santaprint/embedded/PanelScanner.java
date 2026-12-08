package br.com.santaprint.embedded;

import java.io.IOException;
import java.io.InputStream;

/** Boundary for an official vendor SDK; intentionally contains no proprietary API calls. */
public interface PanelScanner {
    enum Source { GLASS, ADF, DUPLEX }
    enum Color { COLOR, GRAYSCALE, MONOCHROME }

    final class Options {
        public final Source source;
        public final Color color;
        public final int dpi;
        public Options(Source source, Color color, int dpi) {
            if (source == null || color == null || (dpi != 150 && dpi != 200 && dpi != 300 && dpi != 600)) {
                throw new IllegalArgumentException("Configuração de digitalização inválida.");
            }
            this.source = source; this.color = color; this.dpi = dpi;
        }
    }

    /** Return an already captured PDF. Caller owns and closes the stream. */
    InputStream scan(Options options) throws IOException;
}
