// The shared panel must never show the previous user's details on the entry page.
// Only an explicit return to /home can resume, after the API checks the session.
export const reconnectPage = `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Retomar digitalização · Santa Scan</title>
<link rel="stylesheet" href="/api/ricoh/assets/panel.css"></head>
<body class="ricoh"><main class="main"><section class="card receipt">
<h1>Santa Scan</h1>
<div id="ricoh-resume" hidden>
<p class="subtitle">Estava digitalizando nesta tela? Volte à escolha da pasta. Se já enviou o documento, confira se foi salvo antes de repetir.</p>
<a class="button primary full" href="/api/ricoh/home">Retomar digitalização</a>
</div>
<p><a class="button secondary full" href="/api/ricoh?novo=1">Iniciar novo acesso</a></p>
</section></main><script src="/api/ricoh/assets/panel.js"></script></body></html>`;

export function shouldOfferResume(cookie: string, accept: string, fresh: boolean): boolean {
  return !fresh && accept.includes('text/html') && /(?:^|;\s*)santa_ricoh=[A-Za-z0-9_-]{43}(?:;|$)/.test(cookie);
}
