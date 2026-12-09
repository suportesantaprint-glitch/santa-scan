export const ACCEPTANCE_VERSION=1;
export const ACCEPTANCE_DECLARATION='Declaro que tive acesso ao arquivo identificado pelo SHA-256 exibido e registro meu aceite eletrônico nesta conta de homologação.';
export function acceptanceInput(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 if(d.accepted!==true||d.declarationVersion!==ACCEPTANCE_VERSION||typeof d.sha256!=='string'||! /^[a-f0-9]{64}$/.test(d.sha256))return null;
 return {sha256:d.sha256,declarationVersion:ACCEPTANCE_VERSION};
}
export type AcceptanceReceipt={id:string;document_id:string;document_sha256:string;declaration_version:number;created_at:string};
