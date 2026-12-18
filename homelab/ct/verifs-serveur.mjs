#!/usr/bin/env node
// Vérifications sans IA d'Archiva, sur le homelab (conteneur ci-archiva).
// Chaque commit poussé par IQ dans le dépôt nu arrive dans la file (hook post-receive) ;
// ce service les vérifie un par un (typecheck, lint, tests, build, budgets, e2e…) et publie
// le résultat en HTTP pour que le PDG et la QA le lisent au lieu de tout relancer eux-mêmes.
//
//   GET  /verifs/<sha>[?attendre=<s>]   résultat JSON (202 si en file ou en cours, 404 si inconnu)
//   GET  /verifs/<sha>/<etape>.log      journal complet d'une étape
//   GET  /etat                          file d'attente et vérification en cours
//   POST /inscription {code, cle}       enregistre la clé SSH d'IQ (une seule fois, avec le code d'installation)
//
// Configuration : /etc/archiva-verifs.json. Sans dépendance (Node 22+).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const CFG = {
  port: 8080,
  racine: '/srv/archiva',
  e2e: true,
  e2e_projets: ['chrome', 'firefox'],
  e2e_minutes: 30,
  garder: 300,
  ...lireJson(process.env.ARCHIVA_VERIFS_CONFIG || '/etc/archiva-verifs.json', {}),
};
const R = CFG.racine;
const DEPOT = path.join(R, 'archiva.git');
const FILE = path.join(R, 'file');
const RES = path.join(R, 'resultats');
const TRAVAIL = path.join(R, 'travail');
const CACHE = path.join(R, 'cache');
for (const d of [FILE, RES, TRAVAIL, CACHE]) fs.mkdirSync(d, { recursive: true });

function lireJson(f, defaut) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return defaut;
  }
}
const heure = () => new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
const log = (...a) => console.log(heure(), ...a);
const SHA = /^[0-9a-f]{40}$/;

