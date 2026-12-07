/**
 * Estado da plataforma (Definições → Estado da plataforma):
 *  - quando correram as tarefas automáticas (cron do servidor: lembretes de 5 em 5 minutos e o
 *    resumo diário) e um aviso (sino + email) quando param;
 *  - os problemas em segundo plano (um email que não saiu, uma caixa de email que não liga,
 *    um erro inesperado), juntos por tipo, com quantas vezes aconteceram.
 */
import type { AuditEvent, ClientErrorReport, PlatformProblem, PlatformStatus } from '@vndesign/core';
import { CRON_DIGEST_LATE_MS, CRON_REMINDERS_LATE_MS, cronState, formatDateTime } from '@vndesign/core';
import { selectAllInBatches } from '../batch';
import type { ApiContext } from '../context';
import { ApiError, fromPostgrest } from '../http';
import { isMailConfigured, sendMail } from '../mailer';
import { createSupabaseAdminClient } from '../supabase-admin';
import { saveAlert } from './push';
import { teamNames } from './team';

const missing = (e: { code?: string } | null) => !!e && ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(e.code ?? '');

/**
 * O que escrever no detalhe de um problema. Guarda sempre a mensagem real: sem ela,
 * um "Erro inesperado." no ecrã do Estado da plataforma não diz o que correu mal.
 */
export function problemDetail(e: unknown): string {
  if (e instanceof ApiError) return e.detail ?? e.title;
  const message = e instanceof Error ? e.message : String(e);
  return message.trim() || 'Erro inesperado.';
}

/** O cron acabou de correr (chama-se no fim de cada corrida). */
export async function cronHeartbeat(job: 'reminders' | 'digest'): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('vnd_cron_heartbeat', { p_job: job });
  if (error && !missing(error)) console.warn('[estado] cron', error.message);
}

async function owners(workspaceId: string): Promise<string[]> {
  const { data } = await createSupabaseAdminClient().from('workspace_members').select('user_id').eq('workspace_id', workspaceId).in('role', ['owner', 'admin']);
  return ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
}

export interface ProblemInput {
  /** De que parte: 'email', 'mailbox', 'digest', 'backup', 'lead_generation', 'error'… */
  area: string;
  /** O mesmo problema repetido junta-se (ex.: o id da caixa de email). */
  key: string;
  /** Em linguagem simples ("O email para X não saiu"). */
  title: string;
  detail?: string | null;
  /** Avisar no sino (dono e administradores) quando aparece — só o que a pessoa tem de resolver. */
  notify?: boolean;
}

/**
 * Regista um problema (ou soma +1 ao igual ainda por resolver). Nunca lança: um problema
 * a registar um problema só fica no registo do servidor.
 */
export async function reportProblem(workspaceId: string, p: ProblemInput): Promise<void> {
  try {
    const { data, error } = await createSupabaseAdminClient().rpc('vnd_report_problem', {
      p_workspace_id: workspaceId,
      p_area: p.area,
      p_key: p.key,
      p_title: p.title,
      p_detail: p.detail ?? null,
    });
    if (error) {
      if (!missing(error)) console.warn('[estado] problema', error.message);
      return;
    }
    if (data === true && p.notify) {
      for (const userId of await owners(workspaceId)) {
        await saveAlert(workspaceId, userId, { kind: 'system', title: `⚠️ ${p.title}`, body: p.detail ?? 'Vê em Definições → Estado da plataforma.', url: '/definicoes/estado', tag: `problem-${p.area}-${p.key}` });
      }
    }
  } catch (e) {
    console.warn('[estado] problema', e instanceof Error ? e.message : e);
  }
}

/** O problema deixou de acontecer (ex.: a caixa de email voltou a ligar). */
export async function resolveProblem(workspaceId: string, area: string, key: string): Promise<void> {
  const { error } = await createSupabaseAdminClient()
    .from('platform_problems')
    .update({ resolved_at: new Date().toISOString() })
    .eq('workspace_id', workspaceId)
    .eq('area', area)
    .eq('key', key)
    .is('resolved_at', null);
  if (error && !missing(error)) console.warn('[estado] resolver', error.message);
}

