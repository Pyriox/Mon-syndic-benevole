// Politique de mot de passe (NIST SP 800-63B-4 : la longueur prime, pas de règle de composition).
// À garder alignée avec la longueur minimale configurée dans Supabase Auth.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_HINT = `${PASSWORD_MIN_LENGTH} caractères minimum — une phrase de passe fonctionne très bien.`;

/** Retourne un message d'erreur, ou null si le mot de passe est conforme. */
export function getPasswordPolicyError(password: string): string | null {
  const length = [...password].length;
  if (length < PASSWORD_MIN_LENGTH) {
    return `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`;
  }
  if (length > PASSWORD_MAX_LENGTH) {
    return `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`;
  }
  return null;
}
