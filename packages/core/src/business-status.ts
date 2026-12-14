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

/**
 * Nome comercial para procurar no Google Maps.
 *
 * Os leads importados trazem o nome jurídico completo das certidões
 * ("ELECTRO COLINA DO SOL - COMÉRCIO E ASSISTÊNCIA A ELECTRODOMÉSTICOS, LDA"),
 * mas no Google Maps as empresas estão com o nome da porta ("Electro Colina").
 * Com o nome comprido a Google não encontra nada e dir-se-ia que o negócio
 * fechou, quando está aberto — por isso tira-se o que vem depois do travessão
 * e a forma jurídica do fim.
 *
 * Não normaliza acentos nem maiúsculas: a Google lida bem com isso, e tirá-los
 * só afastaria o texto do nome real.
 */
const LEGAL_TAIL = /[\s,;]+(lda|ltda|limitada|unipessoal|sa|s\.a|crl|sgps|ltd|ei)\.?$/i;

export function businessSearchName(companyName: string): string {
  const original = companyName.trim();
  let name = original;

  // "NOME - Comércio e Assistência a Electrodomésticos" → "NOME".
  // Só quando o que fica à esquerda ainda identifica a empresa.
  const parts = name.split(/\s+[-–—]\s+/);
  const head = parts.length > 1 ? (parts[0] ?? '').trim() : '';
  if (head.length >= 3) name = head;

  // "…, UNIPESSOAL, LDA" → "…": tira uma forma jurídica de cada vez.
  let previous: string;
  do {
    previous = name;
    name = name.replace(LEGAL_TAIL, '').trim();
  } while (name !== previous);

  name = name.replace(/[,;.\s]+$/, '').trim();
  return name || original;
}