const PROBLEM_SELECT = 'id, area, title, detail, count, first_at, last_at, resolved_at';

export async function getPlatformStatus(ctx: ApiContext): Promise<PlatformStatus> {
  void checkCronStaleness();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [status, problems] = await Promise.all([
    ctx.supabase.from('platform_status').select('reminders_at, digest_at').eq('workspace_id', ctx.workspaceId).maybeSingle(),
    ctx.supabase
      .from('platform_problems')
      .select(PROBLEM_SELECT)
      .eq('workspace_id', ctx.workspaceId)
      .or(`resolved_at.is.null,last_at.gte.${since}`)
      .order('resolved_at', { ascending: false, nullsFirst: true })
      .order('last_at', { ascending: false })
      .limit(50),
  ]);
  if (status.error && !missing(status.error)) throw fromPostgrest(status.error);
  if (problems.error && !missing(problems.error)) throw fromPostgrest(problems.error);
  const reminders = (status.data?.reminders_at as string | null | undefined) ?? null;
  const digest = (status.data?.digest_at as string | null | undefined) ?? null;
  const now = Date.now();
  return {
    reminders_at: reminders,
    digest_at: digest,
    reminders: cronState(reminders, CRON_REMINDERS_LATE_MS, now),
    digest: cronState(digest, CRON_DIGEST_LATE_MS, now),
    mail_configured: isMailConfigured(),
    keys_secret: Boolean(process.env.AI_KEYS_SECRET?.trim()),
    problems: (problems.data ?? []) as PlatformProblem[],
  };
}

/**
 * O que o erro do servidor de email quer dizer, em português, com o que falta
 * corrigir. Os códigos vêm do próprio servidor (nodemailer passa-os à frente).
 */
function mailHint(detail: string, hasUser: boolean): string | null {
  const text = detail.toLowerCase();
  if (/530|authentication required|must issue a starttls|auth.*required/.test(text)) {
    return hasUser
      ? 'O servidor pede autenticação e recusou a ligação: confirma SMTP_USER e SMTP_PASS (e se a porta é 465 com SSL ou 587 com STARTTLS).'
      : 'O servidor pede autenticação e a plataforma está a ligar-se sem credenciais: falta SMTP_USER (o endereço da caixa de correio) e SMTP_PASS (a palavra-passe dela) nas definições do servidor.';
  }
  if (/535|invalid login|authentication failed|eauth/.test(text)) {
    return 'O utilizador ou a palavra-passe do email não estão certos (no Gmail tem de ser uma palavra-passe de aplicação).';
  }
  if (/econnrefused|etimedout|enotfound|connection timeout|connect timeout/.test(text)) {
    return 'Não se chegou ao servidor de email: confirma SMTP_HOST e SMTP_PORT (465 com SSL ou 587 com STARTTLS) e se o servidor deixa sair ligações.';
  }
  if (/550|553|sender|not allowed|relay/.test(text)) {
    return 'O servidor recusou o remetente: o SMTP_FROM tem de ser uma caixa de correio real desse servidor (a mesma do SMTP_USER, normalmente).';
  }
  if (/certificate|self.signed|tls/.test(text)) {
    return 'Problema no certificado da ligação: confirma a porta e o SMTP_SECURE (465 = ligado, 587 = desligado).';
  }
  return null;
}

/**
 * Testa o envio de email do sistema (o que leva o resumo diário, os convites e
 * o link da palavra-passe). Devolve o motivo exato quando falha, para se saber
 * o que corrigir nas definições do servidor.
 */
