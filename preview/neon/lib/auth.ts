import 'server-only';
import { createNeonAuth } from '@neon/auth/next/server';

export function authServer() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (process.env.SANTA_SCAN_MODE !== 'neon-preview' || !baseUrl || !secret || secret.length < 32) {
    throw new Error('Ambiente de homologação não configurado.');
  }
  return createNeonAuth({ baseUrl, cookies: { secret } });
}

export async function verifiedOwner(): Promise<string | null> {
  const { data } = await authServer().getSession();
  const user = data?.user;
  return user?.emailVerified === true && typeof user.id === 'string' && user.id.length > 0 && user.id.length <= 256 ? user.id : null;
}
