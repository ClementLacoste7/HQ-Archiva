// Équipes, agents et statuts de l'entreprise Archiva (mêmes identifiants que les hooks Claude Code).
export const TEAMS = {
  direction: { nom: 'Direction', couleur: '#d99a2b', tapis: '#e4cfa8' },
  veille: { nom: 'Veille & produit', couleur: '#3f78e0', tapis: '#c9d7ef' },
  studio: { nom: 'Studio design', couleur: '#d94a72', tapis: '#efcfd8' },
  atelier: { nom: 'Atelier 3D & plans', couleur: '#7b5ce0', tapis: '#d8cff0' },
  qualite: { nom: 'Labo qualité', couleur: '#e56a24', tapis: '#f1d6c4' },
};
export const AGENTS = [
  { id: 'pdg', nom: 'PDG', role: 'Orchestre, découpe, relit, commite', team: 'direction', peau: '#e9bf98', cheveux: '#2b2320', pantalon: '#2c2f38', lunettes: true },
  { id: 'veille', nom: 'Veille', role: 'Étudie ArchiCAD, SketchUp, AutoCAD…', team: 'veille', peau: '#c58c62', cheveux: '#1a1412', cheveuxLongs: true },
  { id: 'produit', nom: 'Produit', role: 'Cible, prix, priorités', team: 'veille', peau: '#f1cfae', cheveux: '#a5652e' },
  { id: 'uiux', nom: 'UI/UX', role: 'Interface et parcours', team: 'studio', peau: '#8d5a3b', cheveux: '#141010', lunettes: true },
  { id: 'miseenpage', nom: 'Mise en page', role: 'Planches et PDF', team: 'studio', peau: '#f4d3b5', cheveux: '#d9b36b', cheveuxLongs: true },
  { id: 'moteur3d', nom: 'Moteur 3D', role: 'Rendu, outils 3D, assets', team: 'atelier', peau: '#dcae86', cheveux: '#3a2a20' },
  { id: 'plans', nom: 'Plans', role: 'Cotes, coupes, nomenclatures', team: 'atelier', peau: '#b77b52', cheveux: '#22180f', cheveuxLongs: true },
  { id: 'qa', nom: 'QA', role: 'Tests, mesures, relecture', team: 'qualite', peau: '#efc6a0', cheveux: '#5a3a22', lunettes: true },
];
export const STATUTS = {
  travaille: { libelle: 'Au travail', couleur: '#ff6a3d' },
  reflechit: { libelle: 'Réfléchit', couleur: '#4f86f0' },
  termine: { libelle: 'A terminé', couleur: '#2fb88a' },
  attend: { libelle: 'En pause', couleur: '#9aa0aa' },
  bloque: { libelle: 'Bloqué', couleur: '#e5484d' },
  'hors-ligne': { libelle: 'Hors ligne', couleur: '#6b7280' },
};
