#!/bin/bash
# Installation du conteneur ci-archiva (lancé par pve/creer-ct.sh, en root dans le conteneur).
# Relançable sans risque. Option --nouveau-code : génère un nouveau code d'inscription pour IQ.
set -euo pipefail
BASE="${BASE:-https://raw.githubusercontent.com/clementlacoste7/hq-archiva/refs/heads/claude/project-thread-6vzomt/homelab}"
R=/srv/archiva

nouveau_code() {
  head -c 32 /dev/urandom | base64 | tr -dc 'A-HJ-NP-Za-km-z2-9' | head -c 12 > "$R/inscription.code"
  chown archiva:archiva "$R/inscription.code"; chmod 600 "$R/inscription.code"
}
if [ "${1:-}" = "--nouveau-code" ]; then nouveau_code; echo "Code d'inscription : $(cat $R/inscription.code)"; exit 0; fi

export DEBIAN_FRONTEND=noninteractive
echo "== Paquets système"
apt-get update -q
apt-get install -y -q --no-install-recommends git curl ca-certificates xz-utils openssh-server nftables tzdata procps >/dev/null
ln -sf /usr/share/zoneinfo/Europe/Paris /etc/localtime

echo "== Node.js 24 (LTS)"
if ! node -v 2>/dev/null | grep -q '^v24'; then
  V=$(curl -fsSL https://nodejs.org/dist/index.json | grep -o '"version":"v24\.[0-9.]*"' | head -1 | cut -d'"' -f4)
  curl -fsSL "https://nodejs.org/dist/$V/node-$V-linux-x64.tar.xz" | tar -xJ -C /usr/local --strip-components=1
fi
node -v

echo "== Google Chrome et dépendances des navigateurs de test"
if ! command -v google-chrome >/dev/null; then
  curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  apt-get install -y -q /tmp/chrome.deb >/dev/null && rm -f /tmp/chrome.deb
fi
npx -y playwright@1.64 install-deps firefox chromium >/dev/null

echo "== Utilisateur archiva et dépôt nu"
id archiva >/dev/null 2>&1 || useradd -m -d "$R" -s /usr/bin/git-shell archiva
mkdir -p "$R/file" "$R/resultats" "$R/travail" "$R/cache" "$R/.ssh" /opt/archiva-verifs
[ -d "$R/archiva.git" ] || runuser -u archiva -- git init -q --bare -b entreprise "$R/archiva.git"
curl -fsSL "$BASE/ct/post-receive" -o "$R/archiva.git/hooks/post-receive"
chmod 755 "$R/archiva.git/hooks/post-receive"
touch "$R/.ssh/authorized_keys"; chmod 700 "$R/.ssh"; chmod 600 "$R/.ssh/authorized_keys"
chown -R archiva:archiva "$R"

echo "== SSH : clés seulement"
cat > /etc/ssh/sshd_config.d/archiva.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
CONF
systemctl restart ssh

echo "== Service des vérifications"
curl -fsSL "$BASE/ct/verifs-serveur.mjs" -o /opt/archiva-verifs/verifs-serveur.mjs
curl -fsSL "$BASE/ct/archiva-verifs.service" -o /etc/systemd/system/archiva-verifs.service
[ -f /etc/archiva-verifs.json ] || cat > /etc/archiva-verifs.json <<'CONF'
{ "port": 8080, "e2e": true, "e2e_projets": ["chrome", "firefox"], "e2e_minutes": 30, "garder": 300 }
CONF
systemctl daemon-reload
systemctl enable -q archiva-verifs
systemctl restart archiva-verifs

echo "== Pare-feu du conteneur : rien vers les VLAN du lab, entrées seulement depuis le LAN maison et Tailscale"
cat > /etc/nftables.conf <<'CONF'
#!/usr/sbin/nft -f
flush ruleset
table inet archiva {
  chain entree {
    type filter hook input priority 0; policy drop;
    ct state established,related accept
    iif lo accept
    ip saddr { 192.168.1.0/24, 100.64.0.0/10 } tcp dport { 22, 8080 } accept
    icmp type echo-request accept
  }
  chain sortie {
    type filter hook output priority 0; policy accept;
    ip daddr 10.10.0.0/16 drop
  }
}
CONF
if nft -f /etc/nftables.conf 2>/dev/null; then systemctl enable -q nftables; echo "pare-feu actif"; else echo "(pare-feu nftables indisponible dans ce conteneur : ignoré)"; fi

[ -s "$R/.ssh/authorized_keys" ] || nouveau_code
sleep 2
curl -fsS http://127.0.0.1:8080/etat >/dev/null && echo "Service des vérifications : OK"
IP=$(hostname -I | awk '{print $1}')
echo
echo "============================================================"
echo " Conteneur prêt : http://$IP:8080/etat"
[ -f "$R/inscription.code" ] && echo " Code à donner pour brancher IQ : $(cat $R/inscription.code)"
echo "============================================================"
