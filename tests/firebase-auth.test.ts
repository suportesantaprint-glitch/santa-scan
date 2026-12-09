import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveWebConfig, DATABASE_ID, TARGET_PROJECT_ID, emailAuthEnabled } from '../src/utils/firebaseConfig';
import { authErrorMessage } from '../src/utils/authErrors';

const legacy = { projectId: 'legacy', firestoreDatabaseId: DATABASE_ID };
const target = { projectId: TARGET_PROJECT_ID, apiKey: 'fixture-key', appId: '1:123:web:fixture', authDomain: TARGET_PROJECT_ID + '.firebaseapp.com', storageBucket: 'fixture-bucket', messagingSenderId: '123' };
test('Firebase config preserves legacy until explicit complete target configuration', () => {
  assert.deepEqual(resolveWebConfig(legacy), legacy);
  assert.equal(resolveWebConfig(legacy, JSON.stringify(target)).projectId, TARGET_PROJECT_ID);
  assert.throws(() => resolveWebConfig(legacy, '{'));
  assert.throws(() => resolveWebConfig(legacy, JSON.stringify({...target, projectId:'wrong'})));
  assert.throws(() => resolveWebConfig(legacy, JSON.stringify({...target, apiKey:''})));
  assert.throws(() => resolveWebConfig(legacy, JSON.stringify({...target, firestoreDatabaseId:'(default)'})));
});
test('Auth errors avoid exposing account existence and raw server messages', () => {
  assert.equal(authErrorMessage({code:'auth/user-not-found'}), authErrorMessage({code:'auth/wrong-password'}));
  assert.ok(!authErrorMessage(new Error('private detail')).includes('private detail'));
});

test('email authentication only activates for validated target project and rejects mismatched app identity',()=>{
  assert.equal(emailAuthEnabled(resolveWebConfig(legacy)),false);
  assert.equal(emailAuthEnabled(resolveWebConfig(legacy,JSON.stringify(target))),true);
  assert.throws(()=>resolveWebConfig(legacy,'   '));
  assert.throws(()=>resolveWebConfig(legacy,JSON.stringify({...target,appId:'1:999:web:fixture'})));
  assert.throws(()=>resolveWebConfig(legacy,JSON.stringify({...target,firestoreDatabaseId:null})));
});
