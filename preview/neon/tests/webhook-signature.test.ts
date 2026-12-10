import {test} from 'node:test';
import assert from 'node:assert/strict';
import {signWebhook,verifyWebhook,WEBHOOK_MAX_BYTES} from '../lib/webhook-signature';

const secret=Uint8Array.from({length:32},(_,i)=>i);
const id='00000000-0000-4000-8000-000000000001';
const otherId='00000000-0000-4000-8000-000000000002';
const timestamp=1796900000;
const body=Buffer.from('{"sequence":1}');
const headers=signWebhook(secret,id,timestamp,body);
const signature=headers['Santa-Webhook-Signature'];
const verify=(overrides:{key?:Uint8Array,id?:string,ts?:string,sig?:string,bytes?:Uint8Array,now?:number}={})=>
 verifyWebhook(overrides.key??secret,overrides.id??id,overrides.ts??String(timestamp),overrides.sig??signature,overrides.bytes??body,overrides.now??timestamp);

test('webhook signature matches an independently computed HMAC-SHA256 vector',()=>{
 assert.equal(signature,'v1=6e73ab4487806af2b06c28e42079e1c23a84220f506504984b498370a29cf223');
 assert.equal(verify(),true);
});
test('rejects altered bytes, delivery identity, timestamp and wrong key',()=>{
 assert.equal(verify({bytes:Buffer.from('{"sequence":2}')}),false);
 assert.equal(verify({bytes:Buffer.from('{ "sequence":1}')}),false);
 assert.equal(verify({id:otherId}),false);
 assert.equal(verify({ts:String(timestamp+1)}),false);
 assert.equal(verify({key:Buffer.alloc(32,9)}),false);
});
test('enforces a five-minute clock tolerance in both directions',()=>{
 for(const offset of [-300,0,300])assert.equal(verify({now:timestamp+offset}),true);
 for(const offset of [-301,301])assert.equal(verify({now:timestamp+offset}),false);
 assert.equal(verify({now:NaN}),false);
});
test('rejects malformed, missing and oversized input',()=>{
 for(const sig of ['',signature+', '+signature,'v2='+signature.slice(3),'v1='+ 'z'.repeat(64)])assert.equal(verify({sig}),false);
 for(const ts of ['0','01','1e9','-1','1796900000.0'])assert.equal(verify({ts}),false);
 assert.equal(verifyWebhook(secret,null,String(timestamp),signature,body,timestamp),false);
 assert.equal(verifyWebhook(secret,id,null,signature,body,timestamp),false);
 assert.equal(verifyWebhook(secret,id,String(timestamp),null,body,timestamp),false);
 assert.equal(verify({id:'invalid'}),false);
 assert.equal(verify({bytes:Buffer.alloc(WEBHOOK_MAX_BYTES+1)}),false);
 assert.equal(verify({bytes:Buffer.alloc(0)}),false);
 assert.equal(verify({key:Buffer.alloc(31)}),false);
 assert.throws(()=>signWebhook(secret,id,1.5,body),TypeError);
 assert.throws(()=>signWebhook(secret,id,timestamp,Buffer.alloc(WEBHOOK_MAX_BYTES+1)),TypeError);
 assert.throws(()=>signWebhook(Buffer.alloc(31),id,timestamp,body),TypeError);
});
test('verifies binary UTF-8 bytes without modifying or normalizing content',()=>{
 const utf8=Buffer.from('{"text":"Ação, español, English"}','utf8');
 const sig=signWebhook(secret,id,timestamp,utf8)['Santa-Webhook-Signature'];
 assert.equal(verify({bytes:utf8,sig}),true);
 assert.equal(verify({bytes:Buffer.from(utf8.toString().normalize('NFD')),sig}),false);
});
