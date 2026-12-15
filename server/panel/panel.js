(function () {
  'use strict';
  var cnpj = document.querySelector('body.ricoh input[name="cnpj"]');
  if (cnpj) {
    // Use ES5 on the MP 501. Do not move the cursor while editing the middle.
    var formatCompany = function (event) {
      if (event && (event.isComposing || (event.type === 'input' &&
          typeof cnpj.selectionStart === 'number' && cnpj.selectionStart !== cnpj.value.length))) return;
      var clean = cnpj.value.replace(/[.\/\s-]/g, '');
      if (!/^[A-Za-z0-9]{12}[0-9]{2}$/.test(clean)) return;
      var formatted = clean.toUpperCase().replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
      if (cnpj.value !== formatted) cnpj.value = formatted;
    };
    cnpj.oninput = formatCompany;
    cnpj.onblur = formatCompany;
    formatCompany();
  }
  var ricoh = document.querySelector('body.ricoh');
  var home = '/api/ricoh/home';
  var activeKey = 'ricoh.lastActivity';
  var resume = document.getElementById('ricoh-resume');
  function forgetActivity() {
    try { window.sessionStorage.removeItem(activeKey); } catch (ignore) {}
  }
  function markActivity() {
    // A timestamp is only a navigation hint. Authentication stays in the HttpOnly cookie.
    try { window.sessionStorage.setItem(activeKey, String(Date.now())); } catch (ignore) {}
  }
  function remainingTime() {
    try {
      var elapsed = Date.now() - Number(window.sessionStorage.getItem(activeKey));
      return elapsed >= 0 && elapsed < 120000 ? 120000 - elapsed : 0;
    } catch (ignore) { return 0; }
  }
  if (resume) {
    var refreshResume = function () {
      var remaining = remainingTime();
      resume.hidden = !remaining;
      if (remaining) window.setTimeout(function () { resume.hidden = true; }, remaining);
    };
    refreshResume();
    if (window.addEventListener) window.addEventListener('pageshow', refreshResume, false);
    resume.querySelector('a').onclick = function () {
      if (remainingTime()) return true;
      resume.hidden = true;
      return false;
    };
    return;
  }
  function setupSources(source) {
    var form = source.form;
    var original = form.querySelector('button[type="submit"]');
    var choices = form.querySelector('.choices');
    if (!original || !choices) return;
    var buttons = document.createElement('div');
    buttons.className = 'scan-actions';
    var names = { twain: 'Digitalizar na Ricoh', smb: 'Scanner → Pasta', file: 'Anexar PDF' };
    var direct = false;
    function addSource(value) {
      var button = document.createElement('button');
      button.type = 'submit';
      button.className = 'button ' + (buttons.firstChild ? 'secondary' : 'primary');
      button.textContent = names[value];
      // Keep the select successful even after the submit buttons are disabled.
      button.onclick = function () { source.value = value; };
      buttons.appendChild(button);
    }
    for (var n = 0; n < source.options.length; n++) {
      var value = source.options[n].value;
      if (!Object.prototype.hasOwnProperty.call(names, value)) return;
      if (value === 'twain') direct = true;
      addSource(value);
    }
    if (!buttons.firstChild) return;
    if (!direct) {
      var alert = form.querySelector('p.info') || document.createElement('p');
      alert.className = 'info scanner-unavailable';
      alert.textContent = 'Digitalizar na Ricoh está indisponível. Verifique o NAPS2 e o driver TWAIN no servidor Windows. ';
      var refresh = document.createElement('a');
      refresh.href = home;
      refresh.textContent = 'Verificar novamente';
      alert.appendChild(refresh);
      form.insertBefore(alert, original);
    }
    form.insertBefore(buttons, original);
    original.parentNode.removeChild(original);
    source.parentNode.style.display = 'none';
    choices.className += ' scan-recipient';
    form.className += ' scan-destination';
  }
  if (ricoh) {
    var destination = document.querySelector('.form-card select[name="source"]');
    var returnLink = document.querySelector('.form-card a[href$="/home"], .form-card a[href$="/home?voltar=1"]');
    if (document.querySelector('form[action$="/logout"]')) {
      markActivity();
      if (window.addEventListener) {
        window.addEventListener('touchstart', markActivity, false);
        window.addEventListener('keydown', markActivity, false);
        window.addEventListener('click', markActivity, false);
      }
    } else if (document.getElementById('password') || document.querySelector('.receipt-details')) {
      forgetActivity();
    }
    if (!destination && window.location.pathname === home) forgetActivity();
    if (destination) setupSources(destination);
    if (!destination && returnLink) {
      // Keep the navigation on the panel origin, without revisiting the login or the last POST.
      returnLink.href = home + '?voltar=1';
      var picker = document.querySelector('.file-control');
      if (picker) {
        var backRow = returnLink.parentNode;
        returnLink.className += ' scan-switch';
        picker.parentNode.insertBefore(returnLink, picker);
        backRow.style.display = 'none';
      }
    }
  }
  var forms = document.getElementsByTagName('form');
  for (var i = 0; i < forms.length; i++) {
    forms[i].onsubmit = function () {
      if (ricoh && this.action.indexOf('/logout') >= 0) forgetActivity();
      var buttons = this.getElementsByTagName('button');
      for (var n = 0; n < buttons.length; n++) {
        if (buttons[n].type === 'submit') { buttons[n].disabled = true; buttons[n].innerHTML = 'Aguarde...'; }
      }
      var busy = document.getElementById('busy');
      if (busy) { busy.style.display = 'block'; }
      return true;
    };
  }
  var file = document.getElementById('file');
  if (file) {
    file.onchange = function () {
      var value = this.value.split('\\').pop().split('/').pop();
      var label = document.getElementById('selected-file');
      if (label) { label.textContent = value ? 'Arquivo selecionado: ' + value : ''; }
      var save = document.getElementById('save');
      if (save) { save.disabled = !value; }
    };
  }
  function reloadRestoredPage(event) {
    var password = document.getElementById('password');
    if (password) { password.value = ''; }
    if (event && event.persisted) {
      if (ricoh && document.querySelector('form[action$="/logout"]')) {
        window.location.replace(remainingTime() ? home : '/api/ricoh?novo=1');
      } else { window.location.reload(); }
    }
  }
  if (window.addEventListener) { window.addEventListener('pageshow', reloadRestoredPage, false); }
}());
