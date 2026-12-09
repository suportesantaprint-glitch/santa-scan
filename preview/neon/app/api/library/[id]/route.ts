import { verifiedOwner } from '../../../../lib/auth';
import { database } from '../../../../lib/db';
import { uuid } from '../../../../lib/validation';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(_req: Request, context: {params: Promise<{id:string}>}) {
  const headers = { 'Cache-Control':'no-store' };
  try {
    const owner = await verifiedOwner();
    if (!owner) return new Response('Não autorizado.',{status:401,headers});
    const { id } = await context.params;
    if (!uuid.test(id)) return new Response('Não encontrado.',{status:404,headers});
    const rows = await database()`SELECT file_name,encode(content,'base64') AS content FROM santa_preview.documents WHERE id=${id}::uuid AND owner_id=${owner} LIMIT 1`;
    if (!rows.length) return new Response('Não encontrado.',{status:404,headers});
    const bytes = Buffer.from(String(rows[0].content),'base64');
    const name = String(rows[0].file_name).replace(/[^a-zA-Z0-9_.-]/g,'_');
    return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+name+'"','X-Content-Type-Options':'nosniff'}});
  } catch { return new Response('Indisponível.',{status:503,headers}); }
}
