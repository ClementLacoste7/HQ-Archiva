#!/bin/bash
# Crée le conteneur ci-archiva sur pve (LAN maison, hors des VLAN du lab) et l'installe.
# À lancer en root sur pve. Relançable : si le conteneur existe déjà, il est seulement mis à jour.
# Réglages modifiables : CTID=110 IP=192.168.1.30 RAM=3072 COEURS=2 DISQUE=24 bash creer-ct.sh
set -euo pipefail
CTID="${CTID:-110}"
IP="${IP:-192.168.1.30}"
RAM="${RAM:-3072}"
COEURS="${COEURS:-2}"
DISQUE="${DISQUE:-24}"
BASE="${BASE:-https://raw.githubusercontent.com/clementlacoste7/hq-archiva/refs/heads/claude/project-thread-6vzomt/homelab}"

GW=$(ip -4 route show default | awk '{print $3; exit}')
DNS=$(awk '/^nameserver/{print $2; exit}' /etc/resolv.conf)
# Même pont que le conteneur AdGuard (CT100), sans étiquette VLAN : le LAN maison.
PONT=$(pct config 100 2>/dev/null | sed -n 's/^net0:.*bridge=\([^,]*\).*/\1/p'); PONT="${PONT:-vmbr0}"
STOCKAGE=$(pvesm status -content rootdir | awk 'NR>1 && $3=="active"{print $1}' | grep -m1 -x 'local-lvm' || pvesm status -content rootdir | awk 'NR>1 && $3=="active"{print $1; exit}')

if pct status "$CTID" >/dev/null 2>&1; then
  echo "Le conteneur $CTID existe déjà : mise à jour de l'installation."
else
  if ping -c1 -W1 "$IP" >/dev/null 2>&1; then echo "L'adresse $IP répond déjà sur le réseau : choisis-en une autre (IP=192.168.1.xx bash creer-ct.sh)."; exit 1; fi
  echo "== Modèle Debian 12"
  pveam update >/dev/null
  T=$(pveam available --section system | awk '{print $2}' | grep '^debian-12-standard' | sort -V | tail -1)
  pveam list local | grep -q "$T" || pveam download local "$T"
  echo "== Création du CT $CTID ($COEURS cœurs, $RAM Mo, $DISQUE Go sur $STOCKAGE, $IP via $PONT)"
  pct create "$CTID" "local:vztmpl/$T" \
    --hostname ci-archiva --description "Archiva : vérifications sans IA (build, tests, e2e) des commits des agents d'IQ" \
    --cores "$COEURS" --cpuunits 50 --memory "$RAM" --swap 1024 \
    --rootfs "$STOCKAGE:$DISQUE" \
    --net0 "name=eth0,bridge=$PONT,ip=$IP/24,gw=$GW" --nameserver "$DNS" \
    --unprivileged 1 --features nesting=1 --onboot 1 --startup order=9 --tags archiva
fi
pct status "$CTID" | grep -q running || pct start "$CTID"
echo "== Attente du réseau du conteneur"
for i in $(seq 1 30); do pct exec "$CTID" -- getent hosts raw.githubusercontent.com >/dev/null 2>&1 && break; sleep 2; done
pct exec "$CTID" -- bash -c "command -v curl >/dev/null || (apt-get update -q && apt-get install -y -q curl ca-certificates >/dev/null)"
pct exec "$CTID" -- bash -c "curl -fsSL '$BASE/ct/installer.sh' -o /root/installer.sh && BASE='$BASE' bash /root/installer.sh"
