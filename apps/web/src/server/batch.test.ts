import { describe, expect, it } from 'vitest';
import { IN_BATCH, KEY_BATCH_CHARS, PAGE_SIZE, selectAllInBatches, selectAllPages, selectInBatches, selectInKeyBatches } from './batch';

/** Uma tabela a fingir: devolve no máximo PAGE_SIZE linhas por pedido, como o PostgREST. */
function fakeTable(rows: number) {
  const pedidos: [number, number][] = [];
  const page = async (from: number, to: number) => {
    pedidos.push([from, to]);
    const limite = Math.min(to - from + 1, PAGE_SIZE);
    const data = Array.from({ length: Math.max(0, Math.min(limite, rows - from)) }, (_, i) => ({ n: from + i }));
    return { data, error: null };
  };
  return { page, pedidos };
}

describe('selectAllPages', () => {
  it('traz tudo quando há mais linhas do que o máximo por pedido', async () => {
    const t = fakeTable(2345);
    const rows = await selectAllPages<{ n: number }>(t.page);
    expect(rows).toHaveLength(2345);
    expect(rows[0]!.n).toBe(0);
    expect(rows.at(-1)!.n).toBe(2344);
    expect(t.pedidos).toHaveLength(3);
  });

  it('para no primeiro pedido quando as linhas cabem todas', async () => {
    const t = fakeTable(12);
    expect(await selectAllPages(t.page)).toHaveLength(12);
    expect(t.pedidos).toEqual([[0, PAGE_SIZE - 1]]);
  });

  it('um número exato de páginas não repete linhas', async () => {
    const t = fakeTable(PAGE_SIZE * 2);
    const rows = await selectAllPages<{ n: number }>(t.page);
    expect(new Set(rows.map((r) => r.n)).size).toBe(PAGE_SIZE * 2);
  });
});

describe('selectInBatches', () => {
  it('parte as listas grandes de ids em lotes e junta as linhas', async () => {
    const ids = Array.from({ length: IN_BATCH * 2 + 7 }, (_, i) => `id-${i}`);
    const lotes: number[] = [];
    const rows = await selectInBatches<{ id: string }>(ids, async (batch) => {
      lotes.push(batch.length);
      return { data: batch.map((id) => ({ id })), error: null };
    });
    expect(lotes).toEqual([IN_BATCH, IN_BATCH, 7]);
    expect(rows).toHaveLength(ids.length);
  });

  it('não faz pedidos sem ids e ignora os repetidos', async () => {
    let pedidos = 0;
    expect(
      await selectInBatches([], async () => {
        pedidos++;
        return { data: [], error: null };
      }),
    ).toEqual([]);
    expect(pedidos).toBe(0);
    const rows = await selectInBatches<{ id: string }>(['a', 'a', 'b'], async (batch) => ({ data: batch.map((id) => ({ id })), error: null }));
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('selectAllInBatches', () => {
  it('parte os ids em lotes e, dentro de cada um, vai página a página', async () => {
    // 300 ids (dois lotes) com 8 linhas por id: 1200 linhas em cada lote, logo duas
    // páginas por lote — era aqui que o PostgREST cortava nas 1000 e ninguém sabia.
    const ids = Array.from({ length: IN_BATCH * 2 }, (_, i) => `id-${i}`);
    const POR_ID = 8;
    const pedidos: { lote: number; from: number }[] = [];
    const rows = await selectAllInBatches<{ id: string; n: number }>(ids, async (batch, from, to) => {
      pedidos.push({ lote: batch.length, from });
      const todas = batch.flatMap((id) => Array.from({ length: POR_ID }, (_, n) => ({ id, n })));
      return { data: todas.slice(from, Math.min(to + 1, from + PAGE_SIZE)), error: null };
    });
    expect(rows).toHaveLength(ids.length * POR_ID);
    expect(new Set(rows.map((r) => `${r.id}|${r.n}`)).size).toBe(ids.length * POR_ID);
    // Dois lotes × (uma página cheia + uma incompleta).
    expect(pedidos).toHaveLength(4);
    expect(pedidos.filter((p) => p.from === 0)).toHaveLength(2);
  });

  it('não faz pedidos sem ids e ignora os repetidos', async () => {
    let pedidos = 0;
    expect(
      await selectAllInBatches([], async () => {
        pedidos++;
        return { data: [], error: null };
      }),
    ).toEqual([]);
    expect(pedidos).toBe(0);
    const rows = await selectAllInBatches<{ id: string }>(['a', 'a', 'b'], async (batch) => ({ data: batch.map((id) => ({ id })), error: null }));
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('selectInKeyBatches', () => {
  /** Um Message-ID como os que o Gmail põe nos emails. */
  const messageId = (i: number) => `<CAF=Hs${i}_abc123def456ghi789jkl012mno345pqr678@mail.gmail.com>`;

  it('parte as chaves compridas em lotes que cabem no URL', async () => {
    // 300 emails: era o máximo de uma leitura da caixa de entrada e dava um só pedido
    // com mais de 20 000 caracteres, que o PostgREST recusa (414).
    const ids = Array.from({ length: 300 }, (_, i) => messageId(i));
    const pedidos: string[][] = [];
    const rows = await selectInKeyBatches<{ id: string }>(ids, async (batch) => {
      pedidos.push(batch);
      return { data: batch.map((id) => ({ id })), error: null };
    });
    expect(rows).toHaveLength(300);
    expect(rows.map((r) => r.id)).toEqual(ids);
    expect(pedidos.length).toBeGreaterThan(1);
    for (const batch of pedidos) {
      const chars = batch.reduce((sum, key) => sum + encodeURIComponent(key).length + 3, 0);
      expect(chars).toBeLessThanOrEqual(KEY_BATCH_CHARS);
    }
  });

  it('uma chave maior do que o lote vai sozinha (sem ficar de fora)', async () => {
    const enorme = 'x'.repeat(KEY_BATCH_CHARS * 2);
    const pedidos: string[][] = [];
    const rows = await selectInKeyBatches<{ id: string }>([enorme, 'a'], async (batch) => {
      pedidos.push(batch);
      return { data: batch.map((id) => ({ id })), error: null };
    });
    expect(pedidos).toEqual([[enorme], ['a']]);
    expect(rows).toHaveLength(2);
  });

  it('não faz pedidos sem chaves e ignora as repetidas', async () => {
    let pedidos = 0;
    expect(
      await selectInKeyBatches([], async () => {
        pedidos++;
        return { data: [], error: null };
      }),
    ).toEqual([]);
    expect(pedidos).toBe(0);
    const rows = await selectInKeyBatches<{ id: string }>(['a', 'a', 'b'], async (batch) => ({ data: batch.map((id) => ({ id })), error: null }));
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('as chaves curtas cabem todas num pedido', async () => {
    let pedidos = 0;
    const ids = Array.from({ length: 50 }, (_, i) => `id-${i}`);
    await selectInKeyBatches(ids, async () => {
      pedidos++;
      return { data: [], error: null };
    });
    expect(pedidos).toBe(1);
  });
});
