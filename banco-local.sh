#!/usr/bin/env bash
# =====================================================================
#  Haloop Vendas - prepara o banco LOCAL (PostgreSQL neste servidor)   (rev.60)
#
#  Uso (no servidor, como usuário normal, ex.: ubuntu):
#     bash /opt/haloop-vendas/banco-local.sh
#
#  O que faz:
#   - instala o PostgreSQL (se ainda não tiver) e deixa ligado no boot;
#   - cria o usuário "haloop" e o banco "haloop_vendas" (senha aleatória);
#   - grava o endereço em /opt/haloop-vendas/.banco-local (só o seu usuário lê).
#  Depois, em Configuração › Banco de Dados › Local, clique em "Verificar de novo",
#  teste a conexão e troque. Os dados são copiados pela tela.
#
#  Pode rodar quantas vezes quiser: se o banco local já existe, ele só confere.
#  O instalar.sh (modo Local) usa este mesmo script.
# =====================================================================
set -euo pipefail

APP="${APP:-/opt/haloop-vendas}"
ARQ="$APP/.banco-local"
EU="$(id -un)"
export DEBIAN_FRONTEND=noninteractive

ok()   { printf '\033[1;32m   ok:\033[0m %s\n' "$1"; }
erro() { printf '\n\033[1;31mERRO:\033[0m %s\n' "$1"; exit 1; }
valor() { # lê VAR='valor' de um arquivo sem interpretar $
  [ -f "$1" ] || return 0
  { sed -n "s/^$2=//p" "$1" | tail -1 | sed -E "s/^'(.*)'$/\1/; s/^\"(.*)\"$/\1/"; } || true
}
pg() { (cd /tmp && sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA "$@"); }
gravar() {
  sudo mkdir -p "$APP"
  printf "# banco local do Haloop Vendas (gerado pelo banco-local.sh em %s)\nDATABASE_URL_LOCAL='%s'\n" \
    "$(date '+%d/%m/%Y %H:%M')" "$1" | sudo tee "$ARQ" >/dev/null
  sudo chown "$EU":"$EU" "$ARQ"
  sudo chmod 600 "$ARQ"
}
responde() { PGCONNECT_TIMEOUT=5 psql "$1" -qtAc "select 1" >/dev/null 2>&1; }

[ "$EU" = "root" ] && erro "Rode como usuário normal (ex.: ubuntu), não como root. O script pede o sudo quando precisa."
sudo -v || erro "Não consegui usar o sudo."

echo "== Banco local (PostgreSQL)"
dpkg -s postgresql >/dev/null 2>&1 || sudo apt-get install -y -qq postgresql >/dev/null
sudo systemctl enable --now postgresql >/dev/null 2>&1 || true
for _ in $(seq 1 20); do pg -c "select 1" >/dev/null 2>&1 && break; sleep 1; done
pg -c "select 1" >/dev/null 2>&1 || erro "O PostgreSQL não respondeu. Veja: sudo systemctl status postgresql"
ok "PostgreSQL $(pg -c 'show server_version' | cut -d' ' -f1) ligado"

# 1) já preparado antes e funcionando: só confere
URL="$(valor "$ARQ" DATABASE_URL_LOCAL)"
if [ -n "$URL" ] && responde "$URL"; then
  ok "banco local já estava pronto ($ARQ)"
  exit 0
fi
# 2) o sistema já usa um banco local (instalado no modo Local antes desta versão): reaproveita
URL="$(valor "$APP/.env" DATABASE_URL)"
if [[ "$URL" =~ @(127\.0\.0\.1|localhost)(:|/) ]] && responde "$URL"; then
  gravar "$URL"
  ok "banco local em uso reaproveitado"
  exit 0
fi
# 3) cria (ou recria a senha do) usuário haloop e o banco haloop_vendas
SENHA="$(openssl rand -hex 16)"
if [ "$(pg -c "select 1 from pg_roles where rolname = 'haloop'")" = "1" ]; then
  pg -c "alter role haloop with login password '$SENHA'"
else
  pg -c "create role haloop with login password '$SENHA'"
fi
[ "$(pg -c "select 1 from pg_database where datname = 'haloop_vendas'")" = "1" ] ||
  pg -c "create database haloop_vendas owner haloop encoding 'UTF8' template template0"
URL="postgresql://haloop:$SENHA@127.0.0.1:5432/haloop_vendas"
responde "$URL" || erro "Criei o banco, mas não consegui entrar com a senha nova. Veja o pg_hba.conf do PostgreSQL."
gravar "$URL"
ok "banco haloop_vendas pronto (a senha ficou só em $ARQ)"
echo "   Agora, no sistema: Configuração › Banco de Dados › Local › Verificar de novo."
