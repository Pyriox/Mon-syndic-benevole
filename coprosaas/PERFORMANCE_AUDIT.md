# Audit complet de performance

**Date :** 20 décembre 2026  
**Application :** Mon Syndic Bénévole  
**Stack :** Next.js 16.5.3, React 19, Tailwind CSS 4, Supabase, TypeScript 6.0.3  
**Portée :** configuration Next.js, landing page, bundles, client JavaScript, requêtes Supabase, assets, cache, nettoyage du rapport Lighthouse existant

## Résultat exécutif

L’application est globalement saine : le dernier Lighthouse local mesure une performance de **84/100**, avec un CLS parfait, un TBT faible et un SEO parfait. Le principal défaut reste la vitesse de démarrage sur la landing page : **LCP 3,8 s**, **FCP 2,8 s** et **TTI 4,6 s**.

Les hotspots prioritaires sont :

1. Espace client : aligner la région Vercel sur Supabase, réduire les cascades de requêtes et retirer Supabase navigateur du JS initial.
2. Réduire le coût du chargement tiers Google après consentement.
3. Réduire les premiers bundles des routes dashboard.
4. Éviter les requêtes, sérialisations et états inutiles côté serveur.
5. Ajouter des garde-fous automatisés de taille et de Web Vitals.

La mise à niveau de sécurité demandée a été effectuée : Next.js est passé de 16.4.2 à 16.5.3.

## Mesures vérifiées

### Lighthouse

Rapport existant : `localhost_2026-04-25_20-00-25.report.html`

| Indicateur | Mesure |
|---|---:|
| Performance | 84 |
| Accessibility | 96 |
| Best Practices | 96 |
| SEO | 100 |
| FCP | 2,8 s |
| LCP | 3,8 s |
| TBT | 30 ms |
| CLS | 0 |
| TTI | 4,6 s |
| Speed Index | 2,8 s |
| Poids réseau total | 587 KiB |
| JavaScript inutilisé estimé | 140 KiB |

Diagnostiques notables :

- GTM/gtag.js : environ 179 KiB transférés, dont environ 67 KiB inutilisés sur la page mesurée.
- Trois chunks applicatifs principaux contiennent environ 140 KiB de JavaScript inutile selon Lighthouse.
- Trois tâches longues détectées, dont une tâche de 103 ms sur la page locale.
- La font WOFF2 est préchargée et pèse environ 30 KiB ; le CSS transfère environ 21 KiB pour une ressource de 111 KiB.
- Aucun CLS détecté sur la landing page testée.

### Build de production

Le build a réussi à compiler, type-checker et générer les 88 pages, puis a été interrompu par le contrôle de sécurité Next.js.

Résultat :

- 88 pages générées.
- Build Turbopack réussi après mise à niveau vers Next.js 16.5.3.
- TypeScript réussi.
- Pages statiques/blog identifiées comme prérendues.
- Routes dashboard identifiées comme dynamiques.
- Une route dashboard peut approcher 1 MiB de JavaScript `firstLoadUncompressedJsBytes` (environ 400 KiB de socle React/Next, 252 KiB de Supabase navigateur, le reste en code applicatif).

### Corrections appliquées à l’espace client

| Route | JS initial avant | JS initial après |
|---|---:|---:|
| `/assemblees/[id]` | 989 KiB | 736 KiB |
| `/coproprietaires` | 911 KiB | 661 KiB |
| `/appels-de-fonds` | 899 KiB | 650 KiB |

- `src/lib/supabase/lazy-client.ts` : client Supabase navigateur chargé au premier `await`, utilisé par 21 composants d’actions du dashboard. Plus aucune route du dashboard n’embarque supabase-js dans son JS initial.
- Page détail AG : une seule vague de requêtes parallèles au lieu de quatre attentes successives.
- Page copropriétaires : seul le dernier mouvement de solde par copropriétaire est transmis au client (l’historique complet est chargé à l’ouverture de la modale) ; suppression de `revalidate = 60`, sans effet sur une page dynamique.

### Vérifications post-mise à niveau

- Next.js : 16.5.3
- Build de production : réussi, 88 pages générées
- Vitest : 68 fichiers réussis, 225 tests réussis
- Lint : en échec sur des règles React/TypeScript strictes existantes, notamment les `setState` synchrones dans des effets, les imports CommonJS dans le script Lighthouse, les liens internes HTML et les variables inutilisées
- Vite : 7.2.2 ajouté pour fournir la dépendance Vitest manquante
- TypeScript : aligné sur 6.0.3 pour restaurer la compatibilité avec typescript-eslint

Exemples issus de `.next/diagnostics/route-bundle-stats.json` :

| Route | JS initial décompressé |
|---|---:|
| `/assemblees/[id]` | 1 009 744 B |
| `/coproprietaires` | 932 525 B |
| `/appels-de-fonds` | 920 887 B |
| `/coproprietes/[id]` | 913 335 B |

Ces valeurs sont des tailles décompressées, pas les octets réellement transférés, mais elles sont un excellent indicateur des dossiers de route trop lourds.

## Constats prioritaires

### P0 — Mise à niveau Next.js

