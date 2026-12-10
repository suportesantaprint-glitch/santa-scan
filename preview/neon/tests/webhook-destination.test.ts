import {test} from 'node:test';
import assert from 'node:assert/strict';
import {destinationInput,destinationUrl} from '../lib/webhook-destination';

test('canonical HTTPS domain and path, no network lookup',()=>{
 assert.equal(destinationUrl('https://ERP.Example.com:443/hooks'), 'https://erp.example.com/hooks');
 assert.equal(destinationUrl('https://erp.example.com'), 'https://erp.example.com/');
});
test('rejects ambiguous addresses, IP literals, credentials and non-HTTPS schemes',()=>{
 for(const u of [null,{},'','http://erp.example.com','https://127.0.0.1','https://2130706433','https://0x7f000001','https://[::1]','https://localhost','https://host.local','https://host.internal','https://erp.example.com:8443','https://user:pass@erp.example.com','https://@erp.example.com','https://erp.example.com?token=x','https://erp.example.com#fragment','https://erp.example.com?','https://erp.example.com\\evil','https://erp.example.com./','https://a..com','https://erp.example.com/\n','https://erp.example.com/'+ 'a'.repeat(1024)])assert.equal(destinationUrl(u),null,String(u));
});
test('requires explicit consent and strict input shape; cannot activate or supply owner',()=>{
 const valid={operation:'create',label:' ERP ',url:'https://erp.example.com/hooks',confirmed:true};
 assert.deepEqual(destinationInput(valid),{operation:'create',label:'ERP',url:'https://erp.example.com/hooks'});
 for(const d of [{...valid,confirmed:false},{...valid,owner:'other'},{...valid,state:'active'},{...valid,label:''},{...valid,operation:'activate'}])assert.equal(destinationInput(d),null);
 const id='00000000-0000-4000-8000-000000000001';
 assert.deepEqual(destinationInput({operation:'revoke',id}),{operation:'revoke',id});
 assert.equal(destinationInput({operation:'revoke',id,owner:'other'}),null);
});
