/**
 * Projetos próprios ("Os meus projetos"): os sites e as contas que são meus, não
 * de clientes — o site da marca, um projeto paralelo, uma loja de testes.
 *
 * São o mesmo registo de um cliente (por isso têm acessos, renovações, vigilância
 * do site e tarefas, tudo igual), mas com `internal = true`: ficam fora do funil,
 * das estatísticas, da contabilidade e da prospeção. As renovações deles são
 * custos meus, nunca receita recorrente.
 */
import { z } from 'zod';
import { ensureUrlProtocol } from './normalize';

/** Uma linha da lista "Os meus projetos". */
export const InternalProjectSchema = z
  .object({
    id: z.uuid(),
    number: z.int(),
    name: z.string(),
    website: z.string().nullable(),
    notes: z.string().nullable(),
    /** Quantos acessos estão guardados neste projeto. */
    accesses: z.int(),
    /** Quanto custa por mês, somando as renovações ativas (domínio, alojamento…). */
    monthly_cost: z.number(),
    /** A próxima renovação a pagar, quando há. */
    next_renewal: z.object({ title: z.string(), on: z.string(), amount: z.number() }).nullable(),
    /** Vigilância do site: 'ok', 'down' (em baixo agora) ou null (não vigiado). */
    monitor: z.enum(['ok', 'down']).nullable(),
    /** Tarefas por fazer. */
    open_tasks: z.int(),
    created_at: z.string(),
  })
  .meta({ id: 'InternalProject' });
export type InternalProject = z.infer<typeof InternalProjectSchema>;

export const InternalProjectCreateSchema = z
  .object({
    name: z.string().trim().min(1, { error: 'Dá um nome ao projeto.' }).max(300),
    website: z
      .string()
      .trim()
      .transform((v) => (v ? ensureUrlProtocol(v) : ''))
      .pipe(z.union([z.literal(''), z.url({ protocol: /^https?$/, error: 'Endereço inválido.' })]))
      .transform((v) => v || null)
      .nullish()
      .transform((v) => v ?? null),
    notes: z
      .string()
      .trim()
      .max(4000)
      .nullish()
      .transform((v) => v || null),
  })
  .meta({ id: 'InternalProjectCreate' });
export type InternalProjectCreate = z.output<typeof InternalProjectCreateSchema>;

/** O total por mês de todos os projetos próprios (cabeçalho da lista). */
export function internalMonthlyTotal(projects: readonly { monthly_cost: number }[]): number {
  return projects.reduce((sum, p) => sum + p.monthly_cost, 0);
}
