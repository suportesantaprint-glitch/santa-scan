import {randomUUID} from 'node:crypto';
import {verifiedOwner} from '../../../lib/auth';
import {database} from '../../../lib/db';
import {destinationInput,MAX_WEBHOOK_DESTINATIONS} from '../../../lib/webhook-destination';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export async function GET(){
 try{
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const rows=await database()`SELECT d.id,d.label,d.endpoint_url,d.created_at,r.created_at AS revoked_at,
   CASE WHEN r.destination_id IS NULL THEN 'pending' ELSE 'revoked' END AS state
   FROM santa_preview.webhook_destinations d LEFT JOIN santa_preview.webhook_revocations r ON r.owner_id=d.owner_id AND r.destination_id=d.id
   WHERE d.owner_id=${owner} ORDER BY d.created_at DESC,d.id LIMIT ${MAX_WEBHOOK_DESTINATIONS}`;
  return reply({destinations:rows});
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
export async function POST(req:Request){
 try{
  if(req.headers.get('origin')!==new URL(req.url).origin)return reply({error:'Origem inválida.'},403);
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return reply({error:'Formato inválido.'},415);
  const reader=req.body?.getReader();if(!reader)return reply({error:'Corpo inválido.'},400);
  const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>4096){await reader.cancel();return reply({error:'Corpo acima do limite.'},413);}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  catch{return reply({error:'Corpo inválido.'},400);}finally{reader.releaseLock();}
  let value:unknown;try{value=JSON.parse(raw);}catch{return reply({error:'JSON inválido.'},400);}
  const input=destinationInput(value);if(!input)return reply({error:'Operação ou endereço HTTPS inválido.'},400);
  const sql=database();
  if(input.operation==='revoke'){
   const rows=await sql`WITH target AS(SELECT id,owner_id FROM santa_preview.webhook_destinations WHERE id=${input.id}::uuid AND owner_id=${owner}), inserted AS(
    INSERT INTO santa_preview.webhook_revocations(owner_id,destination_id) SELECT owner_id,id FROM target ON CONFLICT DO NOTHING RETURNING destination_id
   ) SELECT EXISTS(SELECT 1 FROM target) AS found`;
   return rows[0]?.found===true?reply({revoked:true}):reply({error:'Destino não encontrado.'},404);
  }
  const id=randomUUID();
  const rows=await sql`INSERT INTO santa_preview.webhook_destinations(id,owner_id,slot,label,endpoint_url)
    SELECT ${id}::uuid,${owner},s.slot,${input.label},${input.url}
    FROM generate_series(1,${MAX_WEBHOOK_DESTINATIONS}::integer) s(slot)
    WHERE NOT EXISTS(SELECT 1 FROM santa_preview.webhook_destinations d WHERE d.owner_id=${owner} AND d.slot=s.slot)
    ORDER BY s.slot LIMIT 1 ON CONFLICT DO NOTHING RETURNING id`;
  if(!rows.length)return reply({error:'Destino já cadastrado, limite histórico atingido ou criação concorrente.'},409);
  return reply({id,state:'pending'},201);
 }catch{return reply({error:'Não foi possível executar a operação.'},503);}
}
