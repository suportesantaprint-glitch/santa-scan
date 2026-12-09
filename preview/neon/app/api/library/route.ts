import { createHash } from 'node:crypto';
import { verifiedOwner } from '../../../lib/auth';
import { database } from '../../../lib/db';
import { cleanName, fileMime, MAX_BYTES, safeFileName, uuid, indexText, searchText } from '../../../lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}
function sameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  return origin !== null && origin === new URL(req.url).origin;
}
export async function GET(req: Request) {
  try {
    const owner = await verifiedOwner();
    if (!owner) return reply({ error: 'Sessão verificada obrigatória.' },401);
    const query = searchText(new URL(req.url).searchParams.get('q'));
    if (query === null) return reply({error:'Pesquisa inválida. Máximo de 160 caracteres.'},400);
    const sql = database();
    const [folders, documents] = await Promise.all([
      sql`SELECT id, name, created_at FROM santa_preview.folders WHERE owner_id = ${owner} ORDER BY created_at DESC LIMIT 100`,
      query ? sql`SELECT id, folder_id, title, file_name, mime_type, sha256, created_at, octet_length(content) AS size, indexed_text <> '' AS indexed FROM santa_preview.documents WHERE owner_id = ${owner} AND search_vector @@ plainto_tsquery('pg_catalog.portuguese'::regconfig,${query}) ORDER BY ts_rank(search_vector,plainto_tsquery('pg_catalog.portuguese'::regconfig,${query})) DESC,created_at DESC,id LIMIT 100` :
      sql`SELECT id, folder_id, title, file_name, mime_type, sha256, created_at, octet_length(content) AS size, indexed_text <> '' AS indexed FROM santa_preview.documents WHERE owner_id = ${owner} ORDER BY created_at DESC,id LIMIT 100`,
    ]);
    return reply({ folders, documents });
  } catch { return reply({ error: 'Homologação indisponível.' },503); }
}
export async function POST(req: Request) {
  try {
    if (!sameOrigin(req)) return reply({ error: 'Origem inválida.' },403);
    const owner = await verifiedOwner();
    if (!owner) return reply({ error: 'Sessão verificada obrigatória.' },401);
    const contentLength = Number(req.headers.get('content-length'));
    if (!Number.isFinite(contentLength) || contentLength <= 0 || contentLength > MAX_BYTES + 131072) return reply({ error: 'Envio inválido ou superior ao limite.' },413);
    const sql = database();
    const form = await req.formData();
    const operation = form.get('operation');
    if (operation === 'folder') {
      const name = cleanName(form.get('name'),120);
      if (!name) return reply({error:'Nome inválido.'},400);
      const rows = await sql`INSERT INTO santa_preview.folders (owner_id,name) SELECT ${owner},${name} WHERE (SELECT count(*) FROM santa_preview.folders WHERE owner_id=${owner}) < 100 RETURNING id`;
      return rows.length ? reply({id:rows[0].id},201) : reply({error:'Limite de pastas atingido.'},409);
    }
    if (operation !== 'document') return reply({error:'Operação inválida.'},400);
    const folder = form.get('folder');
    const title = cleanName(form.get('title'),200);
    const file = form.get('file');
    const indexed = indexText(form.get('indexed_text'));
    if (indexed === null) return reply({error:'Texto de indexação inválido. Máximo de 20.000 caracteres.'},400);
    if (typeof folder !== 'string' || !uuid.test(folder) || !title || !(file instanceof File) || file.size > MAX_BYTES || file.size === 0) return reply({error:'Documento inválido. Limite: 1 MiB.'},400);
    const bytes = Buffer.from(await file.arrayBuffer());
    const mime = fileMime(bytes);
    if (!mime) return reply({error:'Apenas PDF, PNG ou JPEG.'},415);
    const name = safeFileName(file.name,mime);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const rows = await sql`INSERT INTO santa_preview.documents (owner_id,folder_id,title,file_name,mime_type,sha256,content,indexed_text)
      SELECT ${owner},id,${title},${name},${mime},${sha},decode(${bytes.toString('base64')},'base64'),${indexed} FROM santa_preview.folders
      WHERE id=${folder}::uuid AND owner_id=${owner} AND (SELECT count(*) FROM santa_preview.documents WHERE owner_id=${owner}) < 100
      RETURNING id`;
    return rows.length ? reply({id:rows[0].id},201) : reply({error:'Pasta indisponível ou limite de documentos atingido.'},409);
  } catch { return reply({ error: 'Não foi possível salvar.' },503); }
}
