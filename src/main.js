// QG Archiva : données en direct (Supabase) ou démo, et interface autour du bureau 3D.
import { createWorld } from './scene.js';
import { AGENTS, TEAMS, STATUTS } from './data.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const blank = () => ({ statut: 'hors-ligne', tache: '', action: '', maj: 0 });
const mk = () => ({ agents: Object.fromEntries(AGENTS.map((a) => [a.id, blank()])), fil: [], taches: [], relais: null, boucle: null, cmd: { pause: false, consigne: '', maj: 0 } });
const agOf = (id) => AGENTS.find((a) => a.id === id);
const couleur = (id) => (agOf(id) ? TEAMS[agOf(id).team].couleur : '#777');
const nom = (id) => agOf(id)?.nom || String(id || '?');
function ago(ms) {
  if (!ms) return 'jamais';
  const s = Math.max(0, ((Date.now() - ms) / 1000) | 0);
  if (s < 60) return `il y a ${s} s`;
  const m = (s / 60) | 0;
  if (m < 60) return `il y a ${m} min`;
  const h = (m / 60) | 0;
  return h < 24 ? `il y a ${h} h` : `il y a ${(h / 24) | 0} j`;
}
const hhmm = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const real = mk();
let demo = null, sel = null, mode = 'demarrage';
const cur = () => demo || real;

// ---------- monde 3D ----------
let world = null;
try {
  world = createWorld($('#world'), { onSelect: (id) => select(id === sel ? null : id) });
} catch (e) {
  console.error(e);
  $('#world').innerHTML = '<p class="nogl">La 3D ne peut pas démarrer sur cet appareil (WebGL indisponible). Les panneaux restent à jour.</p>';
}

