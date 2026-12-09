import {fileMime,MAX_BYTES,MAX_INDEX_TEXT,uuid} from './validation';
export type PreviewDetails={id:string;title:string;file_name:string;mime_type:string;sha256:string;created_at:string;indexed_text:string;size:number};
export function parsePreview(value:unknown,id:string):PreviewDetails{
 if(!value||typeof value!=='object'||!('document' in value)||!value.document||typeof value.document!=='object')throw new Error('Metadados inválidos.');
 const d=value.document as Record<string,unknown>;
 if(!uuid.test(id)||d.id!==id||typeof d.title!=='string'||d.title.length>200||typeof d.file_name!=='string'||d.file_name.length>180||
 typeof d.mime_type!=='string'||!['application/pdf','image/png','image/jpeg'].includes(d.mime_type)||
 typeof d.sha256!=='string'||! /^[a-f0-9]{64}$/.test(d.sha256)||typeof d.created_at!=='string'||typeof d.indexed_text!=='string'||d.indexed_text.length>MAX_INDEX_TEXT||
 typeof d.size!=='number'||!Number.isSafeInteger(d.size)||d.size<1||d.size>MAX_BYTES)throw new Error('Metadados inválidos.');
 return d as PreviewDetails;
}
export function validPreviewBytes(bytes:Uint8Array,details:PreviewDetails):boolean{
 return bytes.length===details.size&&fileMime(bytes)===details.mime_type;
}
export function previewZoom(value:number,delta:number){return Number.isFinite(value)&&Number.isFinite(delta)?Math.min(300,Math.max(25,value+delta)):100;}
export function previewRotation(value:number,delta:number){return Number.isFinite(value)&&Number.isFinite(delta)?((Math.round((value+delta)/90)*90)%360+360)%360:0;}
