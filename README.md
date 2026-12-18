# Équidéos Connect

Application communautaire pour les propriétaires de chevaux (iOS, Android, web), éditée par Équidéos.
Ce dépôt contient le premier service, **Commander ensemble**, et le socle commun minimal.

Documents de référence (hors dépôt) : cahier des charges V3, modèle de données de Commander ensemble, spécification technique.

## Contenu

| Dossier | Rôle |
| --- | --- |
| `packages/shared` | Machine à états, schémas de validation (Zod), statuts, dates à l'heure de Paris, montants. Partagé par l'API et l'application. |
| `apps/api` | Serveur Fastify (API REST `/v1`, documentation sur `/docs`), base PostgreSQL + PostGIS (Drizzle), travailleur des tâches planifiées (pg-boss). |
| `apps/mobile` | Application Expo (iOS, Android, web). |
| `apps/backoffice` | Back-office web du CRC (React + Vite). |
| `infra` | Docker Compose pour le poste local (PostgreSQL + PostGIS, Mailpit). |

## Démarrer en local

Prérequis : Node.js 22, pnpm 10, Docker.

```bash
pnpm install
docker compose -f infra/docker-compose.yml up -d   # base + Mailpit
cp apps/api/.env.example apps/api/.env
pnpm db:migrate
pnpm db:seed          # membres fictifs autour de Loudéac, mot de passe « demo-equideos »
pnpm api:dev          # API sur http://localhost:3000, documentation sur /docs
pnpm api:worker       # tâches planifiées (balayage toutes les 5 min)
pnpm mobile           # application Expo
```

La carte utilise MapLibre avec le Plan IGN (Géoplateforme, sans clé). Sur le web, elle marche tout de suite ; sur téléphone, il faut une version de développement de l'app (`npx expo run:ios` ou `run:android`), car Expo Go n'embarque pas MapLibre.

Notifications : le travailleur les envoie chaque minute (push par le service Expo, courriels par SMTP). En local, les courriels arrivent dans Mailpit (http://localhost:8025) ; envoi immédiat : `pnpm --filter @equideos/api cli notifications:send`. Les push sur téléphone demandent l'identifiant de projet EAS (`extra.eas.projectId` dans `apps/mobile/app.json`), donc un compte Expo : à créer au moment de la mise en production.

Valider un compte en attendant le back-office : `pnpm --filter @equideos/api cli account:validate <email>`.
Signalements de messages : `pnpm --filter @equideos/api cli reports`, puis `cli message:hide <id> <motif>` pour masquer un message (il reste en base, tracé au journal).

## Démo sur un ordinateur (sans rien installer d'autre que Docker Desktop)

```bash
docker build -f infra/demo/Dockerfile -t equideos-demo .   # 5 à 10 min la première fois
docker compose -f infra/demo/docker-compose.yml up -d
```

Application : http://localhost:8081 · Back-office : http://localhost:5173 · Courriels : http://localhost:8025.
Comptes : `<pseudo>@demo.equideos.test` (ex. `lou22@`, `crc@`), mot de passe « demo-equideos ».
Données fraîches (les dates sont calculées au premier lancement) : `docker compose -f infra/demo/docker-compose.yml down -v`, puis `up -d`.

## Tests

```bash
pnpm -r typecheck
pnpm -r test
```

Les tests de l'API utilisent la base `equideos_test` (créée par `infra/init-db.sql`) : machine à états, invariants sur des suites d'actions aléatoires, tâches planifiées avec horloge simulée, droits d'accès route par route.

## Règles qui ne se discutent pas

- Le serveur décide : cumuls, franco, expiration et droits sont calculés côté serveur ; l'application affiche les actions de `allowedActions`.
- Aucun montant individuel n'est renvoyé à un autre membre (initiateur compris).
- Aucune suppression physique ; chaque changement écrit une ligne dans `audit_log`.
- Montants en centimes HT ; dates limites stockées comme fin de journée à Paris.
- Aucun compte de production (Apple, Google, Expo, hébergeur…) n'est créé avant la vente à Équidéos.
