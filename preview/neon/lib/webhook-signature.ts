import {createHmac,timingSafeEqual} from 'node:crypto';

export const WEBHOOK_MAX_BYTES=64*1024;
export const WEBHOOK_MAX_SKEW_SECONDS=300;
const deliveryPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const timestampPattern=/^[1-9][0-9]{0,9}$/;
const signaturePattern=/^v1=[0-9a-f]{64}$/;

function validInput(secret:Uint8Array,deliveryId:string,timestamp:string,body:Uint8Array){
 return secret instanceof Uint8Array&&secret.byteLength===32
  &&typeof deliveryId==='string'&&deliveryPattern.test(deliveryId)
  &&typeof timestamp==='string'&&timestampPattern.test(timestamp)
  &&body instanceof Uint8Array&&body.byteLength>0&&body.byteLength<=WEBHOOK_MAX_BYTES;
}
function digest(secret:Uint8Array,deliveryId:string,timestamp:string,body:Uint8Array){
 return createHmac('sha256',secret).update(`v1.${timestamp}.${deliveryId}.`,'utf8').update(body).digest();
}

/** Sign the exact bytes sent over HTTP; never reserialize after signing. */
export function signWebhook(secret:Uint8Array,deliveryId:string,timestampSeconds:number,body:Uint8Array){
 const timestamp=String(timestampSeconds);
 if(!Number.isSafeInteger(timestampSeconds)||!validInput(secret,deliveryId,timestamp,body))throw new TypeError('Invalid webhook signing input');
 return {
  'Content-Type':'application/json',
  'Santa-Webhook-Id':deliveryId,
  'Santa-Webhook-Timestamp':timestamp,
  'Santa-Webhook-Signature':`v1=${digest(secret,deliveryId,timestamp,body).toString('hex')}`,
 } as const;
}

/** Verify integrity and freshness. The receiver must separately deduplicate delivery IDs. */
export function verifyWebhook(secret:Uint8Array,deliveryId:string|null,timestamp:string|null,signature:string|null,body:Uint8Array,nowSeconds:number):boolean{
 if(deliveryId===null||timestamp===null||typeof signature!=='string'||!signaturePattern.test(signature)
  ||!validInput(secret,deliveryId,timestamp,body)||!Number.isSafeInteger(nowSeconds)||nowSeconds<=0
  ||Math.abs(nowSeconds-Number(timestamp))>WEBHOOK_MAX_SKEW_SECONDS)return false;
 return timingSafeEqual(digest(secret,deliveryId,timestamp,body),Buffer.from(signature.slice(3),'hex'));
}
