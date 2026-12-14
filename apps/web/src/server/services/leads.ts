/**
 * Serviço de leads — usado pelos route handlers da API (e, mais tarde, pela
 * importação e pela API de integração). Toda a lógica de duplicados e da lista
 * "não contactar" vive aqui e nas funções SQL.
 */
import { runRulesForLead } from './automation';
import {
  addDays,
  fixDirectoryWebsite,
  isSocialOrDirectoryUrl,
  STALLED_STATUSES,
  normalizeTags,
  normalizeText,
  sanitizeCustomValues,
  todayIso,
  type DoNotContact,
  type DuplicateCheckResult,
  type DuplicateMatch,
  type Lead,
  type CustomField,
  type CustomValues,
  type LeadBulkAction,
  type LeadBulkResult,
  type LeadCreate,
  type LeadListQuery,
  type LeadStatus,
  type LostReason,
  type LostReasonCount,
  type LeadCityCount,
  type LeadTagCount,
  type LeadUpdate,
  type LeadOrigin,
} from '@vndesign/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiContext } from '../context';
import { withTaskProgress } from './tasks';
import { ApiError, fromPostgrest, unwrap } from '../http';
import { getSettings, updateSettings } from './workspace';

export const LEAD_SELECT = [
  'id', 'number', 'company_name', 'no_company', 'social_links', 'sector_id', 'sector:sectors(id, name, slug, emoji, icon)',
  'website', 'city', 'address', 'latitude', 'longitude', 'geocode_status', 'problems', 'pagespeed', 'mobile',
  'email', 'phone', 'contact_name', 'status', 'channel', 'origin', 'first_contact_on', 'last_follow_up_on',
  'next_action_text', 'next_action_on', 'estimated_value', 'approach_angle', 'source_url',
  'suggested_on', 'email_subject', 'email_body', 'services', 'kanban_position', 'status_changed_at',
  'anonymized_at', 'archived_at', 'score', 'score_reasons', 'follow_up_count', 'project_completed_at', 'client_of', 'project_title', 'assigned_to', 'tags', 'pinned_note', 'custom', 'lost_reason', 'retry_on', 'email_bounced_at', 'business_status', 'business_status_on', 'created_by', 'created_at', 'updated_at',
].join(', ');

const NOT_FOUND = 'Lead não encontrado';
const CLOSED_STATUSES = '(cliente,sem_interesse)';

/** Escapa os caracteres especiais do LIKE. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Base de dados ainda sem a coluna `internal` (entre o deploy e o "npx supabase
 * db push"): a lista de leads não pode partir por causa disso, por isso a
 * primeira falha desliga o filtro e volta a pedir sem ele.
 */
let hasInternalColumn = true;
const missingInternal = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42703' || e.code === 'PGRST204') && /internal/.test(e.message ?? '');

function baseLeadQuery(ctx: ApiContext) {
  const q = ctx.supabase.from('leads').select(LEAD_SELECT, { count: 'exact' }).eq('workspace_id', ctx.workspaceId);
  // "Os meus projetos" não são leads: fora da lista, do Kanban, do mapa e da exportação.
  return hasInternalColumn ? q.eq('internal', false) : q;
}
type LeadQueryBuilder = ReturnType<typeof baseLeadQuery>;

/**
 * Deixa de fora "Os meus projetos" numa consulta de leads feita à mão (o mapa,
 * por exemplo, escolhe as suas próprias colunas e não passa por `baseLeadQuery`).
 */
export const excludeInternal = <Q>(q: Q): Q => (hasInternalColumn ? ((q as LeadQueryBuilder).eq('internal', false) as Q) : q);

/** Filtros comuns à lista, ao Kanban e à exportação. */
export type LeadFilters = Partial<
  Pick<
    LeadListQuery,
    'q' | 'sector' | 'status' | 'channel' | 'origin' | 'city' | 'suggested_from' | 'suggested_to' | 'due' | 'include_anonymized' | 'archived' | 'service' | 'tag' | 'cf' | 'lost' | 'stale' | 'clientes'
  >
