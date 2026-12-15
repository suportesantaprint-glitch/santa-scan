import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountId, hashPassword, normalizeCnpj, normalizeUsername, verifyPassword } from '../server/password.ts';

test('CNPJ normaliza a empresa e verifica os dígitos', () => {
  for (const input of ['18.798.287/0001-02', '18798287000102', '18798287/0001-02', '18 798 287 0001 02']) {
    assert.equal(normalizeCnpj(input), '18798287000102');
  }
  assert.equal(normalizeCnpj('11.222.333/0001-81'), '11222333000181');
  assert.equal(normalizeCnpj('12.ABC.345/01DE-35'), '12ABC34501DE35');
  for (const invalid of ['00000000000000', '18.798.287/0001-03', 'x', null]) assert.equal(normalizeCnpj(invalid), '');
});
test('mesmo usuário tem contas diferentes em empresas diferentes', () => {
  assert.notEqual(accountId('18798287000102', 'financeiro'), accountId('11222333000181', 'financeiro'));
  assert.equal(normalizeUsername('  Maria.Silva '), 'maria.silva');
  assert.equal(normalizeUsername('../admin/path'), '');
});
test('senha usa salt aleatório e valida somente a senha correta', async () => {
  const password = 'Teste seguro 123!';
  const one = await hashPassword(password), two = await hashPassword(password);
  assert.notEqual(one, two);
  assert.equal(one.includes(password), false);
  assert.equal(await verifyPassword(password, one), true);
  assert.equal(await verifyPassword('outra senha', one), false);
  assert.equal(await verifyPassword(password, undefined), false);
  assert.equal(await verifyPassword(password, 'hash danificado'), false);
  await assert.rejects(hashPassword('curta'));
});
