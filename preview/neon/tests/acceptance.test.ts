import {test} from 'node:test';
import assert from 'node:assert/strict';
import {acceptanceInput,ACCEPTANCE_VERSION} from '../lib/acceptance';
const sha256='a'.repeat(64);
test('acceptance requires explicit consent, exact SHA-256 and supported declaration version',()=>{
 assert.deepEqual(acceptanceInput({accepted:true,sha256,declarationVersion:1}),{sha256,declarationVersion:ACCEPTANCE_VERSION});
 for(const v of [null,{},[],{accepted:'true',sha256,declarationVersion:1},{accepted:false,sha256,declarationVersion:1},{accepted:true,sha256:'bad',declarationVersion:1},{accepted:true,sha256,declarationVersion:2}])assert.equal(acceptanceInput(v),null);
});
