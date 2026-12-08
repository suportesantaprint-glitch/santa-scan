"use strict";
const byId = id => document.getElementById(id);
const driver = byId("driver"), device = byId("device"), refresh = byId("refresh"), scan = byId("scan"), status = byId("status");
const linux = /Linux/i.test(navigator.userAgent);
for (const option of driver.options) {
  if (linux ? ["wia", "twain"].includes(option.value) : option.value === "sane") option.disabled = true;
}
if (linux) driver.value = "sane";
let busy = false;
let hasPdf = false;
const pairCode = byId('pair-code'), send = byId('send'), confirmDestination = byId('confirm-destination');
let validOrigin = '';
function notify(message) { status.textContent = message; }
function update() {
  for (const id of ["driver", "refresh", "source", "dpi", "color"]) byId(id).disabled = busy;
  device.disabled = busy || !device.options.length || !device.options[0].value;
  scan.disabled = busy || !device.value;
  pairCode.disabled = busy;
  confirmDestination.disabled = busy || !validOrigin;
  send.disabled = busy || !hasPdf || !validOrigin || !confirmDestination.checked;
}
function clearDevices() {
  device.replaceChildren(new Option("Busque os equipamentos", ""));
  update();
}
driver.addEventListener("change", () => { clearDevices(); notify("Busque os scanners disponíveis."); });
device.addEventListener("change", update);
refresh.addEventListener("click", async () => {
  busy = true; clearDevices(); notify("Buscando scanners...");
  try {
    const names = await window.__TAURI__.core.invoke("list_devices", { driver: driver.value });
    device.replaceChildren(...names.map(name => new Option(name, name)));
    if (!names.length) clearDevices();
    notify(names.length ? names.length + " equipamento(s) encontrado(s)." : "Nenhum scanner encontrado.");
  } catch (error) { notify(String(error)); }
  finally { busy = false; update(); }
});
byId("scan-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || !device.value) return;
  hasPdf = false;
  busy = true; update(); notify("Selecione o destino e aguarde a digitalização.");
  try {
    const path = await window.__TAURI__.core.invoke("scan_pdf", { driver: driver.value, device: device.value, source: byId("source").value, dpi: byId("dpi").value, color: byId("color").value });
    if (path) hasPdf = true;
    notify(path ? "PDF gerado: " + path + ". Importe no Santa Scan." : "Digitalização cancelada.");
  } catch (error) { notify(String(error)); }
  finally { busy = false; update(); }
});
update();
pairCode.addEventListener("input", () => {
  const parts = pairCode.value.trim().split('|');
  let origin = '';
  if (parts.length === 3) {
    try {
      const url = new URL(parts[0]);
      if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) origin = url.origin;
    } catch { /* Invalid pairing code: do not display the secret. */ }
  }
  validOrigin = origin;
  confirmDestination.checked = false;
  byId("pair-origin").textContent = origin ? "Destino: " + origin : "";
  update();
});
confirmDestination.addEventListener("change", update);
send.addEventListener("click", async () => {
  if (busy || !hasPdf || !validOrigin || !confirmDestination.checked) return;
  busy = true; update(); notify("Enviando PDF ao destino informado...");
  try {
    await window.__TAURI__.core.invoke("send_pdf", { code: pairCode.value });
    pairCode.value = ""; validOrigin = ""; confirmDestination.checked = false; byId("pair-origin").textContent = "";
    notify("PDF enviado. Clique em Receber PDF no Santa Scan para revisar.");
  } catch (error) { notify(String(error)); }
  finally { busy = false; update(); }
});