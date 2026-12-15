import { PGlite } from '@electric-sql/pglite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, type Database } from '../server/postgres/db';
import { inspectGedAcl } from '../server/gedAclPreflight';

test('GED PostgreSQL preflight: workspace-scoped, bounded aggregate, no data changes', async () => {
  const engine = new PGlite();
  await engine.waitReady;
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      if (!values?.length && sql.includes(';')) { await engine.exec(sql); return { rows: [] }; }
      const result = await engine.query(sql, values);
      return { rows: result.rows };
    },
  };
  const db: Database = {
    ...client, close: () => engine.close(),
    async transaction(work) {
      await engine.exec('BEGIN');
      try { const result = await work(client); await engine.exec('COMMIT'); return result; }
      catch (error) { await engine.exec('ROLLBACK'); throw error; }
    },
  };
  try {
    await migrate(db);
    await db.query("INSERT INTO santa_companies(id,cnpj,name,owner_id) VALUES ('tenant_a','123','Tenant A','owner_a'), ('tenant_b','456','Tenant B','owner_b')");
    await db.query("INSERT INTO santa_users(id,company_id,username,display_name,password_hash,role,department,active) VALUES ('owner_a','tenant_a','admin','Admin','fixture','admin','TI',true)");
    const put = (workspace: string, kind: string, id: string, data: object) => db.query(
      'INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data) VALUES ($1,$2,$3,$4,$5,$6)',
      [`workspaces/${workspace}/${kind}/${id}`, workspace, `workspaces/${workspace}/${kind}`, id, kind, JSON.stringify(data)],
    );
    await put('tenant_a', 'folders', 'root', { workspaceId: 'tenant_a', accessRoles: ['admin','operador'], parentId: '' });
    await put('tenant_a', 'documents', 'valid', { workspaceId: 'tenant_a', folderId: 'root', version: 2, storagePath: 'workspaces/tenant_a/documents/valid/versions/1/a.pdf' });
    assert.equal((await inspectGedAcl(db, 'tenant_a')).compatible, true);
    await put('tenant_a', 'folders', 'bad_folder', { workspaceId: 'tenant_a', accessRoles: ['operador','invalid'], parentId: null });
    await put('tenant_a', 'documents', 'bad_doc', { workspaceId: 'tenant_a', folderId: 'missing', version: 1, storagePath: 'workspaces/tenant_b/documents/bad_doc/versions/1/secret.pdf', title: 'private_fixture_title' });
    await put('tenant_a', 'documents', 'local_doc', { workspaceId: 'tenant_a', folderId: 'root', version: 1 });
    await put('tenant_b', 'folders', 'foreign', { workspaceId: 'tenant_b', accessRoles: ['invalid'], parentId: null });
    const before = await db.query("SELECT path,data FROM santa_records ORDER BY path");
    const report = await inspectGedAcl(db, 'tenant_a');
    assert.equal(report.compatible, false);
    assert.equal(report.folders, 2);
    assert.equal(report.documents, 3);
    assert.equal(report.invalidRoles, 1);
    assert.equal(report.invalidHierarchy, 1);
    assert.equal(report.orphanDocuments, 1);
    assert.equal(report.invalidDocumentPaths, 1);
    assert.equal(report.legacyLocalDocuments, 1);
    assert.equal(report.ownerWithoutActiveAdminMembership, 0);
    assert.doesNotMatch(JSON.stringify(report), /tenant_a|tenant_b|private_fixture_title|bad_doc|secret\.pdf/);
    assert.deepEqual(await db.query("SELECT path,data FROM santa_records ORDER BY path"), before);
    await db.query("UPDATE santa_users SET active=false WHERE id='owner_a'");
    assert.equal((await inspectGedAcl(db, 'tenant_a')).ownerWithoutActiveAdminMembership, 1);
    await assert.rejects(() => inspectGedAcl(db, 'missing'), { status: 404 });
    await assert.rejects(() => inspectGedAcl(db, 'bad/id'), { status: 400 });
  } finally { await db.close(); }
});
