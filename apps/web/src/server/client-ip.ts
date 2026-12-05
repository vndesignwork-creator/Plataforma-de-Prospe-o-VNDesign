/**
 * O endereço (IP) de quem faz um pedido sem sessão: limites contra spam e o
 * registo de quem aceitou um contrato.
 *
 * O caminho de um pedido é visitante → Cloudflare → servidor (nginx) → plataforma.
 * `X-Forwarded-For` é uma lista a que cada passagem acrescenta um endereço à
 * direita, e o visitante pode escrever a primeira à mão: quem enviar
 * `X-Forwarded-For: 9.9.9.9` fica com a lista "9.9.9.9, <ele próprio>, <Cloudflare>".
 * Por isso a primeira nunca serve — era o que permitia inventar um endereço novo
 * em cada pedido e passar por cima dos limites.
 *
 * Pela ordem: `CF-Connecting-IP` (escrito pela Cloudflare, que apaga o que o
 * visitante tivesse posto), `X-Real-IP` (escrito pelo nginx) e, sem nenhum
 * deles, a última entrada da lista — a que foi acrescentada por quem está mais
 * perto da plataforma.
 */
export function clientIp(req: Request): string | null {
  const header = (name: string) => req.headers.get(name)?.trim() || null;
  const direct = header('cf-connecting-ip') ?? header('x-real-ip');
  if (direct) return direct.slice(0, 100);
  const chain = (header('x-forwarded-for') ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  return chain.length ? chain[chain.length - 1]!.slice(0, 100) : null;
}
