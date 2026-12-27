import { describe, expect, it } from 'vitest';
import { asTrimmedString, isUuid, readJsonObject } from './api-body';

function req(body: string) {
  return new Request('http://localhost/api', { method: 'POST', body });
}

describe('readJsonObject', () => {
  it('renvoie un objet valide', async () => {
    expect(await readJsonObject(req('{"a":1}'))).toEqual({ a: 1 });
  });

  it.each(['not json', 'null', '[1]', '"x"', ''])('renvoie null pour %j', async (raw) => {
    expect(await readJsonObject(req(raw))).toBeNull();
  });
});

describe('asTrimmedString / isUuid', () => {
  it('ignore les valeurs non texte', () => {
    expect(asTrimmedString('  a ')).toBe('a');
    expect(asTrimmedString(42)).toBe('');
  });

  it('valide le format UUID', () => {
    expect(isUuid('123e4567-e89b-12d3-a456-426614174000')).toBe(true);
    expect(isUuid('../etc')).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});
