import {test} from 'node:test';
import assert from 'node:assert/strict';
import {keyInput,bearerToken,integrationPage} from '../lib/integration';
const id='00000000-0000-0000-0000-000000000001',secret='A'.repeat(43);
test('key creation requires explicit approval, scoped read permission and bounded expiry',()=>{
 const valid={operation:'create',label:' ERP ',scope:'documents:read',days:7,confirmed:true};
 assert.deepEqual(keyInput(valid),{operation:'create',label:'ERP',scope:'documents:read',days:7});
 for(const v of [{confirmed:false},{scope:'documents:write'},{days:31},{days:0},{days:1.5},{label:' '},{label:'x'.repeat(81)}])assert.equal(keyInput({...valid,...v}),null);
 assert.deepEqual(keyInput({operation:'revoke',id}),{operation:'revoke',id});
 assert.equal(keyInput({operation:'revoke',id:'other'}),null);
});
test('bearer format and pagination fail closed',()=>{
 assert.deepEqual(bearerToken('Bearer ss_preview_'+id+'.'+secret),{id,secret});
 for(const v of [null,'ss_preview_'+id+'.'+secret,'Bearer invalid','Bearer ss_preview_'+id+'.short','Bearer ss_preview_'+id+'.'+secret+' extra'])assert.equal(bearerToken(v),null);
 assert.deepEqual(integrationPage(new URLSearchParams('page=2')),{page:2,offset:25});
 for(const v of ['0','101','1.5','1e2'])assert.equal(integrationPage(new URLSearchParams('page='+v)),null);
});
