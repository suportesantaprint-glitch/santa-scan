import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { panelScript } from '../server/panel/ui.ts';
import { formatCnpj } from '../src/components/WorkspaceUi.tsx';

function panelInput() {
  const input = {
    value: '', selectionStart: 0,
    oninput: (_event: {type: string; isComposing?: boolean}) => {},
    onblur: (_event: {type: string}) => {},
  };
  const document = {
    querySelector: (selector: string) => selector === 'body.ricoh input[name="cnpj"]' ? input : null,
    getElementsByTagName: () => [],
    getElementById: () => null,
  };
  runInNewContext(panelScript, { document, window: {} });
  return input;
}

test('site e Ricoh formatam o CNPJ completo sem apagar letras ou corrigir dígitos inválidos', () => {
  const field = panelInput();
  for (const [raw, expected] of [
    ['18798287000102', '18.798.287/0001-02'], ['18.798.287/0001-02', '18.798.287/0001-02'],
    ['18798287/0001-02', '18.798.287/0001-02'], ['12abc34501de35', '12.ABC.345/01DE-35'],
    ['18798287000103', '18.798.287/0001-03'], ['1879828700010', '1879828700010'],
    ['', ''], ['187982870001002', '187982870001002'], ['1879!8287000102', '1879!8287000102'],
  ]) {
    field.value = raw;
    field.selectionStart = raw.length;
    field.oninput({type: 'input'});
    assert.equal(field.value, expected);
    assert.equal(formatCnpj(raw), expected);
  }
});

test('Ricoh respeita a posição do cursor e a composição do teclado até sair do campo', () => {
  const field = panelInput();
  field.value = '18798287000102';
  field.selectionStart = 3;
  field.oninput({type: 'input'});
  assert.equal(field.value, '18798287000102');
  field.selectionStart = 14;
  field.oninput({type: 'input', isComposing: true});
  assert.equal(field.value, '18798287000102');
  field.onblur({type: 'blur'});
  assert.equal(field.value, '18.798.287/0001-02');
});