// ---------- panneaux ----------
const team = $('#team');
team.innerHTML = AGENTS.map((a) => `<button class="ag" type="button" data-id="${a.id}" style="--c:${TEAMS[a.team].couleur}"><i></i><b>${esc(a.nom)}</b><em></em><span></span></button>`).join('');
team.addEventListener('click', (e) => {
  const b = e.target.closest('.ag');
  if (b) select(b.dataset.id === sel ? null : b.dataset.id);
});
function renderTeam() {
  const S = cur();
  for (const b of team.children) {
    const a = agOf(b.dataset.id), s = S.agents[a.id] || blank(), st = STATUTS[s.statut] || STATUTS['hors-ligne'];
    b.querySelector('i').style.background = st.couleur;
    b.querySelector('em').textContent = st.libelle;
    b.querySelector('span').textContent = s.tache || a.role;
    b.classList.toggle('on', sel === a.id);
    b.classList.toggle('off', s.statut === 'hors-ligne');
  }
  const n = {};
  for (const a of AGENTS) {
    const k = (S.agents[a.id] || blank()).statut;
    n[k] = (n[k] || 0) + 1;
  }
  $('#stats').innerHTML = `<b>${(n.travaille || 0) + (n.reflechit || 0)}</b> au travail · <b>${n.bloque || 0}</b> bloqué${(n.bloque || 0) > 1 ? 's' : ''} · <b>${8 - (n['hors-ligne'] || 0)}</b>/8 présents`;
}
function renderCard() {
  const c = $('#card');
  if (!sel) {
    c.hidden = true;
    return;
  }
  const a = agOf(sel), s = cur().agents[sel] || blank(), st = STATUTS[s.statut] || STATUTS['hors-ligne'];
  const ev = cur().fil.filter((f) => f.agent === sel).slice(-6).reverse();
  c.hidden = false;
  c.style.setProperty('--c', TEAMS[a.team].couleur);
  c.innerHTML = `<button class="x" type="button" aria-label="Fermer">×</button>
   <div class="who"><b>${esc(a.nom)}</b><small>${esc(TEAMS[a.team].nom)} · ${esc(a.role)}</small></div>
   <div class="st"><i style="background:${st.couleur}"></i>${esc(st.libelle)} · ${esc(ago(s.maj))}</div>
   <p class="tk">${esc(s.tache || 'Pas de tâche en cours')}</p>
   <p class="ac">${esc(s.action || '')}</p>
   <ul>${ev.map((f) => `<li><time>${esc(hhmm(f.t))}</time>${esc(f.texte)}</li>`).join('') || '<li>Pas encore d’activité.</li>'}</ul>`;
  c.querySelector('.x').onclick = () => select(null);
}
function renderFil() {
  const f = cur().fil.slice(-3).reverse();
  $('#fil').innerHTML = f.length
    ? f.map((e) => `<li><time>${esc(hhmm(e.t))}</time><span class="pill" style="background:${couleur(e.agent)}">${esc(nom(e.agent))}</span><span class="tx">${esc(e.texte)}</span></li>`).join('')
    : '<li class="vide">Le fil se remplit dès que les agents travaillent.</li>';
}
function renderBoard() {
  const T = cur().taches;
  const cols = [['a-faire', 'À faire'], ['en-cours', 'En cours'], ['bloque', 'Bloqué'], ['fait', 'Fait']];
  $('#boardSum').innerHTML = cols.map(([k, l]) => `<span><b>${T.filter((t) => t.statut === k).length}</b> ${l}</span>`).join('');
  $('#boardCols').innerHTML = cols
    .map(([k, l]) => {
      const L = T.filter((t) => t.statut === k);
      return `<section><h3>${l} <em>${L.length}</em></h3>${L.map((t) => `<div class="tk" style="--c:${couleur(t.agent)}">${esc(t.titre)}<small>${esc(nom(t.agent))}${t.id ? ' · ' + esc(t.id) : ''}</small></div>`).join('') || '<p class="vide">—</p>'}</section>`;
    })
    .join('');
}
const CAUSES = { connexion: 'connexion Claude expirée', quota: 'quota atteint', reseau: 'pas de réseau', 'trop-long': 'cycle trop long', installation: 'Claude Code introuvable', inconnue: 'erreur' };
function dans(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  return m < 1 ? 'dans un instant' : `dans ${m} min`;
}
// État de la boucle sur le PC : ok, erreur (avec cause et action), pause, arrêtée.
function etatBoucle() {
  const r = cur().relais, b = cur().boucle, now = Date.now();
  if (demo || mode !== 'direct') return null;
  if (!r) return null;
  if (now - r.vu > 5 * 60000) return { niveau: 'off', titre: `PC hors ligne depuis ${ago(r.vu).replace('il y a ', '')}`, message: 'Le relais du QG ne répond plus : IQ est peut-être éteint, en veille ou sans internet.', action: 'Vérifie qu’IQ est allumé. Au redémarrage, la boucle repart seule si le démarrage automatique est installé.' };
  if (!b) return null;
  if (b.etat === 'arretee' || now - (b.battement || 0) > 5 * 60000) return { niveau: 'err', titre: 'Boucle des agents arrêtée', message: b.etat === 'arretee' ? b.message : 'La boucle ne donne plus signe de vie, mais le PC est en ligne.', action: b.action || 'Relance agents\\outils\\lancer-entreprise.ps1 sur IQ.' };
  if (b.etat === 'erreur') {
    const essai = b.prochain ? ` Nouvel essai ${dans(b.prochain)}.` : '';
    return { niveau: b.cause === 'trop-long' ? 'warn' : 'err', titre: `En erreur : ${CAUSES[b.cause] || 'erreur'}${b.echecs > 1 ? ` (${b.echecs} échecs de suite)` : ''}`, message: (b.message || '') + essai, action: b.action || '' };
  }
  if (b.etat === 'cycle' && b.cycle_debut && now - b.cycle_debut > 100 * 60000) return { niveau: 'warn', titre: 'Cycle anormalement long', message: `Le cycle tourne depuis ${ago(b.cycle_debut).replace('il y a ', '')}.`, action: 'La boucle l’arrêtera seule au délai maximum.' };
  return null;
}
function renderLive() {
  const chip = $('#live'), r = cur().relais, b = cur().boucle, on = r && Date.now() - r.vu < 90000, pb = etatBoucle();
  let txt, cls;
  if (demo) [txt, cls] = ['Démo : données simulées', 'demo'];
  else if (mode === 'sans-config') [txt, cls] = ['Base non configurée', 'off'];
  else if (mode === 'erreur') [txt, cls] = ['Liaison perdue', 'off'];
  else if (on && pb && pb.niveau !== 'off') [txt, cls] = [pb.niveau === 'warn' ? 'Attention' : 'En erreur', pb.niveau];
  else if (on && b?.etat === 'pause') [txt, cls] = [`En pause · ${r.machine || 'PC'}`, 'demo'];
  else if (on) [txt, cls] = [`En direct · ${r.machine || 'PC'}`, 'ok'];
  else [txt, cls] = [r ? `PC hors ligne · vu ${ago(r.vu)}` : 'En attente du PC', 'off'];
  chip.className = 'chip ' + cls;
  chip.querySelector('span').textContent = txt;
  const al = $('#alerte');
  al.hidden = !pb;
  if (pb) {
    al.className = 'alerte glass ' + pb.niveau;
    al.innerHTML = `<b>${esc(pb.titre)}</b><p>${esc(pb.message)}</p>${pb.action ? `<p class="faire">À faire : ${esc(pb.action)}</p>` : ''}`;
  }
  const c = real.cmd || {};
  $('#pauseBtn').textContent = c.pause ? 'Reprendre le travail' : 'Mettre en pause';
  $('#pauseEtat').textContent = c.pause ? 'En pause : aucun nouveau cycle ne démarre.' : 'Les cycles s’enchaînent.';
  $('#msgEtat').textContent = c.consigne ? `Dernier message (${ago(c.maj)}) : « ${c.consigne.slice(0, 90)} »` : '';
}
function refresh() {
  renderTeam();
  renderCard();
  renderFil();
  renderBoard();
  renderLive();
  world?.setState(cur());
}
function select(id) {
  sel = id;
  world?.suivre(id);
  refresh();
}
setInterval(() => {
  renderTeam();
  renderLive();
  if (sel) renderCard();
}, 5000);