// ---------- exécution d'une commande, avec délai maximum et journal ----------
function lancer(cmd, { cwd, journal, minutes = 15, env = {} }) {
  return new Promise((resolve) => {
    const debut = Date.now();
    const sortie = fs.createWriteStream(journal, { flags: 'a' });
    sortie.write(`$ ${cmd}\n`);
    const p = spawn('bash', ['-c', cmd], {
      cwd,
      detached: true, // groupe de processus : on peut tout arrêter d'un coup
      env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    p.stdout.pipe(sortie, { end: false });
    p.stderr.pipe(sortie, { end: false });
    let tropLong = false;
    const minuteur = setTimeout(() => {
      tropLong = true;
      try {
        process.kill(-p.pid, 'SIGKILL');
      } catch {}
    }, minutes * 60000);
    p.on('close', (code) => {
      clearTimeout(minuteur);
      if (tropLong) sortie.write(`\n[arrêté : plus de ${minutes} min]\n`);
      sortie.end(() => resolve({ code: tropLong ? 124 : code ?? 1, duree_s: Math.round((Date.now() - debut) / 1000), tropLong }));
    });
  });
}
async function extrait(journal, n = 40) {
  try {
    const t = (await fsp.readFile(journal, 'utf8')).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
    return t.trimEnd().split('\n').slice(-n).join('\n').slice(-4000);
  } catch {
    return '';
  }
}

// ---------- dépendances : un node_modules par package-lock, recopié en liens durs ----------
async function dependances(dossier, journal) {
  const lock = path.join(dossier, 'package-lock.json');
  if (!fs.existsSync(lock)) return { code: 0, duree_s: 0 };
  const h = crypto.createHash('sha256').update(fs.readFileSync(lock)).digest('hex').slice(0, 16);
  const c = path.join(CACHE, 'nm-' + h);
  const debut = Date.now();
  if (!fs.existsSync(path.join(c, 'pret'))) {
    await fsp.rm(c, { recursive: true, force: true });
    await fsp.mkdir(c, { recursive: true });
    await fsp.copyFile(path.join(dossier, 'package.json'), path.join(c, 'package.json'));
    await fsp.copyFile(lock, path.join(c, 'package-lock.json'));
    const r = await lancer('npm ci --no-audit --no-fund', { cwd: c, journal, minutes: 20 });
    if (r.code !== 0) return r;
    await fsp.mkdir(path.join(c, 'node_modules'), { recursive: true });
    // Navigateurs Playwright de cette version (Firefox ; Chrome est installé par le système)
    if (fs.existsSync(path.join(c, 'node_modules', '@playwright', 'test'))) {
      await lancer('npx playwright install firefox', { cwd: c, journal, minutes: 10 });
    }
    await fsp.writeFile(path.join(c, 'pret'), new Date().toISOString());
  }
  await fsp.utimes(path.join(c, 'pret'), new Date(), new Date()).catch(() => {});
  const r = await lancer(`cp -al "${c}/node_modules" node_modules`, { cwd: dossier, journal, minutes: 5 });
  return { ...r, duree_s: Math.round((Date.now() - debut) / 1000) };
}

// ---------- les étapes ----------
function etapes(w) {
  const proto = path.join(w, 'prototypes', 'editeur-3d');
  const aProto = fs.existsSync(path.join(proto, 'package.json'));
  const scripts = lireJson(path.join(w, 'package.json'), {}).scripts || {};
  const npm = (s, min = 15) => (scripts[s] ? { nom: s, cmd: `npm run ${s}`, minutes: min } : null);
  const liste = [
    { nom: 'installation', fn: (j) => dependances(w, j) },
    aProto && { nom: 'installation-editeur-3d', fn: (j) => dependances(proto, j) },
    npm('typecheck'),
    npm('lint'),
    npm('format:check'),
    npm('security:secrets'),
    npm('test', 20),
    npm('build', 20),
    scripts.budgets && { nom: 'budgets', cmd: 'npm run budgets', apres: 'build' },
    npm('prototype:check'),
    aProto && { nom: 'editeur-3d:typecheck', cmd: 'npm run typecheck', cwd: proto },
    aProto && { nom: 'editeur-3d:test', cmd: 'npm run test', cwd: proto, minutes: 20 },
    aProto && { nom: 'editeur-3d:build', cmd: 'npm run build', cwd: proto },
    CFG.e2e &&
      scripts['test:e2e'] && {
        nom: 'e2e',
        cmd: `npx playwright test ${CFG.e2e_projets.map((p) => '--project=' + p).join(' ')} --workers=1 --reporter=line`,
        minutes: CFG.e2e_minutes,
      },
  ];
  return liste.filter(Boolean).map((e) => ({ ...e, nom: e.nom.replace(/[^a-z0-9:_-]/gi, '-') }));
}

// ---------- file d'attente ----------
const attentes = new Map(); // sha -> [callbacks] ; les commits attendus passent en premier
let enCours = null;

function fichierRes(sha) {
  return path.join(RES, sha + '.json');
}
function lireFile() {
  let f = [];
  try {
    f = fs.readdirSync(FILE).filter((x) => x.endsWith('.job'));
  } catch {}
  return f
    .map((x) => {
      const p = path.join(FILE, x);
      try {
        return { sha: x.slice(0, -4), ref: fs.readFileSync(p, 'utf8').trim(), t: fs.statSync(p).mtimeMs, p };
      } catch {
        return null;
      }
    })
    .filter((j) => j && SHA.test(j.sha))
    .sort((a, b) => a.t - b.t);
}
function prochain() {
  const file = lireFile();
  // Pour une même branche, seul le dernier commit compte… sauf si quelqu'un attend un commit précis.
  const dernier = new Map();
  for (const j of file) dernier.set(j.ref, j);
  for (const j of file) {
    if (dernier.get(j.ref) !== j && !attentes.has(j.sha)) {
      fs.rmSync(j.p, { force: true });
      ecrireRes(j.sha, { sha: j.sha, ref: j.ref, etat: 'remplace', verdict: 'remplace', fin: Date.now() });
    }
  }
  const restants = file.filter((j) => fs.existsSync(j.p));
  return restants.find((j) => attentes.has(j.sha)) || restants[0] || null;
}
function ecrireRes(sha, o) {
  const f = fichierRes(sha);
  fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 1));
  fs.renameSync(f + '.tmp', f);
}

