import { MAX_INDEX_TEXT } from './validation';
export const LANGUAGES = {por:'Português (Brasil)',spa:'Español',eng:'English','por+spa+eng':'Português (Brasil) + Español + English'} as const;
export type OcrLanguage = keyof typeof LANGUAGES;
export function languageCodes(value:OcrLanguage):string[] {
  if(!Object.hasOwn(LANGUAGES,value))throw new Error('Idioma inválido.');
  return value.split('+');
}
export function normalizeText(text:string){return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').trim();}
export function appendText(previous:string,next:string){
  const text=normalizeText([previous,normalizeText(next)].filter(Boolean).join('\n\n'));
  return {text:text.slice(0,MAX_INDEX_TEXT),truncated:text.length>MAX_INDEX_TEXT};
}
export function fitRaster(width:number,height:number,desired=1){
  if(![width,height,desired].every(n=>Number.isFinite(n)&&n>0))throw new Error('Dimensões inválidas.');
  const scale=Math.min(desired,4000/width,4000/height,Math.sqrt(8000000/(width*height)));
  return {scale,width:Math.max(1,Math.floor(width*scale)),height:Math.max(1,Math.floor(height*scale))};
}
