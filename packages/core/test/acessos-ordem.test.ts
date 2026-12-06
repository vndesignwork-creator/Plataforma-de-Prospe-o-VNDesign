import { describe, expect, it } from 'vitest';
import { LeadAccessReorderSchema } from '../src/brand-kit';

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

describe('LeadAccessReorderSchema', () => {
  it('aceita uma lista de acessos pela nova ordem', () => {
    const parsed = LeadAccessReorderSchema.parse({ ids: [id(2), id(1)] });
    expect(parsed.ids).toEqual([id(2), id(1)]);
  });

  it('recusa acessos repetidos (senão dois ficavam na mesma posição)', () => {
    const result = LeadAccessReorderSchema.safeParse({ ids: [id(1), id(1)] });
    expect(result.success).toBe(false);
  });

  it('recusa uma lista vazia e ids que não são acessos', () => {
    expect(LeadAccessReorderSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(LeadAccessReorderSchema.safeParse({ ids: ['abc'] }).success).toBe(false);
  });
});
