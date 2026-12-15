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
  var forms = document.getElementsByTagName('form');
  for (var i = 0; i < forms.length; i++) {
    forms[i].onsubmit = function () {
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
    if (event && event.persisted) { window.location.reload(); }
  }
  if (window.addEventListener) { window.addEventListener('pageshow', reloadRestoredPage, false); }
}());
