'use client';

/**
 * Plano B: uma folha para imprimir com o que alguém de confiança precisa de
 * saber se ficares impedido de trabalhar — clientes em curso e o que lhes
 * deves, o que há a receber, as renovações a pagar e onde estão os acessos.
 * Nunca mostra palavras-passe.
 */
import { formatCurrency, formatDate, type PlanB } from '@vndesign/core';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, Skeleton } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '@/lib/api-client';
import { useSettings } from '@/lib/queries';

const euros = (v: number) => formatCurrency(v, { decimals: false });

function Notas() {
  const { data: settings } = useSettings();
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [texto, setTexto] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- só quando as definições chegam
    if (settings && texto === null) setTexto(settings.plan_b_notes ?? '');
  }, [settings, texto]);

  async function guardar() {
    setSaving(true);
    try {
      await api('/settings', { method: 'PATCH', body: { plan_b_notes: (texto ?? '').trim() || null } });
      await qc.invalidateQueries({ queryKey: ['settings'] });
      toast.success('Instruções guardadas.');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="As tuas instruções"
        description="O que ninguém adivinha: quem contactar primeiro, onde está o gestor de palavras-passe, o contabilista, o que fazer com os trabalhos a meio."
        actions={
          <Button size="sm" variant="outline" onClick={() => void guardar()} loading={saving} className="print:hidden">
            Guardar
          </Button>
        }
      />
      <div className="px-5 py-4">
        <Field label="Instruções" hint="Ficam guardadas na plataforma e saem na folha impressa.">
          <textarea
            rows={5}
            maxLength={4000}
            value={texto ?? ''}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Ex.: as palavras-passe estão no Bitwarden, a conta é… · falar primeiro com o cliente X, que tem entrega marcada · a contabilidade é feita por…"
            className="w-full rounded-lg border border-border-input bg-surface-2 px-3 py-2 text-sm"
          />
        </Field>
      </div>
    </Card>
  );
}

export function PlanBView() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['plan-b'],
    queryFn: () => api<{ data: PlanB }>('/plan-b').then((r) => r.data),
  });

  return (
    <>
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader
            title="Plano B"
            description="O essencial para alguém assumir, se ficares impedido de trabalhar. Imprime e guarda com os teus papéis — não tem palavras-passe."
            actions={
              <Button size="sm" variant="outline" onClick={() => window.print()} className="print:hidden">
                <Printer className="h-4 w-4" aria-hidden /> Imprimir
              </Button>
            }
            className="border-b-0"
          />
        </Card>
        <Notas />

        {error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(error)}
          </p>
        ) : isLoading || !data ? (
          <Skeleton className="h-48" />
        ) : (
          <>
            <Card>
              <CardHeader
                title="Clientes em curso"
                description={
                  data.clients.length
                    ? `${data.clients.length} cliente${data.clients.length === 1 ? '' : 's'} · ${euros(data.outstanding_total)} por receber`
                    : 'Sem clientes ativos.'
                }
              />
              {data.clients.length ? (
                <div className="overflow-x-auto scroll-thin px-5 py-4">
                  <table className="w-full min-w-[34rem] text-sm">
                    <caption className="sr-only">Clientes em curso, o que falta receber e onde estão os acessos</caption>
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th scope="col" className="py-1 pr-3 font-medium">Cliente</th>
                        <th scope="col" className="py-1 pr-3 font-medium">Fase · entrega</th>
                        <th scope="col" className="py-1 pr-3 font-medium">Por receber</th>
                        <th scope="col" className="py-1 pr-3 font-medium">Contacto</th>
                        <th scope="col" className="py-1 font-medium">Acessos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border align-top">
                      {data.clients.map((c) => (
                        <tr key={c.id}>
                          <th scope="row" className="py-2 pr-3 text-left font-medium">
                            #{c.number} {c.name}
                            {c.project_title ? <span className="block text-xs font-normal text-muted">{c.project_title}</span> : null}
                          </th>
                          <td className="py-2 pr-3">
                            {c.stage ?? '—'}
                            {c.due_on ? <span className="block text-xs text-muted">entrega {formatDate(c.due_on)}</span> : null}
                          </td>
                          <td className="py-2 pr-3 tabular">{c.outstanding ? euros(c.outstanding) : '—'}</td>
                          <td className="py-2 pr-3 break-words">{c.contact ?? '—'}</td>
                          <td className="py-2">
                            {c.accesses ? `${c.accesses} guardado${c.accesses === 1 ? '' : 's'}` : '—'}
                            {c.accesses_where.length ? <span className="block text-xs text-muted">{c.accesses_where.join(' · ')}</span> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </Card>

            <Card>
              <CardHeader
                title="A pagar nos próximos meses"
                description="Domínios, alojamentos e avenças dos clientes. Se não forem pagos, os sites deixam de abrir."
              />
              {data.renewals.length ? (
                <ul className="divide-y divide-border px-5 py-2 text-sm">
                  {data.renewals.map((r, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{r.title}</span>
                        <span className="block text-xs text-muted">{r.client}</span>
                      </span>
                      <span className="tabular">{formatDate(r.next_due_on)}</span>
                      <span className="w-20 text-right tabular">{r.amount ? euros(r.amount) : '—'}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 py-4 text-sm text-muted">Nada marcado para os próximos meses.</p>
              )}
            </Card>

            <p className="text-xs text-muted">
              Folha feita em {formatDate(data.today)}. As palavras-passe não estão aqui: estão no gestor de palavras-passe indicado nas instruções.
            </p>
          </>
        )}
      </div>
    </>
  );
}
