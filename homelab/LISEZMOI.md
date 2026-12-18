# Homelab : vérifications sans IA pour l'entreprise d'agents

Un petit conteneur LXC Debian 12 (`ci-archiva`, CT 110, 192.168.1.30) sur pve, posé sur le LAN maison à côté d'AdGuard, hors des VLAN du lab. Il refait à chaque commit des agents tout ce qui ne demande pas d'IA : typecheck, lint, format, secrets, tests unitaires, build, budgets, contrôle du prototype, éditeur 3D, e2e Chrome et Firefox.

Le PDG et la QA lisent le résultat (`node ~/.archiva-agents/outils/verifs.mjs`) au lieu de relancer ces commandes. Ça économise :
- des **tokens**, parce que les longues sorties de lint, de tests et d'e2e ne passent plus dans le contexte des agents, et qu'un commit rouge repart à son auteur sans réveiller la QA ;
- du **temps de cycle et de la charge sur IQ**, parce que build et e2e tournent ailleurs pendant que les agents avancent.

## Comment ça circule
```
IQ : commit d'un agent ──crochet post-commit──▶ git push homelab (SSH, LAN)  [jamais GitHub]
CT 110 : dépôt nu ──post-receive──▶ file ──▶ service archiva-verifs ──▶ résultats JSON + journaux (HTTP :8080)
IQ : PDG / QA ──▶ node ~/.archiva-agents/outils/verifs.mjs ──▶ VERT / ROUGE + extraits ; code 3 = indisponible, ils refont tout eux-mêmes
```

## Installation
1. **pve** (shell root) :
   `curl -fsSL https://raw.githubusercontent.com/clementlacoste7/hq-archiva/refs/heads/claude/project-thread-6vzomt/homelab/pve/creer-ct.sh | bash`
   Réglages possibles devant `bash` : `IP=192.168.1.31 RAM=2048 CTID=111`. À la fin, note le **code d'inscription**.
2. **IQ** (PowerShell) :
   ```
   iwr -UseBasicParsing https://raw.githubusercontent.com/clementlacoste7/hq-archiva/refs/heads/claude/project-thread-6vzomt/homelab/iq/brancher-iq.ps1 -OutFile $env:TEMP\brancher-iq.ps1
   powershell -ExecutionPolicy Bypass -File $env:TEMP\brancher-iq.ps1 -Code <code>
   ```

## Ressources
2 cœurs avec une priorité CPU basse (`cpuunits 50`, le lab passe devant), 3 Go de RAM au plus (un LXC ne prend que ce qu'il utilise), 24 Go de disque. Si la RAM manque : `pct set 110 --memory 2048` et `"e2e": false` dans `/etc/archiva-verifs.json` du conteneur, puis `systemctl restart archiva-verifs`.

## Au quotidien
- État : http://192.168.1.30:8080/etat ; journal du service : `pct exec 110 -- journalctl -u archiva-verifs -f`.
- Nouvelle clé pour IQ : `pct exec 110 -- bash /root/installer.sh --nouveau-code`.
- Mise à jour : relancer la commande pve (le conteneur existant est seulement réinstallé).
- Retour arrière sur IQ : `brancher-iq.ps1 -Retirer` (remote, crochets et kit rétablis). Arrêt du conteneur : `pct stop 110`.

## Le relais du QG reste sur IQ
Il lit les fichiers que les agents écrivent sur IQ (`~/.archiva-agents/qg/`) : le déplacer obligerait à synchroniser ces fichiers sans rien gagner (quelques Mo de RAM, CPU nul), et quand IQ est éteint il n'y a rien à relayer. Le site montre déjà « PC hors ligne » tout seul.
