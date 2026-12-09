import {verifiedOwner} from '../../../lib/auth';
import {database} from '../../../lib/db';
import {uuid} from '../../../lib/validation';
import {retentionInput} from '../../../lib/retention';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export async function GET(req:Request){
 try{
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const id=new URL(req.url).searchParams.get('document');
  const sql=database();
  if(id!==null){
   if(!uuid.test(id))return reply({error:'Documento inválido.'},400);
   const rows=await sql`SELECT d.id,d.title,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.id,'revision',r.revision,'category',r.category,'mode',r.mode,'retain_until',to_char(r.retain_until,'YYYY-MM-DD'),'reason',r.reason,'created_at',r.created_at) ORDER BY r.revision DESC) FROM santa_preview.retention_events r WHERE r.owner_id=d.owner_id AND r.document_id=d.id),'[]'::jsonb) AS history
     FROM santa_preview.documents d WHERE d.owner_id=${owner} AND d.id=${id}::uuid LIMIT 1`;
   return rows.length?reply({document:rows[0]}):reply({error:'Documento não encontrado.'},404);
  }
  const rows=await sql`SELECT d.id,d.title,
   CASE WHEN r.id IS NULL THEN 'unclassified' WHEN r.mode='hold' THEN 'hold' WHEN r.mode='permanent' THEN 'permanent'
   WHEN r.retain_until <= (now() AT TIME ZONE 'UTC')::date THEN 'due' ELSE 'active' END AS state,
   CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id',r.id,'revision',r.revision,'category',r.category,'mode',r.mode,'retain_until',to_char(r.retain_until,'YYYY-MM-DD'),'reason',r.reason,'created_at',r.created_at) END AS policy
   FROM santa_preview.documents d LEFT JOIN LATERAL (
    SELECT id,revision,category,mode,retain_until,reason,created_at FROM santa_preview.retention_events
    WHERE owner_id=d.owner_id AND document_id=d.id ORDER BY revision DESC LIMIT 1
   ) r ON true WHERE d.owner_id=${owner} ORDER BY
   CASE WHEN r.mode='hold' THEN 0 WHEN r.mode='dated' AND r.retain_until<=(now() AT TIME ZONE 'UTC')::date THEN 1 WHEN r.id IS NULL THEN 2 ELSE 3 END,
   d.created_at DESC,d.id LIMIT 101`;
  return reply({documents:rows.slice(0,100),truncated:rows.length>100,asOf:(new Date()).toISOString().slice(0,10)});
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
export async function POST(req:Request){
 try{
  if(req.headers.get('origin')!==new URL(req.url).origin)return reply({error:'Origem inválida.'},403);
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return reply({error:'Formato inválido.'},415);
  const reader=req.body?.getReader();if(!reader)return reply({error:'Corpo inválido.'},400);
  const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>4096){await reader.cancel();return reply({error:'Corpo acima do limite.'},413);}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  catch{return reply({error:'Corpo inválido.'},400);}finally{reader.releaseLock();}
  let value:unknown;try{value=JSON.parse(raw);}catch{return reply({error:'JSON inválido.'},400);}
  const input=retentionInput(value);if(!input)return reply({error:'Classificação ou justificativa inválida.'},400);
  const rows=await database()`SELECT santa_preview.classify_retention(${owner},${input.documentId}::uuid,${input.expectedRevision},${input.category},${input.mode},${input.deadline}::date,${input.reason}) AS applied`;
  return rows[0]?.applied===true?reply({applied:true},201):reply({error:'Documento indisponível, revisão desatualizada ou limite atingido. Atualize o histórico.'},409);
 }catch{return reply({error:'Não foi possível registrar a classificação.'},503);}
}
