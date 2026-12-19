# Image unique de la démo : API, travailleur, application web et back-office (fichiers construits une fois).
# Image complète (pas « slim ») : elle contient les polices dont sharp a besoin pour les illustrations de démo.
FROM node:22-bookworm
ENV CI=true
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
# L'application et le back-office tournent dans le navigateur : sur un ordinateur, ils appellent l'API sur localhost:3000 ;
# sur le serveur en ligne (infra/vps), sur « /api » de leur propre adresse.
ARG API_URL=http://localhost:3000
RUN cd apps/mobile && EXPO_PUBLIC_API_URL=$API_URL npx expo export -p web && sed -i "s/<html lang=\"en\">/<html lang=\"fr\" translate=\"no\">/" dist/index.html
RUN VITE_API_URL=$API_URL pnpm --filter @equideos/backoffice build
