/**
 * Utilitários HTTP da API /api/v1: erros no formato problem+json (RFC 9457),
 * validação com Zod e um "wrapper" que trata autenticação e erros.
 */
import type { PostgrestError } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import type { ApiTokenScope } from '@vndesign/core';
import { z } from 'zod';
import { prospectorAllowed, scrubForProspector } from './prospector-access';
import { auditRuleFor, recordAudit } from './audit';
import { getApiContext, type ApiContext } from './context';

export class ApiError extends Error {
  constructor(
    public status: number,
    public title: string,
    public detail?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(detail ?? title);
  }
}

export function problemResponse(
  status: number,
  title: string,
  detail?: string,
  extra?: Record<string, unknown>,
): Response {
  return NextResponse.json(
    { type: 'about:blank', title, status, ...(detail ? { detail } : {}), ...extra },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

/** Erros de validação Zod → { campo: [mensagens] } */
export function zodFieldErrors(error: z.ZodError): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    (errors[key] ??= []).push(issue.message);
  }
  return errors;
}

export function validationError(error: z.ZodError): ApiError {
  return new ApiError(400, 'Pedido inválido', 'Alguns campos não são válidos.', {
    errors: zodFieldErrors(error),
  });
}

export async function parseJson<T extends z.ZodType>(req: Request, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    const text = await req.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(400, 'Pedido inválido', 'O corpo do pedido não é JSON válido.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

export function parseQuery<T extends z.ZodType>(req: Request, schema: T): z.output<T> {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = schema.safeParse(params);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

export function parseId(value: string, what = 'Lead'): string {
  const parsed = z.uuid().safeParse(value);
  // `what` pode ser já a frase completa (ex.: "Revisão não encontrada").
  if (!parsed.success) throw new ApiError(404, what.includes(' não ') ? what : `${what} não encontrado`);
  return parsed.data;
}

/** Converte erros do PostgREST/Postgres em erros HTTP com mensagens em pt-PT. */
export function fromPostgrest(error: PostgrestError, notFound = 'Registo não encontrado'): ApiError {
  switch (error.code) {
    case 'PGRST116':
    case 'P0002':
      return new ApiError(404, notFound, error.code === 'P0002' ? error.message : undefined);
    case '22023':
    case '22P02':
    case '23514':
    case '23502':
      return new ApiError(400, 'Pedido inválido', error.message);
    case '23503':
      return new ApiError(400, 'Referência inválida', 'Um dos registos indicados não existe neste workspace.');
    case '23505':
      return new ApiError(409, 'Já existe', 'Já existe um registo com estes dados.');
    case '42501':
      return new ApiError(403, 'Sem permissão', 'Não tens permissão para esta operação.');
    // Tabela, coluna ou função que a base de dados não tem. O costume é a versão nova
    // da plataforma ter sido publicada antes das migrações — mas também pode ser um
    // engano no código (pedir uma coluna que nunca existiu), e aí mandar aplicar
    // migrações põe quem lê à procura do lado errado. A mensagem diz o que falta e
    // deixa as duas hipóteses em aberto.
    case 'PGRST202':
    case 'PGRST204':
    case 'PGRST205':
    case '42P01':
    case '42703':
    case '42883': {
      console.error('[api] falta algo na base de dados', error);
      // Só o nome entre aspas da mensagem do Postgres (ex.: column "id" does not
      // exist), nunca a mensagem inteira: pode trazer valores do pedido.
      const emFalta = /["']([A-Za-z0-9_. ]{1,60})["']/.exec(error.message ?? '')?.[1];
      return new ApiError(
        503,
        'Falta algo na base de dados',
        `A base de dados não tem ${emFalta ? `"${emFalta}"` : 'algo de que esta página precisa'}. Se ainda não aplicaste as migrações, faz no computador: git pull e depois npx supabase db push. Se já as aplicaste, não é disso que se trata — é um defeito da plataforma nesta página.`,
      );
    }
    default:
      console.error('[api] erro do Postgres', error);
      return new ApiError(500, 'Erro interno', 'Ocorreu um erro inesperado. Tenta novamente.');
  }
}

/** Lança se houver erro; devolve os dados (não nulos) caso contrário. */
export function unwrap<T>(result: { data: T | null; error: PostgrestError | null }, notFound?: string): T {
  if (result.error) throw fromPostgrest(result.error, notFound);
  if (result.data === null) throw new ApiError(404, notFound ?? 'Registo não encontrado');
  return result.data;
}

type RouteParams = Record<string, string>;
type Handler<P extends RouteParams> = (req: Request, ctx: ApiContext, params: P) => Promise<Response>;

export interface ApiRouteOptions {
  /**
   * Aceita tokens de integração com este scope. Sem esta opção, a rota só
   * aceita a sessão da web ou o access token Supabase da app.
   */
  token?: ApiTokenScope;
}

/** Garante que o pedido com token de integração tem o scope necessário. */
export function assertTokenScope(ctx: ApiContext, scope: ApiTokenScope | undefined) {
  if (ctx.authMethod !== 'token') return;
  if (!scope) {
    throw new ApiError(403, 'Não disponível com token', 'Este endpoint não aceita tokens de integração.');
  }
  if (!ctx.token?.scopes.includes(scope)) {
    throw new ApiError(403, 'Sem permissão', `O token não tem a permissão "${scope}".`);
  }
}

/**
 * Envolve um route handler: autentica (sessão, Bearer ou token de integração),
 * resolve o workspace e converte exceções em respostas problem+json.
 */
export function apiRoute<P extends RouteParams = RouteParams>(handler: Handler<P>, options: ApiRouteOptions = {}) {
  return async (req: Request, segment: { params: Promise<P> }): Promise<Response> => {
    let ctx: ApiContext | null = null;
    try {
      ctx = await getApiContext(req);
      assertTokenScope(ctx, options.token);
      const params = await segment.params;
      // Registo de alterações (Definições): só alguns pedidos, depois de correrem bem.
      const audit = auditRuleFor(req);
      const auditBody = audit?.body ? await req.clone().json().catch(() => null) : null;
      const done = (res: Response) => {
        if (audit && ctx && res.ok) void recordAudit(ctx, audit, req, auditBody);
        return res;
      };
      if (ctx.role !== 'prospector') return done(await compressJson(req, await handler(req, ctx, params)));
      // Equipa de prospeção: só a parte comercial, e sem valores.
      const path = new URL(req.url).pathname.replace(/^\/api\/v1/, '');
      if (!prospectorAllowed(req.method, path)) {
        throw new ApiError(403, 'Sem acesso', 'Esta parte da plataforma não está disponível para a equipa de prospeção.');
      }
      const res = done(await handler(req, ctx, params));
      if (!res.headers.get('content-type')?.includes('application/json')) return res;
      const body = scrubForProspector(await res.json());
      return await compressJson(req, NextResponse.json(body, { status: res.status, headers: res.headers }));
    } catch (error) {
      // Erro inesperado (um defeito, não um "dados inválidos"): fica em Definições → Estado da plataforma.
      if (ctx && !(error instanceof ApiError)) void reportUnexpected(ctx.workspaceId, req, error);
      return handleError(error);
    }
  };
}

async function reportUnexpected(workspaceId: string, req: Request, error: unknown) {
  // Sem os ids no caminho: o mesmo erro em leads diferentes junta-se.
  const path = new URL(req.url).pathname.replace(/^\/api\/v1/, '').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id');
  const message = error instanceof Error ? error.message : String(error);
  const { reportProblem } = await import('./services/platform');
  await reportProblem(workspaceId, { area: 'error', key: `${req.method} ${path} ${message.slice(0, 80)}`, title: `Erro inesperado (${req.method} ${path})`, detail: message.slice(0, 500) });
}

/**
 * Compressão das respostas da API: desde o Next 16.4.6 é o próprio servidor do Next que comprime
 * (gzip) as respostas das rotas. Comprimir também aqui fazia-as chegar comprimidas duas vezes
 * (o browser só desfaz uma e a plataforma deixava de ler as respostas): aqui já não se comprime.
 */
async function compressJson(_req: Request, res: Response): Promise<Response> {
  return res;
}

export function handleError(error: unknown): Response {
  if (error instanceof ApiError) {
    return problemResponse(error.status, error.title, error.detail, error.extra);
  }
  console.error('[api] erro inesperado', error);
  return problemResponse(500, 'Erro interno', 'Ocorreu um erro inesperado. Tenta novamente.');
}

export function json(data: unknown, init?: ResponseInit): Response {
  return NextResponse.json(data, init);
}
