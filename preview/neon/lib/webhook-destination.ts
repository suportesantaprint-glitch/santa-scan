import {cleanName,uuid} from './validation';

export const MAX_WEBHOOK_DESTINATIONS=10;

// Syntax validation only. Never treat a stored URL as safe to contact.
export function destinationUrl(value:unknown):string|null{
 if(typeof value!=='string'||value.length>1024||/[^\x21-\x7e]/.test(value)||/[\\?#]/.test(value))return null;
 const authority=value.match(/^https:\/\/([a-zA-Z0-9.-]+)(?::443)?(?:\/|$)/);
 if(!authority)return null;
 try{
  const url=new URL(value);
  const host=url.hostname;
  const labels=host.split('.');
  if(url.protocol!=='https:'||url.username||url.password||url.port||labels.length<2||host.length>253
   ||labels.some(label=>! /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
   ||! /^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)??'')
   ||['local','internal','localhost','test','invalid','example','onion','home','lan'].includes(labels.at(-1)??'')
   ||url.href.length>1024)return null;
  return url.href;
 }catch{return null;}
}

export function destinationInput(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 if(d.operation==='revoke'&&Object.keys(d).length===2&&typeof d.id==='string'&&uuid.test(d.id))return {operation:'revoke' as const,id:d.id};
 if(d.operation!=='create'||Object.keys(d).length!==4||d.confirmed!==true)return null;
 const label=cleanName(d.label,80),url=destinationUrl(d.url);
 return label&&url?{operation:'create' as const,label,url}:null;
}
