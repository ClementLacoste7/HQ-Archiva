#!/usr/bin/env node
// Relais du QG Archiva : lit les statuts écrits par les hooks des agents (~/.archiva-agents/qg/)
// et les envoie dans la base Supabase du QG ; rapatrie la pause et les messages au PDG.
// Sans dépendance (Node 18+). Lancement : node relais.mjs   (laisse la fenêtre ouverte)
// Configuration : ~/.archiva-agents/relais.json
//   { "url": "https://xxxx.supabase.co", "cle_service": "<service_role>", "masquer": true }
// "masquer": true (par défaut) n'envoie ni commandes complètes ni chemins de fichiers : utile pour présenter le QG.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = path.join(os.homedir(), '.archiva-agents');
const DIR = process.env.ARCHIVA_QG_DIR || path.join(BASE, 'qg');
// Configuration : ~/.archiva-agents/relais.json, ou .claude/qg-relais.json dans le dépôt Archiva (ignoré par git)
const ICI = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const CANDIDATS = [path.join(BASE, 'relais.json'), path.join(process.cwd(), '.claude', 'qg-relais.json'), path.join(ICI, '..', '..', '.claude', 'qg-relais.json')];
const cfgPath = CANDIDATS.find((f) => fs.existsSync(f)) || CANDIDATS[0];
let cfg = {};
try {
  cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} catch {}
const URL_ = (process.env.QG_SUPABASE_URL || cfg.url || '').replace(/\/$/, '');
const KEY = process.env.QG_SUPABASE_SERVICE_KEY || cfg.cle_service || '';
const MASQUER = cfg.masquer !== false;
if (!URL_ || !KEY) {
  console.error(`Configuration manquante : crée ${cfgPath} avec {"url": "...", "cle_service": "..."} (voir le guide).`);
  process.exit(1);
}
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };

