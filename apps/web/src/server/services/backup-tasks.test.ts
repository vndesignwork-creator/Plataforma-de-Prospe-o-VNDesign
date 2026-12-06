/**
 * A folha "Tarefas" da cópia de segurança, ida e volta: o que é escrito no Excel
 * é o que a reposição lê. Inclui as tarefas que não são de nenhum lead (as dos
 * cartões e as soltas), que antes não entravam na cópia.
 */
import { describe, expect, it } from 'vitest';
import { readBackupTasks } from './backup-restore';
import { leadsToXlsx, type BackupTask } from './export';

const tasks: BackupTask[] = [
  { number: 12, company_name: 'Padaria Central', list: null, title: 'Enviar a proposta', due_on: '2026-12-10', done_at: null },
  { number: 12, company_name: 'Padaria Central', list: null, title: 'Ligar outra vez', due_on: null, done_at: '2026-12-01T12:00:00Z' },
  { number: null, company_name: '', list: 'Compras', title: 'Comprar o domínio novo', due_on: '2026-12-20', done_at: null },
  { number: null, company_name: '', list: null, title: 'Tratar do IVA', due_on: null, done_at: null },
];

const asFile = async (rows?: BackupTask[]) =>
  new File([new Uint8Array(await leadsToXlsx([], [], [], rows))], 'copia.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

describe('folha "Tarefas" da cópia', () => {
  it('lê de volta as tarefas dos leads, as dos cartões e as soltas', async () => {
    const read = await readBackupTasks(await asFile(tasks));
    expect(read).toEqual([
      { number: 12, list: null, title: 'Enviar a proposta', due_on: '2026-12-10', done_at: null },
      { number: 12, list: null, title: 'Ligar outra vez', due_on: null, done_at: '2026-12-01T12:00:00Z' },
      { number: null, list: 'Compras', title: 'Comprar o domínio novo', due_on: '2026-12-20', done_at: null },
      { number: null, list: null, title: 'Tratar do IVA', due_on: null, done_at: null },
    ]);
  });

  it('mantém o texto inteiro de uma tarefa comprida (até 2000 caracteres)', async () => {
    const long = 'a'.repeat(1500);
    const read = await readBackupTasks(await asFile([{ number: null, company_name: '', list: null, title: long, due_on: null, done_at: null }]));
    expect(read?.[0]?.title).toHaveLength(1500);
  });

  it('sem a folha "Tarefas" devolve null (cópias antigas, só com os leads)', async () => {
    expect(await readBackupTasks(await asFile())).toBeNull();
  });
});
