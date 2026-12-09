import {cleanName,uuid} from './validation';
export const INTEGRATION_SCOPES={'documents:read':'Metadados dos documentos','processes:read':'Situação dos processos'} as const;
export type Scope=keyof typeof INTEGRATION_SCOPES;
export function keyInput(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 if(d.operation==='revoke'&&typeof d.id==='string'&&uuid.test(d.id))return {operation:'revoke' as const,id:d.id};
 const label=cleanName(d.label,80);
 if(d.operation!=='create'||!label||d.confirmed!==true||(d.scope!=='documents:read'&&d.scope!=='processes:read')||typeof d.days!=='number'||!Number.isInteger(d.days)||d.days<1||d.days>30)return null;
 return {operation:'create' as const,label,scope:d.scope,days:d.days};
}
export function bearerToken(header:string|null){
 const m=header?.match(/^Bearer ss_preview_([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.([A-Za-z0-9_-]{43})$/i);
 return m?{id:m[1].toLowerCase(),secret:m[2]}:null;
}
export function integrationPage(params:URLSearchParams){
 const value=params.get('page')??'1';
 if(!/^[1-9]\d{0,2}$/.test(value)||Number(value)>100)return null;
 return {page:Number(value),offset:(Number(value)-1)*25};
}
