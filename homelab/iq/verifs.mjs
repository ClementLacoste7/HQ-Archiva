#!/usr/bin/env node
// Résultat des vérifications sans IA faites par le homelab (conteneur ci-archiva) sur un commit.
// Installé dans ~/.archiva-agents/outils/verifs.mjs ; utilisé par le PDG et la QA.
//
//   node ~/.archiva-agents/outils/verifs.mjs                     commit courant du dossier courant
//   node ~/.archiva-agents/outils/verifs.mjs --dans <copie>       commit courant d'une copie isolée
//   node ~/.archiva-agents/outils/verifs.mjs --commit <sha>       un commit précis
//   node ~/.archiva-agents/outils/verifs.mjs --journal <étape>    journal complet d'une étape (ex. lint, e2e)
//   --attendre <min>   attente maximale du résultat (25 par défaut)
//
// Code de sortie : 0 VERT, 1 ROUGE, 3 homelab indisponible ou commit pas reçu (fais les vérifications toi-même).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf('--' + n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const dans = path.resolve(opt('dans', process.cwd()));
const minutes = Number(opt('attendre', 25));
let cfg = {};
try {
  cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.archiva-agents', 'homelab.json'), 'utf8').replace(/^\uFEFF/, ''));
} catch {}
const URL_ = (process.env.ARCHIVA_VERIFS_URL || cfg.url || 'http://192.168.1.30:8080').replace(/\/$/, '');

function indisponible(msg) {
  console.log(`HOMELAB INDISPONIBLE : ${msg}\nFais les vérifications toi-même comme avant (typecheck, lint, format:check, test, build, budgets, e2e concernés).`);
  process.exit(3);
}
const git = (...a) => execFileSync('git', ['-C', dans, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

let sha = opt('commit', '');
try {
  sha = sha ? git('rev-parse', sha) : git('rev-parse', 'HEAD');
} catch {
  indisponible(`impossible de lire le commit dans ${dans}`);
}

async function get(chemin, secondes = 20) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), secondes * 1000);
  try {
    return await fetch(URL_ + chemin, { signal: c.signal });
  } finally {
    clearTimeout(t);
  }
}

const etape = opt('journal', '');
if (etape) {
  let r;
  try {
    r = await get(`/verifs/${sha}/${encodeURIComponent(etape)}.log`);
  } catch (e) {
    indisponible(`${URL_} ne répond pas (${e.name === 'AbortError' ? 'délai dépassé' : e.message})`);
  }
  if (!r.ok) {
    console.log(`Pas de journal « ${etape} » pour ${sha.slice(0, 7)}.`);
    process.exit(1);
  }
  const t = await r.text();
  console.log(t.length > 30000 ? '[… début coupé …]\n' + t.slice(-30000) : t);
  process.exit(0);
}

let sale = '';
try {
  sale = git('status', '--porcelain', '--untracked-files=no');
} catch {}

const fin = Date.now() + minutes * 60000;
let inconnu = 0, annonce = false, res;
for (;;) {
  let r;
  try {
    r = await get(`/verifs/${sha}?attendre=60`, 75);
  } catch (e) {
    indisponible(`${URL_} ne répond pas (${e.name === 'AbortError' ? 'délai dépassé' : e.message})`);
  }
  res = await r.json().catch(() => ({}));
  if (r.status === 200) break;
  if (r.status === 404) {
    // Le commit part vers le homelab au moment du commit : on lui laisse un peu de temps.
    if (++inconnu > 3) indisponible(`le commit ${sha.slice(0, 7)} n'a pas été reçu par le homelab (crochet post-commit absent ou envoi en échec)`);
    await new Promise((ok) => setTimeout(ok, 15000));
    continue;
  }
  if (!annonce) {
    console.log(`Vérification de ${sha.slice(0, 7)} ${res.etat === 'en-file' ? `en file (position ${res.position})` : 'en cours'}, j'attends le résultat…`);
    annonce = true;
  }
  if (Date.now() > fin) {
    console.log(`Pas de résultat après ${minutes} min (état : ${res.etat}). Relance plus tard la même commande, ou fais les vérifications toi-même.`);
    process.exit(3);
  }
}

if (res.verdict === 'remplace') {
  console.log(`Le commit ${sha.slice(0, 7)} a été remplacé par un plus récent sur ${res.ref} avant d'être vérifié : relance sur le dernier commit.`);
  process.exit(3);
}
const fmt = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}` : `${s} s`);
const ok = res.etapes.filter((e) => e.ok).length;
console.log(`Vérifications homelab du commit ${sha.slice(0, 7)} (${String(res.ref || '').replace('refs/heads/', '')}) : ${res.verdict === 'vert' ? 'VERT' : 'ROUGE'}, ${ok}/${res.etapes.length} étapes OK en ${fmt(res.duree_s || 0)} (mesuré sur le homelab, Linux).`);
for (const e of res.etapes) {
  const nom = e.commande && e.commande !== 'npm ci (cache)' ? `${e.nom} (${e.commande})` : e.nom;
  if (e.ok) console.log(`  ✓ ${nom}, ${fmt(e.duree_s || 0)}`);
  else if (e.saute) console.log(`  – ${nom} : pas lancé (${e.raison})`);
  else {
    console.log(`  ✗ ${nom} : ÉCHEC${e.raison ? ' (' + e.raison + ')' : ''}, code ${e.code}, ${fmt(e.duree_s || 0)}. Fin du journal :`);
    console.log((e.extrait || '').split('\n').map((l) => '      ' + l).join('\n'));
  }
}
if (res.etapes.some((e) => !e.ok && !e.saute)) console.log(`Journal complet d'une étape : node ~/.archiva-agents/outils/verifs.mjs --commit ${sha.slice(0, 7)} --journal <étape>`);
if (res.non_couvert?.length) console.log(`Non couvert par le homelab : ${res.non_couvert.join(', ')}.`);
if (sale) console.log(`ATTENTION : la copie ${dans} a des modifications non commitées, elles ne sont PAS vérifiées.`);
process.exit(res.verdict === 'vert' ? 0 : 1);
