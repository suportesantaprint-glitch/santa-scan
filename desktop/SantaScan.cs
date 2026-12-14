using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Xml.Linq;

[assembly: AssemblyTitle("Santa Scan")]
[assembly: AssemblyDescription("Acesso corporativo ao Santa Scan")]
[assembly: AssemblyCompany("Santa Print")]
[assembly: AssemblyProduct("Santa Scan")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace SantaScanDesktop {
    internal static class Program {
        internal const string DefaultUrl = "https://santa-scan.vercel.app/";
        internal static readonly string SettingsFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SantaScan", "settings.xml");

        [STAThread]
        static int Main(string[] args) {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (args.Contains("--self-test")) {
                try {
                    if (NormalizeUrl(DefaultUrl) != DefaultUrl) return 1;
                    foreach (var bad in new[] { "http://example.com", "file:///C:/test", "https://user:pass@example.com", "https://example.com/?secret=x", "javascript:alert(1)" }) {
                        bool rejected = false;
                        try { NormalizeUrl(bad); } catch { rejected = true; }
                        if (!rejected) return 1;
                    }
                    return 0;
                } catch { return 1; }
            }
            int diagnosticIndex = Array.IndexOf(args, "--diagnose");
            if (diagnosticIndex >= 0) {
                string report = diagnosticIndex + 1 < args.Length ? args[diagnosticIndex + 1] : Path.Combine(Path.GetTempPath(), "SantaScan-diagnostico.txt");
                try {
                    string result = Diagnose(ReadUrl()).GetAwaiter().GetResult();
                    File.WriteAllText(report, result, System.Text.Encoding.UTF8);
                    return result.Contains("PRONTO") ? 0 : 2;
                } catch (Exception error) { File.WriteAllText(report, error.Message); return 1; }
            }
            if (!args.Contains("--settings")) {
                try { Launch(ReadUrl()); return 0; }
                catch (Exception error) { MessageBox.Show(error.Message, "Santa Scan", MessageBoxButtons.OK, MessageBoxIcon.Information); }
            }
            Application.Run(new SettingsForm());
            return 0;
        }

        internal static string NormalizeUrl(string value) {
            Uri uri;
            if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out uri) || uri.Scheme != "https" ||
                !String.IsNullOrEmpty(uri.UserInfo) || !String.IsNullOrEmpty(uri.Query) || !String.IsNullOrEmpty(uri.Fragment))
                throw new ArgumentException("Informe um endereço HTTPS sem usuário, senha ou parâmetros.");
            return uri.AbsoluteUri;
        }

        internal static string ReadUrl() {
            if (!File.Exists(SettingsFile)) return DefaultUrl;
            try { return NormalizeUrl(XDocument.Load(SettingsFile).Root.Element("server").Value); }
            catch { return DefaultUrl; }
        }

        internal static void SaveUrl(string value) {
            string url = NormalizeUrl(value);
            Directory.CreateDirectory(Path.GetDirectoryName(SettingsFile));
            new XDocument(new XElement("santaScan", new XElement("server", url))).Save(SettingsFile);
        }

        internal static string FindBrowser() {
            string[] roots = {
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
            };
            foreach (string browser in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" })
                foreach (string root in roots) {
                    string candidate = Path.Combine(root, browser);
                    if (File.Exists(candidate)) return candidate;
                }
            return null;
        }

        internal static void Launch(string value) {
            string url = NormalizeUrl(value), browser = FindBrowser();
            if (browser != null) {
                Process.Start(new ProcessStartInfo {
                    FileName = browser,
                    Arguments = "--app=\"" + url + "\"",
                    UseShellExecute = false,
                    WorkingDirectory = Path.GetDirectoryName(browser)
                });
            } else {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
        }

        private static async Task<string> Check(string url, bool ready) {
            try {
                var request = (HttpWebRequest)WebRequest.Create(url);
                request.Method = "GET"; request.Timeout = 12000; request.ReadWriteTimeout = 12000;
                request.UserAgent = "SantaScan-Desktop/1.0.0";
                request.AllowAutoRedirect = false;
                using (var response = (HttpWebResponse)await request.GetResponseAsync())
                using (var reader = new StreamReader(response.GetResponseStream())) {
                    string body = await reader.ReadToEndAsync();
                    if (ready) return response.StatusCode == HttpStatusCode.OK && body.Contains("\"configured\":true") ? "OK" : "PENDENTE: configuração do servidor";
                    return response.StatusCode == HttpStatusCode.OK && body.Contains("santa-scan-api") ? "OK" : "FALHA: resposta não reconhecida";
                }
            } catch (WebException error) {
                var response = error.Response as HttpWebResponse;
                if (response != null) { int status = (int)response.StatusCode; response.Dispose(); return "PENDENTE: HTTP " + status; }
                return "FALHA: conexão indisponível (" + error.Status + ")";
            }
        }

        internal static async Task<string> Diagnose(string value) {
            string url = NormalizeUrl(value);
            var origin = new Uri(url).GetLeftPart(UriPartial.Authority);
            var checks = await Task.WhenAll(Check(origin + "/api/health", false), Check(origin + "/api/ready", true));
            string browser = FindBrowser();
            return "Santa Scan 1.0.0 | Windows 64 bits\r\n" +
                "Servidor: " + url + "\r\n" + "API: " + checks[0] + "\r\nConfiguração: " + checks[1] + "\r\n" +
                "Navegador: " + (browser ?? "navegador padrão") + "\r\n" +
                (checks.All(v => v == "OK") ? "PRONTO para validar o acesso e as operações com uma conta da empresa." : "PENDENTE: o servidor precisa ser publicado/configurado antes do uso completo.");
        }
    }

    internal sealed class SettingsForm : Form {
        readonly TextBox server = new TextBox();
        readonly TextBox status = new TextBox();
        readonly Button diagnose = new Button();

        internal SettingsForm() {
            Text = "Santa Scan · Configuração e diagnóstico";
            ClientSize = new Size(630, 450); MinimumSize = new Size(646, 489);
            StartPosition = FormStartPosition.CenterScreen; BackColor = Color.FromArgb(248, 250, 252);
            Font = new Font("Segoe UI", 10F); AutoScaleMode = AutoScaleMode.Dpi;
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }
            var title = new Label { Text = "Santa Scan", Font = new Font("Segoe UI", 25F, FontStyle.Bold), ForeColor = Color.FromArgb(1, 98, 147), Location = new Point(26, 20), Size = new Size(560, 49) };
            var subtitle = new Label { Text = "Gestão documental para sua empresa", Location = new Point(29, 77), Size = new Size(560, 25) };
            var label = new Label { Text = "Endereço do servidor", Location = new Point(29, 122), Size = new Size(560, 23) };
            server.SetBounds(29, 148, 566, 29); server.Text = Program.ReadUrl(); server.Anchor = AnchorStyles.Left | AnchorStyles.Right | AnchorStyles.Top;
            var open = new Button { Text = "Abrir Santa Scan", BackColor = Color.FromArgb(1, 98, 147), ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
            open.SetBounds(29, 194, 185, 40);
            open.Click += (s, e) => { try { Program.SaveUrl(server.Text); Program.Launch(server.Text); } catch (Exception error) { status.Text = error.Message; } };
            diagnose.Text = "Verificar conexão"; diagnose.SetBounds(230, 194, 185, 40);
            diagnose.Click += async (s, e) => {
                diagnose.Enabled = false; status.Text = "Verificando API e configuração...";
                try { Program.SaveUrl(server.Text); status.Text = await Program.Diagnose(server.Text); }
                catch (Exception error) { status.Text = error.Message; }
                finally { diagnose.Enabled = true; }
            };
            status.SetBounds(29, 253, 566, 126); status.Multiline = true; status.ReadOnly = true;
            status.ScrollBars = ScrollBars.Vertical; status.BackColor = Color.White;
            status.Anchor = AnchorStyles.Left | AnchorStyles.Right | AnchorStyles.Top | AnchorStyles.Bottom;
            status.Text = "Acesso: CNPJ da empresa, usuário e senha do funcionário ou setor.\r\nO aplicativo abre uma janela própria no Edge ou Chrome.\r\nAs atualizações do sistema são recebidas pelo servidor.";
            var footer = new Label { Text = "Windows 10/11 · 64 bits · Santa Scan 1.0.0", Location = new Point(29, 402), Size = new Size(566, 25), ForeColor = Color.DimGray, Anchor = AnchorStyles.Left | AnchorStyles.Bottom };
            Controls.AddRange(new Control[] { title, subtitle, label, server, open, diagnose, status, footer });
            AcceptButton = open;
        }
    }
}
