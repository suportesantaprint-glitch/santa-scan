import type { Recipient } from './delivery.ts';
import { readFileSync } from 'node:fs';

export const panelCss = readFileSync(new URL('./panel.css', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
export const panelScript = readFileSync(new URL('./panel.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const logo = 'data:image/png;base64,' + readFileSync(new URL('./panel-logo.png', import.meta.url)).toString('base64');
export const panelCsp = "default-src 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action https: http://127.0.0.1:* http://localhost:*; base-uri 'none'; frame-ancestors 'none'";
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
export function cnpjLabel(cnpj: string) { return cnpj.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5'); }
const hidden = (name: string, value: string) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
const isRicoh = (base: string) => base.endsWith('/api/ricoh');
const model = (base: string) => isRicoh(base) ? 'Ricoh MP 501' : 'bizhub';
function frame(title: string, body: string, options: { user?: string; company?: string; step?: number; csrf?: string; base: string } ) {
  const e = escapeHtml, { user, company, step, csrf, base } = options;
  const navigation = step ? `<ol class="stepbar" aria-label="Etapas"><li${step === 1 ? ' class="active"' : ''}>1. Acesso</li><li${step === 2 ? ' class="active"' : ''}>2. Destino</li><li${step === 3 ? ' class="active"' : ''}>3. Digitalização</li></ol>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow"><title>${e(title)} · Santa Scan</title><link rel="icon" href="${logo}"><link rel="stylesheet" href="${e(base)}/assets/panel.css"></head><body${isRicoh(base) ? ' class="ricoh"' : ''}><header class="header"><img class="brand" src="${logo}" alt="Santa Scan"><div class="product"><strong>Digitalizar e guardar</strong><span class="muted">Painel para ${model(base)}</span></div><div class="header-right">${user ? `<div class="userline">${e(user)}</div><span class="muted">${e(company)}</span>` : '<span class="device-label">Santa Print<br><span class="muted">Gestão de documentos</span></span>'}${csrf ? `<form method="post" action="${e(base)}/logout">${hidden('csrf', csrf)}<button type="submit" class="exit">Sair</button></form>` : ''}</div></header><main class="main">${navigation}${body}</main><footer class="footer">${process.env.SANTA_SCAN_DEMO === 'true' ? 'Demonstração · sem multifuncional conectada · documentos fictícios' : 'Seus documentos na pasta certa. Seu acesso protegido.'}</footer><script src="${e(base)}/assets/panel.js"></script></body></html>`;
}
export function loginPage(base: string, csrf: string, error = '', values: { cnpj?: string; username?: string } = {}) {
  const e = escapeHtml;
  return frame('Entrar', `<section class="intro"><span class="eyebrow">Santa Scan na multifuncional</span><h1>Do papel<br>à pasta certa.</h1><p>${isRicoh(base) ? 'Digitalize na Ricoh ou envie um PDF para a pasta da empresa.' : 'Digitalize os documentos da empresa e guarde tudo organizado, sem passar pelo computador.'}</p>${isRicoh(base) ? '' : '<ol class="steps"><li><span class="number">1</span>Entre com seu acesso</li><li><span class="number">2</span>Escolha a pasta e digitalize</li><li><span class="number">3</span>Confira a confirmação</li></ol>'}</section><section class="card login-card"><h2>Entrar no Santa Scan</h2><p class="subtitle">CNPJ da empresa e acesso do funcionário ou setor.</p>${error ? `<p role="alert" class="error">${e(error)}</p>` : ''}<form method="post" action="${e(base)}/login" autocomplete="off">${hidden('csrf', csrf)}<label class="field company-input">CNPJ da empresa<input name="cnpj" type="text" maxlength="18" required autocomplete="off" placeholder="00.000.000/0000-00" value="${e(values.cnpj)}"></label><label class="field username-input">Usuário<input name="username" type="text" maxlength="80" required autocomplete="off" autocapitalize="none" placeholder="Ex.: financeiro" value="${e(values.username)}"></label><label class="field password-input">Senha<input id="password" name="password" type="password" maxlength="256" required autocomplete="off" value=""></label><button type="submit" class="button primary full">Entrar e continuar &#8594;</button></form><p class="secure-note">O Santa Scan não salva sua senha neste painel. Ao concluir o envio, a sessão será encerrada.</p><p class="subtle"><a href="${e(base)}/help">Ajuda para usar na ${model(base)}</a></p></section>`, { base });
}
export function destinationPage(input: { base: string; csrf: string; company: string; cnpj: string; user: string; folders: {id: string; data: {name: string}}[]; types: {id: string; data: {name: string}}[]; people: Recipient[]; smb?: boolean; twain?: boolean; error?: string }) {
  const e = escapeHtml, { base, csrf, company, user, folders, types, error } = input;
  const ricoh = isRicoh(base);
  const source = ricoh ? `<div class="row choices">
    <label class="field half">Como digitalizar<select name="source">
    ${input.twain ? '<option value="twain">Digitalizar na Ricoh</option>' : ''}
    ${input.smb ? '<option value="smb">Scanner → Pasta (com código)</option>' : ''}
    <option value="file">Escolher PDF pronto</option>
    </select></label>
    <label class="field half right">Enviar também para<select name="recipientId">
    <option value="">Ninguém • salvar na pasta</option>
    ${input.people.map(person => `<option value="${e(person.id)}">${e(person.name)}</option>`).join('')}
    </select></label>
  </div>${!input.twain ? '<p class="info">Digitalizar na Ricoh está indisponível. Verifique o NAPS2 e o driver TWAIN no servidor Windows. <a href="/api/ricoh/home">Verificar novamente</a></p>' : ''}` : '';
  return frame('Escolher destino', `<section class="card form-card"><div class="workspace"><strong>${e(company)}</strong><p>${e(cnpjLabel(input.cnpj))} &nbsp;·&nbsp; ${e(user)}</p></div><h1>Onde vamos guardar?</h1><p class="subtitle">${ricoh ? 'Quem tem acesso à pasta poderá ver o arquivo. A conta escolhida recebe um aviso no Início.' : 'Escolha a pasta e o tipo do documento. A digitalização vem no próximo passo.'}</p>${error ? `<p role="alert" class="error">${e(error)}</p>` : ''}<form method="post" action="${e(base)}/prepare">${hidden('csrf', csrf)}<div class="row"><label class="field half">Pasta de destino<select name="folderId"><option value="">Entrada de digitalizações</option>${folders.map(folder => `<option value="${e(folder.id)}">${e(folder.data.name)}</option>`).join('')}</select></label><label class="field half right">Tipo de documento<select name="docTypeId"><option value="">Documento digitalizado</option>${types.map(type => `<option value="${e(type.id)}">${e(type.data.name)}</option>`).join('')}</select></label></div><label class="field">Nome do documento <span class="hint">Opcional. Se deixar vazio, usaremos a data e o horário.</span><input name="title" type="text" maxlength="200" placeholder="Ex.: Nota fiscal do fornecedor"></label>${source}<button type="submit" class="button primary full">${ricoh && !input.twain && !input.smb ? 'Anexar PDF' : 'Continuar para digitalizar'} &#8594;</button></form><p class="subtle">Você pode sair sem salvar a qualquer momento.</p></section>`, { base, csrf, user, company, step: 2 });
}
interface UploadPage {
  base: string; action: string; csrf: string; nonce: string; user: string; company: string;
  title: string; folder: string; type: string; code?: string; direct?: boolean; recipient?: string; error?: string;
  fields: { key: string; label: string; required?: boolean; type: string }[];
  values?: Record<string, unknown>;
}

function scanInstructions(code: string) {
  return `<div class="pickup">
    <div class="scan-ticket"><span>Nome do arquivo</span><strong id="scan-code">${escapeHtml(code)}</strong><small>Válido por 10 minutos</small></div>
    <ol><li>Na Ricoh, abra <strong>Scanner → Pasta</strong> e escolha <strong>Santa Scan</strong>.</li>
    <li>Em <strong>Nome do arquivo</strong>, digite os 10 números ao lado. Use <strong>PDF multipágina</strong> e toque em <strong>Iniciar</strong>.</li>
    <li>Ao terminar, volte a esta tela para receber o PDF.</li></ol>
  </div>`;
}
function paperSource() {
  return `<label class="field">Onde estão os originais?
    <select name="paper">
      <option value="feeder">Alimentador • só frente</option>
      <option value="duplex">Alimentador • frente e verso</option>
      <option value="glass">Vidro • uma página</option>
    </select></label>
    <p class="subtitle">Confira se os originais são seus. A Ricoh digitalizará em A4, 300 dpi, em tons de cinza.</p>`;
}
function filePicker(ricoh: boolean) {
  return `<div class="file-control">
    <label for="file">${ricoh ? 'Escolher PDF' : 'Digitalizar / escolher PDF'}</label>
    <input id="file" name="file" type="file" accept=".pdf,application/pdf" required>
    <p>${ricoh ? 'Escolha um PDF já digitalizado. Se o navegador não abrir o seletor, use o painel pelo computador ou volte e escolha Scanner → Pasta, quando disponível.' : 'Toque no botão acima, escolha <strong>Digitalizar / Scan</strong>, ajuste as opções e pressione <strong>Iniciar</strong> na máquina.'}</p>
    <p>Use PDF ou PDF Compacto. Envie um arquivo por vez, até 50 MiB.</p>
    <div id="selected-file" class="selected-file" role="status"></div>
  </div>`;
}
export function uploadPage(input: UploadPage) {
  const e = escapeHtml, { base, action, csrf, nonce, user, company, title, folder, type, fields, error, code, direct } = input;
  const local = direct || code;
  const metadata = fields.map(field => {
    const name = 'meta_' + field.key;
    const value = input.values?.[name];
    const hint = field.type === 'date' ? 'Data no formato AAAA-MM-DD.' : field.type === 'currency' ? 'Informe o valor do documento.' : 'Preencha o dado do documento.';
    return `<label class="field">${e(field.label)}${field.required ? ' *' : ''}<input name="${e(name)}" type="text" maxlength="200" value="${e(typeof value === 'string' ? value.slice(0, 200) : '')}"${field.required ? ' required' : ''}><span class="hint">${hint}</span></label>`;
  }).join('');
  return frame('Digitalizar documento', `<section class="card form-card">
    <h1>${direct ? 'Digitalizar na Ricoh MP 501' : code ? 'Digitalize com o código' : isRicoh(base) ? 'Envie o PDF' : 'Digitalize e salve'}</h1>
    ${!isRicoh(base) ? '<p class="subtitle">Coloque os originais no alimentador ou no vidro da multifuncional.</p>' : ''}
    <div class="info"><strong>${e(title)}</strong><br>${e(folder)} &nbsp; / &nbsp; ${e(type)}${input.recipient ? `<br>Enviar também para <strong>${e(input.recipient)}</strong>` : ''}</div>
    ${error ? `<p role="alert" class="error">${e(error)}</p>` : ''}
    <form method="post" enctype="${local ? 'application/x-www-form-urlencoded' : 'multipart/form-data'}" action="${e(action)}">
      ${hidden('nonce', nonce)}${local ? hidden('csrf', csrf) : ''}${direct ? paperSource() : code ? scanInstructions(code) : ''}
      ${metadata}${local ? '' : filePicker(isRicoh(base))}
      <button id="save" type="submit" class="button primary full">${direct ? 'Digitalizar e salvar' : code ? 'Receber PDF e salvar' : 'Salvar documento na empresa'}</button>
      <div id="busy" class="busy" role="status">Aguarde a confirmação sem fechar esta tela.</div>
    </form>
    <div class="row"><a class="button secondary" href="${isRicoh(base) ? '/api/ricoh/home?voltar=1' : e(base) + '/home'}">Voltar ao destino</a></div>
    <p class="subtle">${code ? 'Um PDF de até 50 MiB.' : 'Envio válido por 10 minutos.'} Sua sessão é encerrada após salvar.</p>
  </section>`, { base, csrf, user, company, step: 3 });
}
export function receiptPage(base: string, result: any) {
  const e = escapeHtml;
  return frame('Documento salvo', `<section class="card receipt"><div class="check" aria-hidden="true">&#10003;</div><h1>Documento salvo.</h1><p class="subtitle">O arquivo já está nos documentos da empresa.</p><div class="receipt-details"><p><strong>Documento</strong>${e(result.title)}</p><p><strong>Empresa</strong>${e(result.company)}</p><p><strong>Pasta</strong>${e(result.folder)}</p><p><strong>Protocolo</strong>${e(result.code)}</p><p><strong>Enviado por</strong>${e(result.user)}</p>${result.recipient ? `<p><strong>Enviado para</strong>${e(result.recipient)}</p>` : ''}<p><strong>Tamanho</strong>${e((result.size / 1048576).toFixed(2))} MiB</p></div><p class="info">Sua sessão foi encerrada. O próximo usuário precisa entrar com seu próprio acesso.</p><a class="button primary full" href="${e(base)}">Voltar ao início</a></section>`, { base });
}
export function errorPage(base: string, message: string, retry?: string) {
  const e = escapeHtml;
  return frame('Não foi possível concluir', `<section class="card receipt"><h1>Precisamos da sua atenção</h1><p class="error" role="alert">${e(message)}</p><p class="subtitle">Só considere o documento salvo quando aparecer a confirmação com o protocolo.</p>${retry ? `<p><a class="button primary" href="${e(retry)}">Verificar resultado do envio</a></p>` : ''}<a class="button secondary" href="${e(base)}">Voltar ao acesso</a></section>`, { base });
}
export function helpPage(base: string) {
  if (isRicoh(base)) return frame('Ajuda', `<section class="card help">
    <a class="back" href="${escapeHtml(base)}">&#8592; Voltar ao acesso</a>
    <h1>Usar a Ricoh MP 501</h1>
    <ol><li>Entre com CNPJ, usuário e senha. Escolha a pasta e o tipo do documento.</li>
    <li>Em <strong>Enviar também para</strong>, escolha outra conta da empresa com acesso à pasta para avisá-la na página inicial.</li>
    <li>Se aparecer <strong>Digitalizar na Ricoh</strong>, coloque os originais, escolha o alimentador ou o vidro e toque em <strong>Digitalizar e salvar</strong>. Aguarde o protocolo.</li>
    <li>Para usar uma pasta de rede, escolha <strong>Scanner → Pasta</strong> para gerar um código de 10 números. Se a Ricoh fechar o navegador ao trocar de aplicativo, abra o painel pelo computador antes de começar.</li>
    <li>No scanner, selecione o destino <strong>Santa Scan</strong>. Use o código como nome do arquivo, escolha PDF multipágina e pressione Iniciar.</li>
    <li>Volte ao formulário que gerou o código. Preencha os campos e toque em <strong>Receber PDF e salvar</strong>. Confira o protocolo.</li></ol>
    <p class="info">Sem a pasta de rede, escolha um PDF já digitalizado no computador. Use um único arquivo de até 50 MiB. Não compartilhe o código.</p>
  </section>`, { base });
  return frame('Ajuda', `<section class="card help"><a class="back" href="${escapeHtml(base)}">&#8592; Voltar ao acesso</a><h1>Usar o Santa Scan na bizhub</h1><ol><li>Entre com o CNPJ da empresa, usuário e senha cadastrados.</li><li>Escolha a pasta e o tipo de documento.</li><li>No próximo passo, toque em <strong>Digitalizar / escolher PDF</strong>. O navegador da máquina deve oferecer <strong>Scan / Digitalizar</strong>.</li><li>Selecione PDF ou PDF Compacto, configure frente e verso, cor e resolução na própria máquina e pressione Iniciar.</li><li>Confirme o arquivo e toque em <strong>Salvar documento na empresa</strong>. Aguarde o protocolo.</li></ol><div class="info">Se a opção de digitalizar não aparecer, peça ao responsável que confira o navegador e a permissão de envio de arquivos da bizhub. A disponibilidade depende do modelo, do firmware e das licenças instaladas.</div><p class="secure-note">Esqueceu a senha? Peça a redefinição ao administrador da sua empresa.</p></section>`, { base });
}
