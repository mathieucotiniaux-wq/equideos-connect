# Back-office CRC

Application web du service client Équidéos (React + Vite), branchée sur l'API (`/v1/admin/*`, réservée aux rôles `crc` et `admin`).

- **Tableau de bord** : comptes à valider, signalements à traiter, commandes ouvertes et en cours, clôtures forcées.
- **Comptes** : valider, refuser, suspendre, réactiver, fermer. Motif obligatoire sauf pour valider ; il est gardé au journal et envoyé au membre par courriel. Une suspension coupe immédiatement ses sessions.
- **Signalements** : seul le message signalé est visible, jamais le reste de la conversation. Masquer (le texte reste en base) ou classer sans suite.
- **Commandes groupées** : recherche par identifiant EC, commune ou code postal. Le détail (montants de chaque participant, pour regrouper les commandes EC) exige un motif de consultation, tracé au journal de la commande.

```sh
pnpm backoffice        # http://localhost:5173 (API sur http://localhost:3000)
```

Compte de démonstration : `crc@demo.equideos.test`, mot de passe `demo-equideos` (après `pnpm db:seed`).
L'adresse de l'API se règle avec `VITE_API_URL`.
