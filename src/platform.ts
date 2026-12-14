export { auth } from './auth';
export { db, functions } from './data/store';
export enum OperationType { CREATE = 'create', UPDATE = 'update', DELETE = 'delete', LIST = 'list', GET = 'get', WRITE = 'write' }
export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  console.error('Erro de dados:', operationType, path);
  throw error instanceof Error ? error : new Error('Falha ao acessar dados da empresa.');
}
