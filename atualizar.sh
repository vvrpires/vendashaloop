#!/usr/bin/env bash
# =====================================================================
#  Haloop Vendas - atualização (rev.53)
#
#  Para um servidor que JÁ TEM o sistema instalado (pelo instalar.sh).
#  Não faz perguntas de instalação: mantém o banco, o endereço (domínio/IP),
#  a chave secreta, o certificado A1 e o .env como estão.
#
#  Uso (no servidor, como usuário normal, ex.: ubuntu):
#     cd ~/vendashaloop-main          (a pasta nova baixada do GitHub)
#     bash atualizar.sh
#
#  O que faz:
#   1. guarda a versão atual em /opt/haloop-vendas/revisoes/
#   2. copia os arquivos novos (sem mexer no .env e no certificado)
#   3. instala as dependências e compila numa pasta separada
#   4. aplica as mudanças do banco (migrações)
#   5. troca para a versão nova e reinicia o serviço
#  Se a compilação falhar, o sistema antigo continua no ar.
#  Se a versão nova não subir, volta sozinho para a anterior.
#
#  Sem a pergunta de confirmação:  CONFIRMAR=s bash atualizar.sh
#  Voltar para a versão anterior:  bash /opt/haloop-vendas/atualizar.sh --voltar
# =====================================================================
set -euo pipefail

ORIGEM="$(cd "$(dirname "$0")" && pwd)"
APP=/opt/haloop-vendas
SERVICO=haloop-vendas
EU="$(id -un)"
AGORA="$(date +%F-%H%M)"

passo() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
ok()    { printf '\033[1;32m   ok:\033[0m %s\n' "$1"; }
aviso() { printf '\033[1;33m   atenção:\033[0m %s\n' "$1"; }
erro()  { printf '\n\033[1;31mERRO:\033[0m %s\n' "$1"; exit 1; }
versao() { sed -nE 's/.*\*\*Versão atual:\*\* (rev\.[0-9]+).*/\1/p' "$1/README.md" 2>/dev/null | head -1; }
responde() { # código HTTP do sistema na porta 3000
  curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ 2>/dev/null || true
}

# ---------------------------------------------------------------- voltar uma versão
#  bash /opt/haloop-vendas/atualizar.sh --voltar            -> volta para a última cópia "antes-..."
#  bash /opt/haloop-vendas/atualizar.sh --voltar ARQUIVO    -> volta para uma cópia de revisoes/
if [ "${1:-}" = "--voltar" ]; then
  [ "$EU" = "root" ] && erro "Rode como usuário normal (ex.: ubuntu), não como root."
  [ -d "$APP/revisoes" ] || erro "Não há cópias em $APP/revisoes."
  COPIA="${2:-$(ls -1t "$APP"/revisoes/antes-*.tgz 2>/dev/null | head -1)}"
  [ -f "$COPIA" ] || COPIA="$APP/revisoes/$COPIA"
  [ -f "$COPIA" ] || erro "Cópia não encontrada. As que existem:
