# Consignes pour Claude

- Réponds en français.
- **À la fin de chaque demande terminée, ouvre une nouvelle pull request** vers `main` (sans demander), même si la précédente vient d'être fusionnée.
- **Numéro de version = numéro de la PR** : avant d'ouvrir la PR, mets le prochain numéro dans `package.json` (`version`), `package-lock.json` (`version` et `packages[""].version`) et `src/version.ts` (`APP_VERSION` et `APP_PR`).
- Si une PR de la branche est encore ouverte, pousse simplement sur la branche : elle se met à jour, inutile d'en ouvrir une autre.
- Avant la PR : `npx tsc --noEmit -p .` et `npx vitest run tests/unit` doivent passer.
- L'appli s'utilise surtout sur téléphone : vérifie l'affichage à 375 px de large (rien de coupé, pas de défilement vers la droite).
