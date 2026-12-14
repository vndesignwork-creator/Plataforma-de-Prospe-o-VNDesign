/**
 * Endereço público da plataforma (ex.: https://leads.vndesign.pt).
 *
 * Atrás do proxy do alojamento (Nginx), `request.url` é o endereço interno do servidor
 * Node (ex.: http://0.0.0.0:3000), que o browser não consegue abrir. Por isso os
 * redirecionamentos usam, por esta ordem: APP_URL, os cabeçalhos X-Forwarded-*
 * do proxy e, só em último caso, o endereço do pedido.
 */

/**
 * Origem a partir dos cabeçalhos do proxy, partilhada com requestOrigin() do servidor
 * para as duas não voltarem a divergir.
 *
 * Sem X-Forwarded-Proto assume-se https fora do computador de desenvolvimento: há
 * alojamentos que não enviam esse cabeçalho, e assumir http punha endereços inseguros
 * nos links dos emails (recuperar palavra-passe, resumo diário) e nos redirecionamentos.
 */
export function originFromHeaders(get: (name: string) => string | null): string | null {
  const host = get('x-forwarded-host')?.split(',')[0]?.trim() || get('host');
  if (!host || /^0\.0\.0\.0(:|$)/.test(host)) return null;
  const proto = get('x-forwarded-proto')?.split(',')[0]?.trim() || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

export function publicOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // APP_URL inválido: segue para os cabeçalhos.
    }
  }
  return originFromHeaders((name) => request.headers.get(name)) ?? new URL(request.url).origin;
}

/** URL absoluto na plataforma pública (para NextResponse.redirect). */
export function publicUrl(path: string, request: Request): URL {
  return new URL(path, publicOrigin(request));
}
