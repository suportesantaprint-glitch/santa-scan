import {verifiedOwner} from '../../../../../lib/auth';
import {database} from '../../../../../lib/db';
import {uuid} from '../../../../../lib/validation';
import {acceptanceInput,ACCEPTANCE_VERSION} from '../../../../../lib/acceptance';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
async function receipt(owner:string,id:string){
 const rows=await database()`SELECT d.id AS document_id,d.sha256 AS current_sha,
  (SELECT jsonb_build_object('id',a.id,'document_id',a.document_id,'document_sha256',a.document_sha256,'declaration_version',a.declaration_version,'created_at',a.created_at)
   FROM santa_preview.document_acceptances a WHERE a.owner_id=d.owner_id AND a.document_id=d.id AND a.document_sha256=d.sha256 AND a.declaration_version=${ACCEPTANCE_VERSION}) AS receipt
  FROM santa_preview.documents d WHERE d.owner_id=${owner} AND d.id=${id}::uuid LIMIT 1`;
 return rows[0]??null;
}
export async function GET(_request:Request,context:Context){
 try{
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const {id}=await context.params;if(!uuid.test(id))return reply({error:'Documento não encontrado.'},404);
  const row=await receipt(owner,id);return row?reply({receipt:row.receipt}):reply({error:'Documento não encontrado.'},404);
 }catch{return reply({error:'Homologação indisponível.'},503);}
}
export async function POST(req:Request,context:Context){
 try{
  if(req.headers.get('origin')!==new URL(req.url).origin)return reply({error:'Origem inválida.'},403);
  const owner=await verifiedOwner();if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
  const {id}=await context.params;if(!uuid.test(id))return reply({error:'Documento não encontrado.'},404);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return reply({error:'Formato inválido.'},415);
  const reader=req.body?.getReader();if(!reader)return reply({error:'Corpo inválido.'},400);
  let raw='',size=0;const decoder=new TextDecoder('utf-8',{fatal:true});
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>2048){await reader.cancel();return reply({error:'Corpo acima do limite.'},413);}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  catch{return reply({error:'Corpo inválido.'},400);}finally{reader.releaseLock();}
  let value:unknown;try{value=JSON.parse(raw);}catch{return reply({error:'JSON inválido.'},400);}
  const input=acceptanceInput(value);if(!input)return reply({error:'É necessário confirmar explicitamente o aceite e o hash.'},400);
  const sql=database();
  const rows=await sql`SELECT santa_preview.accept_document(${owner},${id}::uuid,${input.sha256},${input.declarationVersion}) AS applied`;
  const row=await receipt(owner,id);
  if(!row)return reply({error:'Documento não encontrado.'},404);
  if(row.current_sha!==input.sha256||!row.receipt)return reply({error:'O arquivo não pôde ser confirmado. Reabra o documento.'},409);
  return reply({receipt:row.receipt},rows[0]?.applied===true?201:200);
 }catch{return reply({error:'Não foi possível registrar o aceite.'},503);}
}
