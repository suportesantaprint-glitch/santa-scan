import {verifiedOwner} from '../../../lib/auth';
import {database} from '../../../lib/db';
import {auditFilter} from '../../../lib/audit';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export async function GET(req:Request){
 try{
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const filter=auditFilter(new URL(req.url).searchParams);if(!filter)return reply({error:'Filtros inválidos.'},400);
  const rows=await database()`SELECT event_id,kind,entity_id,document_id,title,created_at FROM santa_preview.audit_history
   WHERE owner_id=${owner}
    AND (${filter.kind}::text IS NULL OR kind=${filter.kind})
    AND (${filter.from}::date IS NULL OR created_at >= (${filter.from}::date::timestamp AT TIME ZONE 'UTC'))
    AND (${filter.to}::date IS NULL OR created_at < ((${filter.to}::date+1)::timestamp AT TIME ZONE 'UTC'))
   ORDER BY created_at DESC,event_id DESC LIMIT 26 OFFSET ${filter.offset}`;
  return reply({events:rows.slice(0,25),page:filter.page,hasMore:rows.length>25&&filter.page<100});
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
