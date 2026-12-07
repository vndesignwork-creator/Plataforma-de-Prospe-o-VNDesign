/**
 * Repor um lead da reciclagem não pode mudar o número das propostas nem dos
 * contratos (o cliente já os recebeu com esse número, no PDF e no link).
 * O número é dado por gatilhos na base de dados, por isso a garantia vive no SQL:
 * este teste vigia a migração para o cuidado não se perder numa alteração futura.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = (name: string) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

const NUMEROS = sql('20261207120000_numeros_repostos.sql');

describe('números das propostas e dos contratos ao repor da reciclagem', () => {
  it('a reposição liga e desliga a marca que guarda os números', () => {
    const restore = NUMEROS.slice(NUMEROS.indexOf('function public.restore_trashed_lead'));
    expect(restore).toContain("set_config('vnd.keep_numbers', '1', true)");
    expect(restore).toContain("set_config('vnd.keep_numbers', '', true)");
  });

  for (const [funcao, contador] of [
    ['vnd_proposals_assign_number', 'proposal_counter'],
    ['vnd_contracts_assign_number', 'contract_counter'],
  ]) {
    it(`${funcao} guarda o número indicado e o contador acompanha`, () => {
      const start = NUMEROS.indexOf(`function public.${funcao}()`);
      expect(start).toBeGreaterThan(-1);
      const body = NUMEROS.slice(start, NUMEROS.indexOf('$$;', start));
      expect(body).toContain("new.number is not null and coalesce(current_setting('vnd.keep_numbers', true), '') = '1'");
      expect(body).toContain(`set ${contador} = greatest(${contador}, new.number)`);
      // Fora da reposição é a base de dados que dá o número (não repete nem volta atrás).
      expect(body).toContain(`set ${contador} = ${contador} + 1`);
    });
  }

  it('o número do próprio lead já era respeitado (vnd_leads_assign_number)', () => {
    const base = sql('20261008000100_base.sql');
    const start = base.indexOf('function public.vnd_leads_assign_number()');
    const body = base.slice(start, base.indexOf('$$;', start));
    expect(body).toContain('if new.number is null then');
    expect(body).toContain('set lead_counter = greatest(lead_counter, new.number)');
  });
});