export async function testSystemMail(
  ctx: ApiContext,
): Promise<{ sent: boolean; to: string | null; host: string | null; detail: string | null; hint: string | null }> {
  if (ctx.role !== 'owner' && ctx.role !== 'admin') {
    throw new ApiError(403, 'Sem permissão', 'Só o dono e os administradores testam o envio de email do sistema.');
  }
  const host = process.env.SMTP_HOST?.trim() || null;
  const to = ctx.user.email ?? null;
  if (!host) {
    return {
      sent: false,
      to,
      host: null,
      detail: 'Não há servidor de envio configurado.',
      hint: 'Falta SMTP_HOST (e SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM) nas definições do servidor.',
    };
  }
  if (!to) return { sent: false, to: null, host, detail: 'A tua conta não tem email.', hint: null };
  try {
    await sendMail({
      to,
      subject: 'Teste de envio · VNDesign Leads',
      text: 'Este email serve só para confirmar que o envio da plataforma está a funcionar. Se o recebeste, está tudo bem.',
      html: '<p>Este email serve só para confirmar que o envio da plataforma está a funcionar. Se o recebeste, está tudo bem.</p>',
    });
    await resolveProblem(ctx.workspaceId, 'email', 'system_mail');
    return { sent: true, to, host, detail: null, hint: null };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    const hint = mailHint(detail, Boolean(process.env.SMTP_USER?.trim()));
    await reportProblem(ctx.workspaceId, {
      area: 'email',
      key: 'system_mail',
      title: 'O envio de email da plataforma não está a funcionar',
      detail: hint ? `${detail} — ${hint}` : detail,
    });
    return { sent: false, to, host, detail, hint };
  }
}

export async function resolveProblemById(ctx: ApiContext, id: string): Promise<void> {
  const { data, error } = await ctx.supabase
    .from('platform_problems')
    .update({ resolved_at: new Date().toISOString() })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select('id');
  if (error) throw fromPostgrest(error);
  if (!data?.length) throw new ApiError(404, 'Problema não encontrado');
}

/**
 * As tarefas automáticas pararam? (Corre quando alguém abre a plataforma e quando o plugin
 * de WordPress pede a configuração — sem o cron, é o que ainda chega.) Um aviso por paragem:
 * no sino do dono e por email.
 */
/**
 * Já foi avisado desta paragem? (O cron não voltou a correr desde o aviso.)
 * Sem data nenhuma — os lembretes nunca correram — o '' faz com que o aviso saia uma vez só.
 */
export function cronStaleAlreadyWarned(remindersAt: string | null, staleAlertedAt: string | null): boolean {
  return !!staleAlertedAt && staleAlertedAt > (remindersAt ?? '');
}

/** O texto do aviso: com a data da última corrida, ou a dizer que nunca correram. */
export function cronStaleBody(remindersAt: string | null): string {
  const quando = remindersAt ? `Não correm desde ${formatDateTime(remindersAt)}` : 'Nunca chegaram a correr';
  return `${quando}: os lembretes, a verificação dos sites e a leitura dos emails estão parados. Vê as tarefas agendadas no servidor.`;
}

let lastStaleCheck = 0;
export async function checkCronStaleness(now = Date.now()): Promise<number> {
  if (now - lastStaleCheck < 10 * 60_000) return 0;
  lastStaleCheck = now;
  try {
    const admin = createSupabaseAdminClient();
    const late = new Date(now - CRON_REMINDERS_LATE_MS).toISOString();
    const { data, error } = await admin
      .from('platform_status')
      .select('workspace_id, reminders_at, digest_at, stale_alerted_at')
      // Sem data nenhuma também conta: se só a tarefa do resumo diário estiver no servidor,
      // a linha existe com os lembretes a vazio e, com um simples "mais antigo que",
      // a paragem nunca era avisada — logo no caso em que mais falta fazia.
      .or(`reminders_at.is.null,reminders_at.lt.${late}`)
      .limit(200);
    if (error) return 0;
    let alerted = 0;
    for (const row of (data ?? []) as { workspace_id: string; reminders_at: string | null; stale_alerted_at: string | null }[]) {
      // Já avisado desta paragem (o cron não voltou a correr desde o aviso).
      // Sem data, '' faz com que o aviso saia uma vez só.
      if (cronStaleAlreadyWarned(row.reminders_at, row.stale_alerted_at)) continue;
      const title = '⚠️ As tarefas automáticas pararam';
      const body = cronStaleBody(row.reminders_at);
      for (const userId of await owners(row.workspace_id)) {
        await saveAlert(row.workspace_id, userId, { kind: 'system', title, body, url: '/definicoes/estado', tag: `cron-stale-${row.reminders_at ?? 'nunca'}` });
        if (isMailConfigured()) {
          const { data: user } = await admin.auth.admin.getUserById(userId);
          const to = user?.user?.email;
          if (to) {
            await sendMail({
              to,
              subject: 'As tarefas automáticas da VNDesign Leads pararam',
              text: `${body}\n\nO que fazer: no xCloud → Tools → Cron Jobs, confirma que a tarefa dos lembretes (de 5 em 5 minutos) está lá e ativa. Os pormenores estão na plataforma, em Definições → Estado da plataforma.`,
              html: `<p>${body}</p><p><strong>O que fazer:</strong> no xCloud → Tools → Cron Jobs, confirma que a tarefa dos lembretes (de 5 em 5 minutos) está lá e ativa.</p><p>Os pormenores estão na plataforma, em Definições → Estado da plataforma.</p>`,
            }).catch((e) => console.warn('[estado] email', e instanceof Error ? e.message : e));
          }
        }
      }
      await admin.from('platform_status').update({ stale_alerted_at: new Date(now).toISOString() }).eq('workspace_id', row.workspace_id);
      alerted++;
    }
    return alerted;
  } catch (e) {
    console.warn('[estado] cron parado', e instanceof Error ? e.message : e);
    return 0;
  }
}

