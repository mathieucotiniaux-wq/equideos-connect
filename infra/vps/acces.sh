#!/usr/bin/env bash
# Accès à la démo en ligne : un identifiant et un mot de passe par personne.
#   sudo ./acces.sh ajouter jean       crée l'accès de « jean » (ou lui donne un nouveau mot de passe) et l'affiche une fois
#   sudo ./acces.sh retirer jean       coupe l'accès de « jean » tout de suite
#   sudo ./acces.sh liste              qui a un accès
set -euo pipefail
cd "$(dirname "$0")"
FILE=acces/users.caddy
mkdir -p acces && touch "$FILE"
reload() { docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true; }
case "${1:-}" in
  ajouter)
    name="${2:-}"
    [[ "$name" =~ ^[a-z0-9._-]{2,32}$ ]] || { echo "Nom invalide : lettres minuscules, chiffres, point, tiret (2 à 32 caractères)."; exit 1; }
    pass="$(openssl rand -base64 64 | tr -dc 'a-hjkmnp-z2-9' | head -c 12)"
    hash="$(docker run --rm caddy:2 caddy hash-password --plaintext "$pass")"
    grep -v "^$name " "$FILE" > "$FILE.tmp" || true
    echo "$name $hash" >> "$FILE.tmp" && mv "$FILE.tmp" "$FILE"
    reload
    echo "Accès de $name : identifiant « $name », mot de passe « $pass » (notez-le, il ne sera plus affiché)."
    ;;
  retirer)
    name="${2:-}"
    grep -q "^$name " "$FILE" || { echo "Aucun accès au nom de $name."; exit 1; }
    grep -v "^$name " "$FILE" > "$FILE.tmp" || true
    [ -s "$FILE.tmp" ] || { echo "C'est le dernier accès : ajoutez-en un autre avant de le retirer."; rm -f "$FILE.tmp"; exit 1; }
    mv "$FILE.tmp" "$FILE"
    reload
    echo "Accès de $name retiré."
    ;;
  liste)
    cut -d' ' -f1 "$FILE"
    ;;
  *)
    sed -n '2,5p' "$0"; exit 1 ;;
esac
