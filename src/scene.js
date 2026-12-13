// QG Archiva : le bureau 3D, les personnages, leurs déplacements et leurs comportements.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { AGENTS, TEAMS, STATUTS } from './data.js';

const PAL = {
  sol: '#d8c3a0', solLigne: '#cdb48c', mur: '#efe9df', murBas: '#e2d9cb', bois: '#a8754b', boisClair: '#c99a6b',
  metal: '#3a3f48', noir: '#23262c', verre: '#bfe3ff', tissu: '#5f7d8c', canape: '#c76b4a', plante: '#4f8f55', planteF: '#3d7444',
  pot: '#d2c4b0', ecranOff: '#16181c', ciel: '#9fd2f2',
};
const W = 36, D = 24; // sol : x de -18 à 18, z de -12 à 12
const CELL = 0.5;
const COLS = Math.round(W / CELL), ROWS = Math.round(D / CELL);

export function createWorld(el, { onSelect } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(renderer.domElement);
  const labels = new CSS2DRenderer();
  labels.domElement.className = 'labels';
  el.appendChild(labels.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e9e2d6');
  scene.fog = new THREE.Fog('#e9e2d6', 55, 110);
  const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 300);
  cam.position.set(13, 21, 27);
  const controls = new OrbitControls(cam, labels.domElement);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 10;
  controls.maxDistance = 70;
  controls.maxPolarAngle = 1.25;
  controls.minPolarAngle = 0.35;
  controls.autoRotateSpeed = 0.35;

  // Lumières
  scene.add(new THREE.HemisphereLight('#fff8ee', '#b8a58a', 1.25));
  const sun = new THREE.DirectionalLight('#fff1dc', 2.2);
  sun.position.set(-14, 30, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 22, bottom: -22, near: 1, far: 90 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  // ---------- outils de construction ----------
  const mats = new Map();
  const M = (c, o = {}) => {
    const k = c + JSON.stringify(o);
    if (!mats.has(k)) mats.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: 0.78, metalness: 0, ...o }));
    return mats.get(k);
  };
  const obstacles = [];
  const block = (x0, z0, x1, z1) => obstacles.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]);
  function box(w, h, d, mat, x, y, z, parent = scene, shadow = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function cyl(rt, rb, h, mat, x, y, z, parent = scene, seg = 16) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function rbox(w, h, d, r, mat, x, y, z, parent = scene) {
    // boîte aux arêtes adoucies (extrusion d'un rectangle arrondi)
    const s = new THREE.Shape();
    const hw = w / 2 - r, hd = d / 2 - r;
    s.moveTo(-hw, -d / 2);
    s.lineTo(hw, -d / 2);
    s.quadraticCurveTo(w / 2, -d / 2, w / 2, -hd);
    s.lineTo(w / 2, hd);
    s.quadraticCurveTo(w / 2, d / 2, hw, d / 2);
    s.lineTo(-hw, d / 2);
    s.quadraticCurveTo(-w / 2, d / 2, -w / 2, hd);
    s.lineTo(-w / 2, -hd);
    s.quadraticCurveTo(-w / 2, -d / 2, -hw, -d / 2);
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: Math.min(r, h / 3), bevelSize: Math.min(r, h / 3) * 0.8, bevelSegments: 2, curveSegments: 6 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, -h / 2, 0);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  // ---------- sol, murs, pièces ----------
  const floorTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const x = c.getContext('2d');
    x.fillStyle = PAL.sol;
    x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 16; i++) {
      x.fillStyle = i % 2 ? '#d3bc96' : '#dcc8a6';
      x.fillRect(0, i * 32, 512, 32);
      x.fillStyle = PAL.solLigne;
      x.fillRect(0, i * 32, 512, 1.5);
      for (let j = 0; j < 3; j++) x.fillRect(((i * 97 + j * 173) % 512), i * 32, 1.5, 32);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 4);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  })();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.3, D), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.65 }));
  floor.position.y = -0.15;
  floor.receiveShadow = true;
  scene.add(floor);
  // socle
  box(W + 1.2, 0.8, D + 1.2, M('#cbbfae'), 0, -0.55, 0, scene, false);

  const H = 3.2; // hauteur des murs
  // mur du fond avec fenêtres
  box(W, H, 0.3, M(PAL.mur), 0, H / 2, -D / 2 - 0.15);
  for (let i = -3; i <= 3; i++) {
    if (i === -3) continue;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.7), new THREE.MeshBasicMaterial({ color: PAL.ciel }));
    win.position.set(i * 4.6 + 1.5, 1.85, -D / 2 + 0.01);
    scene.add(win);
    box(3.4, 0.12, 0.2, M('#ffffff'), i * 4.6 + 1.5, 0.95, -D / 2 + 0.08);
  }
  // mur de gauche
  box(0.3, H, D, M(PAL.mur), -W / 2 - 0.15, H / 2, 0);
  // plinthes
  box(W, 0.18, 0.06, M(PAL.murBas), 0, 0.09, -D / 2 + 0.03, scene, false);
  block(-W / 2, -D / 2 - 1, W / 2, -D / 2 + 0.3);
  block(-W / 2 - 1, -D / 2, -W / 2 + 0.3, D / 2);

  const glass = new THREE.MeshPhysicalMaterial({ color: PAL.verre, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0, depthWrite: false });
  function cloisonVerre(x0, z0, x1, z1, porte) {
    // cloison vitrée de (x0,z0) à (x1,z1), avec une ouverture [a,b] le long de la cloison
    const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(z1 - z0, x1 - x0);
    const segs = porte ? [[0, porte[0]], [porte[1], len]] : [[0, len]];
    for (const [a, b] of segs) {
      if (b - a < 0.05) continue;
      const mx = x0 + Math.cos(ang) * (a + b) / 2, mz = z0 + Math.sin(ang) * (a + b) / 2;
      const g = new THREE.Group();
      g.position.set(mx, 0, mz);
      g.rotation.y = -ang;
      scene.add(g);
      const p = new THREE.Mesh(new THREE.BoxGeometry(b - a, 2.6, 0.06), glass);
      p.position.y = 1.3;
      g.add(p);
      box(b - a, 0.08, 0.1, M(PAL.metal), 0, 2.62, 0, g);
      box(b - a, 0.08, 0.1, M(PAL.metal), 0, 0.04, 0, g, false);
      for (let t = -(b - a) / 2; t <= (b - a) / 2 + 0.01; t += (b - a) / Math.max(1, Math.round((b - a) / 1.6))) box(0.06, 2.6, 0.1, M(PAL.metal), t, 1.3, 0, g);
      const ax = x0 + Math.cos(ang) * a, az = z0 + Math.sin(ang) * a, bx = x0 + Math.cos(ang) * b, bz = z0 + Math.sin(ang) * b;
      block(Math.min(ax, bx) - 0.2, Math.min(az, bz) - 0.2, Math.max(ax, bx) + 0.2, Math.max(az, bz) + 0.2);
    }
  }
  // Bureau du PDG (x -18..-9, z -12..-3)
  cloisonVerre(-9, -12, -9, -3, [5.2, 7.4]);
  cloisonVerre(-18, -3, -9, -3);
  // Salle de réunion (x -18..-9, z 3..12)
  cloisonVerre(-18, 3, -9, 3);
  cloisonVerre(-9, 3, -9, 12, [1.0, 3.2]);

  // tapis d'équipe
  function tapis(x, z, w, d, c) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), M(c, { roughness: 0.95 }));
    m.position.set(x, 0.015, z);
    m.receiveShadow = true;
    scene.add(m);
  }

  // ---------- mobilier ----------
  function plante(x, z, s = 1) {
    cyl(0.28 * s, 0.22 * s, 0.5 * s, M(PAL.pot), x, 0.25 * s, z);
    const f = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55 * s, 1), M(PAL.plante, { flatShading: true }));
    f.position.set(x, 0.95 * s, z);
    f.castShadow = true;
    scene.add(f);
    const f2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.38 * s, 1), M(PAL.planteF, { flatShading: true }));
    f2.position.set(x + 0.2 * s, 1.35 * s, z - 0.1 * s);
    f2.castShadow = true;
    scene.add(f2);
    block(x - 0.35 * s, z - 0.35 * s, x + 0.35 * s, z + 0.35 * s);
  }
  function chaise(parent, x, z, rot = 0, c = PAL.tissu) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    parent.add(g);
    rbox(0.55, 0.1, 0.55, 0.06, M(c), 0, 0.48, 0, g);
    rbox(0.55, 0.6, 0.08, 0.04, M(c), 0, 0.85, -0.27, g);
    cyl(0.04, 0.04, 0.42, M(PAL.metal), 0, 0.24, 0, g, 8);
    cyl(0.28, 0.28, 0.04, M(PAL.metal), 0, 0.03, 0, g, 12);
    return g;
  }
  // Un poste de travail : renvoie l'écran (pour l'allumer) et la place assise
  const postes = {};
  function poste(id, x, z, couleur) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    scene.add(g);
    rbox(1.7, 0.06, 0.85, 0.04, M(PAL.boisClair), 0, 0.75, 0, g);
    for (const sx of [-0.78, 0.78]) box(0.05, 0.72, 0.75, M(PAL.metal), sx, 0.37, 0, g);
    box(0.08, 0.28, 0.08, M(PAL.metal), 0, 0.92, -0.25, g);
    rbox(0.95, 0.56, 0.05, 0.02, M(PAL.noir), 0, 1.3, -0.27, g);
    const ecran = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.49), new THREE.MeshBasicMaterial({ color: PAL.ecranOff }));
    ecran.position.set(0, 1.3, -0.24);
    g.add(ecran);
    box(0.5, 0.02, 0.16, M('#e8e4dc'), 0, 0.79, 0.08, g);
    const tasse = cyl(0.045, 0.04, 0.1, M('#ffffff'), 0.55, 0.83, 0.1, g, 10);
    tasse.castShadow = false;
    const lampe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: '#777' }));
    lampe.position.set(0.42, 1.62, -0.27);
    g.add(lampe);
    chaise(g, 0, 0.75, Math.PI, couleur);
    block(x - 0.9, z - 0.5, x + 0.9, z + 0.45);
    postes[id] = { ecran, lampe, assis: new THREE.Vector3(x, 0, z + 0.75), approche: new THREE.Vector3(x, 0, z + 1.45), face: Math.PI, couleur };
  }

  // Bureau du PDG
  tapis(-13.5, -7.5, 6, 5, '#e4cfa8');
  rbox(2.6, 0.08, 1.2, 0.06, M(PAL.bois), -13.5, 0.76, -8.6);
  box(0.08, 0.72, 1.0, M(PAL.bois), -14.7, 0.37, -8.6);
  box(0.08, 0.72, 1.0, M(PAL.bois), -12.3, 0.37, -8.6);
  block(-14.9, -9.3, -12.1, -8.0);
  {
    const g = new THREE.Group();
    scene.add(g);
    rbox(1.1, 0.6, 0.05, 0.02, M(PAL.noir), -13.5, 1.3, -8.95, g);
    const e = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.53), new THREE.MeshBasicMaterial({ color: PAL.ecranOff }));
    e.position.set(-13.5, 1.3, -8.92);
    g.add(e);
    box(0.08, 0.3, 0.08, M(PAL.metal), -13.5, 0.95, -8.95, g);
    const lampe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: '#777' }));
    lampe.position.set(-12.9, 1.65, -8.95);
    g.add(lampe);
    chaise(scene, -13.5, -7.7, Math.PI, '#3b3f48');
    postes.pdg = { ecran: e, lampe, assis: new THREE.Vector3(-13.5, 0, -7.7), approche: new THREE.Vector3(-13.5, 0, -6.9), face: Math.PI, couleur: '#3b3f48' };
  }
  chaise(scene, -14.2, -5.8, 0, '#8a6a4a');
  chaise(scene, -12.8, -5.8, 0, '#8a6a4a');
  rbox(2.2, 1.9, 0.5, 0.05, M('#7d5b3c'), -16.6, 0.95, -11.4);
  block(-17.8, -11.8, -15.4, -11.0);
  plante(-17.2, -4.0, 1.1);
  const visitePdg = [new THREE.Vector3(-14.2, 0, -5.0), new THREE.Vector3(-12.8, 0, -5.0)];

  // Salle de réunion
  tapis(-13.5, 7.5, 7.5, 6.6, '#b9c7c9');
  rbox(4.6, 0.08, 1.8, 0.4, M(PAL.boisClair), -13.5, 0.76, 7.6);
  box(0.12, 0.72, 0.12, M(PAL.metal), -15.2, 0.37, 7.6);
  box(0.12, 0.72, 0.12, M(PAL.metal), -11.8, 0.37, 7.6);
  block(-15.9, 6.6, -11.1, 8.6);
  const sieges = [];
  for (let i = 0; i < 3; i++) {
    const x = -15 + i * 1.5;
    chaise(scene, x, 6.15, 0, '#d9a441');
    sieges.push({ assis: new THREE.Vector3(x, 0, 6.15), approche: new THREE.Vector3(x, 0, 5.3), face: 0 });
    chaise(scene, x, 9.05, Math.PI, '#d9a441');
    sieges.push({ assis: new THREE.Vector3(x, 0, 9.05), approche: new THREE.Vector3(x, 0, 9.9), face: Math.PI });
  }
  chaise(scene, -16.4, 7.6, Math.PI / 2, '#3b3f48');
  const siegeChef = { assis: new THREE.Vector3(-16.4, 0, 7.6), approche: new THREE.Vector3(-17.2, 0, 7.6), face: Math.PI / 2 };
  chaise(scene, -10.6, 7.6, -Math.PI / 2, '#d9a441');
  sieges.push({ assis: new THREE.Vector3(-10.6, 0, 7.6), approche: new THREE.Vector3(-9.9, 0, 6.6), face: -Math.PI / 2 });
  // grand écran de réunion (tableau des tâches en direct)
  const tabCanvas = document.createElement('canvas');
  tabCanvas.width = 1024;
  tabCanvas.height = 576;
  const tabTex = new THREE.CanvasTexture(tabCanvas);
  tabTex.colorSpace = THREE.SRGBColorSpace;
  box(0.12, 1.9, 3.4, M(PAL.noir), -17.85, 1.65, 7.6);
  const tabScreen = new THREE.Mesh(new THREE.PlaneGeometry(3.25, 1.83), new THREE.MeshBasicMaterial({ map: tabTex, toneMapped: false }));
  tabScreen.position.set(-17.78, 1.65, 7.6);
  tabScreen.rotation.y = Math.PI / 2;
  scene.add(tabScreen);
  for (const x of [-14.8, -12.2]) {
    cyl(0.01, 0.01, 1.2, M(PAL.noir), x, 2.6, 7.6, scene, 4);
    const l = cyl(0.35, 0.22, 0.25, M('#2f3238'), x, 1.95, 7.6, scene, 16);
    l.castShadow = false;
  }
  plante(-17.3, 11.3);
  plante(-9.8, 11.3, 0.9);

  // Open space : 4 îlots
  const ilots = [
    { team: 'veille', x: -4.5, z: -7, ids: ['veille', 'produit'] },
    { team: 'studio', x: 4.5, z: -7, ids: ['uiux', 'miseenpage'] },
    { team: 'atelier', x: -4.5, z: 1.5, ids: ['moteur3d', 'plans'] },
    { team: 'qualite', x: 4.5, z: 1.5, ids: ['qa'] },
  ];
  for (const il of ilots) {
    const ids = il.ids;
    tapis(il.x, il.z + 0.4, 6.2, 3.8, TEAMS[il.team].tapis);
    ids.forEach((id, i) => {
      const x = ids.length === 1 ? il.x - 1 : il.x + (i ? 1.05 : -1.05);
      const ag = AGENTS.find((a) => a.id === id);
      poste(id, x, il.z, TEAMS[ag.team].couleur);
    });
  }
  // panneaux d'équipe suspendus
  const panneaux = [];
  for (const il of ilots) {
    const t = TEAMS[il.team];
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = t.couleur;
    x.beginPath();
    x.roundRect(0, 0, 512, 128, 28);
    x.fill();
    x.fillStyle = '#fff';
    x.font = '700 58px Sora, Inter, sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(t.nom, 256, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.48), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, side: THREE.DoubleSide }));
    p.position.set(il.x, 2.35, il.z - 0.4);
    scene.add(p);
    cyl(0.008, 0.008, 1.6, M(PAL.noir), il.x - 0.8, 3.39, il.z - 0.4, scene, 4);
    cyl(0.008, 0.008, 1.6, M(PAL.noir), il.x + 0.8, 3.39, il.z - 0.4, scene, 4);
    panneaux.push({ p, tex, c, team: il.team });
  }
  // QA : baies de serveurs
  const leds = [];
  for (let i = 0; i < 2; i++) {
    const x = 6.4 + i * 1.0;
    rbox(0.85, 2.2, 0.9, 0.03, M('#2a2d34'), x, 1.1, 0.9);
    for (let j = 0; j < 7; j++) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.02), new THREE.MeshBasicMaterial({ color: j % 3 ? '#36e08f' : '#ffb547', toneMapped: false }));
      l.position.set(x - 0.25 + (j % 2) * 0.15, 0.4 + j * 0.25, 1.36);
      scene.add(l);
      leds.push(l);
    }
  }
  block(5.9, 0.4, 7.9, 1.4);
  // Atelier 3D : pièce imprimée qui tourne
  rbox(0.8, 0.9, 0.8, 0.05, M('#3a3d46'), -7.2, 0.45, 1.3);
  const gemme = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 0), M(TEAMS.atelier.couleur, { flatShading: true, metalness: 0.25, roughness: 0.4 }));
  gemme.position.set(-7.2, 1.35, 1.3);
  gemme.castShadow = true;
  scene.add(gemme);
  block(-7.7, 0.8, -6.7, 1.8);
  // Studio : chevalet
  box(0.08, 2, 0.08, M('#8a6a4a'), 7.6, 1, -7.6);
  rbox(1.3, 0.9, 0.05, 0.02, M('#fffdf6'), 7.6, 1.5, -7.5);
  rbox(1.0, 0.6, 0.06, 0.02, M(TEAMS.studio.couleur), 7.6, 1.5, -7.46);
  block(7.1, -8.0, 8.1, -7.2);

  // Coin café (x 9..18, z -12..-2)
  tapis(13.5, -7.5, 8.2, 7.8, '#ead7bf');
  rbox(3.6, 0.9, 0.9, 0.06, M('#f3efe8'), 15.6, 0.45, -11.2);
  rbox(3.7, 0.06, 1.0, 0.03, M('#6b4c35'), 15.6, 0.93, -11.2);
  rbox(0.5, 0.65, 0.45, 0.05, M('#2a2d34'), 16.6, 1.28, -11.3);
  rbox(0.35, 0.4, 0.35, 0.04, M('#c63d2f'), 15.2, 1.16, -11.3);
  block(13.6, -11.8, 17.6, -10.6);
  function canape(x, z, rot) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    scene.add(g);
    rbox(2.6, 0.42, 0.95, 0.12, M(PAL.canape), 0, 0.3, 0, g);
    rbox(2.6, 0.62, 0.25, 0.1, M(PAL.canape), 0, 0.7, -0.38, g);
    rbox(0.25, 0.55, 0.95, 0.1, M(PAL.canape), -1.3, 0.48, 0, g);
    rbox(0.25, 0.55, 0.95, 0.1, M(PAL.canape), 1.3, 0.48, 0, g);
    return g;
  }
  canape(12.6, -9.0, 0);
  canape(15.0, -5.2, Math.PI);
  block(11.1, -9.6, 14.1, -8.4);
  block(13.5, -5.8, 16.5, -4.6);
  rbox(1.3, 0.06, 0.7, 0.2, M(PAL.bois), 13.8, 0.42, -7.1);
  cyl(0.04, 0.04, 0.38, M(PAL.metal), 13.8, 0.2, -7.1, scene, 8);
  block(13.0, -7.5, 14.6, -6.7);
  plante(10.0, -11.3, 1.2);
  plante(17.4, -3.0);
  // places au café : assis sur les canapés ou debout au comptoir
  const cafe = [
    { assis: new THREE.Vector3(11.9, 0, -9.0), approche: new THREE.Vector3(11.9, 0, -8.0), face: 0, canape: true },
    { assis: new THREE.Vector3(13.3, 0, -9.0), approche: new THREE.Vector3(13.3, 0, -8.0), face: 0, canape: true },
    { assis: new THREE.Vector3(15.7, 0, -5.2), approche: new THREE.Vector3(15.7, 0, -6.2), face: Math.PI, canape: true },
    { assis: new THREE.Vector3(14.3, 0, -5.2), approche: new THREE.Vector3(14.3, 0, -6.2), face: Math.PI, canape: true },
    { debout: new THREE.Vector3(14.6, 0, -10.1), face: Math.PI },
    { debout: new THREE.Vector3(16.2, 0, -10.1), face: Math.PI },
    { debout: new THREE.Vector3(11.0, 0, -6.4), face: Math.PI / 2 },
    { debout: new THREE.Vector3(16.8, 0, -7.6), face: -Math.PI / 2 },
  ];

  // Bibliothèque et tableau blanc (x 9..18, z 2..12)
  tapis(13.5, 7.5, 8.2, 7.8, '#d9dfe3');
  // étagères le long du bord droit, ouvertes vers l'intérieur
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    g.position.set(17.45, 0, 5.2 + i * 2.3);
    g.rotation.y = -Math.PI / 2;
    scene.add(g);
    rbox(2.1, 2.3, 0.5, 0.04, M('#7a5a3d'), 0, 1.15, 0, g);
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 9; k++) {
        const h = 0.32 + ((k * 7 + r * 3 + i) % 4) * 0.04;
        box(0.17, h, 0.32, M(['#4f86f0', '#e2557a', '#f2c14e', '#2fa8a4', '#8a68ee', '#f0782f'][(k + r + i) % 6]), -0.85 + k * 0.21, 0.3 + r * 0.52 + h / 2, 0.12, g, false);
      }
  }
  block(17.0, 4.0, 18, 11.6);
  // tableau blanc sur pied, tourné vers l'open space
  {
    const g = new THREE.Group();
    g.position.set(12.6, 0, 3.0);
    scene.add(g);
    rbox(3.0, 1.5, 0.08, 0.03, M('#ffffff'), 0, 1.6, 0, g);
    box(0.06, 1.9, 0.06, M(PAL.metal), -1.4, 0.95, -0.05, g);
    box(0.06, 1.9, 0.06, M(PAL.metal), 1.4, 0.95, -0.05, g);
    for (let k = 0; k < 7; k++) box(0.32, 0.3, 0.02, M(['#ffd25e', '#ff8fa3', '#8fd3ff'][k % 3]), -1.1 + (k % 4) * 0.62, 1.95 - Math.floor(k / 4) * 0.45, 0.06, g, false);
    box(1.6, 0.02, 0.02, M('#3f78e0'), 0.3, 1.2, 0.06, g, false);
  }
  block(11.0, 2.8, 14.2, 3.2);
  rbox(2.4, 0.06, 1.2, 0.3, M(PAL.boisClair), 12.6, 0.74, 8.4);
  box(0.1, 0.7, 0.1, M(PAL.metal), 12.6, 0.37, 8.4);
  block(11.3, 7.7, 13.9, 9.1);
  chaise(scene, 11.8, 9.4, Math.PI, '#2fa8a4');
  chaise(scene, 13.4, 9.4, Math.PI, '#2fa8a4');
  plante(10.0, 11.3, 1.1);
  plante(17.3, 2.8);
  const reflexion = [
    { debout: new THREE.Vector3(11.8, 0, 4.3), face: Math.PI },
    { debout: new THREE.Vector3(13.4, 0, 4.3), face: Math.PI },
    { debout: new THREE.Vector3(16.3, 0, 6.3), face: Math.PI / 2 },
    { debout: new THREE.Vector3(16.3, 0, 8.6), face: Math.PI / 2 },
    { debout: new THREE.Vector3(14.6, 0, 8.4), face: -Math.PI / 2 },
  ];
  // écran mural : fil d'activité
  const filCanvas = document.createElement('canvas');
  filCanvas.width = 1024;
  filCanvas.height = 512;
  const filTex = new THREE.CanvasTexture(filCanvas);
  filTex.colorSpace = THREE.SRGBColorSpace;
  box(4.2, 2.1, 0.12, M(PAL.noir), 0, 1.9, -11.85);
  const filScreen = new THREE.Mesh(new THREE.PlaneGeometry(4.05, 1.98), new THREE.MeshBasicMaterial({ map: filTex, toneMapped: false }));
  filScreen.position.set(0, 1.9, -11.78);
  scene.add(filScreen);
  // entrée
  box(0.15, 2.5, 0.15, M(PAL.metal), -1.3, 1.25, 11.9);
  box(0.15, 2.5, 0.15, M(PAL.metal), 1.3, 1.25, 11.9);
  box(2.75, 0.15, 0.15, M(PAL.metal), 0, 2.5, 11.9);
  tapis(0, 11.2, 2.4, 1.2, '#6d6259');
  const porte = new THREE.Vector3(0, 0, 11.6);
  plante(-2.3, 11.4, 1.1);
  plante(2.3, 11.4, 1.1);
  plante(-8.3, -2.2);
  plante(8.3, -2.2);
  plante(8.3, 5.2);

  // ---------- grille de déplacement (A*) ----------
  const grid = new Uint8Array(COLS * ROWS);
  const toCell = (x, z) => [Math.max(0, Math.min(COLS - 1, Math.floor((x + W / 2) / CELL))), Math.max(0, Math.min(ROWS - 1, Math.floor((z + D / 2) / CELL)))];
  const toWorld = (c, r) => new THREE.Vector3(-W / 2 + (c + 0.5) * CELL, 0, -D / 2 + (r + 0.5) * CELL);
  for (const [x0, z0, x1, z1] of obstacles) {
    const [c0, r0] = toCell(x0, z0), [c1, r1] = toCell(x1, z1);
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) grid[r * COLS + c] = 1;
  }
  const free = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS && !grid[r * COLS + c];
  function nearestFree(c, r) {
    if (free(c, r)) return [c, r];
    for (let d = 1; d < 8; d++) for (let dc = -d; dc <= d; dc++) for (let dr = -d; dr <= d; dr++) if (free(c + dc, r + dr)) return [c + dc, r + dr];
    return [c, r];
  }
  function los(a, b) {
    const n = Math.ceil(a.distanceTo(b) / (CELL * 0.4));
    for (let i = 1; i < n; i++) {
      const p = a.clone().lerp(b, i / n);
      const [c, r] = toCell(p.x, p.z);
      if (!free(c, r)) return false;
    }
    return true;
  }
  function findPath(from, to) {
    const [sc, sr] = nearestFree(...toCell(from.x, from.z));
    const [ec, er] = nearestFree(...toCell(to.x, to.z));
    const N = COLS * ROWS, g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const s = sr * COLS + sc, e = er * COLS + ec;
    g[s] = 0;
    const open = [[Math.hypot(ec - sc, er - sr), s]];
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [, cur] = open.splice(bi, 1)[0];
      if (cur === e) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cc = cur % COLS, cr = (cur / COLS) | 0;
      for (let dc = -1; dc <= 1; dc++)
        for (let dr = -1; dr <= 1; dr++) {
          if (!dc && !dr) continue;
          const nc = cc + dc, nr = cr + dr;
          if (!free(nc, nr) || (dc && dr && (!free(cc + dc, cr) || !free(cc, cr + dr)))) continue;
          const ni = nr * COLS + nc, ng = g[cur] + (dc && dr ? 1.414 : 1);
          if (ng < g[ni]) {
            g[ni] = ng;
            came[ni] = cur;
            open.push([ng + Math.hypot(ec - nc, er - nr), ni]);
          }
        }
    }
    if (came[e] === -1 && s !== e) return [to.clone()];
    const cells = [];
    for (let k = e; k !== -1; k = came[k]) cells.push(toWorld(k % COLS, (k / COLS) | 0));
    cells.reverse();
    // lissage par ligne de vue
    const out = [from.clone()];
    let i = 0;
    while (i < cells.length - 1) {
      let j = cells.length - 1;
      while (j > i + 1 && !los(out[out.length - 1], cells[j])) j--;
      out.push(cells[j]);
      i = j;
    }
    out.push(to.clone());
    return out.slice(1);
  }

  // ---------- personnages ----------
  const persos = {};
  const pick = [];
  const skinM = (c) => M(c, { roughness: 0.6 });
  function makePerso(a) {
    const team = TEAMS[a.team];
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const shirt = M(team.couleur, { roughness: 0.7 });
    const pants = M(a.pantalon || '#34394a');
    const hip = new THREE.Group();
    hip.position.y = 0.78;
    body.add(hip);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 6, 14), shirt);
    torso.position.y = 0.36;
    torso.castShadow = true;
    hip.add(torso);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.08, 12), skinM(a.peau));
    col.position.y = 0.72;
    hip.add(col);
    const head = new THREE.Group();
    head.position.y = 0.98;
    hip.add(head);
    const hm = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), skinM(a.peau));
    hm.castShadow = true;
    head.add(hm);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.255, 24, 14, 0, Math.PI * 2, 0, Math.PI * (a.cheveuxLongs ? 0.62 : 0.5)), M(a.cheveux, { roughness: 0.9 }));
    hair.rotation.x = -0.25;
    hair.position.y = 0.02;
    head.add(hair);
    if (a.cheveuxLongs) {
      const back = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.25, 4, 10), M(a.cheveux, { roughness: 0.9 }));
      back.position.set(0, -0.15, -0.1);
      head.add(back);
    }
    for (const sx of [-0.085, 0.085]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), M('#1d1d22'));
      eye.position.set(sx, 0.02, 0.215);
      head.add(eye);
    }
    if (a.lunettes) {
      const lm = M('#222');
      for (const sx of [-0.085, 0.085]) {
        const r = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 16), lm);
        r.position.set(sx, 0.02, 0.23);
        head.add(r);
      }
    }
    const arms = [-1, 1].map((s) => {
      const p = new THREE.Group();
      p.position.set(s * 0.31, 0.6, 0);
      hip.add(p);
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.42, 4, 10), shirt);
      m.position.y = -0.26;
      m.castShadow = true;
      p.add(m);
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), skinM(a.peau));
      h.position.y = -0.52;
      p.add(h);
      return p;
    });
    const legs = [-1, 1].map((s) => {
      const p = new THREE.Group();
      p.position.set(s * 0.12, 0, 0);
      hip.add(p);
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.5, 4, 10), pants);
      m.position.y = -0.36;
      m.castShadow = true;
      p.add(m);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.28), M('#2b2b30'));
      shoe.position.set(0, -0.72, 0.05);
      shoe.castShadow = true;
      p.add(shoe);
      return p;
    });
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.11, 10), M('#ffffff'));
    cup.position.set(0, -0.6, 0.06);
    cup.visible = false;
    arms[1].add(cup);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 32), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    ring.visible = false;
    root.add(ring);
    // étiquette HTML
    const tagEl = document.createElement('div');
    tagEl.className = 'ptag';
    tagEl.innerHTML = '<i></i><b></b><span></span>';
    tagEl.querySelector('b').textContent = a.nom;
    const tag = new CSS2DObject(tagEl);
    tag.position.y = 2.25;
    root.add(tag);
    tagEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    tagEl.addEventListener('click', () => onSelect && onSelect(a.id));
    root.traverse((o) => {
      if (o.isMesh) {
        o.userData.agent = a.id;
        pick.push(o);
      }
    });
    root.visible = false;
    scene.add(root);
    const p = {
      a, root, body, hip, head, arms, legs, cup, ring, tagEl, tag,
      pos: porte.clone(), dir: Math.PI, path: [], pose: 'debout', target: null, targetKey: '', ph: Math.random() * 10,
      statut: 'hors-ligne', action: '', tache: '', present: false, visiteJusqua: 0, reunion: false,
    };
    root.position.copy(p.pos);
    persos[a.id] = p;
    return p;
  }
  AGENTS.forEach(makePerso);

  // ---------- réservations de places ----------
  const prises = new Map(); // clé de place -> id agent
  function reserver(id, liste, prefixe) {
    for (let i = 0; i < liste.length; i++) {
      const k = prefixe + i;
      if (!prises.has(k) || prises.get(k) === id) {
        liberer(id);
        prises.set(k, id);
        return { ...liste[i], key: k };
      }
    }
    return null;
  }
  function liberer(id) {
    for (const [k, v] of prises) if (v === id) prises.delete(k);
  }

  // ---------- comportement ----------
  let reunionJusqua = 0;
  function cible(p, now) {
    const s = p.statut;
    if (s === 'hors-ligne') return { key: 'porte', debout: porte, face: 0, sortie: true };
    if (reunionJusqua > now) {
      if (p.a.id === 'pdg') return { key: 'chef', ...siegeChef };
      return reserver(p.a.id, sieges, 'siege') || { key: 'reu-debout', debout: new THREE.Vector3(-11, 0, 4.4), face: Math.PI };
    }
    if (p.visiteJusqua > now && p.a.id !== 'pdg') {
      return reserver(p.a.id, visitePdg.map((v) => ({ debout: v, face: Math.PI })), 'visite') || { key: 'visite-x', debout: new THREE.Vector3(-11.2, 0, -5.4), face: Math.PI };
    }
    const poste_ = postes[p.a.id];
    if (s === 'travaille' || s === 'bloque') {
      liberer(p.a.id);
      return { key: 'poste', assis: s === 'travaille' ? poste_.assis : null, debout: s === 'bloque' ? poste_.approche : null, approche: poste_.approche, face: poste_.face };
    }
    if (s === 'reflechit') {
      if (p.a.id === 'pdg') return { key: 'pdg-fenetre', debout: new THREE.Vector3(-15.8, 0, -10.6), face: Math.PI };
      return reserver(p.a.id, reflexion, 'reflexion') || { key: 'poste', assis: poste_.assis, approche: poste_.approche, face: poste_.face };
    }
    // attend / termine : pause café
    return reserver(p.a.id, cafe, 'cafe') || { key: 'poste', assis: poste_.assis, approche: poste_.approche, face: poste_.face };
  }
  function allerA(p, t) {
    p.target = t;
    p.targetKey = t.key + (t.assis ? 'a' : 'd');
    const dest = t.assis ? t.approche : t.debout;
    if (p.pose === 'assis') {
      // se lever : revenir sur la case d'approche
      p.pose = 'debout';
      if (p.siege) p.pos.copy(p.siege.approche || p.pos);
    }
    p.path = findPath(p.pos, dest);
    p.siege = t.assis ? t : null;
  }
  function majPersos(now) {
    for (const id in persos) {
      const p = persos[id];
      if (p.statut !== 'hors-ligne' && !p.present) {
        p.present = true;
        p.pos.copy(porte);
        p.root.visible = true;
        p.pose = 'debout';
        p.path = [];
        p.targetKey = '';
      }
      const t = cible(p, now);
      if (!t) continue;
      const k = t.key + (t.assis ? 'a' : 'd');
      if (k !== p.targetKey) allerA(p, t);
    }
  }

  // ---------- état et événements venant des données ----------
  function setState(st) {
    for (const id in persos) {
      const p = persos[id], s = st.agents[id] || { statut: 'hors-ligne' };
      p.statut = STATUTS[s.statut] ? s.statut : 'attend';
      p.tache = s.tache || '';
      p.action = s.action || '';
      const S = STATUTS[p.statut];
      p.tagEl.querySelector('i').style.background = S.couleur;
      p.tagEl.querySelector('span').textContent = p.statut === 'travaille' && p.tache ? p.tache : S.libelle;
      p.tagEl.classList.toggle('bloque', p.statut === 'bloque');
      const po = postes[id];
      if (po) {
        po.lampe.material.color.set(S.couleur);
        po.ecran.material.color.set(p.statut === 'hors-ligne' ? PAL.ecranOff : p.statut === 'travaille' ? new THREE.Color(po.couleur).lerp(new THREE.Color('#ffffff'), 0.45) : new THREE.Color(po.couleur).multiplyScalar(0.45));
      }
    }
    drawBoard(st.taches || []);
    drawFil(st.fil || []);
    majPersos(performance.now());
  }
  function onEvent(ev) {
    const now = performance.now();
    if (ev.type === 'delegue' && ev.vers && persos[ev.vers]) {
      persos[ev.vers].visiteJusqua = now + 7000;
      papier(ev.agent, ev.vers);
    }
    if (ev.type === 'reunion' || /démarre une session|prépare le cycle/i.test(ev.texte || '')) reunionJusqua = now + 22000;
    if (/^a terminé/i.test(ev.texte || '') && persos[ev.agent] && ev.agent !== 'pdg') persos[ev.agent].visiteJusqua = now + 6000;
    majPersos(now);
  }
  function reunion(ms = 22000) {
    reunionJusqua = performance.now() + ms;
    majPersos(performance.now());
  }

  // avion en papier entre deux agents
  const avions = [];
  function papier(a, b) {
    const A = persos[a], B = persos[b];
    if (!A || !B || reduce || !A.present) return;
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.42, 3), new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.4 }));
    m.castShadow = true;
    scene.add(m);
    avions.push({ m, p0: A.pos.clone().setY(1.8), p1: B.pos.clone().setY(1.8), t: 0 });
  }

  // écrans en direct
  function drawBoard(taches) {
    const x = tabCanvas.getContext('2d'), W2 = tabCanvas.width, H2 = tabCanvas.height;
    x.fillStyle = '#0f1720';
    x.fillRect(0, 0, W2, H2);
    x.fillStyle = '#fff';
    x.font = '700 40px Sora, Inter, sans-serif';
    x.fillText('Tableau des tâches', 36, 62);
    const cols = [['a-faire', 'À faire', '#9aa0aa'], ['en-cours', 'En cours', '#ff7a45'], ['bloque', 'Bloqué', '#e5484d'], ['fait', 'Fait', '#3ccf91']];
    cols.forEach(([k, l, c], i) => {
      const L = taches.filter((t) => t.statut === k), cx = 36 + i * 247;
      x.fillStyle = c;
      x.font = '600 28px Inter, sans-serif';
      x.fillText(`${l}  ${L.length}`, cx, 120);
      x.font = '400 21px Inter, sans-serif';
      L.slice(0, 6).forEach((t, j) => {
        x.fillStyle = '#1d2733';
        x.beginPath();
        x.roundRect(cx, 140 + j * 70, 228, 60, 10);
        x.fill();
        x.fillStyle = TEAMS[(AGENTS.find((a) => a.id === t.agent) || {}).team]?.couleur || '#777';
        x.fillRect(cx, 140 + j * 70, 6, 60);
        x.fillStyle = '#e8edf2';
        wrap(x, String(t.titre || ''), cx + 16, 166 + j * 70, 204, 2);
      });
    });
    tabTex.needsUpdate = true;
  }
  function wrap(x, s, px, py, w, maxL) {
    const words = s.split(' ');
    let line = '', n = 0;
    for (const wd of words) {
      const test = line ? line + ' ' + wd : wd;
      if (x.measureText(test).width > w && line) {
        x.fillText(n === maxL - 1 ? line + '…' : line, px, py + n * 24);
        if (++n >= maxL) return;
        line = wd;
      } else line = test;
    }
    if (line) x.fillText(line, px, py + n * 24);
  }
  function drawFil(fil) {
    const x = filCanvas.getContext('2d'), W2 = filCanvas.width, H2 = filCanvas.height;
    x.fillStyle = '#10151c';
    x.fillRect(0, 0, W2, H2);
    x.fillStyle = '#ff7a45';
    x.beginPath();
    x.arc(44, 46, 10, 0, 7);
    x.fill();
    x.fillStyle = '#fff';
    x.font = '700 34px Sora, Inter, sans-serif';
    x.fillText("En direct · fil d'activité", 66, 58);
    x.font = '400 25px Inter, sans-serif';
    fil.slice(-8).reverse().forEach((e, i) => {
      const a = AGENTS.find((q) => q.id === e.agent);
      const y = 112 + i * 50;
      x.fillStyle = a ? TEAMS[a.team].couleur : '#888';
      x.beginPath();
      x.roundRect(32, y - 28, 150, 38, 19);
      x.fill();
      x.fillStyle = '#fff';
      x.font = '600 22px Inter, sans-serif';
      x.fillText(a ? a.nom : String(e.agent || '?'), 46, y - 2);
      x.font = '400 24px Inter, sans-serif';
      x.fillStyle = '#d7dee6';
      const t = String(e.texte || '');
      x.fillText(t.length > 58 ? t.slice(0, 57) + '…' : t, 200, y);
    });
    filTex.needsUpdate = true;
  }

  // ---------- caméra ----------
  let suivi = null, vol = null, dernierGeste = performance.now();
  const VUES = {
    ensemble: { pos: new THREE.Vector3(13, 21, 27), cible: new THREE.Vector3(0, 0, 0) },
    reunion: { pos: new THREE.Vector3(-10.5, 9.5, 19.5), cible: new THREE.Vector3(-13.2, 0.5, 7.4) },
    cafe: { pos: new THREE.Vector3(24, 10, 4), cible: new THREE.Vector3(13.5, 0.5, -7.5) },
    pdg: { pos: new THREE.Vector3(-8.5, 9, 3.5), cible: new THREE.Vector3(-13.5, 0.5, -7.8) },
    openspace: { pos: new THREE.Vector3(4, 13, 16), cible: new THREE.Vector3(0, 0.5, -2.5) },
  };
  function vue(nom) {
    suivi = null;
    const v = VUES[nom] || VUES.ensemble;
    vol = { p0: cam.position.clone(), t0: controls.target.clone(), p1: v.pos.clone(), t1: v.cible.clone(), t: 0 };
  }
  function suivre(id) {
    suivi = id && persos[id] ? id : null;
    for (const k in persos) persos[k].ring.visible = k === suivi;
    for (const k in persos) persos[k].tagEl.classList.toggle('on', k === suivi);
    if (suivi) {
      const p = persos[suivi];
      vol = { p0: cam.position.clone(), t0: controls.target.clone(), p1: p.pos.clone().add(new THREE.Vector3(5, 7, 9)), t1: p.pos.clone().setY(1), t: 0 };
    }
  }
  controls.addEventListener('start', () => {
    dernierGeste = performance.now();
    vol = null;
    controls.autoRotate = false;
  });
  // clic sur un personnage
  const ray = new THREE.Raycaster();
  let down = null;
  labels.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  labels.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const r = labels.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
    const h = ray.intersectObjects(pick.filter((o) => persos[o.userData.agent].root.visible), false)[0];
    onSelect && onSelect(h ? h.object.userData.agent : null);
  });

  function resize() {
    const w = el.clientWidth, h = el.clientHeight;
    renderer.setSize(w, h, false);
    labels.setSize(w, h);
    cam.aspect = w / h;
    cam.fov = w / h < 1 ? 55 : 38;
    cam.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  resize();

  // ---------- animation ----------
  const clock = new THREE.Clock();
  const tmp = new THREE.Vector3();
  const lerpAng = (a, b, t) => {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  };
  function animPerso(p, dt, t) {
    if (!p.present) return;
    const S = p.statut;
    let marche = false;
    if (p.path.length) {
      const n = p.path[0];
      tmp.subVectors(n, p.pos).setY(0);
      const d = tmp.length(), v = 2.0 * dt;
      if (d <= v) {
        p.pos.copy(n);
        p.path.shift();
      } else {
        p.pos.addScaledVector(tmp.normalize(), v);
        p.dir = lerpAng(p.dir, Math.atan2(tmp.x, tmp.z), Math.min(1, dt * 10));
      }
      marche = true;
    } else if (p.target) {
      if (p.target.sortie && S === 'hors-ligne') {
        p.present = false;
        p.root.visible = false;
        liberer(p.a.id);
        return;
      }
      if (p.target.assis && p.pose !== 'assis') {
        p.pose = 'assis';
        p.pos.copy(p.target.assis);
      }
      p.dir = lerpAng(p.dir, p.target.face ?? p.dir, Math.min(1, dt * 6));
    }
    p.root.position.copy(p.pos);
    p.root.rotation.y = p.dir;
    const k = t * 1 + p.ph, [la, ra] = p.arms, [ll, rl] = p.legs;
    const assis = p.pose === 'assis' && !marche;
    const canape = assis && p.target?.canape;
    p.hip.position.y = assis ? (canape ? 0.42 : 0.52) : 0.78 + (marche && !reduce ? Math.abs(Math.sin(k * 9)) * 0.04 : Math.sin(k * 2) * 0.006);
    p.hip.position.z = assis ? -0.05 : 0;
    p.cup.visible = !marche && (S === 'attend' || S === 'termine') && p.target && /cafe/.test(p.target.key || '');
    if (marche) {
      const s = reduce ? 0 : Math.sin(k * 9);
      ll.rotation.x = s * 0.6;
      rl.rotation.x = -s * 0.6;
      la.rotation.x = -s * 0.5;
      ra.rotation.x = s * 0.5;
      la.rotation.z = ra.rotation.z = 0;
      p.head.rotation.set(0, 0, 0);
    } else if (assis) {
      ll.rotation.x = rl.rotation.x = -1.45;
      if (S === 'travaille' && p.target?.key === 'poste') {
        la.rotation.x = -1.1 + (reduce ? 0 : Math.sin(k * 16) * 0.12);
        ra.rotation.x = -1.1 + (reduce ? 0 : Math.sin(k * 16 + 2) * 0.12);
        p.head.rotation.x = 0.12;
        p.head.rotation.y = reduce ? 0 : Math.sin(k * 0.7) * 0.12;
      } else if (reunionJusqua > performance.now()) {
        const parle = !reduce && Math.sin(k * 0.9 + p.ph) > 0.6;
        la.rotation.x = parle ? -0.9 + Math.sin(k * 6) * 0.25 : -0.5;
        ra.rotation.x = -0.5;
        p.head.rotation.x = 0;
        p.head.rotation.y = reduce ? 0 : Math.sin(k * 0.5) * 0.4;
      } else {
        la.rotation.x = -0.4;
        ra.rotation.x = p.cup.visible ? -1.2 : -0.4;
        p.head.rotation.x = -0.05;
        p.head.rotation.y = reduce ? 0 : Math.sin(k * 0.4) * 0.3;
      }
    } else {
      ll.rotation.x = rl.rotation.x = 0;
      if (S === 'bloque') {
        la.rotation.x = -2.6 + (reduce ? 0 : Math.sin(k * 5) * 0.25);
        ra.rotation.x = 0;
        la.rotation.z = 0.2;
        p.head.rotation.x = -0.2;
      } else if (S === 'reflechit') {
        ra.rotation.x = -1.9;
        ra.rotation.z = 0.5;
        la.rotation.x = -0.6;
        la.rotation.z = -0.4;
        p.head.rotation.x = -0.15;
        p.head.rotation.z = reduce ? 0 : Math.sin(k * 1.4) * 0.15;
      } else if (p.visiteJusqua > performance.now()) {
        la.rotation.x = -0.3;
        ra.rotation.x = reduce ? -0.6 : -0.6 + Math.sin(k * 5) * 0.4;
        la.rotation.z = ra.rotation.z = 0;
        p.head.rotation.x = 0;
      } else {
        la.rotation.x = -0.1;
        ra.rotation.x = p.cup.visible ? -1.3 : -0.1;
        la.rotation.z = -0.08;
        ra.rotation.z = 0.08;
        p.head.rotation.x = 0;
        p.head.rotation.y = reduce ? 0 : Math.sin(k * 0.5) * 0.25;
      }
    }
    if (!assis && !marche && S !== 'reflechit') p.head.rotation.z = 0;
  }
  let lastTick = 0;
  function frame() {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(0.05, clock.getDelta()), t = clock.elapsedTime, now = performance.now();
    if (now - lastTick > 1000) {
      lastTick = now;
      majPersos(now);
    }
    for (const id in persos) {
      animPerso(persos[id], dt, t);
      persos[id].tag.visible = persos[id].present;
    }
    if (!reduce) {
      gemme.rotation.y = t * 0.8;
      gemme.position.y = 1.35 + Math.sin(t * 1.5) * 0.06;
      leds.forEach((l, i) => (l.visible = Math.sin(t * 4 + i * 1.9) > -0.4));
    }
    for (let i = avions.length - 1; i >= 0; i--) {
      const a = avions[i];
      a.t += dt / 1.6;
      const q = a.p0.clone().lerp(a.p1, Math.min(1, a.t));
      q.y += Math.sin(Math.min(1, a.t) * Math.PI) * 3;
      a.m.lookAt(q);
      a.m.rotateX(Math.PI / 2);
      a.m.position.copy(q);
      if (a.t >= 1) {
        scene.remove(a.m);
        avions.splice(i, 1);
      }
    }
    if (vol) {
      vol.t = Math.min(1, vol.t + dt / 1.4);
      const e = vol.t < 0.5 ? 2 * vol.t * vol.t : 1 - (-2 * vol.t + 2) ** 2 / 2;
      cam.position.lerpVectors(vol.p0, vol.p1, e);
      controls.target.lerpVectors(vol.t0, vol.t1, e);
      if (vol.t >= 1) vol = null;
    } else if (suivi) {
      const p = persos[suivi];
      if (p.present) {
        const want = p.pos.clone().setY(1);
        const delta = want.clone().sub(controls.target).multiplyScalar(Math.min(1, dt * 3));
        controls.target.add(delta);
        cam.position.add(delta);
      }
    }
    if (!suivi && !vol && now - dernierGeste > 25000 && !reduce) controls.autoRotate = true;
    controls.update();
    renderer.render(scene, cam);
    labels.render(scene, cam);
  }
  frame();
  drawBoard([]);
  drawFil([]);

  return { setState, onEvent, vue, suivre, reunion };
}
