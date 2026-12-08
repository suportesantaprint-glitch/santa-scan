# Santa Scan — Security Specification (Phase 0)

## 1. Data Invariants
1. **Tenant Isolation**: Every document, folder, workflow, signature request, retention policy, and audit log must carry `workspaceId` matching its parent `/workspaces/{workspaceId}` path and may only be read or mutated by verified active members of that workspace.
2. **Identity Integrity**: No user may spoof `ownerId`, `authorId`, `actorId`, or `requesterId`; all creator/actor fields must equal `request.auth.uid`.
3. **Privilege Escalation Prevention**: Users cannot self-assign `role: "admin"` on `/users/{userId}` or `/workspaces/{workspaceId}/members/{memberId}` unless they are the bootstrapped administrator (`suporte.santaprint@gmail.com` verified) or creating a brand-new workspace they own.
4. **PII Isolation**: User email addresses reside exclusively at `/users/{userId}/private/info` and are readable only by the owner or global admin.
5. **Check-out Lock Integrity**: When a GED document is checked out (`checkedOutBy != ""`), only the locking user or a workspace manager/admin may edit metadata, publish a new version, or check it back in.
6. **Temporal Integrity & Immutability**: `createdAt` and `updatedAt` must equal `request.time`; `createdAt` and `ownerId`/`workspaceId` are immutable after creation.
7. **Audit Log Immutability**: `auditLogs` entries can never be updated or deleted once recorded.
8. **Terminal State Locking**: Completed workflows (`aprovado`, `reprovado`, `cancelado`), finalized signature envelopes (`assinado`, `recusado`), and purged documents (`expurgo`) cannot be modified by standard operators.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on User Profile**: Creating `/users/u1` with extra `isAdmin: true` field -> `PERMISSION_DENIED` (`hasOnly` check).
2. **Self-Assigned Admin Role**: Non-bootstrapped user creating `/users/u1` with `role: "admin"` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` attempting document create -> `PERMISSION_DENIED`.
4. **Cross-Tenant Document Read/List**: Member of `ws_A` querying `/workspaces/ws_B/documents` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Document**: Creating a document with `ownerId: "other_uid"` -> `PERMISSION_DENIED`.
6. **Client Timestamp Spoofing**: Creating a document with hardcoded past `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
7. **ID Poisoning**: Creating a document at `/workspaces/ws_1/documents/invalid$id` or > 128 chars -> `PERMISSION_DENIED` (`isValidId`).
8. **Check-out Lock Bypass**: Operator B trying to edit a document currently checked out by Operator A -> `PERMISSION_DENIED`.
9. **Terminal Workflow Re-opening**: Operator attempting to update a `workflowInstances` document whose status is `aprovado` -> `PERMISSION_DENIED`.
10. **Audit Log Tampering**: Any user attempting `update` or `delete` on `/workspaces/ws_1/auditLogs/log_1` -> `PERMISSION_DENIED`.
11. **PII Scraping**: Signed-in non-owner user reading `/users/other_uid/private/info` -> `PERMISSION_DENIED`.
12. **Unbounded Array / Resource Exhaustion**: Sending 25 tags in `document.tags` or 20,001-char `ocrText` -> `PERMISSION_DENIED`.
