import {test} from 'node:test';
import assert from 'node:assert/strict';
import {processInput} from '../lib/process-validation';
const id='00000000-0000-0000-0000-000000000001';
test('process creation requires owned document identifier and bounded unique named steps',()=>{
 assert.deepEqual(processInput({operation:'create',documentId:id,title:' Fluxo ',steps:['Triagem','Revisão']}),{operation:'create',documentId:id,title:'Fluxo',steps:['Triagem','Revisão']});
 assert.equal(processInput({operation:'create',documentId:'invalid',title:'Fluxo',steps:['A']}),null);
 for(const steps of [[],['A','a'],[''],Array(6).fill('A'),['a'.repeat(81)]])assert.equal(processInput({operation:'create',documentId:id,title:'Fluxo',steps}),null);
});
test('decisions require a valid expected step and reason for cancellation or rejection',()=>{
 assert.deepEqual(processInput({operation:'decide',processId:id,step:1,decision:'approve'}),{operation:'decide',processId:id,step:1,decision:'approve',note:''});
 for(const x of [{step:0},{step:6},{decision:'reject'},{decision:'cancel'},{decision:'unknown'},{note:'a'.repeat(501)}])assert.equal(processInput({operation:'decide',processId:id,step:1,decision:'approve',...x}),null);
 assert.ok(processInput({operation:'decide',processId:id,step:2,decision:'reject',note:'Inconsistente'}));
});
