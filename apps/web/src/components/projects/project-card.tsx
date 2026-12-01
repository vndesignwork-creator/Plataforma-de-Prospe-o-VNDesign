'use client';

/**
 * Cartão "Projeto" na ficha de um cliente (o primeiro, na coluna larga): fases
 * (clicáveis), prazo e o resumo (pagamentos, tarefas, revisões, horas); as
 * partes em separadores — Trabalho e entregas, Tempo e dinheiro, Cliente e
 * equipa (o separador fica lembrado). Cada parte pode desligar-se em
 * Definições → Funcionalidades.
 */
import { describeProjectStart, formatCurrency, formatDate, formatDuration, todayIso, type Features, type Lead } from '@vndesign/core';
import { BookOpen, Clock, ListChecks, MoreHorizontal, RefreshCcw, Zap } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Card, CardHeader, Skeleton } from '@/components/ui/card';
import { DateInput } from '@/components/ui/date-input';
import { errorMessage } from '@/lib/api-client';
import { useLeadTasks, useProjectInfo, useProjectTime, useRevisions, useSettings, useStartProject, useUpdateProjectInfo } from '@/lib/queries';
import { Button, buttonClasses } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { DropdownContent, DropdownItem, DropdownRoot, DropdownTrigger } from '@/components/ui/dropdown';
import { cn } from '@/lib/utils';
import { useServiceCatalog } from '@/components/services/services';
import { BriefingSection } from './briefing-section';
import { TestimonialSection } from './testimonial-section';
import { AnniversarySection } from './anniversary-section';
import { CaseStudySection } from './case-study-section';
import { ClientRequestsSection } from './client-requests-section';
import { CollaboratorsSection } from './collaborators-section';
import { DeliverablesSection } from './deliverables-section';
import { LaunchSection } from './launch-section';
import { ExpensesSection } from './expenses-section';
import { DueBadge, ProgressBar, StagePicker, SummaryStat } from './project-bits';
import { RenewalsSection } from './renewals-section';
import { SiteMonitorSection } from './site-monitor-section';
import { RevisionsSection } from './revisions-section';
import { ShareSection } from './share-section';
import { PomodoroBox } from './pomodoro';
import { ProjectToggle } from './project-toggle';
import { WorkingOnItem } from './working-on-button';
import { ProjectUpdateButton, WelcomeButton } from './project-update';
import { TimeSection } from './time-section';
import { rovingKeyDown, rovingTabIndex } from '@/lib/roving';

const euros = (v: number) => formatCurrency(v, { decimals: false });

/** Link de uma caixinha do resumo para a parte da ficha com o detalhe. */
function Jump({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="self-start text-xs font-medium text-accent-text hover:text-accent-text-strong">
      {children}
    </a>
  );
}

/** Resumo do projeto em caixinhas (o mesmo da página Projetos). */
function ProjectSummary({ lead, features, revisionsIncluded }: { lead: Lead; features: Features; revisionsIncluded: number }) {
  const { data: tasks } = useLeadTasks(lead.id);
  const { data: revisions } = useRevisions(lead.id, features.revisions);
  const { data: time } = useProjectTime(lead.id, features.time_tracking);
  const done = (tasks ?? []).filter((t) => t.done_at).length;
  const total = (tasks ?? []).length;
  const used = revisions?.length ?? 0;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2" role="group" aria-label="Resumo do projeto">
      <SummaryStat icon={ListChecks} title="Tarefas" value={total ? `${done} de ${total}` : <span className="font-normal text-muted">Sem tarefas</span>}>
        {total ? <ProgressBar value={done} total={total} label={`Tarefas de ${lead.company_name}: ${done} de ${total}`} /> : <Jump href="#tarefas">Criar tarefas</Jump>}
      </SummaryStat>
      {features.revisions ? (
        <SummaryStat icon={RefreshCcw} title="Revisões" value={`${used} de ${revisionsIncluded}`} tone={used > revisionsIncluded ? 'warning' : undefined}>
          {used > revisionsIncluded ? <span className="text-xs text-warning">{used - revisionsIncluded} a cobrar à parte</span> : null}
        </SummaryStat>
      ) : null}
      {features.time_tracking ? (
        <SummaryStat
          icon={Clock}
          title="Horas"
          value={
            time && time.logged_seconds > 0 ? (
              <>
                {formatDuration(time.logged_seconds)}
                {time.hourly_rate ? <span className="font-normal text-muted"> · {euros(time.hourly_rate)}/hora</span> : null}
              </>
            ) : (
              <span className="font-normal text-muted">Sem registos</span>
            )
          }
        />
      ) : null}
    </div>
  );
}

const PROJECT_TABS = [
  { id: 'trabalho', label: 'Trabalho e entregas', short: 'Trabalho' },
  { id: 'tempo', label: 'Tempo e dinheiro', short: 'Tempo e €' },
  { id: 'cliente', label: 'Cliente e equipa', short: 'Cliente' },
] as const;
type ProjectTab = (typeof PROJECT_TABS)[number]['id'];
const TAB_KEY = 'vnd.projeto.tab';

