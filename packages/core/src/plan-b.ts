/**
 * Plano B: o resumo que alguém de confiança precisa se ficares impedido de
 * trabalhar. Nunca traz palavras-passe — só diz onde estão guardadas.
 */
import { z } from 'zod';

export const PlanBClientSchema = z
  .object({
    id: z.uuid(),
    number: z.int(),
    name: z.string(),
    project_title: z.string().nullable(),
    stage: z.string().nullable(),
    due_on: z.string().nullable(),
    outstanding: z.number().meta({ description: 'Pagamentos por receber deste cliente' }),
    contact: z.string().nullable(),
    accesses: z.int().meta({ description: 'Quantos acessos estão guardados na plataforma' }),
    accesses_where: z.array(z.string()).meta({ description: 'Onde estão guardados fora da plataforma' }),
  })
  .meta({ id: 'PlanBClient' });
export type PlanBClient = z.infer<typeof PlanBClientSchema>;

export const PlanBSchema = z
  .object({
    today: z.string(),
    clients: z.array(PlanBClientSchema),
    renewals: z.array(z.object({ client: z.string(), title: z.string(), amount: z.number(), next_due_on: z.string() })),
    outstanding_total: z.number(),
    notes: z.string().nullable(),
  })
  .meta({ id: 'PlanB' });
export type PlanB = z.infer<typeof PlanBSchema>;