async function verifier(job) {
  const { sha, ref } = job;
  const w = path.join(TRAVAIL, sha);
  const dj = path.join(RES, sha);
  await fsp.rm(w, { recursive: true, force: true });
  await fsp.rm(dj, { recursive: true, force: true });
  await fsp.mkdir(dj, { recursive: true });
  const res = { sha, ref, etat: 'en-cours', debut: Date.now(), etapes: [] };
  enCours = res;
  ecrireRes(sha, res);
  log('vérifie', sha.slice(0, 7), ref);
  const ok = await lancer(`git clone -q --shared "${DEPOT}" "${w}" && git -C "${w}" checkout -q --detach ${sha}`, {
    cwd: R,
    journal: path.join(dj, 'recuperation.log'),
    minutes: 5,
  });
  if (ok.code !== 0) {
    res.etapes.push({ nom: 'recuperation', ok: false, code: ok.code, duree_s: ok.duree_s, extrait: await extrait(path.join(dj, 'recuperation.log')) });
  } else {
    const faites = new Map();
    let installe = true;
    for (const e of etapes(w)) {
      const journal = path.join(dj, e.nom.replace(/:/g, '_') + '.log');
      const ligne = { nom: e.nom, commande: e.cmd || 'npm ci (cache)', ok: false };
      if (!installe && !e.nom.startsWith('installation')) {
        Object.assign(ligne, { saute: true, raison: 'dépendances non installées' });
      } else if (e.apres && faites.get(e.apres) === false) {
        Object.assign(ligne, { saute: true, raison: `${e.apres} en échec` });
      } else {
        const r = e.fn ? await e.fn(journal) : await lancer(e.cmd, { cwd: e.cwd || w, journal, minutes: e.minutes || 15 });
        ligne.ok = r.code === 0;
        ligne.code = r.code;
        ligne.duree_s = r.duree_s;
        if (r.tropLong) ligne.raison = 'trop long';
        if (!ligne.ok) ligne.extrait = await extrait(journal);
        if (e.nom.startsWith('installation') && !ligne.ok) installe = false;
      }
      faites.set(e.nom, ligne.ok);
      res.etapes.push(ligne);
      ecrireRes(sha, res);
    }
  }
  res.fin = Date.now();
  res.duree_s = Math.round((res.fin - res.debut) / 1000);
  res.verdict = res.etapes.every((e) => e.ok) ? 'vert' : 'rouge';
  res.etat = 'fini';
  res.non_couvert = ['e2e WebKit', 'e2e mobile', 'test:visual', 'test:perf', 'Supabase local', 'scripts de mesure du prototype', ...(CFG.e2e ? [] : ['e2e Chrome et Firefox'])];
  ecrireRes(sha, res);
  enCours = null;
  log('fini', sha.slice(0, 7), res.verdict, res.duree_s + ' s');
  await fsp.rm(w, { recursive: true, force: true }).catch(() => {});
  return res;
}

async function boucle() {
  for (;;) {
    let job = null;
    try {
      job = prochain();
    } catch (e) {
      log('file illisible :', e.message);
    }
    if (!job) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    let res;
    try {
      res = await verifier(job);
    } catch (e) {
      log('erreur imprévue :', e.message);
      res = { sha: job.sha, ref: job.ref, etat: 'fini', verdict: 'rouge', fin: Date.now(), etapes: [{ nom: 'service', ok: false, extrait: String(e.stack || e).slice(0, 2000) }] };
      ecrireRes(job.sha, res);
      enCours = null;
    }
    fs.rmSync(job.p, { force: true });
    for (const cb of attentes.get(job.sha) || []) cb();
    attentes.delete(job.sha);
    nettoyer().catch(() => {});
  }
}

// Garde les CFG.garder derniers résultats et les caches de dépendances utilisés depuis 7 jours.
async function nettoyer() {
  const r = (await fsp.readdir(RES)).filter((f) => f.endsWith('.json'));
  if (r.length > CFG.garder) {
    const tri = r.map((f) => ({ f, t: fs.statSync(path.join(RES, f)).mtimeMs })).sort((a, b) => a.t - b.t);
    for (const { f } of tri.slice(0, r.length - CFG.garder)) {
      await fsp.rm(path.join(RES, f), { force: true });
      await fsp.rm(path.join(RES, f.slice(0, -5)), { recursive: true, force: true });
    }
  }
  for (const d of await fsp.readdir(CACHE)) {
    const p = path.join(CACHE, d, 'pret');
    const t = fs.existsSync(p) ? fs.statSync(p).mtimeMs : 0;
    if (Date.now() - t > 7 * 86400000 && !(enCours && t === 0)) await fsp.rm(path.join(CACHE, d), { recursive: true, force: true });
  }
}

