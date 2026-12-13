#!/bin/bash
# Turnier-App: komplette Installation vom Proxmox-Host (pve) aus.
# Legt den Container an, installiert alles, trägt die Adresse im Cloudflare-Tunnel ein.
# Idempotent: nochmal ausführen repariert bzw. überspringt Erledigtes (z. B. nach IP-Wechsel).
set -euo pipefail

REPO=${REPO:-git@github.com:oskar-hq/Fu-ballturnier.git}
DOMAIN=${DOMAIN:-turnier.oskarjacobsen.de}
TUNNEL_CT=${TUNNEL_CT:-104}
TUNNEL_NAME=${TUNNEL_NAME:-homeserver}
CT_NAME=${CT_NAME:-turnier}
TEMPLATE_FILE=${TEMPLATE_FILE:-debian-13-standard_13.6-1_amd64.tar.zst}
STORAGE=${STORAGE:-local-lvm}
PORT=3000
CFG=/etc/cloudflared/config.yml

say()  { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die()  { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
# C.UTF-8 gibt es in jedem Debian; die Locale des Hosts (en_US.UTF-8) fehlt im frischen Container
inct() { pct exec "$CTID" -- env LANG=C.UTF-8 LC_ALL=C.UTF-8 bash -c "$1"; }
asapp() { pct exec "$CTID" -- runuser -u turnier -- env HOME=/opt/turnier LANG=C.UTF-8 LC_ALL=C.UTF-8 bash -c "$1"; }

# Alles steckt in main(), das erst in der letzten Zeile aufgerufen wird:
# Ist die Datei beim Kopieren abgeschnitten worden, passiert gar nichts.
main() {
command -v pct >/dev/null || die "Bitte auf dem Proxmox-Host (pve) als root ausführen."

# ---------------------------------------------------------------- 1 Container
say "1/7 Container"
CTID=$(pct list | awk -v n="$CT_NAME" 'NR>1 && $NF==n {print $1; exit}')
if [ -n "$CTID" ]; then
  ok "Container $CTID ($CT_NAME) gibt es schon"
  pct status "$CTID" | grep -q running || pct start "$CTID"
else
  if ! pveam list local | grep -q "$TEMPLATE_FILE"; then
    pveam update >/dev/null
    pveam download local "$TEMPLATE_FILE"
  fi
  CTID=$(pvesh get /cluster/nextid)
  pct create "$CTID" "local:vztmpl/$TEMPLATE_FILE" \
    --hostname "$CT_NAME" --unprivileged 1 --features nesting=1 \
    --cores 1 --memory 512 --swap 256 --rootfs "$STORAGE:4" \
    --net0 name=eth0,bridge=vmbr0,firewall=1,ip=dhcp \
    --onboot 1 --start 1 >/dev/null
  ok "Container $CTID angelegt"
fi
for _ in $(seq 1 60); do inct 'getent hosts deb.debian.org >/dev/null 2>&1' && break; sleep 2; done
inct 'getent hosts deb.debian.org >/dev/null' || die "Container $CTID hat kein Netz."
IP=$(inct "hostname -I | awk '{print \$1}'")
ok "IP $IP"

# ---------------------------------------------------------------- 2 Pakete
say "2/7 Pakete und Node.js 24"
echo "  Das dauert 1–3 Minuten und ist dabei still – bitte warten."
inct 'export DEBIAN_FRONTEND=noninteractive APT_LISTCHANGES_FRONTEND=none
  dpkg --configure -a >/dev/null 2>&1 || true   # falls ein früherer Lauf abgebrochen wurde
  if ! command -v node >/dev/null || [ "$(node -p "process.versions.node.split(\".\")[0]")" != 24 ]; then
    apt-get update -qq >/dev/null 2>&1
    apt-get install -y -qq curl ca-certificates git openssh-client >/dev/null 2>&1
    curl -fsSL https://deb.nodesource.com/setup_24.x 2>/dev/null | bash - >/dev/null 2>&1
    apt-get install -y -qq nodejs >/dev/null 2>&1
  fi
  command -v git >/dev/null || apt-get install -y -qq git openssh-client curl >/dev/null 2>&1
  command -v node >/dev/null && command -v git >/dev/null' || die "Paketinstallation fehlgeschlagen. Nochmal starten; hilft das nicht: pct exec $CTID -- apt-get install -y nodejs git"
ok "Node $(inct 'node -v')"

# ---------------------------------------------------------------- 3 Benutzer + Deploy-Key
say "3/7 Benutzer und Deploy-Key"
inct 'id turnier >/dev/null 2>&1 || useradd --system --home-dir /opt/turnier --shell /usr/sbin/nologin turnier
  mkdir -p /opt/turnier/daten /opt/turnier/.ssh
  chown turnier:turnier /opt/turnier /opt/turnier/daten /opt/turnier/.ssh
  chmod 750 /opt/turnier /opt/turnier/daten; chmod 700 /opt/turnier/.ssh
  [ -f /opt/turnier/.ssh/deploy_key ] || runuser -u turnier -- ssh-keygen -q -t ed25519 -N "" -C "turnier@pve" -f /opt/turnier/.ssh/deploy_key
  grep -q github.com /opt/turnier/.ssh/known_hosts 2>/dev/null || ssh-keyscan -t ed25519 github.com 2>/dev/null >> /opt/turnier/.ssh/known_hosts
  chown turnier:turnier /opt/turnier/.ssh/known_hosts'
GITSSH='ssh -i /opt/turnier/.ssh/deploy_key -o IdentitiesOnly=yes -o UserKnownHostsFile=/opt/turnier/.ssh/known_hosts'
until asapp "GIT_SSH_COMMAND='$GITSSH' git ls-remote $REPO >/dev/null 2>&1"; do
  echo
  echo "  Der Container braucht Lesezugriff auf $REPO."
  echo "  GitHub → ${REPO#*:} → Settings → Deploy keys → Add deploy key"
  echo "  Titel: turnier@pve   (Schreibzugriff NICHT anhaken)   Schlüssel:"
  echo
  inct 'cat /opt/turnier/.ssh/deploy_key.pub'
  echo
  read -r -p "  Eingetragen? Dann Enter drücken … " _
done
ok "Zugriff auf GitHub klappt"

# ---------------------------------------------------------------- 4 Code + .env + Build
say "4/7 Code holen und bauen"
asapp "[ -d /opt/turnier/app/.git ] || GIT_SSH_COMMAND='$GITSSH' git clone -q $REPO /opt/turnier/app
  cd /opt/turnier/app && git config core.sshCommand '$GITSSH'"
if ! inct 'test -f /opt/turnier/.env'; then
  read -r -p "  Deine E-Mail (darf Updates auslösen, Account legst du danach in der App an): " ADMIN
  inct "cat > /opt/turnier/.env <<ENV
PORT=$PORT
HOST=0.0.0.0
DATA_DIR=/opt/turnier/daten
ADMIN_EMAILS=$ADMIN
PUBLIC_URL=https://$DOMAIN
COOKIE_SECURE=true
TRUST_PROXY=true
REGISTRATION_OPEN=true
ENV
  chown turnier:turnier /opt/turnier/.env; chmod 600 /opt/turnier/.env"
  ok ".env angelegt (Rechte 600)"
else
  ok ".env gibt es schon"
fi
echo "  Abhängigkeiten laden und bauen (ca. 1 Minute) …"
asapp 'cd /opt/turnier/app && npm ci --no-audit --no-fund --loglevel=error && npm run -s build'
ok "gebaut"

# ---------------------------------------------------------------- 5 systemd
say "5/7 Dienste"
inct 'cd /opt/turnier/app/deploy
  install -m 644 -o root -g root turnier.service turnier-update.path turnier-update.service turnier-backup.service turnier-backup.timer /etc/systemd/system/
  install -m 755 -o root -g root turnier-update /usr/local/sbin/turnier-update
  systemctl daemon-reload
  systemctl enable --now turnier.service turnier-update.path turnier-backup.timer >/dev/null 2>&1
  systemctl restart turnier.service'
for _ in $(seq 1 30); do inct "curl -fsS http://127.0.0.1:$PORT/api/health >/dev/null 2>&1" && break; sleep 1; done
inct "curl -fsS http://127.0.0.1:$PORT/api/health" >/dev/null || die "App startet nicht: pct exec $CTID -- journalctl -u turnier -n 50"
ok "läuft: $(inct "curl -fsS http://127.0.0.1:$PORT/api/health")"

# ---------------------------------------------------------------- 6 Tunnel
say "6/7 Cloudflare-Tunnel (LXC $TUNNEL_CT)"
SERVICE="http://$IP:$PORT"
tun() { pct exec "$TUNNEL_CT" -- bash -c "$1"; }
tun "test -f $CFG" || die "$CFG in LXC $TUNNEL_CT nicht gefunden."
if tun "grep -A1 -E 'hostname:[[:space:]]*$DOMAIN\$' $CFG | grep -q '$SERVICE'"; then
  ok "Regel für $DOMAIN → $SERVICE ist schon eingetragen"
else
  tun "[ -f $CFG.bak-vor-turnier ] || cp -a $CFG $CFG.bak-vor-turnier; cp -a $CFG $CFG.vor-letzter-aenderung"
  if tun "grep -qE 'hostname:[[:space:]]*$DOMAIN\$' $CFG"; then
    # vorhandene Regel: nur die Adresse aktualisieren (z. B. nach IP-Wechsel)
    tun "sed -i -E '/hostname:[[:space:]]*${DOMAIN//./\\.}\$/{n;s#(service:[[:space:]]*).*#\\1$SERVICE#}' $CFG"
  else
    tun "awk -v d='$DOMAIN' -v s='$SERVICE' '
      !done && /^[[:space:]]*-[[:space:]]*service:[[:space:]]*http_status:404/ {
        match(\$0, /^[[:space:]]*/); ind = substr(\$0, 1, RLENGTH)
        print ind \"- hostname: \" d; print ind \"  service: \" s; done = 1 }
      { print }
      END { if (!done) exit 3 }' $CFG > $CFG.neu && mv $CFG.neu $CFG" || {
        tun "cp -a $CFG.vor-letzter-aenderung $CFG"; die "Keine http_status:404-Regel gefunden – bitte von Hand eintragen (DEPLOY.md, Schritt 6)."; }
  fi
  if ! tun "cloudflared tunnel --config $CFG ingress validate >/dev/null"; then
    tun "cp -a $CFG.vor-letzter-aenderung $CFG"
    die "Tunnel-Konfiguration ungültig – alte Version wiederhergestellt."
  fi
  tun "systemctl restart cloudflared"
  ok "Regel $DOMAIN → $SERVICE eingetragen, cloudflared neu gestartet"
fi
if tun "cloudflared tunnel route dns $TUNNEL_NAME $DOMAIN" >/dev/null 2>&1; then
  ok "DNS-Eintrag $DOMAIN angelegt"
else
  echo "  Hinweis: DNS-Eintrag nicht automatisch angelegt (gibt es evtl. schon). Falls $DOMAIN nicht erreichbar ist:"
  echo "  Cloudflare → DNS → CNAME  ${DOMAIN%%.*}  →  <Tunnel-ID>.cfargotunnel.com  (Proxy an)"
fi

# ---------------------------------------------------------------- 7 Fertig
say "7/7 Fertig"
echo "  Container:  $CTID ($CT_NAME), IP $IP – im Router fest zuweisen"
echo "  Adresse:    https://$DOMAIN  (zuerst dort registrieren, mit der E-Mail aus der .env)"
echo "  Logs:       pct exec $CTID -- journalctl -u turnier -f"
echo "  Update:     Knopf unter https://$DOMAIN/system  oder  pct exec $CTID -- /usr/local/sbin/turnier-update"
}

main "$@"
