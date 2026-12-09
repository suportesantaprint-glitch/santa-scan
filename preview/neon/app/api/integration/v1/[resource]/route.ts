import {createHash} from 'node:crypto';
import {database} from '../../../../../lib/db';
import {bearerToken,integrationPage} from '../../../../../lib/integration';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(status===401?{'WWW-Authenticate':'Bearer'}:{}),...(status===429?{'Retry-After':'60'}:{})}});}
export async function GET(req:Request,ctx:{params:Promise<{resource:string}>}){
 try{
  const {resource}=await ctx.params;
  if(resource!=='documents'&&resource!=='processes')return reply({error:'Recurso não encontrado.'},404);
  const token=bearerToken(req.headers.get('authorization'));if(!token)return reply({error:'Credencial inválida.'},401);
  const page=integrationPage(new URL(req.url).searchParams);if(!page)return reply({error:'Página inválida.'},400);
  const digest=createHash('sha256').update(token.secret,'utf8').digest('hex'),sql=database();
  // Authenticate, reserve quota atomically, and return only admitted data in one statement.
  const rows=resource==='documents'?await sql`WITH identity AS MATERIALIZED (
   SELECT * FROM santa_preview.reserve_integration_request(${token.id}::uuid,${digest},'documents:read')
  ) SELECT identity.authorized_owner IS NOT NULL AS authorized,identity.allowed,
   COALESCE((SELECT jsonb_agg(to_jsonb(items) ORDER BY items.created_at DESC,items.id DESC) FROM (
    SELECT d.id,d.folder_id,d.title,d.file_name,d.mime_type,d.sha256,d.created_at
    FROM santa_preview.documents d WHERE identity.allowed AND d.owner_id=identity.authorized_owner
    ORDER BY d.created_at DESC,d.id DESC LIMIT 26 OFFSET ${page.offset}
   ) items),'[]'::jsonb) AS items FROM identity`:
   await sql`WITH identity AS MATERIALIZED (
    SELECT * FROM santa_preview.reserve_integration_request(${token.id}::uuid,${digest},'processes:read')
   ) SELECT identity.authorized_owner IS NOT NULL AS authorized,identity.allowed,
   COALESCE((SELECT jsonb_agg(to_jsonb(items) ORDER BY items.created_at DESC,items.id DESC) FROM (
    SELECT p.id,p.document_id,p.title,p.created_at,cardinality(p.steps) AS step_count,
     (SELECT count(*)::integer FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id AND e.decision='approve') AS approved_steps,
     CASE WHEN EXISTS(SELECT 1 FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id AND e.decision='reject') THEN 'rejected'
     WHEN EXISTS(SELECT 1 FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id AND e.decision='cancel') THEN 'cancelled'
     WHEN cardinality(p.steps)=(SELECT count(*) FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id AND e.decision='approve') THEN 'completed' ELSE 'pending' END AS state
    FROM santa_preview.processes p WHERE identity.allowed AND p.owner_id=identity.authorized_owner
    ORDER BY p.created_at DESC,p.id DESC LIMIT 26 OFFSET ${page.offset}
   ) items),'[]'::jsonb) AS items FROM identity`;
  if(rows[0]?.authorized!==true)return reply({error:'Credencial inválida ou escopo insuficiente.'},401);
  if(rows[0]?.allowed!==true)return reply({error:'Limite de consultas atingido. Aguarde pelo menos 60 segundos; a cota diária é renovada à meia-noite UTC.'},429);
  const items=rows[0].items as unknown[];
  return reply({items:items.slice(0,25),page:page.page,hasMore:items.length>25&&page.page<100});
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
