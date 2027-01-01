# Scellix

Appli web installable pour recenser des items scellés : scan du code-barres, journal des achats, valeur et plus-value.

- **Prix** : `scripts/releve.mjs` lit chaque matin les fichiers publics de Cardmarket (GitHub Actions) et met à jour `data/`.
- **Collection** : enregistrée uniquement sur l'appareil de chaque personne (IndexedDB), jamais dans ce dépôt.
- **Codes-barres communs** : `data/codes.json`, au format `{"code à 13 chiffres": idProduct Cardmarket}`.

Mise en ligne : Settings > Pages > branche `main`, dossier `/ (root)`, puis Actions > Relevé quotidien des prix > Run workflow.

Appli indépendante, non affiliée à Nintendo, The Pokémon Company ni Cardmarket. Avant toute diffusion publique, vérifier les conditions d'utilisation des données de prix.
Lecture des codes : ZXing (Apache 2.0, voir `lib/`). Police : Barlow (OFL).