function masquer(s) {
  s = String(s || '');
  if (!MASQUER) return s;
  if (s.startsWith('$ ')) {
    const c = s.slice(2);
    if (/\b(vitest|playwright|npm (run )?test|test:)/.test(c)) return 'Lance des tests';
    if (/\b(build|vite build|tsc)\b/.test(c)) return 'Compile le projet';
    if (/\b(lint|eslint|prettier|format)\b/.test(c)) return 'Vérifie le style du code';
    if (/\bbudgets?\b/.test(c)) return 'Mesure le poids du bundle';
    if (/\bgit commit\b/.test(c)) return 'Enregistre un commit';
    if (/\bgit\b/.test(c)) return 'Consulte l’historique git';
    return 'Exécute une commande';
  }
  return s.replace(/((?:Modifie|Écrit|Lit) )(.+)$/, (_, v, p) => v + p.split('/').pop()).replace(/^Recherche web : .*/, (x) => x.slice(0, 90));
}
const lire = (f) => {
  try {
    return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); // PowerShell peut écrire un BOM
  } catch {
    return null;
  }
};
const envoyes = new Map();
async function upsert(rows) {
  const todo = rows.filter((r) => envoyes.get(r.id) !== JSON.stringify(r.data));
  if (!todo.length) return 0;
  const res = await fetch(`${URL_}/rest/v1/qg?on_conflict=id`, {
    method: 'POST',
    headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(todo.map((r) => ({ id: r.id, data: r.data, maj: new Date().toISOString() }))),
  });
  if (!res.ok) throw new Error(`Supabase ${res.status} : ${(await res.text()).slice(0, 200)}`);
  for (const r of todo) envoyes.set(r.id, JSON.stringify(r.data));
  return todo.length;
}
let dernierBattement = 0, cmdVu = '';
async function passage() {
  const rows = [];
  let ids = [];
  try {
    ids = fs.readdirSync(path.join(DIR, 'agents')).filter((f) => f.endsWith('.json'));
  } catch {}
  for (const f of ids) {
    try {
      const o = JSON.parse(lire(path.join(DIR, 'agents', f)) || '{}');
      const id = f.slice(0, -5).replace(/[^a-z0-9_-]/gi, '');
      rows.push({ id: 'agent:' + id, data: { statut: String(o.statut || 'attend'), tache: String(o.tache || '').slice(0, 200), action: masquer(o.action).slice(0, 200), maj: Number(o.maj) || Date.now() } });
    } catch {}
  }
  const fil = lire(path.join(DIR, 'fil.jsonl'));
  if (fil) {
    const items = fil.trim().split(/\r?\n/).slice(-60).map((l) => {
      try {
        const o = JSON.parse(l);
        return { t: Number(o.t) || 0, agent: String(o.agent || ''), type: String(o.type || 'action'), texte: masquer(String(o.texte || '')).slice(0, 240), ...(o.vers ? { vers: String(o.vers) } : {}) };
      } catch {
        return null;
      }
    }).filter(Boolean);
    rows.push({ id: 'fil', data: { items } });
  }
  try {
    const conf = JSON.parse(lire(path.join(DIR, 'config.json')) || '{}');
    if (conf.projet) {
      const tb = JSON.parse(lire(path.join(conf.projet, 'agents', 'tableau.json')) || '{}');
      const taches = (Array.isArray(tb.taches) ? tb.taches : []).slice(0, 300).map((t) => ({ id: String(t.id || ''), titre: String(t.titre || '').slice(0, 160), agent: String(t.agent || ''), statut: String(t.statut || 'a-faire') }));
      rows.push({ id: 'tableau', data: { taches } });
    }
  } catch {}
  // état de la boucle (écrit par lancer-entreprise.ps1) : cycle, attente, pause, erreur et sa cause
  try {
    const b = JSON.parse(lire(path.join(DIR, 'boucle.json')) || 'null');
    if (b) {
      const txt = (v, n) => String(v || '').replace(/(sk-ant-|sb_secret_|sb_publishable_|eyJ)[A-Za-z0-9._-]+/g, '[masqué]').slice(0, n);
      rows.push({ id: 'boucle', data: { etat: txt(b.etat, 20), cause: txt(b.cause, 20), message: txt(b.message, 240), action: txt(b.action, 240), echecs: Number(b.echecs) || 0, depuis: Number(b.depuis) || 0, prochain: Number(b.prochain) || 0, cycle_debut: Number(b.cycle_debut) || 0, dernier_ok: Number(b.dernier_ok) || 0, battement: Number(b.battement) || 0 } });
    }
  } catch {}
  if (Date.now() - dernierBattement > 30000) {
    dernierBattement = Date.now();
    envoyes.delete('relais');
    rows.push({ id: 'relais', data: { vu: dernierBattement, machine: os.hostname().slice(0, 40) } });
  }
  const n = await upsert(rows);
  // commandes venues du site (pause, message au PDG)
  const r = await fetch(`${URL_}/rest/v1/qg?id=eq.commandes&select=data`, { headers: H });
  if (r.ok) {
    const [c] = await r.json();
    const s = JSON.stringify(c?.data || { pause: false, consigne: '', maj: 0 });
    if (s !== cmdVu) {
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, 'commandes.json'), s);
      if (cmdVu) console.log(new Date().toLocaleTimeString('fr-FR'), 'commande reçue du QG :', s);
      cmdVu = s;
    }
  }
  return n;
}
console.log(`Relais QG Archiva : ${DIR} -> ${URL_} (détails ${MASQUER ? 'masqués' : 'complets'}). Ctrl+C pour arrêter.`);
let erreurs = 0;
async function boucle() {
  try {
    const n = await passage();
    if (n) process.stdout.write(`\r${new Date().toLocaleTimeString('fr-FR')} : ${n} mise(s) à jour envoyée(s)   `);
    erreurs = 0;
  } catch (e) {
    erreurs++;
    console.error('\n' + new Date().toLocaleTimeString('fr-FR'), 'erreur :', e.message);
  }
  setTimeout(boucle, erreurs ? Math.min(60000, 3000 * 2 ** erreurs) : 2000);
}
// Le relais ne doit jamais tomber sur une erreur imprévue : on la note et on continue.
process.on('unhandledRejection', (e) => console.error('\n' + new Date().toLocaleTimeString('fr-FR'), 'erreur imprévue :', e?.message || e));
process.on('uncaughtException', (e) => console.error('\n' + new Date().toLocaleTimeString('fr-FR'), 'erreur imprévue :', e?.message || e));
boucle();
