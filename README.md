# QG Archiva

Le quartier général en direct de l'entreprise d'agents IA qui construit **Archiva** : un bureau 3D où l'on voit chaque agent (PDG, Veille, Produit, UI/UX, Mise en page, Moteur 3D, Plans, QA) marcher jusqu'à son poste, se réunir en salle de réunion au début de chaque cycle, passer au bureau du PDG pour recevoir une mission ou rendre son travail, réfléchir au tableau blanc, faire une pause café… Tout est piloté par les vrais statuts envoyés par les agents Claude Code depuis le PC de travail.

Site statique (HTML, CSS, JavaScript, Three.js), sans étape de build : prêt pour Netlify.

## Comment ça marche
```
Agents Claude Code (PC) ──hooks──▶ ~/.archiva-agents/qg/*.json
        ▲                                   │
        │ commandes.json (pause, message)   ▼
        └──────────── relais.mjs (PC) ◀──▶ Supabase (table qg, temps réel)
                                            │
                                            ▼
                                  Site Netlify (ce dépôt) : n'importe quel PC ou téléphone
```
- Le site lit la table `qg` en direct (clé publique « anon », lecture seule).
- Seul le relais du PC écrit dans la base (clé `service_role`, jamais publiée).
- Le bouton « Piloter » envoie une pause ou un message au PDG, protégé par ton code de pilotage.
- Sans base configurée, le site tourne en **démo** (données simulées, signalées comme telles).

## Mise en route (15 minutes)
1. **Base gratuite** : crée un projet sur [supabase.com](https://supabase.com) (offre gratuite), ouvre *SQL Editor*, colle `supabase/schema.sql`, remplace `CHANGE-MOI` par un code long, *Run*.
2. **Site** : dans `src/config.js`, mets `SUPABASE_URL` et `SUPABASE_ANON_KEY` (Supabase > Project Settings > API). Commit, push.
3. **Netlify** : *Add new site > Import an existing project > GitHub > HQ-Archiva*. Laisse la commande de build vide, dossier de publication `.`. Déploie.
4. **Relais sur le PC** : crée `C:\Users\cleme\.archiva-agents\relais.json` :
   ```json
   { "url": "https://xxxx.supabase.co", "cle_service": "clé service_role", "masquer": true }
   ```
   puis lance `node relais/relais.mjs` (ou laisse `lancer-entreprise.ps1` le démarrer). `"masquer": true` n'envoie ni commandes complètes ni chemins de fichiers, pratique pour présenter.

## Commandes de la scène
Glisser pour tourner, molette ou pincement pour zoomer, clic sur un agent pour le suivre. Vues : Ensemble, Open space, Réunion, Bureau du PDG, Café.

## Comportements
| Statut ou événement | Ce que fait le personnage |
|---|---|
| Au travail | Assis à son poste, tape au clavier, écran allumé |
| Réfléchit | Debout au tableau blanc, main au menton |
| Mission confiée par le PDG | Avion en papier, l'agent passe au bureau du PDG puis rejoint son poste |
| A terminé | Va rendre son travail au PDG, puis pause café |
| En pause | Canapé ou comptoir du café, tasse en main |
| Bloqué | Debout à son poste, main levée, étiquette qui s'agite |
| Début de cycle | Toute l'équipe en salle de réunion autour du PDG |
| Hors ligne | Sort par l'entrée |