**État :** terminé

Next.js a été mis à niveau de 16.4.2 vers 16.5.3. Le build termine désormais sans contrôle de sécurité bloquant.

**Action :**

- Mettre à niveau Next.js et les paquets Next associés.
- Vérifier les changements de runtime, Proxy/Middleware, cache et Edge.
- Relancer le build, les tests et Lighthouse après mise à niveau.

**Validation :**

- `npm run build` termine avec succès.
- Aucun avertissement de vulnérabilité critique.
- Les routes statiques/dynamiques restent identiques.

### jsPDF — déjà chargé à la demande (aucune action)

**État :** vérifié, correction d’une version précédente de cet audit

jsPDF/autotable sont déjà isolés dans des chunks dynamiques : `next/dynamic` dans `AppelFondsCard.tsx` et `assemblees/[id]/PDFButtons.tsx`, `import()` au clic ailleurs. Aucun des chunks de `firstLoadChunkPaths` des 38 routes ne contient jsPDF.

### P1 — Supabase navigateur dans le JS initial du dashboard

**État :** vérifié

Un chunk de 252 KiB (`supabase-js` + GoTrue) fait partie du JS initial de 23 des 38 routes : il est tiré par les composants client d’actions (`*Actions.tsx`, `*Card.tsx`, `CoproDelete.tsx`, etc.) qui appellent `createClient()` dès le rendu.

**Plan :**

1. Charger `@/lib/supabase/client` à la demande dans les handlers (`const { createClient } = await import(...)`) ou dynamiser les modales d’actions.
2. À terme, déplacer les écritures vers des Server Actions : plus sûr et plus léger côté navigateur.

**Objectif :** retirer ~250 KiB du JS initial des routes dashboard.

### P1 — Réduire le coût GTM/Analytics

**État :** vérifié sur Lighthouse

Le chargement tiers représente environ 179 KiB transférés et trois longueurs de tâches ont été détectées autour du tag Google.

Bien que le chargement soit déjà conditionné au consentement, il reste synchronement exécuté avec le démarrage de la page dès que le consentement existe.

**Plan :**

1. Charger GTM/gtag.js après l’hydratation confirmée.
2. Utiliser l’idle time ou un délai court seulement après une interaction significative si les règles produit le permettent.
3. Eviter les scripts publicitaires en présence d’un consentement analytics uniquement.
4. Comparer GTM et gtag direct : conserver un seul chemin pour éviter les doubles configurations.
5. Garder le Consent Mode initial, mais exclure GTM du chemin critique avant consentement.

**Objectif :**

- retirer GTM/gtag.js du FCP/LCP absolu ;
- baisser le poids réseau d’au moins 100 KiB sur une landing page sans consentement analytics ;
- LCP local inférieur à 3 s sur une machine de référence.

### P1 — Réduire les bundles des routes dashboard

**État :** confirmé par les statistiques du build

Plusieurs routes dépassent 850–1 000 KiB de JS initial décompressé. Les caisses principales probables sont :

- composants lourds chargés ensemble ;
- modales et workflows complexes chargés dès l’ouverture de page ;
- dnd-kit ;
- Supabase et composants UI regroupés dans des chunks communs ;
- 81 composants déclarés avec `'use client'`, dont certains peuvent être isolés derrière des actions ou modales.

**Plan :**

1. Identifier les imports les plus lourds avec l’analyseur de bundle après mise à niveau.
2. Dynamiser les modales, éditeurs, PDF, tableaux avancés et composants admin.
3. Charger les workflows lourds uniquement après une action utilisateur.
4. Charger les pages `/admin/*` avec des frontières serveur plus strictes.
5. Ajouter un budget par route et bloquer toute augmentation significative en CI.

**Objectif :**

- aucune route courante au-dessus de 750 KiB décompressés ;
- objectif de réduction de 20 % pour `/assemblees/[id]` ;
- tendance à la baisse sur les 10 routes les plus lourdes.

### P1 — Optimiser les données serveur et les requêtes

**État :** à confirmer/mesurer

Le cache serveur utilise `unstable_cache` avec TTL courts et des tags granulaires. Les fonctions de layout, lots et copropriétaires sont déjà parallélisées. Mais plusieurs routes peuvent encore effectuer des sélections trop larges, des requêtes multiples ou du post-traitement côté serveur inutile.

**Plan :**

1. Mesurer la durée P50/P95 des pages dynamiques.
2. Auditer les `.select('*')` et remplacer les colonnes larges par des projections strictes.
3. Centraliser les snapshots dashboard déjà parallélisés pour éviter les double-fetches.
4. Supprimer les erreurs cachées dans les fonctions de cache : retourner une erreur explicite ou un fallback observé.
5. Vérifier les index SQL sur les clés de filtrage et d’ordonnancement.

Priorités SQL probables :

- `lots(copropriete_id, position)`
- `coproprietaires(copropriete_id, nom)`
- `depenses(copropriete_id, date_depense)`
- `appels_de_fonds(copropriete_id, date_echeance)`
- `assemblees_generales(copropriete_id, date_ag)`

**Validation :**

