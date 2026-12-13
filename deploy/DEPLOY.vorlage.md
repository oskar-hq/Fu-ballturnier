# Deployment

Die App läuft in einem eigenen Debian-13-Container auf `pve` und ist über den Cloudflare-Tunnel „homeserver“ unter **https://turnier.oskarjacobsen.de** erreichbar.

**Kurz:** zwei Befehle auf dem Proxmox-Host + ein Klick in GitHub.

> Voraussetzung: Das private Repo `oskar-hq/Fu-ballturnier` existiert und enthält diesen Code (Branch `main`).

## Schnellweg (empfohlen)

Das Installationsskript ist `deploy/install-host.sh`. Es muss einmal als `/root/turnier-install.sh` auf den Host `pve`.

> **Nicht** in die Shell der Proxmox-Weboberfläche einfügen: Die schneidet lange Blöcke ab. (Eine abgeschnittene Datei tut zwar nichts – das Skript startet erst in der letzten Zeile –, aber sie läuft eben auch nicht.)

**Schritt 1 – Skript auf den Server kopieren** (am eigenen PC)

Auf GitHub `deploy/install-host.sh` öffnen und rechts oben **Download raw file** klicken:
https://github.com/oskar-hq/Fu-ballturnier/blob/main/deploy/install-host.sh

Dann im Terminal des PCs (Windows: PowerShell, Mac: Terminal) – `PVE-IP` ist die Adresse, unter der du die Proxmox-Oberfläche öffnest (`https://PVE-IP:8006`):

Windows:

```powershell
scp $HOME\Downloads\install-host.sh root@PVE-IP:/root/turnier-install.sh
```

Mac/Linux:

```bash
scp ~/Downloads/install-host.sh root@PVE-IP:/root/turnier-install.sh
```

**Schritt 2 – installieren** (in der Proxmox-Shell von `pve`, die Weboberfläche ist dafür in Ordnung)

```bash
bash /root/turnier-install.sh
```

<details><summary>Alternative ohne PC-Terminal: Block einfügen (nur über eine echte SSH-Verbindung, nicht die Web-Shell)</summary>

```bash
cat > /root/turnier-install.sh <<'TURNIER_EOF'
@@INSTALLER@@
TURNIER_EOF
```

</details>

Das Skript
1. legt den Container an (nächste freie VMID, unprivilegiert, `nesting=1`, startet mit dem Host, 1 Kern, 512 MB, 4 GB),
2. installiert Node.js 24 (NodeSource) und git,
3. legt den Benutzer `turnier` an und erzeugt einen Deploy-Key unter `/opt/turnier/.ssh/`,
4. **zeigt den öffentlichen Schlüssel an und wartet**: In GitHub → `oskar-hq/Fu-ballturnier` → *Settings* → *Deploy keys* → *Add deploy key*, Titel `turnier@pve`, Schlüssel einfügen, **ohne** Schreibzugriff → speichern → im Terminal Enter. *(Das ist der eine Klick.)*
5. fragt einmal nach deiner E-Mail (wer den Update-Knopf sieht), klont, baut, legt `/opt/turnier/.env` (Rechte 600) an,
6. installiert die systemd-Dienste (App, Update-Knopf, nächtliche Sicherung) und prüft `/api/health`,
7. trägt `turnier.oskarjacobsen.de` im Tunnel (LXC 104) **vor** der `http_status:404`-Regel ein – vorher Sicherung `config.yml.bak-vor-turnier`, danach `ingress validate`, bei Fehler automatisch zurück, sonst `systemctl restart cloudflared`.

Danach: **https://turnier.oskarjacobsen.de/registrieren** öffnen und mit der E-Mail aus Schritt 5 registrieren – dann siehst du unter *Turniere → System* den Update-Knopf.

Das Skript darf jederzeit erneut laufen (z. B. wenn sich die IP des Containers geändert hat): Erledigtes wird übersprungen, die Tunnel-Adresse aktualisiert. Danach im Router (192.168.2.1) die IP des Containers fest zuweisen.

Anpassen lässt sich alles über Umgebungsvariablen, z. B.:

```bash
DOMAIN=turnier.oskarjacobsen.de STORAGE=local-lvm bash /root/turnier-install.sh
```

---

## Einzelschritte (zum Nachvollziehen oder Reparieren)

Alle Befehle laufen auf dem Host `pve`. `CT` ist die VMID des Containers. Jeder Block ist einzeln kopierbar.

### 1. Container anlegen

```bash
CT=$(pvesh get /cluster/nextid); echo $CT
```

```bash
pct create $CT local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst --hostname turnier --unprivileged 1 --features nesting=1 --cores 1 --memory 512 --swap 256 --rootfs local-lvm:4 --net0 name=eth0,bridge=vmbr0,firewall=1,ip=dhcp --onboot 1 --start 1
```

```bash
pct exec $CT -- hostname -I
```

### 2. Node.js 24 und git

```bash
pct exec $CT -- bash -c 'apt-get update && apt-get install -y curl ca-certificates git openssh-client'
```

