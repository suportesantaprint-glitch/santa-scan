import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditFilter,auditExport} from '../lib/audit';
test('audit filters accept supported kinds, real UTC dates and bounded pages',()=>{
 assert.deepEqual(auditFilter(new URLSearchParams()),{kind:null,from:null,to:null,page:1,offset:0});
 assert.deepEqual(auditFilter(new URLSearchParams('kind=step_approved&from=2024-02-29&to=2024-03-01&page=2')),{kind:'step_approved',from:'2024-02-29',to:'2024-03-01',page:2,offset:25});
 for(const q of ['kind=secret','kind=constructor','from=2025-02-29','from=2024-13-01','from=2025-01-01&to=2024-01-01','page=0','page=101','page=1.5','page=1e2'])assert.equal(auditFilter(new URLSearchParams(q)),null);
});
test('audit export is explicit about page scope and preserves data as JSON',()=>{
 const payload=JSON.parse(auditExport([{event_id:'document:test',kind:'document_created',entity_id:'test',document_id:'test',title:'=FORMULA()',created_at:'2026-01-01T00:00:00Z'}],{kind:'all',from:'',to:'',page:1}));
 assert.equal(payload.format,'santa-scan-audit-v1');assert.match(payload.scope,/página exibida/);assert.equal(payload.events[0].title,'=FORMULA()');
});