/**
 * Manual do site: as notas à medida deste projeto e o PDF para entregar ao
 * cliente (onde entrar, o que pode mexer, o que não mexer, datas a lembrar).
 */
function SiteManualDialog({ lead, notes, onClose }: { lead: Lead; notes: string | null; onClose: () => void }) {
  const update = useUpdateProjectInfo(lead.id);
  const [texto, setTexto] = useState(notes ?? '');

  async function guardar() {
    try {
      await update.mutateAsync({ manual_notes: texto.trim() || null });
      toast.success('Notas do manual guardadas.');
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => (!o ? onClose() : undefined)}
      title="Manual do site"
      description="Um PDF para entregar ao cliente: o que foi feito, onde entrar (sem palavras-passe), o que pode mudar sozinho, o que é melhor não mexer e as datas a lembrar."
      className="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Fechar
          </Button>
          <Button variant="outline" onClick={() => void guardar()} loading={update.isPending}>
            Guardar notas
          </Button>
          <a href={`/api/v1/leads/${lead.id}/site-manual`} className={buttonClasses('primary')} download>
            Descarregar PDF
          </a>
        </>
      }
    >
      <Field label="Notas deste site (opcional)" hint="O que for próprio deste cliente: onde estão as fotos, que páginas não mexer, como mudar os preços…">
        <textarea
          rows={6}
          maxLength={4000}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          className="w-full rounded-lg border border-border-input bg-surface-2 px-3 py-2 text-sm"
        />
      </Field>
    </Dialog>
  );
}

