/**
 * Lembretes das tarefas: um lead posto de parte (arquivado) ou esquecido
 * (anonimizado) não manda notificações para o telemóvel — a tarefa dele já não
 * aparece na página Tarefas nem no resumo diário. As tarefas soltas (sem lead)
 * mandam sempre.
 */
import { describe, expect, it } from 'vitest';
import { leadPutAside } from './push';

describe('lembretes de leads postos de parte', () => {
  it('um lead arquivado ou anonimizado não manda lembretes', () => {
    expect(leadPutAside({ archived_at: '2026-12-01T10:00:00.000Z', anonymized_at: null })).toBe(true);
    expect(leadPutAside({ archived_at: null, anonymized_at: '2026-12-01T10:00:00.000Z' })).toBe(true);
    expect(leadPutAside({ archived_at: '2026-12-01T10:00:00.000Z', anonymized_at: '2026-12-02T10:00:00.000Z' })).toBe(true);
  });

  it('um lead normal manda o lembrete', () => {
    expect(leadPutAside({ archived_at: null, anonymized_at: null })).toBe(false);
  });

  it('uma tarefa solta (sem lead) manda sempre o lembrete', () => {
    expect(leadPutAside(null)).toBe(false);
  });
});
