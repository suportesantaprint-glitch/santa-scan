import type { FirebaseOptions } from 'firebase/app';

export const TARGET_PROJECT_ID = 'gen-lang-client-0988107998';
export const DATABASE_ID = 'ai-studio-f1fb0f12-d9dc-4404-b301-c064093c50ee';
export type WebConfig = FirebaseOptions & { firestoreDatabaseId: string };

export function resolveWebConfig(legacy: WebConfig, configured?: string): WebConfig {
  if (configured === undefined || configured === '') return legacy;
  if (!configured.trim()) throw new Error('Configuração web Firebase vazia.');
  let raw: unknown;
  try { raw = JSON.parse(configured); } catch { throw new Error('Configuração web Firebase inválida.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Configuração web Firebase inválida.');
  const data = raw as Record<string, unknown>;
  if (data.projectId !== TARGET_PROJECT_ID) throw new Error('Projeto Firebase de destino incorreto.');
  for (const key of ['apiKey', 'appId', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId']) {
    if (typeof data[key] !== 'string' || !(data[key] as string).trim()) throw new Error('Configuração web Firebase incompleta.');
  }
  if (!/^1:[0-9]+:web:[a-zA-Z0-9]+$/.test(data.appId as string) || (data.appId as string).split(':')[1] !== data.messagingSenderId || data.authDomain !== TARGET_PROJECT_ID + '.firebaseapp.com') {
    throw new Error('A configuração deve pertencer ao aplicativo web registrado no projeto de destino.');
  }
  if ('firestoreDatabaseId' in data && data.firestoreDatabaseId !== DATABASE_ID) throw new Error('Banco Firestore incompatível com as Functions e regras atuais.');
  return {
    projectId: data.projectId as string, apiKey: data.apiKey as string, appId: data.appId as string,
    authDomain: data.authDomain as string, storageBucket: data.storageBucket as string,
    messagingSenderId: data.messagingSenderId as string,
    firestoreDatabaseId: DATABASE_ID,
  };
}

/** Avoid enabling email registration against the legacy project before the coordinated cutover. */
export function emailAuthEnabled(config: WebConfig): boolean { return config.projectId === TARGET_PROJECT_ID; }
