#!/usr/bin/env bash
# Installation (ou mise à jour) de la démo sur un serveur Ubuntu 24.04 neuf, à lancer depuis le dossier du dépôt :
#   sudo bash infra/vps/install.sh votredomaine.fr prenom
# « prenom » reçoit le premier accès. Mise à jour : « git pull » puis la même commande (les données restent).
set -euo pipefail
DOMAIN="${1:?Indiquez le domaine, par exemple : monsite.fr}"
FIRST="${2:?Indiquez un identifiant pour le premier accès, par exemple : mathieu}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

echo "== 1/5 Logiciels du serveur"
export DEBIAN_FRONTEND=noninteractive
if ! command -v docker >/dev/null; then
  apt-get update -q && apt-get install -yq docker.io docker-compose-v2 git ufw
  systemctl enable --now docker
fi

echo "== 2/5 Mémoire de secours et pare-feu"
if [ ! -f /swapfile ] && [ "$(free -m | awk '/Mem:/ {print $2}')" -lt 6000 ]; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi
ufw allow 22/tcp >/dev/null && ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ufw --force enable >/dev/null

echo "== 3/5 Construction de l'application (5 à 10 minutes)"
docker build -q -f infra/demo/Dockerfile --build-arg API_URL=/api -t equideos-demo . >/dev/null

echo "== 4/5 Accès"
cd infra/vps
echo "DOMAIN=$DOMAIN" > .env
mkdir -p acces && touch acces/users.caddy
[ -s acces/users.caddy ] || bash acces.sh ajouter "$FIRST"

echo "== 5/5 Démarrage"
docker compose up -d --remove-orphans
echo
echo "Prêt dans une minute (le temps des certificats) :"
echo "  Application     https://demo.$DOMAIN"
echo "  Back-office     https://crc.$DOMAIN    (courriels de démo : https://crc.$DOMAIN/mail/)"
echo "Gérer les accès : sudo bash infra/vps/acces.sh liste | ajouter nom | retirer nom"