export function ProjectCard({ lead }: { lead: Lead }) {
  const { data: settings } = useSettings();
  const { data: info, isLoading } = useProjectInfo(lead.id);
  const update = useUpdateProjectInfo(lead.id);
  const start = useStartProject(lead.id);
  const [today] = useState(() => todayIso());
  const features = settings?.features;
  const catalog = useServiceCatalog();
  // A checklist de lançamento só faz sentido com um site (serviços de Web Design, ou ainda sem serviços).
  const hasSite = !(lead.services ?? []).length || (lead.services ?? []).some((s) => catalog.get(s)?.category === 'web');
  const time = !!features?.time_tracking;
  const [tab, setTab] = useState<ProjectTab>('trabalho');
  const [manual, setManual] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY) as ProjectTab | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- só depois de montar (localStorage)
      if (saved && PROJECT_TABS.some((t) => t.id === saved)) setTab(saved);
    } catch {
      // sem localStorage: começa em "Trabalho e entregas"
    }
  }, []);
  function choose(next: ProjectTab) {
    setTab(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      // ignora
    }
  }

  async function prepare() {
    try {
      const result = await start.mutateAsync();
      toast.success(`Projeto preparado: ${describeProjectStart(result, formatDate)}.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function setDue(value: string) {
    try {
      await update.mutateAsync({ due_on: value || null });
      toast.success(value ? 'Prazo de entrega guardado.' : 'Prazo de entrega removido.');
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  // As partes do projeto, em separadores (os mesmos grupos de Definições → Funcionalidades).
  const panels: Record<ProjectTab, ReactNode[]> = {
    trabalho: [
      features?.briefing ? <BriefingSection key="briefing" lead={lead} /> : null,
      features?.client_page ? <ClientRequestsSection key="client-requests" lead={lead} /> : null,
      features?.revisions ? <RevisionsSection key="revisions" lead={lead} /> : null,
      features?.deliverables ? <DeliverablesSection key="deliverables" lead={lead} /> : null,
      features?.launch_checklist && hasSite ? <LaunchSection key="launch" lead={lead} /> : null,
    ].filter(Boolean),
    tempo: [
      time ? (
        <div key="time" role="group" aria-label="Tempo" className="flex min-w-0 flex-col">
          {features?.pomodoro && !lead.project_completed_at ? (
            <div className="px-5 py-4">
              <PomodoroBox lead={lead} compact />
            </div>
          ) : null}
          <TimeSection lead={lead} className={features?.pomodoro && !lead.project_completed_at ? undefined : 'border-t-0'} />
        </div>
      ) : null,
      features?.expenses ? <ExpensesSection key="expenses" lead={lead} /> : null,
      features?.renewals ? <RenewalsSection key="renewals" lead={lead} /> : null,
    ].filter(Boolean),
    cliente: [
      features?.site_monitoring ? <SiteMonitorSection key="site" lead={lead} /> : null,
      features?.client_page ? <ShareSection key="share" lead={lead} /> : null,
      features?.testimonials ? <TestimonialSection key="testimonial" lead={lead} /> : null,
      features?.site_anniversary && lead.project_completed_at ? <AnniversarySection key="anniversary" lead={lead} /> : null,
      lead.project_completed_at ? <CaseStudySection key="case-study" lead={lead} /> : null,
      features?.collaborators ? <CollaboratorsSection key="collab" lead={lead} /> : null,
    ].filter(Boolean),
  };
  const tabs = PROJECT_TABS.filter((t) => panels[t.id].length);
  const active = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? 'trabalho');

  return (
    <Card id="projeto" className="scroll-mt-20">
      <CardHeader
        title="Projeto"
        description={lead.project_completed_at ? 'Projeto concluído.' : undefined}
        // Telemóvel: cada linha de botões ocupa a largura toda (sem texto partido nem botões aos saltos); o ⋯ fica pequeno.
        actionsClassName="max-sm:w-full max-sm:[&>*]:flex-auto max-sm:[&>*]:whitespace-nowrap max-sm:[&>*:last-child]:flex-none"
        actions={
          info ? (
            <>
              <WelcomeButton lead={lead} />
              <ProjectUpdateButton lead={lead} />
              <ProjectToggle lead={lead} />
              <DropdownRoot>
                <DropdownTrigger className={buttonClasses('ghost', 'icon', 'h-8 w-8')} aria-label="Mais ações do projeto">
                  <MoreHorizontal className="h-4 w-4" aria-hidden />
                </DropdownTrigger>
                <DropdownContent>
                  {!lead.project_completed_at ? <WorkingOnItem lead={lead} /> : null}
                  {/* Fim do trabalho: o manual para o cliente (onde entrar, o que pode mexer, datas). */}
                  <DropdownItem onSelect={() => setManual(true)}>
                    <BookOpen className="h-4 w-4 text-muted" aria-hidden />
                    <span>
                      Manual do site…
                      <span className="block text-xs text-muted">PDF para entregar ao cliente</span>
                    </span>
                  </DropdownItem>
                  <DropdownItem onSelect={() => void prepare()} disabled={start.isPending}>
                    <Zap className="h-4 w-4 text-muted" aria-hidden />
                    <span>
                      Preparar
                      <span className="block text-xs text-muted">Prazo e revisões pelos serviços; tarefas e pagamentos se ainda não houver</span>
                    </span>
                  </DropdownItem>
                </DropdownContent>
              </DropdownRoot>
            </>
          ) : null
        }
      />
      {manual && info ? <SiteManualDialog lead={lead} notes={info.manual_notes} onClose={() => setManual(false)} /> : null}
      {isLoading || !info ? (
        <div className="p-5">
          <Skeleton className="h-16" />
        </div>
      ) : (
        <div className="@container">
          {/* Visão geral: fases (clicáveis), prazo e o resumo. */}
          <div className="flex flex-col gap-3 px-4 py-3">
            <StagePicker leadId={lead.id} stage={info.stage} />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <label htmlFor={`due-${lead.id}`} className="text-sm font-medium">
                Prazo de entrega
              </label>
              {!lead.project_completed_at ? <DueBadge dueOn={info.due_on} today={today} /> : null}
              <DateInput id={`due-${lead.id}`} value={info.due_on} onChange={(v) => void setDue(v)} className="ml-auto w-40" />
            </div>
            {features ? <ProjectSummary lead={lead} features={features} revisionsIncluded={info.revisions_included} /> : null}
          </div>
          {tabs.length ? (
            <>
              <div role="tablist" aria-label="Partes do projeto" onKeyDown={rovingKeyDown} className="flex overflow-x-auto border-t border-b border-border px-2 [scrollbar-width:none]">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    id={`projeto-tab-${t.id}`}
                    aria-selected={active === t.id}
                    aria-controls={`projeto-painel-${t.id}`}
                    tabIndex={rovingTabIndex(active === t.id, 0)}
                    onClick={() => choose(t.id)}
                    className={cn(
                      '-mb-px inline-flex min-h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap',
                      active === t.id ? 'border-accent font-medium text-accent-text' : 'border-transparent text-muted hover:text-fg',
                    )}
                  >
                    {/* Telemóvel: nomes curtos (os três cabem); o nome completo fica para leitores de ecrã. */}
                    <span className="sm:hidden" aria-hidden>
                      {t.short}
                    </span>
                    <span className="max-sm:sr-only">{t.label}</span>
                    <span className="rounded bg-surface-3 px-1.5 text-xs text-muted tabular">{panels[t.id].length}</span>
                  </button>
                ))}
              </div>
              {tabs.map((t) => (
                // Todos montados (os dados ficam prontos); só o separador ativo se vê.
                <div
                  key={t.id}
                  id={`projeto-painel-${t.id}`}
                  role="tabpanel"
                  aria-labelledby={`projeto-tab-${t.id}`}
                  hidden={active !== t.id}
                  className="flex min-w-0 flex-col [&>*:first-child]:border-t-0"
                >
                  {panels[t.id]}
                </div>
              ))}
            </>
          ) : null}
        </div>
      )}
    </Card>
  );
}
