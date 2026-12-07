/**
 * Reciclagem: ao apagar de vez, os ficheiros do kit da marca e do briefing têm de
 * sair todos, agrupados pelo bucket onde estão guardados.
 */
import { describe, expect, it } from 'vitest';
import { trashBucketPaths } from './lead-trash';

const linha = (kits: string[], briefings: string[]) => ({
  snapshot: {
    children: {
      lead_brand_kits: kits.length ? [{ files: kits.map((path) => ({ path })) }] : [],
      project_briefings: briefings.length ? [{ files: briefings.map((path) => ({ path })) }] : [],
    },
  },
});

describe('trashBucketPaths', () => {
  it('não devolve nada quando não há ficheiros', () => {
    expect(trashBucketPaths([]).size).toBe(0);
    expect(trashBucketPaths([{ snapshot: null }, linha([], [])]).size).toBe(0);
  });

  it('separa os ficheiros por bucket', () => {
    const buckets = trashBucketPaths([linha(['logo.svg'], ['briefing.pdf'])]);
    expect(buckets.get('brand-kits')).toEqual(['logo.svg']);
    expect(buckets.get('project-files')).toEqual(['briefing.pdf']);
  });

  it('junta os ficheiros de vários leads no mesmo bucket', () => {
    const buckets = trashBucketPaths([linha(['a.svg'], []), linha(['b.svg'], []), linha(['c.svg'], [])]);
    expect(buckets.get('brand-kits')).toEqual(['a.svg', 'b.svg', 'c.svg']);
    expect(buckets.has('project-files')).toBe(false);
  });
});
