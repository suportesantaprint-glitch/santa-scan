import {createHash} from 'node:crypto';
import {database} from '../../../../../lib/db';
import {bearerToken,integrationCursor,eventBatch} from '../../../../../lib/integration';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(status===401?{'WWW-Authenticate':'Bearer'}:{}),...(status===429?{'Retry-After':'60'}:{})}});}
export async function GET(req:Request){
 try{
  const token=bearerToken(req.headers.get('authorization'));if(!token)return reply({error:'Credencial inválida.'},401);
  const cursor=integrationCursor(new URL(req.url).searchParams);if(cursor===null)return reply({error:'Cursor inválido.'},400);
  const digest=createHash('sha256').update(token.secret,'utf8').digest('hex');
  const rows=await database()`WITH identity AS MATERIALIZED (
    SELECT * FROM santa_preview.reserve_integration_request(${token.id}::uuid,${digest},'events:read')
   ) SELECT identity.authorized_owner IS NOT NULL AS authorized,identity.allowed,
   COALESCE((SELECT jsonb_agg(to_jsonb(items) ORDER BY items.sequence) FROM (
    SELECT e.sequence,e.kind,e.entity_id,e.document_id,e.created_at FROM santa_preview.integration_events e
    WHERE identity.allowed AND e.owner_id=identity.authorized_owner AND e.sequence>${cursor}
    ORDER BY e.sequence LIMIT 26
   ) items),'[]'::jsonb) AS items FROM identity`;
  if(rows[0]?.authorized!==true)return reply({error:'Credencial inválida ou escopo insuficiente.'},401);
  if(rows[0]?.allowed!==true)return reply({error:'Limite de consultas atingido. Cota diária renova à meia-noite UTC.'},429);
  return reply(eventBatch(rows[0].items as {sequence:number}[],cursor));
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
