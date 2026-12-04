import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getOpenApiDocument } from './openapi';

/*
 * A regra do projeto: cada endpoint novo da API entra em `src/server/openapi.ts`.
 * Este teste compara as pastas de `app/api/v1` com o documento gerado, para a
 * regra não depender de alguém se lembrar dela.
 */
const API_DIR = join(__dirname, '../app/api/v1');

/** Caminho da rota a partir da pasta: `leads/[id]/tasks` → `/leads/{id}/tasks`. */
const routePath = (dir: string) => `/${dir}`.replace(/\[\.\.\.(\w+)\]/g, '{$1}').replace(/\[(\w+)\]/g, '{$1}');

function routeDirs(dir = API_DIR, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === 'route.ts') out.push(prefix);
    else if (statSync(full).isDirectory()) out.push(...routeDirs(full, prefix ? `${prefix}/${entry}` : entry));
  }
  return out;
}

/** Fora do documento de propósito: as páginas sem sessão (/public/…), os crons e o próprio documento. */
const isPublicSurface = (path: string) => path.startsWith('/public/') || path.startsWith('/cron/') || path === '/openapi.json';
/** A rota é `calendar/[token]` mas o endereço real acaba em `.ics`. */
const ALIASES: Record<string, string> = { '/calendar/{token}': '/calendar/{token}.ics' };

describe('OpenAPI e as rotas da API', () => {
  const paths = new Set(Object.keys(getOpenApiDocument().paths ?? {}));
  const routes = routeDirs()
    .map(routePath)
    .filter((p) => !isPublicSurface(p));

  it('encontra as rotas no disco', () => {
    expect(routes.length).toBeGreaterThan(200);
    expect(routes).toContain('/leads/{id}/tasks');
  });

  it('todos os endpoints estão documentados em openapi.ts', () => {
    const missing = routes.filter((p) => !paths.has(ALIASES[p] ?? p));
    expect(missing).toEqual([]);
  });

  it('não documenta endereços que já não existem', () => {
    const real = new Set(routeDirs().map(routePath).map((p) => ALIASES[p] ?? p));
    expect([...paths].filter((p) => !real.has(p) && !isPublicSurface(p))).toEqual([]);
  });

  it('cada rota documenta os métodos que exporta', () => {
    const wrong: string[] = [];
    for (const dir of routeDirs()) {
      const path = ALIASES[routePath(dir)] ?? routePath(dir);
      if (isPublicSurface(path)) continue;
      const file = readFileSync(join(API_DIR, dir, 'route.ts'), 'utf8');
      const exported = [...file.matchAll(/^export const (GET|POST|PATCH|PUT|DELETE)/gm)].map((m) => m[1]!.toLowerCase());
      const documented = Object.keys((getOpenApiDocument().paths as Record<string, object>)[path] ?? {});
      for (const method of exported) if (!documented.includes(method)) wrong.push(`${method.toUpperCase()} ${path}`);
    }
    expect(wrong).toEqual([]);
  });
});
