/**
 * "Ainda existe?" — pergunta ao Google Maps se o negócio do lead continua aberto,
 * para não se gastar tempo a contactar empresas que já fecharam.
 *
 * O Google é consultado com o nome da empresa e a morada (ou a cidade). A resposta
 * fica guardada no lead com a data, porque envelhece: quem está aberto hoje pode
 * fechar amanhã. Quando o Google encontra o sítio mas não diz nada do estado, fica
 * só a data — "verificado, sem resposta" — em vez de se inventar um estado.
 */
import type { BusinessStatus, BusinessStatusCheck, Lead } from '@vndesign/core';
import type { ApiContext } from '../context';
import { ApiError, fromPostgrest, unwrap } from '../http';
import { LEAD_SELECT, getLead } from './leads';
import { lookupPlace } from './share';

/** O que se manda ao Google: nome e sítio. Sem morada nem cidade, só o nome. */
export function businessStatusQuery(lead: Pick<Lead, 'company_name' | 'address' | 'city'>): string {
  return [lead.company_name, lead.address || lead.city].filter(Boolean).join(' ').trim();
}

export async function checkBusinessStatus(ctx: ApiContext, leadId: string): Promise<BusinessStatusCheck> {
  const lead = await getLead(ctx, leadId);
  if (!process.env.GOOGLE_PLACES_API_KEY) {
    throw new ApiError(
      503,
      'Google Maps por configurar',
      'Para saber se o negócio ainda existe falta a chave do Google Maps (GOOGLE_PLACES_API_KEY) nas definições do servidor.',
    );
  }
  const query = businessStatusQuery(lead);
  if (!query) throw new ApiError(422, 'Sem nome para procurar', 'Este lead não tem nome de empresa, por isso não há o que procurar no Google Maps.');

  const place = await lookupPlace(query);
  // Sem resultado nenhum é informação: o negócio não está no Google Maps.
  const status: BusinessStatus | null = place ? place.status : 'nao_encontrado';

  const result = await ctx.supabase
    .from('leads')
    .update({ business_status: status, business_status_on: new Date().toISOString() })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', leadId)
    .select(LEAD_SELECT)
    .maybeSingle();
  if (result.error) throw fromPostgrest(result.error);

  return { lead: unwrap(result, 'Lead não encontrado') as unknown as Lead, status, query };
}