```bash
pct exec $CT -- bash -c 'curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && apt-get install -y nodejs'
```

### 3. Benutzer, Ordner, Deploy-Key

```bash
pct exec $CT -- useradd --system --home-dir /opt/turnier --shell /usr/sbin/nologin turnier
```

```bash
pct exec $CT -- bash -c 'mkdir -p /opt/turnier/daten /opt/turnier/.ssh && chown turnier:turnier /opt/turnier /opt/turnier/daten /opt/turnier/.ssh && chmod 750 /opt/turnier /opt/turnier/daten && chmod 700 /opt/turnier/.ssh'
```

```bash
pct exec $CT -- runuser -u turnier -- ssh-keygen -t ed25519 -N "" -C turnier@pve -f /opt/turnier/.ssh/deploy_key
```

```bash
pct exec $CT -- bash -c 'ssh-keyscan -t ed25519 github.com >> /opt/turnier/.ssh/known_hosts && chown turnier:turnier /opt/turnier/.ssh/known_hosts'
```

```bash
pct exec $CT -- cat /opt/turnier/.ssh/deploy_key.pub
```

→ in GitHub als Deploy-Key (nur lesen) eintragen.

### 4. Code holen und bauen

```bash
pct exec $CT -- runuser -u turnier -- env HOME=/opt/turnier bash -c 'GIT_SSH_COMMAND="ssh -i /opt/turnier/.ssh/deploy_key -o IdentitiesOnly=yes" git clone git@github.com:oskar-hq/Fu-ballturnier.git /opt/turnier/app'
```

```bash
pct exec $CT -- runuser -u turnier -- git -C /opt/turnier/app config core.sshCommand "ssh -i /opt/turnier/.ssh/deploy_key -o IdentitiesOnly=yes -o UserKnownHostsFile=/opt/turnier/.ssh/known_hosts"
```

```bash
pct exec $CT -- runuser -u turnier -- env HOME=/opt/turnier bash -c 'cd /opt/turnier/app && npm ci && npm run build'
```

### 5. `.env` anlegen (E-Mail anpassen)

```bash
pct exec $CT -- bash -c 'printf "PORT=3000\nHOST=0.0.0.0\nDATA_DIR=/opt/turnier/daten\nADMIN_EMAILS=deine@mail.de\nPUBLIC_URL=https://turnier.oskarjacobsen.de\nCOOKIE_SECURE=true\nTRUST_PROXY=true\nREGISTRATION_OPEN=true\n" > /opt/turnier/.env && chown turnier:turnier /opt/turnier/.env && chmod 600 /opt/turnier/.env'
```

Ein Session-Secret braucht die App nicht: Sitzungen sind zufällige Tokens, in der Datenbank nur als Hash gespeichert.

### 6. Dienste installieren

```bash
pct exec $CT -- bash -c 'cd /opt/turnier/app/deploy && install -m 644 turnier.service turnier-update.path turnier-update.service turnier-backup.service turnier-backup.timer /etc/systemd/system/ && install -m 755 -o root -g root turnier-update /usr/local/sbin/turnier-update && systemctl daemon-reload'
```

```bash
pct exec $CT -- systemctl enable --now turnier.service turnier-update.path turnier-backup.timer
```

```bash
pct exec $CT -- curl -s http://127.0.0.1:3000/api/health
```

### 7. Cloudflare-Tunnel (LXC 104)

```bash
pct exec 104 -- cp -a /etc/cloudflared/config.yml /etc/cloudflared/config.yml.bak-vor-turnier
```

```bash
pct exec 104 -- nano /etc/cloudflared/config.yml
```

Vor der Zeile `- service: http_status:404` einfügen (IP aus Schritt 1):

```yaml
  - hostname: turnier.oskarjacobsen.de
    service: http://192.168.2.XXX:3000
```

```bash
pct exec 104 -- cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
```

```bash
pct exec 104 -- systemctl restart cloudflared
```

Falls der DNS-Eintrag fehlt:

```bash
pct exec 104 -- cloudflared tunnel route dns homeserver turnier.oskarjacobsen.de
```

Server-Sent Events (Live-Updates) laufen ohne weitere Einstellungen durch den Tunnel: Die App schickt alle 20 s ein Lebenszeichen und setzt `Cache-Control: no-transform`.

---

## Was wo liegt

| Was | Wo |
|---|---|
| Code (Git-Checkout) | `/opt/turnier/app` |
| Datenbank (SQLite, WAL) | `/opt/turnier/daten/turnier.sqlite` |
| Sicherungen (14 Stück) | `/opt/turnier/daten/backups/` |
| Konfiguration + Secrets | `/opt/turnier/.env` (600) |
| Deploy-Key (nur lesen) | `/opt/turnier/.ssh/deploy_key` |
| Dienst | `turnier.service` |
| Update-Knopf | `turnier-update.path` → `turnier-update.service` → `/usr/local/sbin/turnier-update` (root-eigene Kopie) |
| Update-Status/-Log | `/var/lib/turnier-update/` |
| Nachtsicherung | `turnier-backup.timer` (03:15) |
