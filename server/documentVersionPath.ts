const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const OBJECT_NAME = /^[a-zA-Z0-9_.-]{1,240}$/;
export function storageVersion(workspaceId:string,docId:string,requested:number,storagePath:unknown):number|null {
  if(!SAFE_ID.test(workspaceId)||!SAFE_ID.test(docId)||!Number.isSafeInteger(requested)||requested<1||requested>999||typeof storagePath!=='string') return null;
  const prefix=`workspaces/${workspaceId}/documents/${docId}/versions/`;
  if(!storagePath.startsWith(prefix))return null;
  const parts=storagePath.slice(prefix.length).split('/');
  if(parts.length!==2||! /^[1-9]\d{0,2}$/.test(parts[0])||!OBJECT_NAME.test(parts[1])||parts[1]==='.'||parts[1]==='..')return null;
  const number=Number(parts[0]);
  return number<=requested?number:null;
}
export function isSharedRevisionOrigin(input:{workspaceId:string;docId:string;originVersion:number;storagePath:string;sha256:unknown;origin:unknown}):boolean {
  if(!input.origin||typeof input.origin!=='object'||typeof input.sha256!=='string'||! /^[a-fA-F0-9]{64}$/.test(input.sha256))return false;
  const origin=input.origin as Record<string,unknown>;
  return origin.workspaceId===input.workspaceId&&origin.docId===input.docId&&origin.versionNumber===input.originVersion&&origin.storagePath===input.storagePath&&typeof origin.sha256==='string'&&origin.sha256.toLowerCase()===input.sha256.toLowerCase();
}
