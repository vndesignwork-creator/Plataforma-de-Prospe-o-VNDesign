/**
 * "Ainda existe?" — o negócio continua aberto, segundo o Google Maps.
 *
 * Serve para não se gastar tempo a contactar empresas que já fecharam. A resposta
 * envelhece (uma empresa fecha depois de verificada), por isso guarda-se sempre a
 * data da verificação ao lado do estado.
 */

export const BUSINESS_STATUSES = ['aberto', 'fechado_temporariamente', 'fechado', 'nao_encontrado'] as const;
export type BusinessStatus = (typeof BUSINESS_STATUSES)[number];

export const BUSINESS_STATUS_META: Record<BusinessStatus, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; hint: string }> = {
  aberto: { label: 'Aberto', tone: 'success', hint: 'O Google Maps dá o negócio como em funcionamento.' },
  fechado_temporariamente: {
    label: 'Fechado temporariamente',
    tone: 'warning',
    hint: 'O Google Maps dá o negócio como fechado temporariamente (obras, férias, mudança de instalações). Confirma antes de contactar.',
  },
  fechado: { label: 'Fechado', tone: 'danger', hint: 'O Google Maps dá o negócio como encerrado permanentemente. Não vale a pena contactar.' },
  nao_encontrado: {
    label: 'Não encontrado',
    tone: 'neutral',
    hint: 'O Google Maps não encontrou este negócio. Pode ter fechado, pode ter mudado de nome, ou pode nunca lá ter estado — confirma à mão.',
  },
};

/**
 * Traduz o campo businessStatus do Google Places. Devolve null quando o Google
 * encontrou o sítio mas não disse nada sobre o estado: nesse caso não se sabe, e
 * dizer "aberto" ou "não encontrado" seria inventar.
 */
export function businessStatusFromGoogle(raw: string | null | undefined): BusinessStatus | null {
  switch (raw) {
    case 'OPERATIONAL':
      return 'aberto';
    case 'CLOSED_TEMPORARILY':
      return 'fechado_temporariamente';
    case 'CLOSED_PERMANENTLY':
      return 'fechado';
    default:
      return null;
  }
}

/** Vale a pena contactar? (Só o "fechado" é um não; o resto decide-se caso a caso.) */
export function isWorthContacting(status: BusinessStatus | null | undefined): boolean {
  return status !== 'fechado';
}
