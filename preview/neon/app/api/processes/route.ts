import {verifiedOwner} from '../../../lib/auth';
import {database} from '../../../lib/db';
import {processInput} from '../../../lib/process-validation';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(value:unknown,status=200){return Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export async function GET(){
 try{
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const sql=database();
  const rows=await sql`SELECT p.id,p.title,p.document_id,d.title AS document_title,p.steps,p.created_at,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('step',e.step_no,'decision',e.decision,'note',e.note,'created_at',e.created_at) ORDER BY e.step_no)
    FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id),'[]'::jsonb) AS events
   FROM santa_preview.processes p JOIN santa_preview.documents d ON d.owner_id=p.owner_id AND d.id=p.document_id
   WHERE p.owner_id=${owner} ORDER BY p.created_at DESC,p.id LIMIT 100`;
  return reply({processes:rows});
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
export async function POST(req:Request){
 try{
  if(req.headers.get('origin')!==new URL(req.url).origin)return reply({error:'Origem inválida.'},403);
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return reply({error:'Formato inválido.'},415);
  const reader=req.body?.getReader();if(!reader)return reply({error:'Corpo inválido.'},400);
  const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>8192){await reader.cancel();return reply({error:'Corpo acima do limite.'},413);}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  catch{return reply({error:'Corpo inválido.'},400);}finally{reader.releaseLock();}
  let value:unknown;try{value=JSON.parse(raw);}catch{return reply({error:'JSON inválido.'},400);}
  const input=processInput(value);if(!input)return reply({error:'Processo ou decisão inválida.'},400);
  const sql=database();
  if(input.operation==='create'){
   const rows=await sql`INSERT INTO santa_preview.processes(owner_id,document_id,title,steps)
    SELECT ${owner},d.id,${input.title},ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(input.steps)}::jsonb))
    FROM santa_preview.documents d WHERE d.owner_id=${owner} AND d.id=${input.documentId}::uuid
    ON CONFLICT(owner_id,document_id) DO NOTHING RETURNING id`;
   return rows.length?reply({id:rows[0].id},201):reply({error:'Documento indisponível ou já possui processo.'},409);
  }
  const rows=await sql`SELECT santa_preview.decide_process(${owner},${input.processId}::uuid,${input.step},${input.decision},${input.note}) AS applied`;
  return rows[0]?.applied===true?reply({applied:true}):reply({error:'Processo indisponível, encerrado ou etapa alterada. Atualize a lista.'},409);
 }catch{return reply({error:'Não foi possível executar a operação.'},503);}
}
