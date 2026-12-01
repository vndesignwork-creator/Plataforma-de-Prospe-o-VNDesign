import { todayIso } from '@vndesign/core';
import { apiRoute, parseId } from '@/server/http';
import { siteManualPdf } from '@/server/reports/site-manual-pdf';
import { listAccessesFor } from '@/server/services/brand-kit';
import { mainClientId } from '@/server/services/client-projects';
import { getLead } from '@/server/services/leads';
import { getProjectInfo } from '@/server/services/project-tools';
import { listRenewals } from '@/server/services/renewals';
import { listServices } from '@/server/services/service-catalog';
import { listAudits } from '@/server/services/audits';
import { displayHost } from '@/lib/utils';

export const runtime = 'nodejs';

type Params = { id: string };

/** GET /api/v1/leads/{id}/site-manual — o manual do site em PDF, para entregar ao cliente. */
export const GET = apiRoute<Params>(async (_req, ctx, { id }) => {
  const leadId = parseId(id);
  const lead = await getLead(ctx, leadId);
  const mainId = await mainClientId(ctx, leadId);
  const [info, accesses, renewals, services, audits, sig, ws] = await Promise.all([
    getProjectInfo(ctx, leadId),
    listAccessesFor(ctx, mainId),
    listRenewals(ctx, leadId),
    listServices(ctx),
    listAudits(ctx, leadId),
    ctx.supabase
      .from('signatures')
      .select('company, full_name, email, phone, website')
      .eq('workspace_id', ctx.workspaceId)
      .eq('user_id', ctx.user.id)
      .order('is_default', { ascending: false })
      .limit(1)
      .maybeSingle(),
    ctx.supabase.from('workspaces').select('name').eq('id', ctx.workspaceId).maybeSingle(),
  ]);

  const s = sig.data as { company: string | null; full_name: string | null; email: string | null; phone: string | null; website: string | null } | null;
  const brand = s?.company?.trim() || ((ws.data as { name: string | null } | null)?.name ?? '').trim() || s?.full_name?.trim() || 'VNDesign';
  const chosen = new Set(lead.services ?? []);

  const pdf = await siteManualPdf({
    brand,
    client: lead.company_name,
    project: lead.project_title ?? null,
    host: lead.website ? displayHost(lead.website) : null,
    services: services.filter((x) => chosen.has(x.key)).map((x) => x.label),
    revisions_included: info.revisions_included,
    // Nunca as palavras-passe: só onde entrar e com que utilizador.
    accesses: accesses.map((a) => ({ label: a.label, url: a.url, username: a.username })),
    renewals: renewals.filter((r) => r.active).map((r) => ({ name: r.title, next_on: r.next_due_on })),
    cms: audits.find((a) => a.cms)?.cms ?? null,
    notes: info.manual_notes,
    contact: { name: s?.full_name ?? null, email: s?.email ?? null, phone: s?.phone ?? null, website: s?.website ?? null },
    generatedOn: todayIso(),
  });

  const safe = lead.company_name.replace(/[^a-z0-9.-]+/gi, '-').toLowerCase();
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="manual-do-site-${safe}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
