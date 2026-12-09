import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {verifiedOwner} from '../../../lib/auth';
import {database} from '../../../lib/db';
import {keyInput} from '../../../lib/integration';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export async function GET(){
 try{
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const rows=await database()`SELECT k.id,k.label,k.scope,k.created_at,k.expires_at,r.created_at AS revoked_at,
   COALESCE((SELECT u.total_requests FROM santa_preview.integration_usage u WHERE u.owner_id=k.owner_id AND u.key_id=k.id AND u.usage_day=(now() AT TIME ZONE 'UTC')::date),0) AS requests_today,
   (SELECT max(u.last_seen) FROM santa_preview.integration_usage u WHERE u.owner_id=k.owner_id AND u.key_id=k.id) AS last_seen,
   CASE WHEN r.key_id IS NOT NULL THEN 'revoked' WHEN k.expires_at<=now() THEN 'expired' ELSE 'active' END AS state
   FROM santa_preview.integration_keys k LEFT JOIN santa_preview.integration_revocations r ON r.owner_id=k.owner_id AND r.key_id=k.id
   WHERE k.owner_id=${owner} ORDER BY k.created_at DESC,k.id LIMIT 20`;
  return reply({keys:rows});
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
export async function POST(req:Request){
 try{
  if(req.headers.get('origin')!==new URL(req.url).origin)return reply({error:'Origem inválida.'},403);
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return reply({error:'Formato inválido.'},415);
  const reader=req.body?.getReader();if(!reader)return reply({error:'Corpo inválido.'},400);
  const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>2048){await reader.cancel();return reply({error:'Corpo acima do limite.'},413);}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  catch{return reply({error:'Corpo inválido.'},400);}finally{reader.releaseLock();}
  let value:unknown;try{value=JSON.parse(raw);}catch{return reply({error:'JSON inválido.'},400);}
  const input=keyInput(value);if(!input)return reply({error:'Operação inválida.'},400);
  const sql=database();
  if(input.operation==='revoke'){
   const rows=await sql`WITH target AS(SELECT id,owner_id FROM santa_preview.integration_keys WHERE id=${input.id}::uuid AND owner_id=${owner}), inserted AS(
    INSERT INTO santa_preview.integration_revocations(owner_id,key_id) SELECT owner_id,id FROM target ON CONFLICT DO NOTHING RETURNING key_id
   ) SELECT EXISTS(SELECT 1 FROM target) AS found`;
   return rows[0]?.found===true?reply({revoked:true}):reply({error:'Chave não encontrada.'},404);
  }
  const id=randomUUID(),secret=randomBytes(32).toString('base64url'),digest=createHash('sha256').update(secret,'utf8').digest('hex');
  const rows=await sql`INSERT INTO santa_preview.integration_keys(id,owner_id,slot,label,secret_hash,scope,expires_at)
    SELECT ${id}::uuid,${owner},s.slot,${input.label},${digest},${input.scope},now()+(${input.days}::integer*interval '1 day')
    FROM generate_series(1,20) s(slot) WHERE NOT EXISTS(SELECT 1 FROM santa_preview.integration_keys k WHERE k.owner_id=${owner} AND k.slot=s.slot)
    ORDER BY s.slot LIMIT 1 ON CONFLICT(owner_id,slot) DO NOTHING RETURNING id,expires_at`;
  if(!rows.length)return reply({error:'Limite de 20 chaves históricas atingido ou criação concorrente. Atualize a lista.'},409);
  return reply({id,token:'ss_preview_'+id+'.'+secret,expires_at:rows[0].expires_at},201);
 }catch{return reply({error:'Não foi possível executar a operação.'},503);}
}
