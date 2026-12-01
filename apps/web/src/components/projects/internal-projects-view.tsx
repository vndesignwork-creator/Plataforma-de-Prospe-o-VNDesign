'use client';

/**
 * Separador "Os meus": os projetos que são meus, não de clientes — o site da
 * marca, um projeto paralelo, uma loja de testes.
 *
 * Reaproveitam tudo o que já havia (acessos, renovações, vigilância do site e
 * tarefas), mas ficam fora do funil, das estatísticas, da contabilidade e da
 * prospeção. As renovações deles são custos, nunca receita.
 */
import { formatCurrency, formatDate, internalMonthlyTotal, todayIso, type InternalProject } from '@vndesign/core';
import { Activity, ExternalLink, FolderHeart, KeyRound, ListChecks, Plus, Repeat } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api-client';
import { displayHost } from '@/lib/utils';
import { useCreateInternalProject, useInternalProjects } from '@/lib/queries';

const euros = (v: number) => formatCurrency(v, { decimals: false });

/** "Novo projeto meu": só o nome é obrigatório; o resto junta-se depois na ficha. */
function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateInternalProject();
  const [name, setName] = useState('');
  const [website, setWebsite] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) return setError('Dá um nome ao projeto.');
    try {
      await create.mutateAsync({ name: name.trim(), website: website.trim() || null });
      toast.success('Projeto criado.');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <Dialog open onOpenChange={(v) => (v ? undefined : onClose())} title="Novo projeto meu">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          Um projeto teu, não de um cliente. Fica fora dos leads, das estatísticas e da contabilidade — serve para guardares os acessos, as renovações
          a pagar e as tarefas.
        </p>
        <Field label="Nome" error={error ?? undefined}>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            placeholder="Ex.: Site da VNDesign"
            autoFocus
          />
        </Field>
        <Field label="Site" hint="Opcional. Com site podes vigiá-lo e ver o diagnóstico.">
          <Input type="url" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://exemplo.pt" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} loading={create.isPending}>
            Criar projeto
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function Bit({ icon: Icon, children, tone }: { icon: typeof KeyRound; children: ReactNode; tone?: 'danger' | 'warning' }) {
  return (
    <span className={tone === 'danger' ? 'inline-flex items-center gap-1 text-danger' : tone === 'warning' ? 'inline-flex items-center gap-1 text-warning' : 'inline-flex items-center gap-1'}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

function ProjectRow({ project: p, today }: { project: InternalProject; today: string }) {
  const late = p.next_renewal ? p.next_renewal.on <= today : false;
  return (
    <li className="border-b border-border last:border-0">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
        <div className="min-w-0 flex-[1_1_14rem]">
          <Link href={`/projetos/meus/${p.id}`} className="font-medium hover:text-accent-text">
            {p.name}
          </Link>
          {p.website ? (
            <a
              href={p.website}
              target="_blank"
              rel="noreferrer noopener"
              className="ml-2 inline-flex items-center gap-1 text-xs text-muted hover:text-accent-text"
              title={p.website}
            >
              {displayHost(p.website)}
              <ExternalLink className="h-3 w-3" aria-hidden />
              <span className="sr-only">(abre num novo separador)</span>
            </a>
          ) : null}
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <Bit icon={KeyRound}>
              {p.accesses} acesso{p.accesses === 1 ? '' : 's'}
            </Bit>
            {p.open_tasks ? (
              <Bit icon={ListChecks}>
                {p.open_tasks} por fazer
              </Bit>
            ) : null}
            {p.monitor ? (
              <Bit icon={Activity} tone={p.monitor === 'down' ? 'danger' : undefined}>
                {p.monitor === 'down' ? 'site em baixo' : 'site vigiado'}
              </Bit>
            ) : null}
          </span>
        </div>
        <div className="flex flex-[0_1_auto] flex-col items-end gap-1 text-sm">
          {p.monthly_cost > 0 ? <span className="tabular">{formatCurrency(p.monthly_cost)}/mês</span> : <span className="text-muted">—</span>}
          {p.next_renewal ? (
            <span className={late ? 'inline-flex items-center gap-1 text-xs text-danger' : 'inline-flex items-center gap-1 text-xs text-muted'}>
              <Repeat className="h-3 w-3 shrink-0" aria-hidden />
              {p.next_renewal.title} · {formatDate(p.next_renewal.on)}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function InternalProjectsView({ tabs }: { tabs: ReactNode }) {
  const { data: projects, isLoading } = useInternalProjects();
  const [adding, setAdding] = useState(false);
  const today = todayIso();
  const monthly = internalMonthlyTotal(projects ?? []);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Os meus projetos"
        description={
          projects?.length
            ? `${projects.length} projeto${projects.length === 1 ? '' : 's'}${monthly > 0 ? ` · ${euros(monthly * 12)}/ano em domínios e alojamento` : ''}`
            : 'Os projetos que são teus, não de clientes.'
        }
        actions={
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Novo projeto
          </Button>
        }
      />
      {tabs}
      {adding ? <NewProjectDialog onClose={() => setAdding(false)} /> : null}

      <Card>
        {isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : !projects?.length ? (
          <EmptyState title="Ainda não tens projetos teus aqui">
            Serve para o que é teu e não de um cliente: o site da marca, um projeto paralelo, uma loja de testes. Guardas os acessos, as renovações a
            pagar e as tarefas no mesmo sítio — sem entrar nos leads, nas estatísticas nem na contabilidade.
          </EmptyState>
        ) : (
          <ul aria-label="Os meus projetos">
            {projects.map((p) => (
              <ProjectRow key={p.id} project={p} today={today} />
            ))}
          </ul>
        )}
      </Card>

      {projects?.length ? (
        <p className="flex items-start gap-2 text-xs text-muted">
          <FolderHeart className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Estes projetos não contam como clientes: ficam fora do funil, das estatísticas e da contabilidade. As renovações deles são custos teus.
        </p>
      ) : null}
    </div>
  );
}
