(function () {
  'use strict';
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
