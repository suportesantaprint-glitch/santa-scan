import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
// Only the ephemeral CI PostgreSQL service, never DATABASE_URL.
async function query(sql){
 const {stdout}=await run('psql',['-X','-h','127.0.0.1','-U','fixture','-d','fixture','-v','ON_ERROR_STOP=1','-Atqc',sql],{timeout:15000,env:{...process.env,PGOPTIONS:'-c statement_timeout=10000'}});
 return stdout.trim();
}
const id=randomUUID(),owner='concurrency-'+id;
await query(`INSERT INTO santa_preview.integration_keys(id,owner_id,slot,label,secret_hash,scope,expires_at)
 VALUES('${id}','${owner}',1,'Fixture',repeat('a',64),'documents:read',now()+interval '1 day');
 INSERT INTO santa_preview.integration_usage(owner_id,key_id,usage_day,minute_start,minute_count,total_requests,last_seen)
 VALUES('${owner}','${id}',(now() AT TIME ZONE 'UTC')::date,date_trunc('minute',now()),1,999,now());`);
const results=await Promise.all(Array.from({length:8},()=>query(`SELECT allowed FROM santa_preview.reserve_integration_request('${id}',repeat('a',64),'documents:read')`)));
assert.equal(results.filter(x=>x==='t').length,1);
assert.equal(await query(`SELECT total_requests FROM santa_preview.integration_usage WHERE owner_id='${owner}' AND key_id='${id}' AND usage_day=(now() AT TIME ZONE 'UTC')::date`),'1000');
console.log('PASS: 8 concurrent requests, exactly one admitted at daily quota boundary.');
