'use client';

/**
 * Ficha de um projeto próprio: o mesmo registo de um cliente, mas só com o que
 * faz sentido num projeto meu — acessos, renovações a pagar, vigilância do site,
 * diagnóstico e tarefas. Sem funil, sem proposta, sem contrato, sem página para
 * o cliente: nada disso se aplica a um site meu.
 */
import { type Lead } from '@vndesign/core';
import { ArrowLeft, ExternalLink, FolderHeart, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout/page-header';
import { AccessesCard } from '@/components/projects/accesses-card';
import { RenewalsSection } from '@/components/projects/renewals-section';
import { SiteMonitorSection } from '@/components/projects/site-monitor-section';
import { SiteAuditPanel } from '@/components/leads/site-audit';
import { TasksCard } from '@/components/tasks/tasks-card';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/card';
import { confirmar } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ApiClientError, api, errorMessage } from '@/lib/api-client';
import { useInternalProjects, useInvalidateLead, useLead, useUpdateLead } from '@/lib/queries';
import { displayHost } from '@/lib/utils';

/** Mudar o nome e o site do projeto (o resto edita-se nos cartões de baixo). */
function EditDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const update = useUpdateLead(lead.id);
  const invalidate = useInvalidateLead();
  const [name, setName] = useState(lead.company_name);
  const [website, setWebsite] = useState(lead.website ?? '');
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) return setError('O projeto tem de ter um nome.');
    try {
      await update.mutateAsync({ company_name: name.trim(), website: website.trim() || null });
      invalidate(lead.id);
      toast.success('Projeto guardado.');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <Dialog open onOpenChange={(v) => (v ? undefined : onClose())} title="Editar o projeto">
      <div className="flex flex-col gap-3">
        <Field label="Nome" error={error ?? undefined}>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            autoFocus
          />
        </Field>
        <Field label="Site" hint="Opcional.">
          <Input type="url" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://exemplo.pt" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} loading={update.isPending}>
            Guardar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function InternalProjectDetail({ id }: { id: string }) {
  const { data: lead, isLoading, error } = useLead(id);
  // Confirma que é mesmo um projeto meu (a lista é que sabe; o lead em si não o diz).
  const { data: mine, isLoading: loadingMine } = useInternalProjects();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const router = useRouter();

  async function remove() {
    if (!lead) return;
    const ok = await confirmar({
      title: `Apagar "${lead.company_name}"?`,
      description: 'Vai para Leads → Apagados com os acessos, as renovações e as tarefas, e podes repô-lo durante 30 dias; depois sai de vez.',
      confirm: 'Apagar',
      danger: true,
    });
    if (!ok) return;
    setRemoving(true);
    try {
      await api(`/leads/${lead.id}`, { method: 'DELETE' });
      toast.success('Projeto apagado.');
      router.push('/projetos?ver=meus');
    } catch (e) {
      toast.error(errorMessage(e));
      setRemoving(false);
    }
  }

  if (isLoading || loadingMine) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !lead) {
    return (
      <EmptyState title={error instanceof ApiClientError && error.status === 404 ? 'Projeto não encontrado' : 'Não foi possível abrir o projeto'}>
        <Link href="/projetos?ver=meus" className={buttonClasses('outline')}>
          Voltar aos meus projetos
        </Link>
      </EmptyState>
    );
  }

  // Um lead normal aberto por engano neste endereço: manda-o para a ficha certa.
  if (!mine?.some((p) => p.id === lead.id)) {
    return (
      <EmptyState title="Este não é um projeto teu">
        <LeadLink lead={lead} />
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={
          <Link href="/projetos?ver=meus" className="inline-flex items-center gap-1 text-sm text-muted hover:text-accent-text">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Os meus projetos
          </Link>
        }
        title={lead.company_name}
        description={
          lead.website ? (
            <a href={lead.website} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-accent-text" title={lead.website}>
              {displayHost(lead.website)}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">(abre num novo separador)</span>
            </a>
          ) : (
            'Projeto teu, não de um cliente.'
          )
        }
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void remove()} loading={removing}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden /> Apagar
            </Button>
          </>
        }
      />
      {editing ? <EditDialog lead={lead} onClose={() => setEditing(false)} /> : null}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <AccessesCard lead={lead} internal />

          <Card>
            <CardHeader title="Custos e vigilância" description="O que este projeto te custa por mês e se o site está de pé." />
            <div className="flex min-w-0 flex-col [&>*:first-child]:border-t-0">
              <RenewalsSection lead={lead} internal />
              <SiteMonitorSection lead={lead} title="O site" />
            </div>
          </Card>

          {lead.website ? (
            <Card>
              <SiteAuditPanel lead={lead} />
            </Card>
          ) : null}
        </div>

        <aside aria-label="Tarefas" className="flex min-w-0 flex-col gap-6">
          <TasksCard lead={lead} />
          <p className="flex items-start gap-2 text-xs text-muted">
            <FolderHeart className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Este projeto não conta como cliente: fica fora do funil, das estatísticas e da contabilidade. As renovações aqui são custos teus.
          </p>
        </aside>
      </div>
    </div>
  );
}

function LeadLink({ lead }: { lead: Lead }) {
  return (
    <Link href={`/leads/${lead.id}`} className={buttonClasses('outline')}>
      Abrir a ficha de {lead.company_name}
    </Link>
  );
}
