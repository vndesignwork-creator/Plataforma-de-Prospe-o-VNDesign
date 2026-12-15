/**
 * "Ainda existe?" — pergunta ao Google Maps se o negócio do lead continua aberto,
 * para não se gastar tempo a contactar empresas que já fecharam.
 *
 * O Google é consultado com o nome da empresa e a morada (ou a cidade). A resposta
 * fica guardada no lead com a data, porque envelhece: quem está aberto hoje pode
 * fechar amanhã. Quando o Google encontra o sítio mas não diz nada do estado, fica
 * só a data — "verificado, sem resposta" — em vez de se inventar um estado.
 */
import { type BusinessStatus, type BusinessStatusCheck, type Lead, businessSearchName, similarCompanyName, websiteKey } from '@vndesign/core';
import type { ApiContext } from '../context';
import { ApiError, fromPostgrest, unwrap } from '../http';
import { LEAD_SELECT, getLead } from './leads';
import { lookupPlaceOrThrow } from './share';

type LeadQueryFields = Pick<Lead, 'company_name' | 'address' | 'city'>;

/**
 * O que se manda ao Google: nome e sítio. Sem morada nem cidade, só o nome.
 *
 * Por omissão usa o nome comercial (sem a forma jurídica nem o que vem depois
 * do travessão), que é como as empresas estão no Google Maps. Com `completo`
 * manda o nome tal como está no lead — a segunda tentativa, para o caso raro
 * em que o nome da porta inclui mesmo um travessão.
 */
export function businessStatusQuery(lead: LeadQueryFields, completo = false): string {
  const name = completo ? (lead.company_name ?? '').trim() : businessSearchName(lead.company_name ?? '');
  return [name, lead.address || lead.city].filter(Boolean).join(' ').trim();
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

  // Qual dos candidatos é mesmo este lead: o site e o telefone são prova; o nome
  // só por si não chega ("LMFL" traria a primeira empresa parecida da zona).
  const siteDoLead = websiteKey(lead.website);
  const telefoneDoLead = (lead.phone ?? '').replace(/\D/g, '');
  const confirma = (p: { name: string | null; website: string | null; phone: string | null }) =>
    (siteDoLead !== null && websiteKey(p.website) === siteDoLead) ||
    (telefoneDoLead.length >= 9 && (p.phone ?? '').replace(/\D/g, '').endsWith(telefoneDoLead)) ||
    similarCompanyName(p.name, lead.company_name);

  let used = query;
  let place = await lookupPlaceOrThrow(query, confirma);

  // Nenhum candidato confirmado com o nome comercial: tenta o nome completo do
  // lead antes de o dar como ausente do Google Maps. Um engano aqui faz descartar
  // um cliente que está aberto, por isso vale a segunda chamada.
  if (!place) {
    const full = businessStatusQuery(lead, true);
    if (full && full !== query) {
      const second = await lookupPlaceOrThrow(full, confirma);
      if (second) {
        place = second;
        used = full;
      }
    }
  }

  // Sem resultado nas duas tentativas é informação: não está no Google Maps.
  const status: BusinessStatus | null = place ? place.status : 'nao_encontrado';

  const result = await ctx.supabase
    .from('leads')
    .update({ business_status: status, business_status_on: new Date().toISOString() })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', leadId)
    .select(LEAD_SELECT)
    .maybeSingle();
  if (result.error) throw fromPostgrest(result.error);

  return { lead: unwrap(result, 'Lead não encontrado') as unknown as Lead, status, query: used };
}