/** Para os testes: volta a deixar ver já. */
export function resetStaleCheck() {
  lastStaleCheck = 0;
}

// No máximo 20 erros do ecrã por pessoa e hora (um ecrã em ciclo não enche o registo).
const screenHits = new Map<string, number[]>();

/** Uma página falhou no navegador: fica em Estado da plataforma (os iguais juntam-se). */
export async function reportClientError(ctx: ApiContext, report: ClientErrorReport): Promise<void> {
  const now = Date.now();
  const recent = (screenHits.get(ctx.user.id) ?? []).filter((t) => now - t < 3_600_000);
  recent.push(now);
  screenHits.set(ctx.user.id, recent);
  if (screenHits.size > 5000) screenHits.clear();
  if (recent.length > 20) return;
  // Sem os ids nem o número do lead no caminho: o mesmo erro em leads diferentes junta-se.
  const page = report.page.split('?')[0]!.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/\/\d+(-[^/]*)?(?=\/|$)/g, '/:n');
  await reportProblem(ctx.workspaceId, {
    area: 'screen',
    key: `${page} ${report.message.slice(0, 80)}`,
    title: `Uma página falhou no ecrã (${page})`,
    detail: `${report.message}${report.digest ? ` (código ${report.digest})` : ''}`,
  });
}

/** O registo de alterações (os últimos 200; RLS: só o dono e os administradores). */
export async function listAuditEvents(ctx: ApiContext): Promise<AuditEvent[]> {
  const { data, error } = await ctx.supabase
    .from('audit_events')
    .select('id, at, action, summary, actor_user_id, actor_token_id')
    .eq('workspace_id', ctx.workspaceId)
    .order('at', { ascending: false })
    .limit(200);
  if (missing(error)) return [];
  if (error) throw fromPostgrest(error);
  const rows = (data ?? []) as { id: number; at: string; action: string; summary: string; actor_user_id: string | null; actor_token_id: string | null }[];
  const names = new Map((await teamNames(ctx)).map((m) => [m.user_id, m.name]));
  // Quem não é da equipa pode ser um colaborador de um projeto (ex.: viu a palavra-passe
  // de um acesso partilhado): sem isto aparecia "Antigo membro", que não é verdade.
  const strangers = [...new Set(rows.map((r) => r.actor_user_id).filter((id): id is string => !!id && !names.has(id)))];
  if (strangers.length) {
    const collabs = await selectAllInBatches<{ user_id: string; name: string | null; email: string | null }>(strangers, (batch, from, to) =>
      ctx.supabase.from('project_collaborators').select('user_id, name, email').eq('workspace_id', ctx.workspaceId).in('user_id', batch).order('id').range(from, to),
    );
    for (const c of collabs) if (c.user_id && !names.has(c.user_id)) names.set(c.user_id, `${c.name || c.email || 'Colaborador'} (colaborador)`);
  }
  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    action: r.action,
    summary: r.summary,
    actor: r.actor_token_id ? 'Integração (API)' : r.actor_user_id ? (names.get(r.actor_user_id) ?? 'Antigo membro') : 'Antigo membro',
  }));
}
