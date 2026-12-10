import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decryptWebhookSecret,encryptWebhookSecret,generateWebhookSecret,parseWebhookKey} from '../lib/webhook-secret';

const key=Buffer.alloc(32,7),secret=Buffer.alloc(32,19),keyId='preview-v1';
const context={ownerId:'fixture-owner',destinationId:'00000000-0000-4000-8000-000000000001',generationId:'00000000-0000-4000-8000-000000000002'};
const encrypted=()=>encryptWebhookSecret(secret,key,keyId,context);

test('round-trip AES-GCM with fresh nonces and 256-bit secrets',()=>{
 const a=encrypted(),b=encrypted();
 assert.notEqual(a.nonce,b.nonce);
 assert.notEqual(a.ciphertext,b.ciphertext);
 assert.deepEqual(decryptWebhookSecret(a,key,keyId,context),secret);
 assert.equal(Buffer.from(a.nonce,'base64url').length,12);
 assert.equal(Buffer.from(a.tag,'base64url').length,16);
 assert.equal(generateWebhookSecret().length,32);
 assert.notDeepEqual(generateWebhookSecret(),generateWebhookSecret());
});
test('rejects wrong key or substituted owner, destination, generation and key ID',()=>{
 const a=encrypted();
 assert.throws(()=>decryptWebhookSecret(a,Buffer.alloc(32,8),keyId,context));
 for(const c of [{...context,ownerId:'other'},{...context,destinationId:context.generationId},{...context,generationId:context.destinationId}])assert.throws(()=>decryptWebhookSecret(a,key,keyId,c));
 assert.throws(()=>decryptWebhookSecret(a,key,'preview-v2',context));
 assert.throws(()=>decryptWebhookSecret({...a,keyId:'preview-v2'},key,'preview-v2',context));
});
test('rejects tampering with ciphertext, nonce and tag',()=>{
 const a=encrypted();
 for(const field of ['nonce','ciphertext','tag'] as const){
  const bytes=Buffer.from(a[field],'base64url');bytes[0]^=1;
  assert.throws(()=>decryptWebhookSecret({...a,[field]:bytes.toString('base64url')},key,keyId,context));
  assert.throws(()=>decryptWebhookSecret({...a,[field]:a[field]+'='},key,keyId,context));
 }
});
test('requires canonical 32-byte key material and valid context',()=>{
 assert.deepEqual(parseWebhookKey(key.toString('base64url')),key);
 for(const bad of [null,{},'',key.toString('base64'),Buffer.alloc(31).toString('base64url'),'A'.repeat(42)+'B'])assert.throws(()=>parseWebhookKey(bad));
 assert.throws(()=>encryptWebhookSecret(Buffer.alloc(31),key,keyId,context));
 assert.throws(()=>encryptWebhookSecret(secret,Buffer.alloc(31),keyId,context));
 assert.throws(()=>encryptWebhookSecret(secret,key,'bad id',context));
 assert.throws(()=>encryptWebhookSecret(secret,key,keyId,{...context,ownerId:''}));
 assert.throws(()=>encryptWebhookSecret(secret,key,keyId,{...context,generationId:'invalid'}));
});
