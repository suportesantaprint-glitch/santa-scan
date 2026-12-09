import {test} from 'node:test';
import assert from 'node:assert/strict';
import {retentionInput,retentionDate} from '../lib/retention';
const id='00000000-0000-0000-0000-000000000001';
const fixture={documentId:id,expectedRevision:0,category:' Contrato ',reason:' Revisão inicial ',mode:'dated',deadline:'2028-02-29'};
test('retention validates real dates, revision bounds and mandatory reasons',()=>{
 assert.equal(retentionDate('2028-02-29'),'2028-02-29');assert.equal(retentionDate('2027-02-29'),null);
 assert.deepEqual(retentionInput(fixture),{...fixture,category:'Contrato',reason:'Revisão inicial'});
 for(const change of [{expectedRevision:-1},{expectedRevision:100},{expectedRevision:0.5},{reason:' '},{category:''},{deadline:'2027-02-29'},{deadline:null},{documentId:'invalid'},{mode:'delete'}])assert.equal(retentionInput({...fixture,...change}),null);
});
test('permanent and hold classifications must not carry a discard date',()=>{
 for(const mode of ['permanent','hold']){assert.equal(retentionInput({...fixture,mode}),null);assert.ok(retentionInput({...fixture,mode,deadline:null}));}
});
