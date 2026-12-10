import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3137';
const env = {...process.env};
for (const key of ['SANTA_SCAN_MODE','DATABASE_URL','NEON_AUTH_BASE_URL','NEON_AUTH_COOKIE_SECRET']) delete env[key];
const app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3137'],{env,stdio:['ignore','pipe','pipe']});
let logs='';
for(const stream of [app.stdout,app.stderr]) stream.on('data',chunk=>{logs=(logs+chunk.toString()).slice(-4000);});
try{
  let home;
  for(let i=0;i<60;i++){
    try{home=await fetch(origin,{signal:AbortSignal.timeout(1000)});if(home.ok)break;}catch{}
    if(app.exitCode!==null)throw new Error('Next process exited');
    await delay(500);
  }
  assert.equal(home?.status,200);
  assert.match(await home.text(),/SANTA SCAN/);
  const library=await fetch(origin+'/api/library');
  assert.equal(library.status,503);
  assert.equal(library.headers.get('cache-control'),'no-store');
  assert.deepEqual(await library.json(),{error:'Homologação indisponível.'});
  const mutation=await fetch(origin+'/api/library',{method:'POST',headers:{Origin:'https://untrusted.example'},body:'invalid'});
  assert.equal(mutation.status,403);
  assert.equal(mutation.headers.get('cache-control'),'no-store');
  const download=await fetch(origin+'/api/library/00000000-0000-0000-0000-000000000000');
  assert.equal(download.status,503);
  assert.equal(download.headers.get('cache-control'),'no-store');
  const details=await fetch(origin+'/api/library/00000000-0000-0000-0000-000000000000/details');
  assert.equal(details.status,503);
  assert.equal(details.headers.get('cache-control'),'no-store');
  assert.deepEqual(await details.json(),{error:'Homologação indisponível.'});
  const processes=await fetch(origin+'/api/processes');
  assert.equal(processes.status,503);
  assert.equal(processes.headers.get('cache-control'),'no-store');
  const crossOriginProcess=await fetch(origin+'/api/processes',{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(crossOriginProcess.status,403);
  const acceptancePath=origin+'/api/library/00000000-0000-0000-0000-000000000000/acceptance';
  const acceptance=await fetch(acceptancePath);
  assert.equal(acceptance.status,503);
  assert.equal(acceptance.headers.get('cache-control'),'no-store');
  const forbiddenAcceptance=await fetch(acceptancePath,{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(forbiddenAcceptance.status,403);
  const audit=await fetch(origin+'/api/audit');
  assert.equal(audit.status,503);
  assert.equal(audit.headers.get('cache-control'),'no-store');
  const retention=await fetch(origin+'/api/retention');
  assert.equal(retention.status,503);
  assert.equal(retention.headers.get('cache-control'),'no-store');
  const forbiddenRetention=await fetch(origin+'/api/retention',{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(forbiddenRetention.status,403);
  const keys=await fetch(origin+'/api/integration-keys');
  assert.equal(keys.status,503);
  assert.equal(keys.headers.get('cache-control'),'no-store');
  const forbiddenKey=await fetch(origin+'/api/integration-keys',{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(forbiddenKey.status,403);
  const destinations=await fetch(origin+'/api/webhook-destinations');
  assert.equal(destinations.status,503);
  assert.equal(destinations.headers.get('cache-control'),'no-store');
  const forbiddenDestination=await fetch(origin+'/api/webhook-destinations',{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(forbiddenDestination.status,403);
  const external=await fetch(origin+'/api/integration/v1/documents');
  assert.equal(external.status,401);
  assert.equal(external.headers.get('www-authenticate'),'Bearer');
  const fake=await fetch(origin+'/api/integration/v1/documents',{headers:{Authorization:'Bearer ss_preview_00000000-0000-0000-0000-000000000000.'+'A'.repeat(43)}});
  assert.equal(fake.status,503);
  const spec=await fetch(origin+'/api/integration/openapi');
  assert.equal(spec.status,200);
  const openapi=await spec.json();
  assert.ok(openapi.paths['/api/integration/v1/processes']);
  assert.ok(openapi.paths['/api/integration/v1/documents'].get.responses['429']);
  const events=await fetch(origin+'/api/integration/v1/events');
  assert.equal(events.status,401);
  assert.equal(events.headers.get('cache-control'),'no-store');
  const invalidCursor=await fetch(origin+'/api/integration/v1/events?after=-1',{headers:{Authorization:'Bearer ss_preview_00000000-0000-0000-0000-000000000000.'+'A'.repeat(43)}});
  assert.equal(invalidCursor.status,400);
  assert.ok(openapi.paths['/api/integration/v1/events']);
  const assets=['pdf/pdf.worker.min.mjs','tesseract/worker.min.js',...['por','spa','eng'].map(code=>'tesseract/lang/'+code+'.traineddata.gz')];
  for(const asset of assets){
    const response=await fetch(origin+'/ocr-assets/'+asset);
    assert.equal(response.status,200,'Missing local OCR asset '+asset);
    const bytes=await response.arrayBuffer();
    assert.ok(bytes.byteLength>1000,'Unexpected OCR asset size '+asset);
  }
  console.log('PASS: all three OCR language assets and both workers served locally.');
  console.log('PASS: page builds and serves; missing config fails closed; foreign-origin mutation rejected; download denied.');
}catch(error){console.error(logs);throw error;}
finally{app.kill('SIGTERM');await delay(250);if(app.exitCode===null)app.kill('SIGKILL');}
