import {cleanName,uuid} from './validation';
export const RETENTION_MODES={dated:'Prazo definido',permanent:'Guarda permanente',hold:'Bloqueio de descarte'} as const;
export const RETENTION_STATES={unclassified:'Não classificado',active:'Dentro do prazo',due:'Revisão necessária',permanent:'Guarda permanente',hold:'Bloqueio de descarte'} as const;
export type RetentionMode=keyof typeof RETENTION_MODES;
export type RetentionState=keyof typeof RETENTION_STATES;
export type RetentionEvent={id:string;revision:number;category:string;mode:RetentionMode;retain_until:string|null;reason:string;created_at:string};
export type RetentionRecord={id:string;title:string;state:RetentionState;policy:RetentionEvent|null};
export function retentionDate(value:unknown):string|null{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'2000-01-01'||value>'2099-12-31')return null;
 const d=new Date(value+'T00:00:00Z');
 return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value?value:null;
}
export function retentionInput(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 const category=cleanName(d.category,80),reason=cleanName(d.reason,500);
 if(typeof d.documentId!=='string'||!uuid.test(d.documentId)||typeof d.expectedRevision!=='number'||!Number.isInteger(d.expectedRevision)||d.expectedRevision<0||d.expectedRevision>99||!category||!reason)return null;
 if(d.mode!=='dated'&&d.mode!=='permanent'&&d.mode!=='hold')return null;
 const deadline=d.mode==='dated'?retentionDate(d.deadline):null;
 if(d.mode==='dated'&&!deadline)return null;
 if(d.mode!=='dated'&&d.deadline!==null)return null;
 return {documentId:d.documentId,expectedRevision:d.expectedRevision,category,reason,mode:d.mode,deadline};
}
