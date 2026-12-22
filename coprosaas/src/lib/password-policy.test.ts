import { describe, expect, it } from 'vitest';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, getPasswordPolicyError } from './password-policy';

describe('getPasswordPolicyError', () => {
  it('refuse un mot de passe trop court', () => {
    expect(getPasswordPolicyError('a'.repeat(PASSWORD_MIN_LENGTH - 1))).toContain(String(PASSWORD_MIN_LENGTH));
  });

  it('accepte une phrase de passe sans règle de composition', () => {
    expect(getPasswordPolicyError('correct cheval batterie agrafe')).toBeNull();
    expect(getPasswordPolicyError('a'.repeat(PASSWORD_MIN_LENGTH))).toBeNull();
  });

  it('compte les caractères Unicode comme un seul caractère', () => {
    expect(getPasswordPolicyError('😀'.repeat(PASSWORD_MIN_LENGTH))).toBeNull();
  });

  it('refuse un mot de passe trop long', () => {
    expect(getPasswordPolicyError('a'.repeat(PASSWORD_MAX_LENGTH + 1))).not.toBeNull();
  });
});