> & {
  /** Responsável já resolvido ("me" → o id de quem pede). */
  assigned?: string;
};

function applyLeadFilters(q: LeadQueryBuilder, query: LeadFilters): LeadQueryBuilder {
  if (query.include_anonymized !== 'true') q = q.is('anonymized_at', null);
  // Arquivados: por omissão ficam de fora (lista, Kanban, mapa, exportação).
  if (query.archived === 'only') q = q.not('archived_at', 'is', null);
  else if (query.archived !== 'include') q = q.is('archived_at', null);

  if (query.q) {
    const term = normalizeText(query.q);
    if (term) q = q.ilike('search_text', `%${likeEscape(term)}%`);
  }
  if (query.sector?.length) {
    const ids = query.sector.filter((s) => s !== 'none');
    const parts = [
      ...(ids.length ? [`sector_id.in.(${ids.join(',')})`] : []),
      ...(query.sector.includes('none') ? ['sector_id.is.null'] : []),
    ];
    q = q.or(parts.join(','));
  }
  if (query.status?.length) q = q.in('status', query.status);
  // Clientes: a lista de Leads deixa-os de fora (vivem no separador Clientes), mas é a mesma ficha.
  // Um projeto novo de um cliente (client_of) conta como cliente.
  if (query.clientes === 'excluir') q = q.neq('status', 'cliente').is('client_of', null);
  else if (query.clientes === 'so') q = q.eq('status', 'cliente');
  if (query.channel?.length) {
    const channels = query.channel.filter((c) => c !== 'none');
    const parts = [
      ...(channels.length ? [`channel.in.(${channels.join(',')})`] : []),
      ...(query.channel.includes('none') ? ['channel.is.null'] : []),
    ];
    q = q.or(parts.join(','));
  }
  if (query.origin?.length) {
    const origins = query.origin.filter((o) => o !== 'none');
    const parts = [
      ...(origins.length ? [`origin.in.(${origins.join(',')})`] : []),
      ...(query.origin.includes('none') ? ['origin.is.null'] : []),
    ];
    q = q.or(parts.join(','));
  }
  if (query.service?.length) {
    // Basta um dos serviços escolhidos coincidir ("ov" = interseção de arrays).
    const keys = query.service.filter((k) => k !== 'none');
    const parts = [
      ...(keys.length ? [`services.ov.{${keys.join(',')}}`] : []),
      ...(query.service.includes('none') ? ['services.eq.{}'] : []),
    ];
    q = q.or(parts.join(','));
  }
  if (query.city) q = q.ilike('city', `%${likeEscape(query.city)}%`);
  // Etiquetas: basta uma coincidir.
  if (query.tag?.length) q = q.overlaps('tags', query.tag);
  if (query.assigned === 'none') q = q.is('assigned_to', null);
  else if (query.assigned) q = q.eq('assigned_to', query.assigned);
  if (query.suggested_from) q = q.gte('suggested_on', query.suggested_from);
  if (query.suggested_to) q = q.lte('suggested_on', query.suggested_to);
  // Campos personalizados: "chave:valor"; vários valores do mesmo campo = qualquer um.
  if (query.cf?.length) {
    const byKey = new Map<string, string[]>();
    for (const pair of query.cf) {
      const at = pair.indexOf(':');
      byKey.set(pair.slice(0, at), [...(byKey.get(pair.slice(0, at)) ?? []), pair.slice(at + 1)]);
    }
    for (const [key, values] of byKey) q = q.in(`custom->>${key}`, values);
  }
  // Motivo de "Sem interesse" ("none" = sem motivo).
  if (query.lost?.length) {
    const reasons = query.lost.filter((r) => r !== 'none');
    const parts = [...(reasons.length ? [`lost_reason.in.(${reasons.join(',')})`] : []), ...(query.lost.includes('none') ? ['lost_reason.is.null'] : [])];
    q = q.eq('status', 'sem_interesse').or(parts.join(','));
  }
  // Na mesma fase há mais de N dias (sem clientes nem "sem interesse").
  if (query.stale) {
    q = q.not('status', 'in', CLOSED_STATUSES).lt('status_changed_at', new Date(Date.now() - query.stale * 86_400_000).toISOString());
  }
  if (query.due === 'none') {
    // Em conversa sem próximo passo marcado.
    q = q.in('status', [...STALLED_STATUSES]).is('next_action_on', null);
  } else if (query.due) {
    const today = todayIso();
    q = q.not('status', 'in', CLOSED_STATUSES).not('next_action_on', 'is', null);
    if (query.due === 'overdue') q = q.lt('next_action_on', today);
    if (query.due === 'today') q = q.eq('next_action_on', today);
    if (query.due === 'week') q = q.gte('next_action_on', today).lte('next_action_on', addDays(today, 7));
  }
  return q;
}

