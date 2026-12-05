import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { analyzeFile } from './imports';

/** Um .xlsx em memória, como se viesse do Google Sheets ou da cópia de segurança. */
async function xlsxFile(rows: (string | number | null)[][]): Promise<File> {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Leads');
  for (const row of rows) ws.addRow(row);
  const buffer = await workbook.xlsx.writeBuffer();
  return new File([buffer], 'leads.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

describe('analyzeFile (xlsx)', () => {
  it('lê todas as colunas mesmo com uma coluna vazia pelo meio', async () => {
    // A coluna 3 está vazia de cima a baixo (acontece numa folha com uma coluna
    // que nunca foi preenchida, ou numa cópia de segurança sem "Problemas").
    const file = await xlsxFile([
      ['Empresa', 'Email', null, 'Cidade', 'Serviços'],
      ['Padaria Central', 'geral@padaria.pt', null, 'Porto', 'Website'],
    ]);
    const analysis = await analyzeFile(file);
    expect(analysis.headers).toHaveLength(5);
    expect(analysis.suggested_mapping).toEqual(['company_name', 'email', 'ignore', 'city', 'services']);
    expect(analysis.rows[0]).toEqual(['Padaria Central', 'geral@padaria.pt', '', 'Porto', 'Website']);
  });

  it('lê as datas como AAAA-MM-DD e segue os links das células', async () => {
    const file = await xlsxFile([
      ['Empresa', 'Website', 'Sugerido em'],
      ['Padaria Central', { text: 'padaria.pt', hyperlink: 'https://padaria.pt' } as never, new Date(Date.UTC(2026, 11, 5)) as never],
    ]);
    const analysis = await analyzeFile(file);
    expect(analysis.rows[0]).toEqual(['Padaria Central', 'padaria.pt', '2026-12-05']);
  });
});
