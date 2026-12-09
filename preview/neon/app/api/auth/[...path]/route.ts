import { authServer } from '../../../../lib/auth';
export const dynamic = 'force-dynamic';
type Handler = ReturnType<ReturnType<typeof authServer>['handler']>['GET'];
export const GET: Handler = (...args) => authServer().handler().GET(...args);
export const POST: Handler = (...args) => authServer().handler().POST(...args);
export const PUT: Handler = (...args) => authServer().handler().PUT(...args);
export const DELETE: Handler = (...args) => authServer().handler().DELETE(...args);
export const PATCH: Handler = (...args) => authServer().handler().PATCH(...args);
