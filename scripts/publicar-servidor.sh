#!/bin/bash
#
# Publica a versão mais recente do código no servidor (VPS com PM2 + nginx).
#
#   leads-publicar            → só reinstala os pacotes se o package-lock.json mudou
#   leads-publicar --tudo     → reinstala os pacotes de qualquer maneira
#
# Instalação (uma vez, como root):
#   ln -sfn /var/www/leads.vndesign.pt/scripts/publicar-servidor.sh /usr/local/bin/leads-publicar
#
# ATENÇÃO — a via normal de publicação é o botão "Deploy Now" do painel do
# xCloud, que desde 10/12/2026 gere esta aplicação. Este script é só a
# alternativa para quando o painel estiver indisponível.
#
# Depois da passagem para o xCloud, a aplicação mudou de nome e de porta
# (era "leads.vndesign.pt" na 3000, passou a "nodejs-leads.vndesign.pt" na
# 3001). O serviço pm2-leads.service passou a ser do xCloud: não o desative.
#
set -euo pipefail

PASTA=${LEADS_PASTA:-/var/www/leads.vndesign.pt}
UTILIZADOR=${LEADS_UTILIZADOR:-leads}
PROCESSO=${LEADS_PROCESSO:-nodejs-leads.vndesign.pt}
PORTA=${LEADS_PORTA:-3001}
TUDO=0
# Escrito como "if" e não como "[ … ] && TUDO=1": com "set -e", uma linha dessas
# devolve 1 quando o argumento não é --tudo e o script morria logo ali.
if [ "${1:-}" = "--tudo" ]; then TUDO=1; fi

passo() { printf '\n\033[1;36m▶ %s\033[0m\n' "$1"; }
erro() { printf '\n\033[1;31m✖ %s\033[0m\n' "$1" >&2; exit 1; }

# Correr sempre como o dono dos ficheiros: se for o root a chamar, troca de
# utilizador. Senão os ficheiros novos ficam com dono errado e a aplicação,
# que corre como "leads", deixa de lhes tocar.
if [ "$(id -un)" != "$UTILIZADOR" ]; then
  if [ "$(id -u)" -ne 0 ]; then
    erro "Este comando tem de ser corrido como root ou como $UTILIZADOR."
  fi
  exec sudo -u "$UTILIZADOR" -H "$0" "$@"
fi

cd "$PASTA" || erro "Não existe a pasta $PASTA."
[ -f apps/web/.env ] || erro "Falta apps/web/.env — sem ele a aplicação não arranca."

RAMO=$(git rev-parse --abbrev-ref HEAD)
ANTES=$(git rev-parse HEAD)

passo "A ir buscar o código mais recente (ramo $RAMO)"
git fetch --prune origin "$RAMO"
# reset --hard em vez de pull: no servidor ninguém edita código à mão, e assim
# uma alteração acidental não trava a publicação. O .env e o node_modules não
# estão no git, por isso não são tocados.
git reset --hard "origin/$RAMO"
DEPOIS=$(git rev-parse HEAD)

if [ "$ANTES" = "$DEPOIS" ] && [ "$TUDO" -eq 0 ]; then
  echo "Já estava na versão mais recente ($(git log -1 --format=%h)). Nada a fazer."
  echo "Use 'leads-publicar --tudo' para compilar na mesma."
  exit 0
fi
echo "De $(git rev-parse --short "$ANTES") para $(git rev-parse --short "$DEPOIS")."

if [ "$TUDO" -eq 1 ] || ! git diff --quiet "$ANTES" "$DEPOIS" -- package-lock.json; then
  passo "A instalar os pacotes (a lista mudou)"
  npm ci --no-audit --no-fund --prefer-offline \
    --fetch-retries 5 --fetch-retry-mintimeout 10000 --fetch-retry-maxtimeout 120000
else
  passo "Pacotes inalterados — salta-se a instalação"
fi

passo "A compilar"
# Sem apagar apps/web/.next/cache: o disco é grande e a cache faz a compilação
# seguinte demorar muito menos.
npm run build:standalone

passo "A ligar o .env ao servidor compilado"
# A compilação refaz a pasta "standalone", por isso a ligação tem de ser feita
# a seguir, não antes.
mkdir -p apps/web/.next/standalone/apps/web
ln -sfn ../../../../.env apps/web/.next/standalone/apps/web/.env

passo "A reiniciar a aplicação"
pm2 reload "$PROCESSO" --update-env

passo "A verificar"
for i in 1 2 3 4 5 6 7 8 9 10; do
  CODIGO=$(curl -s -o /dev/null -w '%{http_code}' -m 10 "http://127.0.0.1:$PORTA/login" || true)
  [ "$CODIGO" = "200" ] && break
  sleep 3
done
[ "${CODIGO:-}" = "200" ] || erro "A aplicação não respondeu (código ${CODIGO:-sem resposta}). Veja: pm2 logs $PROCESSO"

printf '\n\033[1;32m✔ Publicado: %s\033[0m\n' "$(git log -1 --format='%h %s')"
