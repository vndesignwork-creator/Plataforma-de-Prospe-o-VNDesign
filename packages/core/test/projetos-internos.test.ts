import { describe, expect, it } from 'vitest';
import { InternalProjectCreateSchema, internalMonthlyTotal } from '../src/internal-projects';

describe('projetos próprios', () => {
  it('soma o custo mensal de todos os projetos', () => {
    expect(internalMonthlyTotal([{ monthly_cost: 10 }, { monthly_cost: 2.5 }])).toBe(12.5);
    expect(internalMonthlyTotal([])).toBe(0);
  });

  it('exige um nome', () => {
    const r = InternalProjectCreateSchema.safeParse({ name: '  ' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Dá um nome ao projeto.');
  });

  it('aceita um site sem "https://" e deixa-o completo', () => {
    const r = InternalProjectCreateSchema.parse({ name: 'Site da marca', website: 'vndesign.pt' });
    expect(r.website).toBe('https://vndesign.pt');
    expect(r.notes).toBeNull();
  });

  it('site vazio fica a null (o projeto pode não ter site)', () => {
    expect(InternalProjectCreateSchema.parse({ name: 'Ideias' }).website).toBeNull();
    expect(InternalProjectCreateSchema.parse({ name: 'Ideias', website: '' }).website).toBeNull();
  });

  it('recusa um endereço inválido', () => {
    expect(InternalProjectCreateSchema.safeParse({ name: 'X', website: 'não é um site' }).success).toBe(false);
  });

  it('guarda as notas sem espaços à volta', () => {
    expect(InternalProjectCreateSchema.parse({ name: 'X', notes: '  conta no cPanel  ' }).notes).toBe('conta no cPanel');
  });
});
