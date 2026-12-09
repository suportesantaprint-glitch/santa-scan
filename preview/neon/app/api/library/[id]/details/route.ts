import { verifiedOwner } from '../../../../../lib/auth';
import { database } from '../../../../../lib/db';
import { uuid } from '../../../../../lib/validation';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export async function GET(_request:Request,context:{params:Promise<{id:string}>}){
  try{
    const owner=await verifiedOwner();
    if(!owner)return reply({error:'Sessão verificada obrigatória.'},401);
    const {id}=await context.params;
    if(!uuid.test(id))return reply({error:'Documento não encontrado.'},404);
    const rows=await database()`SELECT id,title,file_name,mime_type,sha256,created_at,indexed_text,octet_length(content) AS size FROM santa_preview.documents WHERE id=${id}::uuid AND owner_id=${owner} LIMIT 1`;
    return rows.length?reply({document:rows[0]}):reply({error:'Documento não encontrado.'},404);
  }catch{return reply({error:'Homologação indisponível.'},503);}
}