// vues de caméra
document.querySelectorAll('[data-vue]').forEach((b) =>
  b.addEventListener('click', () => {
    sel = null;
    world?.suivre(null);
    world?.vue(b.dataset.vue);
    refresh();
  }),
);
$('#boardBtn').onclick = () => $('#board').toggleAttribute('hidden');
$('#boardClose').onclick = () => $('#board').setAttribute('hidden', '');
$('#pilotBtn').onclick = () => $('#pilot').toggleAttribute('hidden');
$('#pilotClose').onclick = () => $('#pilot').setAttribute('hidden', '');
$('#teamBtn').onclick = () => document.body.classList.toggle('team-open');

// ---------- nouveaux événements -> comportements ----------
let lastT = 0;
function nouveaux(list, initial) {
  for (const e of list) {
    if (e.t <= lastT) continue;
    if (!initial) world?.onEvent(e);
  }
  if (list.length) lastT = Math.max(lastT, ...list.map((e) => e.t || 0));
}

// ---------- démo ----------
const DT = {
  pdg: ['Découpe le lot planches en 5 tâches', 'Relit le rapport de la QA', 'Met à jour la feuille de route'],
  veille: ["Étudie la cotation associative d'ArchiCAD", 'Compare les prix SketchUp Pro et Studio', 'Fiche : échanges IFC entre logiciels'],
  produit: ['Priorise le lot planches PDF', 'Analyse la cible : agences de 1 à 5 personnes'],
  uiux: ["Maquette la barre d'outils contextuelle", 'Revoit le parcours de création de pièce'],
  miseenpage: ['Gabarit A3 paysage avec cartouche', 'Export PDF vectoriel des plans'],
  moteur3d: ['Outil pousser-tirer sur les faces', "Inférences d'accrochage aux arêtes"],
  plans: ['Cotation automatique des murs', 'Coupe AA du niveau 0'],
  qa: ['Lance les tests de bout en bout', 'Mesure le poids du bundle'],
};
const DA = ['Modifie src/plans/cotes.ts', 'Lance les tests', 'Lit docs/ARCHITECTURE.md', 'Recherche web : prix ArchiCAD 2027', 'Écrit agents/savoir/sketchup.md', 'Lance npx playwright test'];
let demoTimer = null;
function demoTick() {
  const now = Date.now(), r = Math.random();
  const a = AGENTS[1 + ((Math.random() * (AGENTS.length - 1)) | 0)];
  let ev;
  if (r < 0.22) {
    const tache = DT[a.id][0];
    demo.agents.pdg = { statut: 'travaille', tache: 'Répartit les missions', action: 'Délègue : ' + tache, maj: now };
    demo.agents[a.id] = { statut: 'travaille', tache, action: 'Reçoit la mission', maj: now };
    ev = { t: now, agent: 'pdg', type: 'delegue', vers: a.id, texte: `confie à ${a.nom} : ${tache}` };
  } else if (r < 0.4) {
    const t = demo.agents[a.id].tache || DT[a.id][0];
    demo.agents[a.id] = { statut: 'termine', tache: t, action: 'A rendu son rapport', maj: now };
    ev = { t: now, agent: a.id, type: 'action', texte: 'a terminé : ' + t };
    const tk = demo.taches.find((x) => x.agent === a.id && x.statut === 'en-cours');
    if (tk) tk.statut = 'fait';
  } else if (r < 0.55) {
    demo.agents[a.id] = { ...demo.agents[a.id], statut: 'reflechit', action: 'Réfléchit à l’approche', maj: now };
    ev = { t: now, agent: a.id, type: 'action', texte: 'réfléchit à ' + (demo.agents[a.id].tache || 'la suite') };
  } else if (r < 0.62) {
    demo.agents[a.id] = { ...demo.agents[a.id], statut: 'attend', action: 'Pause café', maj: now };
    ev = { t: now, agent: a.id, type: 'action', texte: 'fait une pause' };
  } else if (r < 0.65) {
    demo.agents[a.id] = { ...demo.agents[a.id], statut: 'bloque', action: 'Attend un arbitrage du PDG', maj: now };
    ev = { t: now, agent: a.id, type: 'action', texte: "bloqué : attend un arbitrage" };
  } else if (r < 0.67) {
    ev = { t: now, agent: 'pdg', type: 'reunion', texte: 'réunit l’équipe : point de cycle' };
    demo.agents.pdg = { statut: 'travaille', tache: 'Point de cycle', action: 'Réunion', maj: now };
  } else {
    const t = DT[a.id][(Math.random() * DT[a.id].length) | 0];
    demo.agents[a.id] = { statut: 'travaille', tache: t, action: DA[(Math.random() * DA.length) | 0], maj: now };
    ev = { t: now, agent: a.id, type: 'action', texte: demo.agents[a.id].action };
    const tk = demo.taches.find((x) => x.agent === a.id && x.statut === 'a-faire');
    if (tk) tk.statut = 'en-cours';
  }
  demo.fil.push(ev);
  demo.fil = demo.fil.slice(-60);
  demo.relais = { vu: now, machine: 'Démo' };
  refresh();
  world?.onEvent(ev);
}
function startDemo() {
  demo = mk();
  const now = Date.now();
  AGENTS.forEach((a, i) => (demo.agents[a.id] = { statut: i === 0 ? 'travaille' : ['travaille', 'travaille', 'reflechit', 'attend'][i % 4], tache: DT[a.id][0], action: '', maj: now }));
  demo.taches = Object.entries(DT).flatMap(([k, L]) => L.map((x, i) => ({ id: k.slice(0, 2).toUpperCase() + (i + 1), titre: x, agent: k, statut: ['a-faire', 'en-cours', 'fait', 'a-faire'][(i + k.length) % 4] })));
  demo.relais = { vu: now, machine: 'Démo' };
  document.body.classList.add('demo');
  $('#demoBtn').textContent = 'Revenir au direct';
  refresh();
  world?.reunion(9000);
  demoTimer = setInterval(demoTick, 2600);
}
function stopDemo() {
  clearInterval(demoTimer);
  demo = null;
  document.body.classList.remove('demo');
  $('#demoBtn').textContent = 'Voir une démo';
  refresh();
}
$('#demoBtn').onclick = () => (demo ? stopDemo() : startDemo());

