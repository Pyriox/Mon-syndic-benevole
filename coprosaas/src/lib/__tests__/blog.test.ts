import { describe, expect, it } from 'vitest';
import { posts } from '../blog';

describe('années des guides', () => {
  it('ne laisse aucun marqueur d’année non remplacé', () => {
    expect(JSON.stringify(posts)).not.toContain('{annee}');
  });
});
