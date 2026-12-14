'use client';

/**
 * "Ainda existe?" — pergunta ao Google Maps se o negócio do lead continua aberto,
 * para não se gastar tempo a contactar empresas que já fecharam.
 *
 * Mostra sempre a data da verificação ao lado da resposta: a informação envelhece,
 * e um "Aberto" de há seis meses não diz grande coisa.
 */
import { BUSINESS_STATUS_META, formatDateTime, type Lead } from '@vndesign/core';
import { RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/card';
import { errorMessage } from '@/lib/api-client';
import { useCheckBusinessStatus } from '@/lib/queries';

export function BusinessStatusField({ lead }: { lead: Lead }) {
  const check = useCheckBusinessStatus(lead.id);
  const meta = lead.business_status ? BUSINESS_STATUS_META[lead.business_status] : null;
  const checked = lead.business_status_on;

  async function verificar() {
    try {
      const result = await check.mutateAsync();
      const label = result.status ? BUSINESS_STATUS_META[result.status].label : 'Sem resposta';
      if (result.status === 'fechado') toast.warning(`O Google Maps dá este negócio como encerrado. Não vale a pena contactar.`);
      else toast.success(`Google Maps: ${label.toLowerCase()}.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-right">
      {meta ? (
        <Badge tone={meta.tone} title={meta.hint}>
          {meta.label}
        </Badge>
      ) : checked ? (
        <span className="text-muted" title="O Google Maps encontrou o sítio mas não disse se está aberto.">
          Sem resposta
        </span>
      ) : (
        <span className="text-muted">Por verificar</span>
      )}
      {checked ? <span className="text-xs text-muted">({formatDateTime(checked)})</span> : null}
      <button
        type="button"
        onClick={() => void verificar()}
        disabled={check.isPending}
        className="inline-flex items-center gap-1 text-accent-text hover:text-accent-text-strong disabled:opacity-60"
      >
        {check.isPending ? <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Search className="h-3.5 w-3.5" aria-hidden />}
        {check.isPending ? 'A verificar…' : checked ? 'Verificar de novo' : 'Verificar'}
      </button>
    </div>
  );
}