/** Os mesmos filtros aplicados a uma consulta com outras colunas (ex.: mapa). */
export const applyLeadFiltersTo = applyLeadFilters as unknown as <Q>(q: Q, query: LeadFilters) => Q;

/** "me" no filtro do responsável → o id de quem pede. */
export function resolveAssigned<T extends { assigned?: string }>(ctx: ApiContext, query: T): T {
  return query.assigned === 'me' ? { ...query, assigned: ctx.user.id } : query;
}

/** O responsável tem de ser membro do workspace. */
export async function assertTeamMember(ctx: ApiContext, userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  const { data, error } = await ctx.supabase.from('workspace_members').select('user_id').eq('workspace_id', ctx.workspaceId).eq('user_id', userId).maybeSingle();
  if (error) throw fromPostgrest(error);
  if (!data) throw new ApiError(422, 'Responsável inválido', 'Escolhe alguém da equipa.', { errors: { assigned_to: ['Escolhe alguém da equipa.'] } });
}

export async function listLeads(ctx: ApiContext, query: LeadListQuery) {
  let q = applyLeadFilters(baseLeadQuery(ctx), resolveAssigned(ctx, query));

  const ascending = query.order === 'asc';
  q = q.order(query.sort, { ascending, nullsFirst: false });
  if (query.sort !== 'number') q = q.order('number', { ascending: false });

  const from = (query.page - 1) * query.limit;
  let { data, error, count } = await q.range(from, from + query.limit - 1);
  if (missingInternal(error)) {
    hasInternalColumn = false;
    ({ data, error, count } = await applyLeadFilters(baseLeadQuery(ctx), resolveAssigned(ctx, query))
      .order(query.sort, { ascending, nullsFirst: false })
      .order('number', { ascending: false })
      .range(from, from + query.limit - 1));
  }
  if (error) {
    // Página para lá do fim → lista vazia (em vez de erro 416).
    if (error.code === 'PGRST103') return { data: [] as Lead[], total: count ?? 0 };
    throw fromPostgrest(error);
  }
  return { data: await withTaskProgress(ctx.supabase, ctx.workspaceId, (data ?? []) as unknown as Lead[]), total: count ?? 0 };
}

