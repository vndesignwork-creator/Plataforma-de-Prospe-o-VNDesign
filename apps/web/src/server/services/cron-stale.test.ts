/**
 * O aviso "as tarefas automáticas pararam": o caso em que os lembretes nunca
 * chegaram a correr (só a tarefa do resumo diário está no servidor) tem de
 * avisar na mesma — e uma vez só.
 */
import { describe, expect, it } from 'vitest';
import { cronStaleAlreadyWarned, cronStaleBody } from './platform';

describe('aviso de cron parado', () => {
  it('com data: avisa, e não repete enquanto o cron não voltar a correr', () => {
    expect(cronStaleAlreadyWarned('2026-12-01T10:00:00.000Z', null)).toBe(false);
    expect(cronStaleAlreadyWarned('2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z')).toBe(true);
    // O cron voltou a correr e parou outra vez: avisa de novo.
    expect(cronStaleAlreadyWarned('2026-12-03T10:00:00.000Z', '2026-12-02T10:00:00.000Z')).toBe(false);
  });

  it('sem data nenhuma (nunca correram): avisa uma vez e nunca mais', () => {
    expect(cronStaleAlreadyWarned(null, null)).toBe(false);
    expect(cronStaleAlreadyWarned(null, '2026-12-02T10:00:00.000Z')).toBe(true);
  });

  it('o texto diz a data ou que nunca correram', () => {
    expect(cronStaleBody(null).startsWith('Nunca chegaram a correr:')).toBe(true);
    expect(cronStaleBody('2026-12-01T10:00:00.000Z').startsWith('Não correm desde ')).toBe(true);
  });
});
