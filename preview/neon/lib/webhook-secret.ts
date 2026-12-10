import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {uuid} from './validation';

const KEY_ID=/^[a-zA-Z0-9_-]{1,40}$/;
const BASE64URL=/^[A-Za-z0-9_-]+$/;
export type SecretContext={ownerId:string;destinationId:string;generationId:string};
export type EncryptedWebhookSecret={version:1;keyId:string;nonce:string;ciphertext:string;tag:string};

function decode(value:unknown,bytes:number):Buffer{
 if(typeof value!=='string'||value.length!==Math.ceil(bytes*8/6)||!BASE64URL.test(value))throw new Error('Invalid webhook secret material');
 const raw=Buffer.from(value,'base64url');
 if(raw.length!==bytes||raw.toString('base64url')!==value)throw new Error('Invalid webhook secret material');
 return raw;
}
function aad(context:SecretContext,keyId:string){
 if(typeof context.ownerId!=='string'||context.ownerId.length<1||context.ownerId.length>256||typeof context.destinationId!=='string'||!uuid.test(context.destinationId)||typeof context.generationId!=='string'||!uuid.test(context.generationId)||!KEY_ID.test(keyId))throw new Error('Invalid webhook secret context');
 return Buffer.from(JSON.stringify(['santa-webhook-secret',1,keyId,context.ownerId,context.destinationId.toLowerCase(),context.generationId.toLowerCase()]),'utf8');
}
function checkKey(key:Uint8Array){
 if(!(key instanceof Uint8Array)||key.length!==32)throw new Error('Invalid webhook encryption key');
}

/** Canonical, unpadded base64url of exactly 32 random bytes. */
export function parseWebhookKey(value:unknown):Buffer{return decode(value,32);}
export function generateWebhookSecret():Buffer{return randomBytes(32);}

export function encryptWebhookSecret(secret:Uint8Array,key:Uint8Array,keyId:string,context:SecretContext):EncryptedWebhookSecret{
 checkKey(secret);checkKey(key);
 const nonce=randomBytes(12);
 const cipher=createCipheriv('aes-256-gcm',key,nonce,{authTagLength:16});
 cipher.setAAD(aad(context,keyId));
 const ciphertext=Buffer.concat([cipher.update(secret),cipher.final()]);
 return {version:1,keyId,nonce:nonce.toString('base64url'),ciphertext:ciphertext.toString('base64url'),tag:cipher.getAuthTag().toString('base64url')};
}

/** No fallback to another key; altered ciphertext or context fails closed. */
export function decryptWebhookSecret(envelope:EncryptedWebhookSecret,key:Uint8Array,expectedKeyId:string,context:SecretContext):Buffer{
 checkKey(key);
 if(!envelope||envelope.version!==1||envelope.keyId!==expectedKeyId||!KEY_ID.test(expectedKeyId))throw new Error('Invalid webhook secret envelope');
 const nonce=decode(envelope.nonce,12),ciphertext=decode(envelope.ciphertext,32),tag=decode(envelope.tag,16);
 const decipher=createDecipheriv('aes-256-gcm',key,nonce,{authTagLength:16});
 decipher.setAAD(aad(context,expectedKeyId));decipher.setAuthTag(tag);
 // Do not return any plaintext until authentication succeeds.
 const partial=decipher.update(ciphertext);
 try{return Buffer.concat([partial,decipher.final()]);}finally{partial.fill(0);}
}
