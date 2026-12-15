#!/usr/bin/env node
/**
 * Build "standalone" da web: gera um servidor Node autónomo em
 *   apps/web/.next/standalone/apps/web/server.js
 * e copia para lá os ficheiros estáticos (o Next não o faz sozinho).
 * Usado pela Hostinger (Node.js Apps) e pelo Dockerfile.
 *
 *   npm run build:standalone
 *   node apps/web/.next/standalone/apps/web/server.js
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';

// Compilador: o Turbopack, predefinido no Next 16. Usava-se o webpack clássico
// porque o alojamento partilhado da Hostinger matava os processos auxiliares que
// o Turbopack lança para o CSS ("node process exited before we could connect to
// it"). Esse alojamento já não é usado e, no servidor atual, o Turbopack compila
// em cerca de metade do tempo. Para voltar ao antigo: BUILD_COMPILER=webpack.
const compilador = process.env.BUILD_COMPILER === 'webpack' ? '--webpack' : '--turbopack';

// Tarefas em paralelo no compilador. Estavam fixas em 2 e 4 pelo mesmo motivo (a
// Hostinger limitava o número de processos). Agora acompanham NEXT_BUILD_CPUS,
// o mesmo valor que o next.config.ts usa para os workers do Next.
const cpus = Number(process.env.NEXT_BUILD_CPUS) || 2;

const result = spawnSync('npm', ['run', 'build', '-w', '@vndesign/web', '--', compilador], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    BUILD_STANDALONE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS || String(cpus),
    UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || String(Math.max(4, cpus)),
  },
});
if (result.status !== 0) process.exit(result.status ?? 1);

const target = 'apps/web/.next/standalone/apps/web';
if (!existsSync(`${target}/server.js`)) {
  console.error('✖ Não foi gerado o servidor standalone (apps/web/.next/standalone).');
  process.exit(1);
}
// O gerador de PDF precisa das fontes base do pdfkit (require dinâmico); sem elas,
// "Ver PDF" dá erro 500 em produção. Ver outputFileTracingIncludes em next.config.ts.
const pdfFont = 'apps/web/.next/standalone/node_modules/pdfkit/js/standard-fonts/Helvetica.cjs';
if (!existsSync(pdfFont)) {
  console.error(`✖ Falta ${pdfFont} no servidor standalone: o PDF das propostas não funcionaria.`);
  process.exit(1);
}
cpSync('apps/web/.next/static', `${target}/.next/static`, { recursive: true });
cpSync('apps/web/public', `${target}/public`, { recursive: true });
console.log(`✔ Servidor pronto: node ${target}/server.js`);