// ---------- données en direct ----------
let sb = null;
function applyRow(row) {
  const d = row?.data || {};
  if (!row?.id) return;
  if (row.id.startsWith('agent:')) real.agents[row.id.slice(6)] = { ...blank(), ...d };
  else if (row.id === 'fil') {
    real.fil = Array.isArray(d.items) ? d.items : [];
    if (!demo) nouveaux(real.fil, false);
  } else if (row.id === 'tableau') real.taches = Array.isArray(d.taches) ? d.taches : [];
  else if (row.id === 'relais') real.relais = d;
  else if (row.id === 'boucle') real.boucle = d;
  else if (row.id === 'commandes') real.cmd = { pause: !!d.pause, consigne: String(d.consigne || ''), maj: Number(d.maj) || 0 };
}
async function connect() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    mode = 'sans-config';
    refresh();
    startDemo();
    return;
  }
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm');
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const { data, error } = await sb.from('qg').select('id,data');
    if (error) throw error;
    for (const r of data) applyRow(r);
    nouveaux(real.fil, true);
    mode = 'direct';
    refresh();
    sb.channel('qg')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'qg' }, (p) => {
        applyRow(p.new);
        if (!demo) refresh();
      })
      .subscribe((s) => {
        if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') {
          mode = 'erreur';
          renderLive();
        } else if (s === 'SUBSCRIBED') {
          mode = 'direct';
          renderLive();
        }
      });
    // filet de sécurité : relecture complète toutes les 60 s
    setInterval(async () => {
      const r = await sb.from('qg').select('id,data');
      if (!r.error) {
        for (const x of r.data) applyRow(x);
        if (!demo) refresh();
      }
    }, 60000);
  } catch (e) {
    console.error(e);
    mode = 'erreur';
    refresh();
  }
}

// ---------- pilotage (code requis) ----------
const codeIn = $('#code');
try {
  codeIn.value = localStorage.getItem('qg.code') || '';
} catch {}
async function commande(patch, out) {
  if (!sb) return (out.textContent = 'Base non configurée.');
  const code = codeIn.value.trim();
  if (!code) return (out.textContent = 'Entre ton code de pilotage.');
  try {
    localStorage.setItem('qg.code', code);
  } catch {}
  const c = real.cmd || {};
  const { error } = await sb.rpc('qg_commande', { code, p_pause: patch.pause ?? !!c.pause, p_consigne: patch.consigne ?? null });
  out.textContent = error ? (/code/i.test(error.message) ? 'Code refusé.' : 'Envoi impossible : ' + error.message) : 'Envoyé.';
  return !error;
}
$('#pauseBtn').onclick = () => commande({ pause: !real.cmd.pause }, $('#pauseEtat'));
$('#msgBtn').onclick = async () => {
  const t = $('#msg').value.trim();
  if (!t) return;
  if (await commande({ consigne: t.slice(0, 1000) }, $('#msgEtat'))) $('#msg').value = '';
};

refresh();
connect();