$(ls -1t "$APP"/revisoes/*.tgz 2>/dev/null | xargs -r -n1 basename)"
  read -rp "Voltar o sistema para $(basename "$COPIA")? [s/N] " r
  [[ "$r" =~ ^[sS] ]] || { echo "Nada foi alterado."; exit 0; }
  sudo -v || erro "Não consegui usar o sudo."
  cd "$APP"
  rm -rf pronto.anterior
  [ -d pronto ] && mv pronto pronto.anterior
  mkdir pronto && tar -C pronto -xzf "$COPIA"
  sudo systemctl restart "$SERVICO"
  for _ in $(seq 1 30); do [ "$(responde)" = "200" ] && break; sleep 2; done
  if [ "$(responde)" = "200" ]; then
    rm -rf pronto.anterior
    ok "sistema de volta em $(basename "$COPIA"). No navegador, aperte Ctrl + F5."
    echo "   (o banco não volta: as mudanças de banco das versões novas só acrescentam, e a versão antiga funciona com elas)"
    exit 0
  fi
  rm -rf pronto && mv pronto.anterior pronto && sudo systemctl restart "$SERVICO"
  erro "Essa cópia não subiu; o sistema continuou na versão em que estava."
fi

# ---------------------------------------------------------------- conferências
[ "$EU" = "root" ] && erro "Rode como usuário normal (ex.: ubuntu), não como root. O script pede o sudo quando precisa."
{ [ -f "$ORIGEM/package.json" ] && [ -d "$ORIGEM/src" ]; } ||
  erro "Rode este script de dentro da pasta nova do sistema (onde estão o package.json e a pasta src)."
[ "$ORIGEM" != "$APP" ] ||
  erro "Rode a partir da pasta baixada (ex.: ~/vendashaloop-main), não de dentro de $APP."
[ -f "$APP/.env" ] ||
  erro "Não achei uma instalação em $APP. Para instalar do zero use: bash instalar.sh"
command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] ||
  erro "Este servidor precisa do Node.js 22 ou mais novo. Rode o instalar.sh uma vez para preparar o servidor."
sudo -v || erro "Não consegui usar o sudo."

ATUAL="$(versao "$APP")"; NOVA="$(versao "$ORIGEM")"
echo "Versão instalada: ${ATUAL:-desconhecida}"
echo "Versão nova:      ${NOVA:-desconhecida}"
if [ "${CONFIRMAR:-}" != "s" ]; then
  read -rp "Atualizar o Haloop Vendas agora? O banco, o acesso e o certificado são mantidos. [s/N] " r
  [[ "$r" =~ ^[sS] ]] || { echo "Nada foi alterado."; exit 0; }
fi

# ---------------------------------------------------------------- 1. cópia de segurança
passo "1/5 Cópia de segurança da versão atual"
sudo chown -R "$EU":"$EU" "$APP"
mkdir -p "$APP/revisoes"
if [ -d "$APP/pronto" ]; then
  tar -C "$APP/pronto" -czf "$APP/revisoes/antes-$AGORA.tgz" .
  ok "versão atual guardada em revisoes/antes-$AGORA.tgz"
else
  aviso "não havia a pasta pronto/ (nada para guardar)"
fi
cp "$APP/.env" "$APP/revisoes/env-$AGORA" && chmod 600 "$APP/revisoes/env-$AGORA"

# memória para compilar (a compilação usa bastante RAM)
if [ "$(tail -n +2 /proc/swaps | wc -l)" -eq 0 ]; then
  aviso "sem memória swap; criando 4 GB para a compilação não ser interrompida"
  sudo fallocate -l 4G /swapfile 2>/dev/null || sudo dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none
  sudo chmod 600 /swapfile && sudo /sbin/mkswap /swapfile >/dev/null && sudo /sbin/swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# ---------------------------------------------------------------- 2. arquivos
passo "2/5 Copiando os arquivos novos"
# tira o código antigo (arquivos apagados na versão nova não ficam para trás);
# .env, certificado, revisoes/, pronto/ e node_modules/ ficam como estão
rm -rf "$APP/src" "$APP/scripts" "$APP/migrations" "$APP/public" "$APP/.output"
tar -C "$ORIGEM" \
  --exclude=./.env --exclude=./.env.anterior --exclude='./certificado.*' --exclude=./.banco-local \
  --exclude=./node_modules --exclude=./.git --exclude=./revisoes --exclude=./pronto --exclude=./.output --exclude=./backups \
  -cf - . | tar -C "$APP" -xf -
chmod +x "$APP/iniciar.sh" "$APP/instalar.sh" "$APP/atualizar.sh" 2>/dev/null || true
ok "arquivos copiados para $APP"

# ---------------------------------------------------------------- 3. compilação
passo "3/5 Dependências e compilação (pode levar vários minutos)"
cd "$APP"
npm install --no-audit --no-fund --loglevel=error
set +u; set -a; . ./.env; set +a; set -u
node scripts/exportar-imagens-padrao.mjs >/dev/null 2>&1 || true
if ! PATH="$APP/node_modules/.bin:$PATH" NITRO_PRESET=node-server node scripts/with-app-env.mjs vite build --logLevel error ||
  [ ! -f .output/server/index.mjs ]; then
  erro "A compilação falhou. O sistema antigo continua no ar, sem mudanças."
fi
ok "versão nova compilada"

# ---------------------------------------------------------------- 4. banco
passo "4/5 Mudanças do banco (migrações)"
node scripts/migrate.mjs ||
  erro "Não consegui aplicar as mudanças do banco. O sistema antigo continua no ar. Confira o DATABASE_URL em $APP/.env."
ok "banco atualizado"

# ---------------------------------------------------------------- 5. troca e reinício
passo "5/5 Trocando para a versão nova"
rm -rf pronto.anterior
[ -d pronto ] && mv pronto pronto.anterior
cp -a .output pronto
sudo systemctl restart "$SERVICO"
CODIGO=000
for _ in $(seq 1 30); do
  CODIGO="$(responde)"
  [ "$CODIGO" = "200" ] && break
  sleep 2
done
if [ "$CODIGO" != "200" ]; then
  aviso "a versão nova não respondeu (código $CODIGO). Voltando para a anterior..."
  sudo journalctl -u "$SERVICO" -n 20 --no-pager || true
  if [ -d pronto.anterior ]; then
    rm -rf pronto && mv pronto.anterior pronto
    sudo systemctl restart "$SERVICO"
    sleep 5
    erro "A atualização foi desfeita e a versão anterior voltou ao ar (código $(responde)). Mande o erro acima para o suporte."
  fi
  erro "A versão nova não subiu e não havia versão anterior para voltar."
fi
rm -rf pronto.anterior
tar -C "$APP/pronto" -czf "$APP/revisoes/instalado-$AGORA.tgz" . 2>/dev/null || true
# guarda só as 10 cópias mais novas de cada tipo
for tipo in antes instalado env; do
  ls -1t "$APP/revisoes/$tipo-"* 2>/dev/null | tail -n +11 | xargs -r rm -f
done

printf '\n\033[1;32m========================================================\033[0m\n'
echo " Haloop Vendas atualizado: ${ATUAL:-?} -> ${NOVA:-?}"
echo " Endereço: $(sed -nE "s/^BETTER_AUTH_URL='?([^']*)'?$/\1/p" "$APP/.env" | tail -1)"
echo " No navegador, aperte Ctrl + F5 para carregar a versão nova."
echo " Para voltar à versão anterior:  bash $APP/atualizar.sh --voltar   (veja revisoes/)"
printf '\033[1;32m========================================================\033[0m\n'