export async function getLead(ctx: ApiContext, id: string): Promise<Lead> {
  const result = await ctx.supabase
    .from('leads')
    .select(LEAD_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .maybeSingle();
  return unwrap(result, NOT_FOUND) as unknown as Lead;
}

export async function checkDuplicates(
  ctx: ApiContext,
  input: { company_name?: string | null; website?: string | null; email?: string | null; social_links?: string[] | null; exclude_id?: string | null },
): Promise<DuplicateCheckResult> {
  const args = {
    p_workspace_id: ctx.workspaceId,
    p_company_name: input.company_name ?? null,
    p_website: input.website ?? null,
    p_email: input.email ?? null,
  };
  const [dups, dnc] = await Promise.all([
    ctx.supabase.rpc('find_lead_duplicates', {
      ...args,
      p_exclude_id: input.exclude_id ?? null,
      p_social_links: input.social_links?.length ? input.social_links : null,
    }),
    ctx.supabase.rpc('check_do_not_contact', args),
  ]);
  if (dups.error) throw fromPostgrest(dups.error);
  if (dnc.error) throw fromPostgrest(dnc.error);
  return {
    duplicates: (dups.data ?? []) as DuplicateMatch[],
    do_not_contact: ((dnc.data ?? []) as DoNotContact[]).map(pickDoNotContact),
  };
}

export function pickDoNotContact(d: DoNotContact): DoNotContact {
  return {
    id: d.id,
    company_name: d.company_name,
    website: d.website,
    email: d.email,
    reason: d.reason,
    created_at: d.created_at,
  };
}

/** Os valores dos campos personalizados, limpos pelas definições do workspace. */
async function cleanCustom(ctx: ApiContext, values: CustomValues): Promise<Record<string, string | number | boolean>> {
  const { data, error } = await ctx.supabase.from('custom_fields').select('key, type, options').eq('workspace_id', ctx.workspaceId);
  if (error) throw fromPostgrest(error);
  return sanitizeCustomValues(values, (data ?? []) as Pick<CustomField, 'key' | 'type' | 'options'>[]);
}

export async function createLead(
  ctx: ApiContext,
  input: LeadCreate,
  options: { force?: boolean; origin?: LeadOrigin } = {},
): Promise<Lead> {
  // Um diretório (TripAdvisor, Sluurpy, Google Maps…) no Website passa para a Fonte.
  input = { ...input, ...fixDirectoryWebsite(input) };
  const check = await checkDuplicates(ctx, input);

  // A lista "não contactar" bloqueia sempre (não há "criar mesmo assim").
  if (check.do_not_contact.length) {
    throw new ApiError(
      422,
      'Empresa na lista "não contactar"',
      'Esta empresa pediu para não ser contactada. Remove-a da lista nas Definições se tiveres a certeza.',
      { do_not_contact: check.do_not_contact },
    );
  }
  // Só os duplicados "fortes" (mesmo nome normalizado, website ou email) bloqueiam;
  // nomes apenas parecidos aparecem como aviso no formulário.
  const strong = check.duplicates.filter((d) => d.strength === 'strong');
  if (!options.force && strong.length) {
    throw new ApiError(
      409,
      'Possível duplicado',
      'Já existe um lead com o mesmo nome, website ou email. Junta-os ou cria mesmo assim com force=true.',
      { duplicates: check.duplicates },
    );
  }

  if (input.custom) input = { ...input, custom: await cleanCustom(ctx, input.custom) };
  // O prospetor fica responsável pelos leads que cria (e não lhes põe valor).
  if (ctx.role === 'prospector') input = { ...input, assigned_to: ctx.user.id, estimated_value: null };
  else await assertTeamMember(ctx, input.assigned_to);
  // A origem (Estatísticas "De onde vêm os leads"): quem chama diz qual; senão, à mão ou por um token (API).
  const row = { ...input, workspace_id: ctx.workspaceId, created_by: ctx.user.id };
  let result = await ctx.supabase
    .from('leads')
    .insert({ ...row, origin: options.origin ?? (ctx.token ? 'api' : 'manual') })
    .select(LEAD_SELECT)
    .single();
  // Base de dados ainda sem a coluna (antes do "npx supabase db push"): cria na mesma, sem a origem.
  if (result.error && (result.error.code === 'PGRST204' || result.error.code === '42703') && /origin/.test(result.error.message)) {
    result = await ctx.supabase.from('leads').insert(row).select(LEAD_SELECT).single();
  }
  const created = unwrap(result) as unknown as Lead;
  // Regras automáticas (Definições → Regras automáticas): o lead novo já sai com elas aplicadas.
  return (await runRulesForLead(ctx, created.id)) ? getLead(ctx, created.id) : created;
}

export async function updateLead(ctx: ApiContext, id: string, patch: LeadUpdate): Promise<Lead> {
  if (ctx.role === 'prospector') {
    // O prospetor não muda o responsável nem o valor.
    patch = Object.fromEntries(Object.entries(patch).filter(([k]) => k !== 'assigned_to' && k !== 'estimated_value')) as LeadUpdate;
  } else if (patch.assigned_to !== undefined) await assertTeamMember(ctx, patch.assigned_to);
  if (Object.keys(patch).length === 0) return getLead(ctx, id);
  if (patch.custom) patch = { ...patch, custom: await cleanCustom(ctx, patch.custom) };
  if (isSocialOrDirectoryUrl(patch.website)) {
    const current = await getLead(ctx, id);
    patch = {
      ...patch,
      ...fixDirectoryWebsite({
        website: patch.website,
        source_url: patch.source_url !== undefined ? patch.source_url : current.source_url,
        social_links: patch.social_links !== undefined ? patch.social_links : (current.social_links ?? []),
      }),
    };
  }
  const result = await ctx.supabase
    .from('leads')
    .update(patch)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(LEAD_SELECT)
    .maybeSingle();
  const updated = unwrap(result, NOT_FOUND) as unknown as Lead;
  return (await runRulesForLead(ctx, id)) ? getLead(ctx, id) : updated;
}

/** Estados de onde um pedido do próprio lead (formulário do site, análise grátis) o traz de volta. */
const INBOUND_REVIVE_FROM: LeadStatus[] = ['identificado', 'contactado', 'sem_interesse'];

/**
 * Chegou um pedido de um lead que já existe (formulário do site, análise grátis):
 * é interesse novo, por isso a próxima ação passa a ser hoje e o lead volta ao
 * pipeline. Sem isto, um lead arquivado (o cron arquiva os "Sem interesse" mais
 * antigos) ou marcado como "Sem interesse" ficava com a próxima ação para hoje
 * mas fora da lista de Leads e fora do "Hoje": se o aviso no telemóvel passasse
 * ao lado, o pedido perdia-se. Quem já está em "Proposta enviada" ou é cliente
 * fica no mesmo estado.
 */
export async function reviveInboundLead(ctx: ApiContext, leadId: string, nextActionText: string): Promise<void> {
  const lead = await getLead(ctx, leadId);
  await updateLead(ctx, leadId, {
    next_action_on: todayIso(),
    next_action_text: nextActionText,
    ...(INBOUND_REVIVE_FROM.includes(lead.status) ? { status: 'respondeu' as const } : {}),
  });
  if (lead.archived_at || lead.lost_reason || lead.retry_on) {
    const { error } = await ctx.supabase
      .from('leads')
      .update({ archived_at: null, lost_reason: null, retry_on: null })
      .eq('workspace_id', ctx.workspaceId)
      .eq('id', leadId);
    if (error) throw fromPostgrest(error);
  }
}

export async function deleteLead(
  ctx: ApiContext,
  id: string,
  options: { addToDoNotContact?: boolean; reason?: string | null } = {},
): Promise<void> {
  const lead = await getLead(ctx, id);
  if (options.addToDoNotContact) {
    const insert = await ctx.supabase.from('do_not_contact').insert({
      workspace_id: ctx.workspaceId,
      company_name: lead.company_name,
      website: lead.website,
      email: lead.email,
      reason: options.reason ?? 'Pedido de remoção (RGPD)',
      created_by: ctx.user.id,
    });
    if (insert.error) throw fromPostgrest(insert.error);
    // Pedido RGPD: apaga de vez (sem ir para a reciclagem).
    const { error } = await ctx.supabase.from('leads').delete().eq('workspace_id', ctx.workspaceId).eq('id', id);
    if (error) throw fromPostgrest(error, NOT_FOUND);
    return;
  }
  await trashLeads(ctx, [id]);
}

/** Apaga para a reciclagem (30 dias, com tudo, para poder repor). Devolve quantos. */
export async function trashLeads(ctx: ApiContext, ids: string[]): Promise<number> {
  const { data, error } = await ctx.supabase.rpc('trash_leads', { p_workspace_id: ctx.workspaceId, p_ids: [...new Set(ids)] });
  if (error) throw fromPostgrest(error, NOT_FOUND);
  return Number(data ?? 0);
}

export async function anonymizeLead(
  ctx: ApiContext,
  id: string,
  options: { add_to_do_not_contact: boolean; reason?: string | null },
): Promise<Lead> {
  await getLead(ctx, id);
  const { error } = await ctx.supabase.rpc('anonymize_lead', {
    p_lead_id: id,
    p_add_to_do_not_contact: options.add_to_do_not_contact,
    p_reason: options.reason ?? null,
  });
  if (error) throw fromPostgrest(error, NOT_FOUND);
  return getLead(ctx, id);
}

export async function mergeLeads(
  ctx: ApiContext,
  primaryId: string,
  input: { duplicate_ids: string[]; values: LeadUpdate },
): Promise<Lead> {
  await getLead(ctx, primaryId);
  // As redes sociais dos duplicados (e do rascunho) juntam-se às do principal, sem repetir.
  const { data: dupLinks } = input.duplicate_ids.length
    ? await ctx.supabase.from('leads').select('social_links').eq('workspace_id', ctx.workspaceId).in('id', input.duplicate_ids)
    : { data: [] };
  const extraLinks = [
    ...(input.values.social_links ?? []),
    ...((dupLinks ?? []) as { social_links: string[] | null }[]).flatMap((l) => l.social_links ?? []),
  ];
  const { error } = await ctx.supabase.rpc('merge_leads', {
    p_primary_id: primaryId,
    p_duplicate_ids: input.duplicate_ids,
    p_values: input.values,
  });
  if (error) throw fromPostgrest(error, NOT_FOUND);
  if (extraLinks.length) {
    const { error: socialError } = await ctx.supabase.rpc('import_lead_social_links', {
      p_workspace_id: ctx.workspaceId,
      p_items: [{ lead_id: primaryId, social_links: extraLinks }],
    });
    if (socialError) throw fromPostgrest(socialError);
  }
  return getLead(ctx, primaryId);
}

/**
 * Arquivar, repor ou apagar vários leads de uma vez. Só conta os que mudaram
 * (um lead já arquivado não volta a ser arquivado nem regista atividade).
 */
export async function bulkLeadAction(
  ctx: ApiContext,
  action: LeadBulkAction,
  ids: string[],
  options: { assignedTo?: string | null; tag?: string; status?: LeadStatus; lostReason?: LostReason | null; retryOn?: string | null } = {},
): Promise<LeadBulkResult> {
  const unique = [...new Set(ids)];
  const base = () => ctx.supabase.from('leads');
  const assignedTo = options.assignedTo ?? null;
  if (ctx.role === 'prospector' && (action === 'delete' || action === 'assign')) {
    throw new ApiError(403, 'Sem acesso', 'Só o dono ou um administrador pode apagar leads ou mudar o responsável.');
  }
  if (action === 'tag_add' || action === 'tag_remove') {
    const tag = normalizeTags([options.tag ?? ''])[0] ?? '';
    const { data, error } = await ctx.supabase.rpc('lead_tags_bulk', {
      p_workspace_id: ctx.workspaceId,
      p_ids: unique,
      p_add: action === 'tag_add' ? tag : null,
      p_remove: action === 'tag_remove' ? tag : null,
    });
    if (error) throw fromPostgrest(error);
    return { action, affected: Number(data ?? 0) };
  }
  let result;
  if (action === 'status') {
    // Um a um no SQL (as regras de cada estado aplicam-se); os que já estão nesse estado não contam.
    result = await base()
      .update({
        status: options.status,
        ...(options.status === 'sem_interesse' && options.lostReason ? { lost_reason: options.lostReason } : {}),
        ...(options.status === 'sem_interesse' && options.retryOn ? { retry_on: options.retryOn } : {}),
      })
      .eq('workspace_id', ctx.workspaceId)
      .in('id', unique)
      .neq('status', options.status!)
      .is('anonymized_at', null)
      .select('id');
  } else if (action === 'assign') {
    await assertTeamMember(ctx, assignedTo);
    result = await base().update({ assigned_to: assignedTo }).eq('workspace_id', ctx.workspaceId).in('id', unique).select('id');
  } else if (action === 'delete') {
    // Para a reciclagem (repõe-se em Leads → Apagados durante 30 dias).
    return { action, affected: await trashLeads(ctx, unique) };
  } else if (action === 'archive') {
    result = await base()
      .update({ archived_at: new Date().toISOString() })
      .eq('workspace_id', ctx.workspaceId)
      .in('id', unique)
      .is('archived_at', null)
      .select('id');
  } else {
    result = await base()
      .update({ archived_at: null })
      .eq('workspace_id', ctx.workspaceId)
      .in('id', unique)
      .not('archived_at', 'is', null)
      .select('id');
  }
  if (result.error) throw fromPostgrest(result.error);
  return { action, affected: result.data?.length ?? 0 };
}

/** Arquivo automático (cron): leads em "Sem interesse" há mais de N dias, por workspace. */
export async function autoArchiveLeads(admin: SupabaseClient, dryRun = false): Promise<number> {
  const { data, error } = await admin.rpc('auto_archive_leads', { p_dry_run: dryRun });
  if (error) throw fromPostgrest(error);
  return Number(data ?? 0);
}

/** "Agora não" com a data de voltar a tentar chegada: o lead volta à prospeção (cron diário). */
export async function retryLostLeads(admin: SupabaseClient, dryRun = false): Promise<number> {
  const { data, error } = await admin.rpc('retry_lost_leads', { p_dry_run: dryRun });
  if (error) throw fromPostgrest(error);
  return Number(data ?? 0);
}

/** Todos os leads que respeitam os filtros (em blocos de 1000), para exportar. */
export async function listAllLeads(
  ctx: ApiContext,
  filters: LeadFilters,
  order: { sort: string; ascending: boolean } = { sort: 'number', ascending: true },
): Promise<Lead[]> {
  const all: Lead[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 50_000; from += pageSize) {
    const page = () =>
      applyLeadFilters(baseLeadQuery(ctx), resolveAssigned(ctx, filters))
        .order(order.sort, { ascending: order.ascending, nullsFirst: false })
        .order('id')
        .range(from, from + pageSize - 1);
    let { data, error } = await page();
    if (missingInternal(error)) {
      hasInternalColumn = false;
      ({ data, error } = await page());
    }
    if (error) throw fromPostgrest(error);
    all.push(...((data ?? []) as unknown as Lead[]));
    if (!data || data.length < pageSize) break;
  }
  return all;
}

/** Kanban: muda de coluna (estado) e/ou de posição. As regras de estado aplicam-se. */
export async function moveLead(
  ctx: ApiContext,
  id: string,
  move: { status: Lead['status']; position: number },
): Promise<Lead> {
  const result = await ctx.supabase
    .from('leads')
    .update({ status: move.status, kanban_position: move.position })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(LEAD_SELECT)
    .maybeSingle();
  return unwrap(result, NOT_FOUND) as unknown as Lead;
}

const foldTag = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Etiquetas usadas no workspace, com o número de leads (mais usadas primeiro); no fim as criadas e ainda sem leads. */
export async function leadTagCounts(ctx: ApiContext): Promise<LeadTagCount[]> {
  const [{ data, error }, settings] = await Promise.all([ctx.supabase.rpc('lead_tag_counts', { p_workspace_id: ctx.workspaceId }), getSettings(ctx)]);
  if (error) throw fromPostgrest(error);
  const used = ((data ?? []) as { tag: string; count: number | string }[]).map((r) => ({ tag: r.tag, count: Number(r.count) }));
  const seen = new Set(used.map((t) => foldTag(t.tag)));
  const saved = settings.saved_tags.filter((t) => !seen.has(foldTag(t))).sort((a, b) => a.localeCompare(b, 'pt-PT'));
  return [...used, ...saved.map((tag) => ({ tag, count: 0 }))];
}

/** Cria uma etiqueta (Definições → Etiquetas): fica nas sugestões, mesmo sem leads. Já existe → devolve a que existe. */
export async function createLeadTag(ctx: ApiContext, tag: string): Promise<LeadTagCount> {
  const existing = (await leadTagCounts(ctx)).find((t) => foldTag(t.tag) === foldTag(tag));
  if (existing) return existing;
  const settings = await getSettings(ctx);
  if (settings.saved_tags.length >= 200) throw new ApiError(422, 'Etiquetas a mais', 'Já há 200 etiquetas criadas sem leads: apaga algumas antes.');
  await updateSettings(ctx, { saved_tags: [...settings.saved_tags, tag] });
  return { tag, count: 0 };
}

/** Cidades dos leads (sem os anonimizados), mais usadas primeiro; a grafia mais comum de cada uma. */
export async function leadCityCounts(ctx: ApiContext): Promise<LeadCityCount[]> {
  // Contadas na base de dados (uma linha por grafia), em vez de trazer todos os leads.
  const counted = await ctx.supabase.rpc('lead_city_counts', { p_workspace_id: ctx.workspaceId });
  if (!counted.error) return mergeCitySpellings(((counted.data ?? []) as { city: string; count: number }[]).map((r) => [r.city, Number(r.count)] as const));
  if (counted.error.code !== 'PGRST202' && counted.error.code !== '42883') throw fromPostgrest(counted.error);
  // Antes da migração 20261113004500: lê os leads em páginas de 1000, até 10 000.
  const cities: string[] = [];
  for (let from = 0; from < 10_000; from += 1000) {
    const { data, error } = await ctx.supabase
      .from('leads')
      .select('city')
      .eq('workspace_id', ctx.workspaceId)
      .is('anonymized_at', null)
      .not('city', 'is', null)
      .range(from, from + 999);
    if (error) throw fromPostgrest(error);
    cities.push(...((data ?? []) as { city: string }[]).map((r) => r.city.trim()).filter(Boolean));
    if ((data?.length ?? 0) < 1000) break;
  }
  return mergeCitySpellings(cities.map((c) => [c, 1] as const));
}

/** Junta as grafias da mesma cidade ("lisboa", "Lisboa"): fica a mais usada, com a soma. */
function mergeCitySpellings(rows: (readonly [string, number])[]): LeadCityCount[] {
  const groups = new Map<string, Map<string, number>>();
  for (const [c, n] of rows) {
    const key = c.toLocaleLowerCase('pt-PT');
    const spellings = groups.get(key) ?? new Map<string, number>();
    spellings.set(c, (spellings.get(c) ?? 0) + n);
    groups.set(key, spellings);
  }
  return [...groups.values()]
    .map((spellings) => {
      const [city] = [...spellings.entries()].sort((a, b) => b[1] - a[1])[0]!;
      return { city, count: [...spellings.values()].reduce((a, b) => a + b, 0) };
    })
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, 'pt-PT'));
}