- P95 serveur inférieur au seuil produit retenu, sans doublement des requêtes.
- Aucun `.select('*')` sur les grandes listes.
- Indexs vérifiés avec `EXPLAIN` sur les requêtes réelles.

### P2 — Retirer les optimisations risquées ou obsolètes

**État :** à revoir

La configuration active `optimizeCss: true`, le `cssChunking: loose` et `@next/bundle-analyzer`.

Risques :

- `optimizeCss` repose sur une extraction CSS supplémentaire potentiellement instable avec Tailwind 4.
- Le CSS généré reste une ressource de 111 KiB côté compilation.
- Les headers personnalisés sur `/_next/static/` peuvent être redondants avec les comportements Next/Vercel.

**Plan :**

1. Vérifier chaque option après la mise à niveau.
2. Désactiver et mesurer une optimisation à la fois.
3. Conserver uniquement les optimisations qui améliorent vraiment LCP ou le poids transféré.
4. Mesurer le CSS final en production, pas uniquement en build local.

### P2 — Corriger les assets restant hors Next Image

**État :** confirmé uniquement sur un composant hors landing

`src/app/(dashboard)/incidents/IncidentCard.tsx` utilise encore `<img>` pour les photos d’incidents. Les autres `<img>` détectés dans la landing sont absents.

**Plan :**

- remplacer cette photo par `next/image` si elle provient d’une URL compatible ;
- définir des dimensions stables ;
- utiliser `sizes` adapté ;
- lazy-load below-the-fold ;
- préserver `object-cover`.

**Objectif :**

- aucune image utilisateur sans dimensions ni lazy-loading ;
- pas de CLS sur les cartes incidents.

### P2 — Stabiliser les composants interactifs

**État :** partiellement corrigé

`LandingStickyCTA` utilise déjà un scroll passif avec `requestAnimationFrame`, un IntersectionObserver et quatre effets dont un reste dédié à la gestion du footer. `CookieBanner` lit désormais le stockage dans les effets plutôt qu’au chargement SSR.

**Plan :**

1. Conserver le rAF sur le scroll.
2. Supprimer les re-renders inutiles avec des dérivations simples.
3. Exécuter les listeners de cookie, focus et fermeture dans des effets séparés uniquement si nécessaire.
4. Pré-server le DOM du bandeau avec `isReady` pour éviter tout changement visible inutile.

**Objectif :**

- aucune long task liée à ces composants ;
- INP stable sous les seuils producteurs ;
- pas de CLS sur ouverture/fermeture du bandeau.

## Plan d’implémentation par vagues

### Vague 1 — Sécurité et mesure

1. Mettre à niveau Next.js.
2. Relancer `npm run build`, `npm test` et `npm run lint`.
3. Générer un bundle report en production.
4. Exécuter Lighthouse sur `/` et trois routes représentatives.
5. Capturer P50/P95 du serveur.

Livrable : un tableau de référence avant/après avec les mêmes appareils et mêmes conditions.

### Vague 2 — Gain immédiat

1. Charger Supabase navigateur à la demande (voir P1 dashboard).
2. Charger GTM/gtag après consentement confirmé et en idle.
3. Remplacer `<img>` incident par `next/image`.
4. Supprimer les imports ou composants inutilisés trouvés par le bundle report.

Livrable : baisse mesurée du JS initial et du poids réseau.

### Vague 3 — Routes lourdes

1. Desserte des modales PDF, DnD, admin et workflows complexes.
2. Projeter strictement les données Supabase.
3. Ajouter les index SQL vérifiés.
4. Vérifier les requêtes du dashboard avec des logs P95.

Livrable : routes dashboard sous le budget annoncé.

### Vague 4 — Automatisation

1. Budget de bundle dans la CI.
2. Lighthouse CI sur `/`, `/login`, `/dashboard`, `/assemblees/[id]`.
3. Alertes sur LCP, TBT, CLS et taille des chunks.
4. Tests de régression PDF.
5. Tableau de bord P50/P95 des temps serveur.

## Budgets recommandés

| Cible | Budget recommandé |
|---|---:|
| Landing — Performance Lighthouse | ≥ 90 |
| Landing — LCP mobile | ≤ 2,5 s |
| Landing — TTI | ≤ 3,5 s |
| Landing — CLS | ≤ 0,05 |
| Poids réseau initial landing | ≤ 350 KiB |
| Chunks applicatifs lourds | ≤ 200 KiB chacun |
| Route dashboard moyenne | ≤ 750 KiB décompressés |
| `/assemblees/[id]` | ≤ 700 KiB décompressés |
| Long tasks | aucune long task applicative |
| Build | succès sans avertissement bloquant |

## Tests à exécuter après chaque vague

- `npm run build`
- `npm run lint`
- `npm test`
- Lighthouse mobile sur la landing
- Lighthouse desktop sur la landing
- Lighthouse sur `/dashboard`, `/assemblees/[id]`, `/appels-de-fonds`
- Vérification manuelle des exports PDF
- Vérification du consentement cookie analytics
- Vérification des images incidents
- Vérification des requêtes Supabase critiques P50/P95
