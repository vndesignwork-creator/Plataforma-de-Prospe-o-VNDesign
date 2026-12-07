/**
 * Listas grandes de ids em `.in(...)` vão no URL do pedido ao PostgREST, que
 * recusa URLs demasiado compridos (414, "URI too long") a partir de ~200 ids.
 * `selectInBatches` faz a mesma consulta em lotes e junta as linhas.
 */
import type { PostgrestError } from '@supabase/supabase-js';
import { fromPostgrest } from './http';

export const IN_BATCH = 150;

export async function selectInBatches<T>(
  ids: readonly string[],
  query: (batch: string[]) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
): Promise<T[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += IN_BATCH) batches.push(unique.slice(i, i + IN_BATCH));
  const results = await Promise.all(batches.map((batch) => query(batch)));
  const rows: T[] = [];
  for (const r of results) {
    if (r.error) throw fromPostgrest(r.error);
    rows.push(...((r.data ?? []) as T[]));
  }
  return rows;
}

/**
 * O PostgREST devolve no máximo `max_rows` linhas por pedido (1000 no Supabase), por
 * mais alto que seja o `.limit()`: somar uma lista cortada dá números errados sem aviso.
 * `selectAllPages` pede página a página (`.range`) até vir uma incompleta. A consulta
 * tem de ter uma ordem estável (ex.: `.order('id')`) para as páginas não se repetirem.
 */
export const PAGE_SIZE = 1000;

export async function selectAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
  max = 100_000,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < max; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw fromPostgrest(error);
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
  }
  return rows;
}

/**
 * As duas coisas ao mesmo tempo: lotes de ids e páginas dentro de cada lote. Para
 * tabelas com várias linhas por lead (pagamentos, blocos de tempo, tarefas,
 * atividades), 150 ids chegam facilmente às 1000 linhas e o PostgREST corta aí sem
 * avisar — as contas saíam curtas. `selectInBatches` só serve quando cada id dá uma
 * linha (procurar leads por id, por exemplo). A consulta tem de ter uma ordem estável.
 */
export async function selectAllInBatches<T>(
  ids: readonly string[],
  page: (batch: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
): Promise<T[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += IN_BATCH) batches.push(unique.slice(i, i + IN_BATCH));
  const parts = await Promise.all(batches.map((batch) => selectAllPages<T>((from, to) => page(batch, from, to))));
  return parts.flat();
}

/**
 * Chaves de texto compridas (os Message-ID dos emails têm 60–120 caracteres cada)
 * estouram o URL muito antes dos 150 ids de `selectInBatches`: 300 Message-ID dão um
 * pedido com mais de 20 000 caracteres e o PostgREST recusa-o (414). Aqui os lotes
 * fazem-se pelo tamanho do que vai no URL, não pelo número de valores.
 */
export const KEY_BATCH_CHARS = 2000;

export async function selectInKeyBatches<T>(
  keys: readonly string[],
  query: (batch: string[]) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
  maxChars = KEY_BATCH_CHARS,
): Promise<T[]> {
  const unique = [...new Set(keys)];
  if (!unique.length) return [];
  const batches: string[][] = [];
  let batch: string[] = [];
  let chars = 0;
  for (const key of unique) {
    // Cada valor vai codificado no URL, com a vírgula que o separa (também codificada).
    const cost = encodeURIComponent(key).length + 3;
    if (batch.length && chars + cost > maxChars) {
      batches.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(key);
    chars += cost;
  }
  batches.push(batch);
  const results = await Promise.all(batches.map((b) => query(b)));
  const rows: T[] = [];
  for (const r of results) {
    if (r.error) throw fromPostgrest(r.error);
    rows.push(...((r.data ?? []) as T[]));
  }
  return rows;
}
