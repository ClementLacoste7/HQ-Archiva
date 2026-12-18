#!/usr/bin/env node
// Adapte le kit d'agents installé sur IQ pour qu'il s'appuie sur les vérifications du homelab.
// Usage : node appliquer-kit.mjs <dossier Archiva> [--retirer]
// Sauvegarde les fichiers touchés dans ~/.archiva-agents/sauvegarde/<date>_homelab/. Relançable sans risque.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const projet = path.resolve(process.argv[2] || '.');
const retirer = process.argv.includes('--retirer');
const MARQUE = 'verifs.mjs';
const V = 'node ~/.archiva-agents/outils/verifs.mjs';

const EDITS = [
  {
    fichier: '.claude/agents/qa.md',
    avant: /^2\. Exécute et note chaque commande.*$/m,
    apres: `2. **Vérifications mécaniques : déjà faites par le homelab.** Lance d'abord \`${V}\` dans la copie (il attend le résultat du commit courant, 25 min au plus). Ses étapes (typecheck, lint, format:check, security:secrets, test, build, budgets, prototype:check, typecheck/test/build de l'éditeur 3D, e2e Chrome et Firefox) sont des preuves **mesurées** : cite-les dans ton rapport et ne les relance pas. Une étape rouge : lis son journal (\`--journal <étape>\`) et reproduis seulement ce cas. Lance toi-même uniquement ce que le homelab ne couvre pas et que la tâche touche : e2e WebKit (\`npx playwright test <fichiers> --project=webkit\`), \`test:visual\`, \`test:perf\`, scripts du prototype (\`e2e\`, \`mesures\`, \`revue\`), et pour les données \`npm run db:start\` puis \`db:test\`, \`test:api\`, \`test:e2e:supabase\` (jamais \`db:reset\` ni \`db:fixtures\`, refusés par le garde-fou). Si le script répond « HOMELAB INDISPONIBLE » (code 3), fais tout toi-même comme avant : \`npm run typecheck\`, \`lint\`, \`format:check\`, \`test\`, e2e concernés sur Chromium, Firefox et WebKit, \`build\`, \`budgets\`.`,
  },
  {
    fichier: '.claude/skills/cycle/SKILL.md',
    avant: /^- Pour chaque tâche de code rendue : confie à `qa` la vérification.*$/m,
    apres: `- Pour chaque tâche de code rendue, lance d'abord \`${V} --dans <chemin-de-la-copie>\` (vérifications sans IA faites par le homelab sur le commit de l'auteur, aucun token). **ROUGE** : renvoie directement la tâche à son auteur avec la sortie du script, sans appeler \`qa\` (ça compte comme un tour). **VERT** : confie à \`qa\` la vérification (brief : la tâche, ses critères, le rapport de l'auteur et la sortie du script, en lui disant de ne pas relancer ces étapes). **HOMELAB INDISPONIBLE** (code 3) : confie à \`qa\` comme avant.`,
  },
  {
    fichier: '.claude/skills/brief/SKILL.md',
    avant: /^(\s*)« \[<agent>\] <titre> \(<id>\) » sur la branche de ta copie \(pas de push\)\.$/m,
    apres: `$1« [<agent>] <titre> (<id>) » sur la branche de ta copie (pas de push).
$1Avant de rendre : lance seulement les contrôles ciblés de ce que tu as touché (typecheck, tests
$1unitaires et e2e concernés sur un moteur). La batterie complète (lint, format, build, budgets,
$1e2e Chrome et Firefox) tourne sur le homelab à ton commit : \`${V}\` te donne le
$1résultat sans la relancer ; corrige si ROUGE et recommite.`,
  },
];

const date = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, (c) => (c === 'T' ? '_' : c === ':' ? '' : '-'));
const sauvegarde = path.join(os.homedir(), '.archiva-agents', 'sauvegarde', `${date}_homelab`);
let n = 0;
for (const e of EDITS) {
  const f = path.join(projet, e.fichier);
  if (!fs.existsSync(f)) {
    console.log(`absent, ignoré : ${e.fichier}`);
    continue;
  }
  const t = fs.readFileSync(f, 'utf8');
  if (retirer) {
    const s = path.join(os.homedir(), '.archiva-agents', 'sauvegarde');
    const dispo = fs.existsSync(s) ? fs.readdirSync(s).filter((d) => d.endsWith('_homelab')).sort() : [];
    const src = dispo.length && path.join(s, dispo[0], e.fichier);
    if (src && fs.existsSync(src)) {
      fs.copyFileSync(src, f);
      console.log(`rétabli : ${e.fichier}`);
      n++;
    }
    continue;
  }
  if (t.includes(MARQUE)) {
    console.log(`déjà adapté : ${e.fichier}`);
    continue;
  }
  if (!e.avant.test(t)) {
    console.log(`ATTENTION, passage introuvable (fichier modifié depuis ?) : ${e.fichier} ; non touché.`);
    continue;
  }
  fs.mkdirSync(path.dirname(path.join(sauvegarde, e.fichier)), { recursive: true });
  fs.copyFileSync(f, path.join(sauvegarde, e.fichier));
  fs.writeFileSync(f, t.replace(e.avant, e.apres));
  console.log(`adapté : ${e.fichier}`);
  n++;
}
console.log(retirer ? `${n} fichier(s) rétabli(s).` : `${n} fichier(s) adapté(s). Sauvegarde : ${sauvegarde}`);