// ---------- HTTP ----------
function json(res, code, o) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(o));
}
function etatDe(sha) {
  const r = lireJson(fichierRes(sha), null);
  if (r && r.etat !== 'en-cours') return { code: 200, o: r };
  const file = lireFile();
  const i = file.findIndex((j) => j.sha === sha);
  if (r) return { code: 202, o: { ...r, position: 0 } };
  if (i >= 0) return { code: 202, o: { sha, ref: file[i].ref, etat: 'en-file', position: i + 1 + (enCours ? 1 : 0) } };
  return { code: 404, o: { sha, etat: 'inconnu' } };
}
const serveur = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    let m;
    if (req.method === 'GET' && (m = u.pathname.match(/^\/verifs\/([0-9a-f]{40})\/([a-z0-9:_-]+)\.log$/i))) {
      const f = path.join(RES, m[1], m[2].replace(/:/g, '_') + '.log');
      if (!fs.existsSync(f)) return json(res, 404, { erreur: 'journal inconnu' });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return fs.createReadStream(f).pipe(res);
    }
    if (req.method === 'GET' && (m = u.pathname.match(/^\/verifs\/([0-9a-f]{40})$/i))) {
      const sha = m[1].toLowerCase();
      let e = etatDe(sha);
      const attendre = Math.min(300, Number(u.searchParams.get('attendre')) || 0);
      if (e.code === 202 && attendre > 0) {
        await new Promise((ok) => {
          const t = setTimeout(ok, attendre * 1000);
          const l = attentes.get(sha) || [];
          l.push(() => (clearTimeout(t), ok()));
          attentes.set(sha, l);
        });
        e = etatDe(sha);
      } else if (e.code === 202 && !attentes.has(sha)) {
        attentes.set(sha, []); // quelqu'un s'y intéresse : priorité
      }
      return json(res, e.code, e.o);
    }
    if (req.method === 'GET' && u.pathname === '/etat') {
      return json(res, 200, { en_cours: enCours && { sha: enCours.sha, ref: enCours.ref, depuis: enCours.debut, etape: enCours.etapes.length }, file: lireFile().map((j) => ({ sha: j.sha, ref: j.ref })) });
    }
    if (req.method === 'POST' && u.pathname === '/inscription') {
      const codeF = path.join(R, 'inscription.code');
      let corps = '';
      for await (const c of req) if ((corps += c).length > 4000) break;
      const { code, cle } = JSON.parse(corps || '{}');
      const attendu = fs.existsSync(codeF) ? fs.readFileSync(codeF, 'utf8').trim() : '';
      if (!attendu) return json(res, 410, { erreur: 'inscription déjà faite (relance installer.sh --nouveau-code pour une nouvelle clé)' });
      const a = Buffer.from(String(code || '')), b = Buffer.from(attendu);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 403, { erreur: 'code faux' });
      if (!/^ssh-ed25519 [A-Za-z0-9+/=]{60,100}( [\w.@-]{0,80})?$/.test(String(cle || '').trim())) return json(res, 400, { erreur: 'clé ssh-ed25519 attendue' });
      const ssh = path.join(R, '.ssh');
      fs.mkdirSync(ssh, { recursive: true, mode: 0o700 });
      fs.appendFileSync(path.join(ssh, 'authorized_keys'), `restrict ${String(cle).trim()}\n`, { mode: 0o600 });
      fs.rmSync(codeF, { force: true });
      log('clé SSH enregistrée :', String(cle).trim().split(' ')[2] || '(sans nom)');
      return json(res, 200, { ok: true, depot: 'archiva.git' });
    }
    json(res, 404, { erreur: 'inconnu', aide: 'GET /verifs/<sha>, /etat' });
  } catch (e) {
    json(res, 500, { erreur: e.message });
  }
});
// Au redémarrage, une vérification interrompue est reprise depuis la file.
for (const f of fs.readdirSync(RES).filter((x) => x.endsWith('.json'))) {
  const r = lireJson(path.join(RES, f), null);
  if (r?.etat === 'en-cours') fs.rmSync(path.join(RES, f), { force: true });
}
serveur.listen(CFG.port, () => log(`Vérifications Archiva : port ${CFG.port}, e2e ${CFG.e2e ? CFG.e2e_projets.join('+') : 'désactivés'}`));
boucle();
