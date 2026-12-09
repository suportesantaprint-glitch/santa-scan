import {cleanName,uuid} from './validation';
export type Decision='approve'|'reject'|'cancel';
export function processInput(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 if(d.operation==='create'){
  const title=cleanName(d.title,120);
  if(!title||typeof d.documentId!=='string'||!uuid.test(d.documentId)||!Array.isArray(d.steps)||d.steps.length<1||d.steps.length>5)return null;
  const steps=d.steps.map(s=>cleanName(s,80));
  if(steps.some(s=>s===null)||new Set(steps.map(s=>s?.toLocaleLowerCase('pt-BR'))).size!==steps.length)return null;
  return {operation:'create' as const,title,documentId:d.documentId,steps:steps as string[]};
 }
 if(d.operation==='decide'){
  const decision=d.decision;
  if(typeof d.processId!=='string'||!uuid.test(d.processId)||typeof d.step!=='number'||!Number.isInteger(d.step)||d.step<1||d.step>5||(decision!=='approve'&&decision!=='reject'&&decision!=='cancel'))return null;
  const note=d.note===''||d.note===undefined?'':cleanName(d.note,500);
  if(note===null||(decision!=='approve'&&!note))return null;
  return {operation:'decide' as const,processId:d.processId,step:d.step,decision,note};
 }
 return null;
}
