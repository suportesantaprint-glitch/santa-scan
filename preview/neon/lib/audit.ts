export const AUDIT_LABELS={
 folder_created:'Pasta criada',document_created:'Documento enviado',process_created:'Processo iniciado',
 step_approved:'Etapa aprovada',step_rejected:'Etapa rejeitada',process_cancelled:'Processo cancelado',document_accepted:'Aceite eletrônico registrado',retention_classified:'Classificação de temporalidade registrada',
} as const;
export type AuditKind=keyof typeof AUDIT_LABELS;
export type AuditEvent={event_id:string;kind:AuditKind;entity_id:string;document_id:string|null;title:string;created_at:string};
function date(value:string|null):string|null|undefined{
 if(value===null||value==='')return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'2000-01-01'||value>'2099-12-31')return undefined;
 const d=new Date(value+'T00:00:00Z');
 return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value?value:undefined;
}
export function auditFilter(params:URLSearchParams){
 const raw=params.get('kind')||'all';
 if(raw!=='all'&&!Object.hasOwn(AUDIT_LABELS,raw))return null;
 const from=date(params.get('from')),to=date(params.get('to'));
 if(from===undefined||to===undefined||(from&&to&&from>to))return null;
 const p=params.get('page')??'1';
 if(!/^[1-9]\d{0,2}$/.test(p)||Number(p)>100)return null;
 return {kind:raw==='all'?null:raw as AuditKind,from,to,page:Number(p),offset:(Number(p)-1)*25};
}
export function auditExport(events:AuditEvent[],filter:{kind:string;from:string;to:string;page:number}){
 return JSON.stringify({format:'santa-scan-audit-v1',scope:'histórico individual de homologação — página exibida',filter,events},null,2);
}