/** Leads em "Sem interesse" por motivo (Estatísticas → Porque perdes leads). */
export async function lostReasonCounts(ctx: ApiContext): Promise<LostReasonCount[]> {
  const { data, error } = await ctx.supabase.rpc('lead_lost_reason_counts', { p_workspace_id: ctx.workspaceId });
  if (error) throw fromPostgrest(error);
  return ((data ?? []) as { reason: LostReasonCount['reason']; count: number | string }[]).map((r) => ({ reason: r.reason, count: Number(r.count) }));
}

/** Renomeia uma etiqueta em todos os leads (para uma que já existe = juntar; to = null apaga). */
export async function renameLeadTag(ctx: ApiContext, from: string, to: string | null): Promise<{ affected: number }> {
  const { data, error } = await ctx.supabase.rpc('lead_tags_rename', { p_workspace_id: ctx.workspaceId, p_from: from, p_to: to });
  if (error) throw fromPostgrest(error);
  // As criadas (sem leads) também mudam de nome ou saem.
  const settings = await getSettings(ctx);
  if (settings.saved_tags.some((t) => foldTag(t) === foldTag(from))) {
    const rest = settings.saved_tags.filter((t) => foldTag(t) !== foldTag(from));
    await updateSettings(ctx, { saved_tags: to && !rest.some((t) => foldTag(t) === foldTag(to)) ? [...rest, to] : rest });
  }
  return { affected: Number(data ?? 0) };
}
