'use client';

/**
 * Ações da reciclagem usadas fora dela.
 *
 * Vive à parte do `trash-view` porque o "Anular" depois de apagar aparece na
 * ficha do lead e na lista: importá-lo do `trash-view` arrastava o ecrã inteiro
 * da reciclagem (tabela, janelas, ícones) para o primeiro carregamento dessas
 * duas páginas, sem que ninguém o visse.
 */
import type { TrashItem } from '@vndesign/core';
import { api } from '@/lib/api-client';

/** "Anular" depois de apagar: repõe estes leads da reciclagem (procura-os pelo id do lead). */
export async function restoreDeletedLeads(leadIds: readonly string[]): Promise<number> {
  const { data } = await api<{ data: TrashItem[] }>('/leads/trash');
  const ids = data.filter((t) => leadIds.includes(t.lead_id)).map((t) => t.id);
  if (!ids.length) return 0;
  const res = await api<{ data: { lead_ids: string[] } }>('/leads/trash/restore', { method: 'POST', body: { ids } });
  return res.data.lead_ids.length;
}
