# Consignes pour Claude

- Répondre et écrire les textes visibles en français. Noms de code (tables, variables) en anglais.
- Toute règle de Commander ensemble passe par `packages/shared/src/state-machine.ts` et `apps/api/src/services/group-orders/` ; ne jamais coder une règle seulement dans l'écran.
- Ne jamais exposer `estimateCents` d'un autre membre : le test `apps/api/test/api-access.test.ts` le vérifie, il doit rester vert.
- Après un changement de `apps/api/src/db/schema.ts` : `pnpm --filter @equideos/api db:generate`, puis retirer les guillemets autour de `citext` et `geography(Point,4326)` dans le SQL généré.
- Dans les requêtes SQL brutes, passer les dates en `${date.toISOString()}::timestamptz` (le pilote refuse un objet Date).
- Tests : `pnpm -r typecheck && pnpm -r test` (base locale `equideos_test`).
- Aucun compte de production ni dépense sans l'accord de Mathieu.
