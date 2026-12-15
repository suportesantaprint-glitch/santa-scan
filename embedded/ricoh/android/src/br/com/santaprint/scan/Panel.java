package br.com.santaprint.scan;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import br.com.santaprint.scan.ricoh.R;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Touch UI for the landscape panel. All credentials and tickets stay in memory. */
public final class Panel extends Activity {
    private static final int BLUE = 0xff046fa9, INK = 0xff163352, MUTED = 0xff506780,
        WHITE = 0xffffffff, LIGHT = 0xfff0f5fa, LINE = 0xffc7d7e4, ERROR = 0xff982522;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler clock = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::signOut;
    private Gateway gateway = new Gateway();
    private LinearLayout card;
    private TextView feedback;
    private Button primary;
    private JSONObject home, job;
    private boolean busy, finished;
    private long deadline;
    private int generation;
    private final Map<String,EditText> fields = new LinkedHashMap<>();
    private interface Success { void show(JSONObject result); }
    private int dp(int value) { return Math.round(getResources().getDisplayMetrics().density * value); }
    private LinearLayout row(LinearLayout parent) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        parent.addView(r, -1, -2);
        return r;
    }
    private LinearLayout column(LinearLayout parent, int weight) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(6), 0, dp(6), 0);
        parent.addView(c, new LinearLayout.LayoutParams(0, -2, weight));
        return c;
    }
    private GradientDrawable box(int color, int border) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color); d.setCornerRadius(dp(7)); d.setStroke(dp(1), border);
        return d;
    }
    private TextView label(LinearLayout parent, String text, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(text); t.setTextColor(color); t.setTextSize(size);
        t.setPadding(dp(2),dp(5),dp(2),dp(5));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        parent.addView(t, -1, -2);
        return t;
    }
    private Button button(LinearLayout parent, String name, boolean main, Runnable action) {
        Button b = new Button(this);
        b.setText(name); b.setAllCaps(false); b.setTextSize(17); b.setMinHeight(dp(50));
        b.setTextColor(main ? WHITE : BLUE); b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setBackground(box(main ? BLUE : WHITE, main ? BLUE : LINE));
        b.setOnClickListener(view -> { if (!busy) action.run(); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(0,dp(7),0,dp(5)); parent.addView(b,lp);
        if (main) primary = b;
        return b;
    }
    private EditText field(LinearLayout parent, String name, String key, boolean password) {
        label(parent, name, 14, INK, true);
        EditText t = new EditText(this);
        t.setContentDescription(name); t.setTextColor(INK); t.setTextSize(17); t.setSingleLine();
        t.setSaveEnabled(false);
        t.setInputType(InputType.TYPE_CLASS_TEXT | (password ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        t.setPadding(dp(12),dp(6),dp(10),dp(6)); t.setBackground(box(WHITE,LINE));
        parent.addView(t,-1,dp(46)); fields.put(key,t);
        return t;
    }
    private Spinner select(LinearLayout parent, String title, final LinkedHashMap<String,String> choices) {
        label(parent, title, 14, INK, true);
        Spinner s = new Spinner(this); s.setContentDescription(title);
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, new ArrayList<>(choices.values()));
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        s.setAdapter(adapter); s.setTag(new ArrayList<>(choices.keySet())); parent.addView(s,-1,dp(46));
        return s;
    }
    private static String selected(Spinner s) {
        return ((List<?>) s.getTag()).get(s.getSelectedItemPosition()).toString();
    }
    private LinkedHashMap<String,String> options(String key, String defaultLabel) {
        LinkedHashMap<String,String> opts = new LinkedHashMap<>();
        opts.put("", defaultLabel);
        JSONArray a = home.optJSONArray(key);
        if (a != null) for (int i=0;i<a.length();i++) {
            JSONObject item = a.optJSONObject(i);
            if (item != null) opts.put(item.optString("id"), item.optString("name"));
        }
        return opts;
    }
    private Map<String,String> values() {
        Map<String,String> form = new HashMap<>();
        for (Map.Entry<String,EditText> entry : fields.entrySet())
            form.put(entry.getKey(), entry.getValue().getText().toString());
        return form;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        login();
    }
    private void screen(String title, String subtitle) {
        fields.clear(); primary = null;
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(LIGHT);
        LinearLayout top = row(root); top.setBackgroundColor(WHITE); top.setPadding(dp(18),0,dp(18),0);
        ImageView logo = new ImageView(this); logo.setImageResource(R.drawable.logo);
        logo.setContentDescription("Santa Scan"); top.addView(logo,dp(82),dp(62));
        TextView caption = label(column(top,5),home == null ? "Digitalização   /   Ricoh MP 501" :
            home.optString("company") + "   /   " + home.optString("user"),16,INK,true);
        caption.setSingleLine();
        if (home != null) button(column(top,1),"Sair",false,() -> signOut());
        ScrollView scroll = new ScrollView(this); root.addView(scroll,-1,-1);
        LinearLayout body = new LinearLayout(this); body.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.max(dp(18),(getResources().getDisplayMetrics().widthPixels-dp(840))/2);
        body.setPadding(pad,dp(12),pad,dp(16)); scroll.addView(body,-1,-2);
        card = new LinearLayout(this); card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18),dp(10),dp(18),dp(12)); card.setBackground(box(WHITE,LINE)); body.addView(card,-1,-2);
        label(card,title,23,INK,true); label(card,subtitle,15,MUTED,false);
        feedback = label(card,"",15,ERROR,true); feedback.setVisibility(View.GONE);
        setContentView(root); arm();
    }
    private void notice(String text, int color) {
        feedback.setTextColor(color); feedback.setText(text); feedback.setVisibility(View.VISIBLE);
        feedback.post(() -> feedback.requestRectangleOnScreen(new android.graphics.Rect(0,0,feedback.getWidth(),feedback.getHeight())));
    }
    private void request(String progress, Callable<JSONObject> task, Success success) {
        busy = true; if (primary != null) primary.setEnabled(false);
        notice(progress,BLUE);
        final int current = generation;
        worker.execute(() -> {
            try {
                final JSONObject data = task.call();
                runOnUiThread(() -> {
                    if (current != generation || finished) return;
                    busy = false;
                    if (primary != null) primary.setEnabled(true);
                    feedback.setVisibility(View.GONE); success.show(data);
                });
            } catch (Exception e) {
                final int status = e instanceof Gateway.Problem ? ((Gateway.Problem)e).status : 0;
                final String message = e instanceof Gateway.Problem ? e.getMessage() :
                    e instanceof javax.net.ssl.SSLException ? "Conexão segura indisponível. Confira a data e os certificados do painel." :
                    "Sem confirmação do servidor. Verifique a conexão e consulte o resultado antes de repetir.";
                runOnUiThread(() -> {
                    if (current != generation || finished) return;
                    busy = false;
                    if (primary != null) primary.setEnabled(true);
                    if (status == 401 || status == 410) signOut();
                    notice(message,ERROR);
                });
            }
        });
    }
    private void login() {
        screen("Entrar no Santa Scan", "Use o acesso da sua empresa. A sessão termina ao salvar o documento.");
        LinearLayout inputs = row(card);
        field(column(inputs,1),"CNPJ da empresa","cnpj",false);
        field(column(inputs,1),"Usuário","username",false);
        EditText pass = field(card,"Senha","password",true);
        if (Build.VERSION.SDK_INT >= 26) pass.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        button(card,"Entrar e escolher o destino",true,() -> {
            final Map<String,String> data = values();
            if (data.containsValue("")) { notice("Preencha CNPJ, usuário e senha.",ERROR); return; }
            pass.setText("");
            final Gateway api = gateway;
            request("Conectando ao Santa Scan…", () -> {
                try {
                    data.put("csrf",api.call("",null).getString("csrf"));
                    api.call("/login",data);
                } finally { data.clear(); }
                return api.call("/home",null);
            }, result -> { home = result; destination(); });
        });
        label(card,"Para enviar a outra conta, escolha o destinatário na próxima tela.",14,MUTED,false);
    }
    private void destination() {
        job = null;
        screen("Onde guardar?", "A pasta mantém as permissões da empresa. A conta selecionada recebe um aviso no Início.");
        LinearLayout first = row(card), second = row(card);
        Spinner folder = select(column(first,1),"Pasta",options("folders","Entrada de digitalizações"));
        Spinner type = select(column(first,1),"Tipo",options("types","Documento digitalizado"));
        Spinner recipient = select(column(second,1),"Enviar também para",options("people","Ninguém • só salvar"));
        LinkedHashMap<String,String> modes = new LinkedHashMap<>();
        if (home.optBoolean("twain")) modes.put("twain","Digitalizar agora pela Ricoh");
        if (home.optBoolean("smb")) modes.put("smb","Scanner → Pasta (código)");
        if (modes.isEmpty()) {
            notice("O servidor precisa de TWAIN ou de uma pasta de rede para esta empresa.",ERROR);
            button(card,"Verificar novamente",true,() -> {
                final Gateway api = gateway;
                request("Verificando…",() -> api.call("/home",null),result -> {home=result; destination();});
            });
            return;
        }
        Spinner source = select(column(second,1),"Como digitalizar",modes);
        field(card,"Nome do documento (opcional)","title",false);
        button(card,"Continuar para digitalização",true,() -> {
            final Map<String,String> data = values();
            data.put("csrf",home.optString("csrf")); data.put("source",selected(source));
            data.put("recipientId",selected(recipient)); data.put("folderId",selected(folder)); data.put("docTypeId",selected(type));
            final Gateway api = gateway;
            request("Validando a pasta e o destinatário…",() -> api.call("/prepare",data),this::confirm);
        });
    }
    private void confirm(JSONObject result) {
        job = result;
        final boolean direct = job.optBoolean("direct");
        screen(direct ? "Digitalizar com a Ricoh MP 501" : "Digitalizar com código",
            job.optString("title") + "   /   " + job.optString("folder") + "   /   " + job.optString("type"));
        if (job.has("recipient")) label(card,"Enviar também para " + job.optString("recipient"),16,BLUE,true);
        final Spinner paper;
        if (direct) {
            LinkedHashMap<String,String> choices = new LinkedHashMap<>();
            choices.put("feeder","Alimentador • só frente"); choices.put("duplex","Alimentador • frente e verso"); choices.put("glass","Vidro • uma página");
            paper = select(card,"Onde estão os originais?",choices);
            label(card,"Confira os originais antes de iniciar. A4 em tons de cinza, 300 dpi.",14,MUTED,false);
        } else {
            paper = null;
            label(card,job.optString("code"),32,BLUE,true);
            label(card,"Em Scanner → Pasta, escolha Santa Scan. Digite os dez números como nome do arquivo, use PDF multipágina sem divisão e toque em Iniciar. Volte aqui em até 10 minutos.",16,INK,false);
        }
        JSONArray metadata = job.optJSONArray("fields");
        if (metadata != null) for (int i=0;i<metadata.length();i++) {
            JSONObject item = metadata.optJSONObject(i);
            if (item != null) field(card,item.optString("label") + (item.optBoolean("required") ? " *" : ""),"meta_" + item.optString("key"),false);
        }
        final String route = "/uploads/" + job.optString("ticket");
        final Gateway api = gateway;
        button(card,direct ? "Digitalizar e salvar" : "Receber PDF e salvar",true,() -> {
            final Map<String,String> data = values();
            if (metadata != null) for (int i=0;i<metadata.length();i++) {
                JSONObject item = metadata.optJSONObject(i);
                if (item != null && item.optBoolean("required") && data.get("meta_"+item.optString("key")).trim().isEmpty()) {
                    notice("Preencha os campos obrigatórios.",ERROR); return;
                }
            }
            if (paper != null) data.put("paper",selected(paper));
            data.put("nonce",job.optString("nonce")); data.put("csrf",home.optString("csrf"));
            request(direct ? "Digitalizando… Aguarde a confirmação." : "Recebendo o arquivo…",
                () -> api.call(route,data).getJSONObject("receipt"),this::receipt);
        });
        LinearLayout controls = row(card);
        button(column(controls,1),"Alterar destino",false,this::destination);
        button(column(controls,1),"Verificar resultado",false,() -> request("Consultando o protocolo…",
            () -> api.call(route,null).getJSONObject("receipt"),this::receipt));
    }
    private void receipt(JSONObject result) {
        home = null; job = null; gateway = new Gateway();
        screen("Documento salvo", result.optString("company") + "   /   " + result.optString("folder"));
        label(card,result.optString("title"),19,INK,true);
        if (result.has("recipient")) label(card,"Enviado para " + result.optString("recipient"),16,INK,false);
        label(card,result.optString("code"),23,BLUE,true);
        label(card,"Anote o protocolo. A sua sessão foi encerrada.",15,MUTED,false);
        button(card,"Voltar ao início",true,this::login);
        clock.removeCallbacks(expire); deadline = SystemClock.elapsedRealtime()+30000; clock.postDelayed(expire,30000);
    }
    private void signOut() {
        clock.removeCallbacks(expire);
        generation++; busy = false;
        final Gateway api = gateway;
        if (home != null && !worker.isShutdown()) {
            final String token = home.optString("csrf");
            worker.execute(() -> { try { api.call("/logout",Collections.singletonMap("csrf",token)); } catch (Exception ignored) { } });
        }
        gateway = new Gateway(); home = null; job = null; fields.clear();
        if (!finished) login();
    }
    private void arm() {
        clock.removeCallbacks(expire);
        int interval = job != null && job.has("code") ? 600000 : 120000;
        deadline = SystemClock.elapsedRealtime() + interval;
        clock.postDelayed(expire,interval);
    }
    @Override public void onUserInteraction() { super.onUserInteraction(); arm(); }
    @Override public void onResume() {
        super.onResume();
        if (SystemClock.elapsedRealtime() > deadline) signOut();
    }
    @Override public void onBackPressed() {
        if (busy) return;
        if (job != null) destination();
        else if (home != null) signOut();
        else finish();
    }
    @Override protected void onDestroy() {
        finished = true; signOut(); worker.shutdown();
        super.onDestroy();
    }
}
