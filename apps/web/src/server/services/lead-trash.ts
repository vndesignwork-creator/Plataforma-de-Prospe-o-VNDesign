/**
 * Reciclagem: os leads apagados (com tudo o que tinham) ficam 30 dias e podem
 * ser repostos. Depois apagam-se de vez, com os ficheiros do kit da marca e do
 * briefing. Só o dono ou um administrador (RLS is_workspace_staff).
 */
import { TRASH_DAYS, addDays, todayIso, trashFilePaths, type TrashItem } from '@vndesign/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { IN_BATCH, selectAllPages, selectInBatches } from '../batch';
import type { ApiContext } from '../context';
import { ApiError, fromPostgrest } from '../http';
import { createSupabaseAdminClient } from '../supabase-admin';

type Row = Omit<TrashItem, 'items' | 'purge_on' | 'status'> & { status: TrashItem['status']; snapshot: { children?: Record<string, unknown[]> } };

export async function listTrash(ctx: ApiContext): Promise<TrashItem[]> {
  const { data, error } = await ctx.supabase
    .from('lead_trash')
    .select('id, lead_id, number, company_name, status, deleted_at, deleted_by, snapshot')
    .eq('workspace_id', ctx.workspaceId)
    .order('deleted_at', { ascending: false })
    .limit(500);
  if (error) throw fromPostgrest(error);
  return ((data ?? []) as Row[]).map(({ snapshot, ...r }) => ({
    ...r,
    items: Object.values(snapshot?.children ?? {}).reduce((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0),
    purge_on: addDays(todayIso(new Date(r.deleted_at)), TRASH_DAYS),
  }));
}

/** Repõe os leads indicados (pela ordem); devolve os ids dos leads repostos. */
export async function restoreTrash(ctx: ApiContext, ids: string[]): Promise<string[]> {
  const restored: string[] = [];
  for (const id of ids) {
    const { data, error } = await ctx.supabase.rpc('restore_trashed_lead', { p_trash_id: id });
    if (error) {
      if (restored.length) break;
      throw fromPostgrest(error);
    }
    restored.push(String(data));
  }
  if (!restored.length) throw new ApiError(404, 'Nada para repor');
  return restored;
}

/** Apaga de vez (e os ficheiros). Sem ids: esvazia a reciclagem toda. */
export async function purgeTrash(ctx: ApiContext, ids?: string[]): Promise<number> {
  const base = () => ctx.supabase.from('lead_trash').select('id, snapshot').eq('workspace_id', ctx.workspaceId);
  // Em lotes e por páginas: a lista de ids ia toda no URL do pedido (erro 414 acima de
  // ~200) e, ao esvaziar tudo, o PostgREST só devolvia as primeiras 1000 linhas.
  const rows = ids?.length
    ? await selectInBatches<PurgeRow>(ids, (batch) => base().in('id', batch))
    : await selectAllPages<PurgeRow>((from, to) => base().order('id').range(from, to));
  return purgeRows(ctx.supabase, rows);
}

type PurgeRow = { id: string; snapshot: unknown };

/** Quantos ficheiros do Storage se apagam de cada vez. */
const FILE_BATCH = 100;

/** Junta, por bucket, os ficheiros guardados nas linhas a apagar (kit da marca, briefing). */
export function trashBucketPaths(rows: { snapshot: unknown }[]): Map<string, string[]> {
  const byBucket = new Map<string, string[]>();
  for (const r of rows) {
    for (const f of trashFilePaths(r.snapshot)) {
      const paths = byBucket.get(f.bucket);
      if (paths) paths.push(f.path);
      else byBucket.set(f.bucket, [f.path]);
    }
  }
  return byBucket;
}

async function purgeRows(client: SupabaseClient, rows: PurgeRow[]): Promise<number> {
  if (!rows.length) return 0;
  let admin: SupabaseClient | null = null;
  let deleted = 0;
  for (let i = 0; i < rows.length; i += IN_BATCH) {
    const batch = rows.slice(i, i + IN_BATCH);
    const { error } = await client
      .from('lead_trash')
      .delete()
      .in(
        'id',
        batch.map((r) => r.id),
      );
    if (error) {
      // Se já se apagou algo, fica apagado: o resto sai na próxima tentativa.
      if (deleted) {
        console.error('[reciclagem] apagar ficou a meio', error);
        break;
      }
      throw fromPostgrest(error);
    }
    deleted += batch.length;
    // Os ficheiros (kit da marca, briefing) só saem quando o lead sai de vez.
    for (const [bucket, paths] of trashBucketPaths(batch)) {
      admin ??= createSupabaseAdminClient();
      for (let p = 0; p < paths.length; p += FILE_BATCH) {
        await admin.storage
          .from(bucket)
          .remove(paths.slice(p, p + FILE_BATCH))
          .catch((e: unknown) => console.warn('[reciclagem] ficheiros não apagados', bucket, e instanceof Error ? e.message : e));
      }
    }
  }
  return deleted;
}

/** No máximo quantos leads se apagam de vez em cada corrida do cron diário. */
const PURGE_PER_RUN = 5000;

/** Cron diário: apaga de vez o que está na reciclagem há mais de 30 dias (todos os workspaces). */
export async function purgeExpiredTrash(options: { dryRun?: boolean; now?: Date } = {}): Promise<number> {
  const admin = createSupabaseAdminClient();
  const cutoff = new Date((options.now ?? new Date()).getTime() - TRASH_DAYS * 86_400_000).toISOString();
  const rows = await selectAllPages<PurgeRow>(
    (from, to) => admin.from('lead_trash').select('id, snapshot').lt('deleted_at', cutoff).order('id').range(from, to),
    PURGE_PER_RUN,
  );
  if (options.dryRun) return rows.length;
  return purgeRows(admin, rows);
}
