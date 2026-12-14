/**
 * Endereço público da plataforma dentro de um pedido à API, sem ter o Request à
 * mão (ex.: para os links de um email). Mesma ordem que publicOrigin(): APP_URL,
 * depois os cabeçalhos do proxy. Fora de um pedido (cron) só serve o APP_URL.
 */
import { headers } from 'next/headers';
import { originFromHeaders } from '@/lib/public-url';

export async function requestOrigin(): Promise<string | null> {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // APP_URL inválido: segue para os cabeçalhos.
    }
  }
  try {
    const h = await headers();
    return originFromHeaders((name) => h.get(name));
  } catch {
    return null;
  }
}
