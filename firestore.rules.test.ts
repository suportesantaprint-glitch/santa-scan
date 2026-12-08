/**
 * Santa Scan — Firestore Rules Security Test Suite Specification (Dirty Dozen)
 * Verifies all 12 adversarial payloads against the hardened ruleset.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED' | 'ALLOW';
}

export const dirtyDozenTests: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Shadow Field Injection on User Profile',
    operation: 'create',
    path: '/users/user_1',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: {
      displayName: 'Operador',
      role: 'operador',
      department: 'Fiscal',
      activeWorkspaceId: 'ws_1',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Self-Assigned Admin Role on User Registration',
    operation: 'create',
    path: '/users/user_1',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: {
      displayName: 'Operador',
      role: 'admin',
      department: 'TI',
      activeWorkspaceId: 'ws_1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Unverified Email Write Blocked',
    operation: 'create',
    path: '/workspaces/ws_1/documents/doc_1',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: false },
    payload: { title: 'NF-001' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Cross-Tenant Document Scraping Blocked',
    operation: 'list',
    path: '/workspaces/ws_other/documents',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'Identity Spoofing on Document Creation',
    operation: 'create',
    path: '/workspaces/ws_1/documents/doc_1',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: { ownerId: 'user_victim', title: 'Contrato' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Client Timestamp Spoofing Blocked',
    operation: 'create',
    path: '/workspaces/ws_1/documents/doc_1',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: { ownerId: 'user_1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Path Variable ID Poisoning Blocked',
    operation: 'create',
    path: '/workspaces/ws_1/documents/invalid$doc!id',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: { ownerId: 'user_1', title: 'Test' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Check-out Lock Bypass Blocked',
    operation: 'update',
    path: '/workspaces/ws_1/documents/doc_locked_by_u2',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: { title: 'Tentativa sem lock' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Terminal Workflow State Re-opening Blocked',
    operation: 'update',
    path: '/workspaces/ws_1/workflowInstances/wf_aprovado',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: { status: 'em_andamento' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Immutable Audit Log Deletion Blocked',
    operation: 'delete',
    path: '/workspaces/ws_1/auditLogs/log_1',
    auth: { uid: 'admin_1', email: 'suporte.santaprint@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'PII Email Leakage Blocked',
    operation: 'get',
    path: '/users/user_victim/private/info',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'Unbounded Array Resource Exhaustion Blocked',
    operation: 'create',
    path: '/workspaces/ws_1/documents/doc_big',
    auth: { uid: 'user_1', email: 'op@empresa.com', email_verified: true },
    payload: {
      tags: Array.from({ length: 25 }, (_, i) => `tag_${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
];
