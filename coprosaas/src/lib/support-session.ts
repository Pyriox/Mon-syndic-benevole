import 'server-only';

// ============================================================
// Sessions de support (« se connecter en tant que »)
//
// Le lien remis à l'admin contient le jeton de connexion chiffré : il ne peut
// être consommé que par /auth/support, qui marque la session ouverte avec un
// cookie chiffré lié à son identifiant (claim session_id). Le marquage suit
// donc cette session, et aucune autre.
// ============================================================
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';

export const SUPPORT_COOKIE = 'support_session';
export const SUPPORT_LINK_TTL_MS = 15 * 60_000;

export type SupportLink = {
  tokenHash: string;
  targetUserId: string;
  adminId: string;
  adminEmail: string;
  expiresAt: number;
};

export type SupportSession = { sessionId: string; adminId: string; adminEmail: string };

type Purpose = 'link' | 'session';

function encryptionKey() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY manquante');
  return createHash('sha256').update(`support-session:${secret}`).digest();
}

function seal(purpose: Purpose, payload: object): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv).setAAD(Buffer.from(purpose));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function unseal<T>(purpose: Purpose, value: string): T | null {
  try {
    const raw = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), raw.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(purpose))
      .setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}

export const sealSupportLink = (link: SupportLink) => seal('link', link);
export const sealSupportSession = (session: SupportSession) => seal('session', session);

/** Contenu d'un lien de support, ou `null` s'il est falsifié ou expiré. */
export function openSupportLink(value: string): SupportLink | null {
  const link = unseal<SupportLink>('link', value);
  return link && link.expiresAt > Date.now() ? link : null;
}

/** Session de support de la requête courante, ou `null` pour une session normale. */
export async function getSupportSession(): Promise<SupportSession | null> {
  const raw = (await cookies()).get(SUPPORT_COOKIE)?.value;
  if (!raw) return null;
  const session = unseal<SupportSession>('session', raw);
  if (!session) return null;
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.session_id === session.sessionId ? session : null;
}
