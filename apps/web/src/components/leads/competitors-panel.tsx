'use client';

/**
 * Comparar o site do lead com os dos concorrentes: a mesma análise, lado a
 * lado, e a frase pronta para o primeiro email ("o site do X abre em 1,2 s; o
 * seu em 5,8 s"). Os concorrentes vêm do "Aparece nas IAs?" ou escrevem-se à mão.
 */
import { MAX_COMPETITOR_SITES, comparisonSentence, seconds, siteName, type Lead, type SiteAudit } from '@vndesign/core';
import { Copy, Swords } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api-client';
import { useCompareCompetitors, useCompetitors } from '@/lib/queries';
import { cn } from '@/lib/utils';

const vazio = () => ({ name: '', url: '' });

function Numero({ value, melhor }: { value: string | null; melhor?: boolean }) {
  if (value === null) return <span className="text-muted">—</span>;
  return <span className={cn('tabular', melhor && 'font-semibold text-success')}>{value}</span>;
}

export function CompetitorsPanel({ lead, audit }: { lead: Lead; audit: SiteAudit | null }) {
  const { data, isLoading } = useCompetitors(lead.id, !lead.anonymized_at);
  const compare = useCompareCompetitors(lead.id);
  const [rows, setRows] = useState<{ name: string; url: string }[] | null>(null);
  const sites = data?.sites ?? [];

  // Os campos começam com o que já foi comparado, ou com as sugestões das IAs.
  const campos =
    rows ??
    (sites.length
      ? sites.map((s) => ({ name: s.name ?? '', url: s.url }))
      : data?.suggestions.length
        ? data.suggestions.map((s) => ({ name: s.name, url: s.url }))
        : [vazio()]);

  const meu = {
    name: lead.company_name,
    url: lead.website,
    pagespeed_mobile: audit?.pagespeed_mobile ?? lead.pagespeed ?? null,
    response_ms: audit?.response_ms ?? null,
    has_viewport: audit?.has_viewport ?? (lead.mobile === 'sim' ? true : lead.mobile === 'nao' ? false : null),
    https: audit?.https ?? null,
  };
  const frase = comparisonSentence(meu, sites.filter((s) => s.status === 'done'));
  const melhorVelocidade = Math.max(...[meu.pagespeed_mobile, ...sites.map((s) => s.pagespeed_mobile)].map((v) => v ?? -1));

  async function run() {
    const escolhidos = campos.filter((c) => c.url.trim()).slice(0, MAX_COMPETITOR_SITES);
    if (!escolhidos.length) return toast.error('Escreve pelo menos um site para comparar.');
    try {
      await compare.mutateAsync({ sites: escolhidos.map((c) => ({ url: c.url.trim(), name: c.name.trim() || null })) });
      setRows(null);
      toast.success('Comparação feita.');
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  if (lead.anonymized_at) return null;

  return (
    <section aria-labelledby="concorrentes-title" className="border-t border-border px-4 py-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="concorrentes-title" className="flex items-center gap-1.5 text-sm font-semibold">
          <Swords className="h-4 w-4 text-accent-text" aria-hidden />
          Comparar com os concorrentes
        </h3>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => void run()} loading={compare.isPending}>
          {sites.length ? 'Comparar outra vez' : 'Comparar'}
        </Button>
      </div>

      <div className="mb-3 flex flex-col gap-2">
        {campos.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={`Nome do concorrente ${i + 1}`}
              placeholder="Nome (opcional)"
              value={c.name}
              onChange={(e) => setRows(campos.map((x, j) => (i === j ? { ...x, name: e.target.value } : x)))}
              className="h-9 w-full sm:w-44"
            />
            <Input
              type="url"
              inputMode="url"
              aria-label={`Site do concorrente ${i + 1}`}
              placeholder="https://concorrente.pt"
              value={c.url}
              onChange={(e) => setRows(campos.map((x, j) => (i === j ? { ...x, url: e.target.value } : x)))}
              className="h-9 min-w-48 flex-1"
            />
          </div>
        ))}
        {campos.length < MAX_COMPETITOR_SITES ? (
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setRows([...campos, vazio()])}>
            + Outro concorrente
          </Button>
        ) : null}
      </div>

      <p aria-live="polite" className="text-sm text-muted">
        {compare.isPending ? 'A analisar os sites dos concorrentes… (pode levar até um minuto por site)' : ''}
      </p>

      {isLoading ? (
        <p className="text-sm text-muted">A carregar…</p>
      ) : sites.length ? (
        <>
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[26rem] text-sm">
              <caption className="sr-only">Comparação do site deste lead com os dos concorrentes</caption>
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Site
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Velocidade
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Abre em
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    Telemóvel
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <tr className="bg-accent-soft/40">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    {lead.company_name} <span className="text-xs font-normal text-muted">(este lead)</span>
                  </th>
                  <td className="py-2 pr-3">
                    <Numero value={meu.pagespeed_mobile !== null ? `${meu.pagespeed_mobile}/100` : null} melhor={meu.pagespeed_mobile === melhorVelocidade} />
                  </td>
                  <td className="py-2 pr-3">
                    <Numero value={seconds(meu.response_ms)} />
                  </td>
                  <td className="py-2">{meu.has_viewport === null ? <span className="text-muted">—</span> : meu.has_viewport ? 'Sim' : <span className="text-danger">Não</span>}</td>
                </tr>
                {sites.map((s) => (
                  <tr key={s.id}>
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      {s.url ? (
                        <a href={s.url} target="_blank" rel="noreferrer noopener" className="hover:text-accent-text" title={s.url}>
                          {siteName(s)}
                        </a>
                      ) : (
                        siteName(s)
                      )}
                      {s.status === 'error' ? (
                        <span className="block text-xs text-muted">{s.error ?? 'não foi possível analisar'}</span>
                      ) : s.error && s.pagespeed_mobile === null ? (
                        <span className="block text-xs text-muted">Sem velocidade: {s.error}</span>
                      ) : null}
                    </th>
                    <td className="py-2 pr-3">
                      <Numero value={s.pagespeed_mobile !== null ? `${s.pagespeed_mobile}/100` : null} melhor={s.pagespeed_mobile === melhorVelocidade} />
                    </td>
                    <td className="py-2 pr-3">
                      <Numero value={seconds(s.response_ms)} />
                    </td>
                    <td className="py-2">{s.has_viewport === null ? <span className="text-muted">—</span> : s.has_viewport ? 'Sim' : <span className="text-danger">Não</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {frase ? (
            <div className="mt-3 flex flex-wrap items-start gap-2 rounded-lg bg-surface-2 px-3 py-2">
              <p className="min-w-48 flex-1 text-sm">{frase}</p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(frase)
                    .then(() => toast.success('Frase copiada.'))
                    .catch(() => toast.error('Não foi possível copiar.'))
                }
              >
                <Copy className="h-3.5 w-3.5" aria-hidden /> Copiar para o email
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted">
          Escreve o site de um ou dois concorrentes e carrega em Comparar: ficas com os números lado a lado e uma frase pronta para o primeiro email.
        </p>
      )}
    </section>
  );
}
