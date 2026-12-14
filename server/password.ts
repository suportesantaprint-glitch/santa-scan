import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);

export function normalizeCnpj(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value.toUpperCase().replace(/[.\/\-\s]/g, '');
  if (!/^[A-Z0-9]{12}\d{2}$/.test(normalized) || /^(.)\1{13}$/.test(normalized)) return '';
  const digit = (base: string) => {
    let weight = 2, sum = 0;
    for (let i = base.length - 1; i >= 0; i--) {
      sum += (base.charCodeAt(i) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const remainder = sum % 11;
    return String(remainder < 2 ? 0 : 11 - remainder);
  };
  const base = normalized.slice(0, 12);
  const first = digit(base);
  return normalized === base + first + digit(base + first) ? normalized : '';
}

export function normalizeUsername(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value.normalize('NFKC').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._@-]{1,79}$/.test(normalized) ? normalized : '';
}

export const accountId = (cnpj: string, username: string) => createHash('sha256').update(`${cnpj}:${username}`).digest('hex');

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12 || password.length > 256) throw new Error('A senha deve ter entre 12 e 256 caracteres.');
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64) as Buffer;
  return `scrypt$${salt}$${key.toString('hex')}`;
}

// Constant-work fallback avoids a fast response for unknown accounts.
const dummy = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`;
export async function verifyPassword(password: string, encoded: unknown): Promise<boolean> {
  const valid = typeof encoded === 'string' && /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(encoded);
  const [, salt, expected] = (valid ? encoded as string : dummy).split('$');
  const key = await derive(password, salt, 64) as Buffer;
  return timingSafeEqual(key, Buffer.from(expected, 'hex')) && valid;
}
