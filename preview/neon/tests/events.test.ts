import {test} from 'node:test';
import assert from 'node:assert/strict';
import {keyInput,integrationCursor,eventBatch} from '../lib/integration';
test('event integration requires dedicated read scope and bounded cursor',()=>{
 assert.ok(keyInput({operation:'create',label:'ERP',scope:'events:read',days:7,confirmed:true}));
 assert.equal(integrationCursor(new URLSearchParams()),0);
 assert.equal(integrationCursor(new URLSearchParams('after=42')),42);
 for(const q of ['after=-1','after=01','after=1.5','after=2147483648','after=1&after=2','owner=other','page=2'])assert.equal(integrationCursor(new URLSearchParams(q)),null);
});
test('event batch retains last delivered cursor and never skips lookahead',()=>{
 const items=Array.from({length:26},(_,i)=>({sequence:i+10}));
 assert.deepEqual(eventBatch([],42),{items:[],nextCursor:42,hasMore:false});
 const result=eventBatch(items,9);assert.equal(result.items.length,25);assert.equal(result.nextCursor,34);assert.equal(result.hasMore,true);
});
