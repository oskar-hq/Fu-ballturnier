# Betrieb

Alle Befehle laufen auf dem Proxmox-Host `pve`. `CT` ist die VMID des Turnier-Containers:

```bash
CT=$(pct list | awk '$NF=="turnier"{print $1}'); echo $CT
```

## Update

**Normalfall:** In der App unter *Turniere → System* auf **Update holen** drücken (nur für E-Mails aus `ADMIN_EMAILS`). Die Seite zeigt danach den Status.

Was dabei passiert: Die neue Version wird in einem eigenen Ordner gebaut und **getestet**. Klappt das nicht, bleibt die alte Version einfach laufen. Startet die neue Version nicht, wird automatisch auf die alte zurückgerollt. Vor jedem Wechsel wird die Datenbank gesichert.

Nicht während eines laufenden Turniers aktualisieren.

Von Hand:

```bash
pct exec $CT -- /usr/local/sbin/turnier-update
```

Status und Protokoll des letzten Updates:

```bash
pct exec $CT -- cat /var/lib/turnier-update/status.json
```

```bash
pct exec $CT -- tail -n 50 /var/lib/turnier-update/update.log
```

Das Update-Skript selbst (`/usr/local/sbin/turnier-update`) ist eine root-eigene Kopie. Hat es sich im Repo geändert, einfach den Installer nochmal laufen lassen:

```bash
bash /root/turnier-install.sh
```

## Logs

```bash
pct exec $CT -- journalctl -u turnier -f
```

```bash
pct exec $CT -- systemctl status turnier
```

Neustart:

```bash
pct exec $CT -- systemctl restart turnier
```

## Passwort zurücksetzen

Es gibt keinen Mailversand. Neues Zufallspasswort erzeugen und anzeigen (meldet alle Sitzungen dieses Accounts ab):

```bash
pct exec $CT -- runuser -u turnier -- bash -c 'cd /opt/turnier/app && set -a && . /opt/turnier/.env && npm run -s passwort-setzen -- name@example.org --zufall'
```

## Sicherungen

Jede Nacht um 03:15 (und vor jedem Update) wird die Datenbank mit `VACUUM INTO` gesichert, die letzten 14 bleiben liegen.

Vorhandene Sicherungen:

```bash
pct exec $CT -- ls -lh /opt/turnier/daten/backups/
```

Sofort sichern:

```bash
pct exec $CT -- systemctl start turnier-backup.service
```

### Sicherung zurückspielen

1. Dienst anhalten:

```bash
pct exec $CT -- systemctl stop turnier
```

2. Aktuellen Stand zur Sicherheit wegkopieren:

```bash
pct exec $CT -- bash -c 'cd /opt/turnier/daten && mkdir -p alt && mv turnier.sqlite* alt/'
```

3. Gewünschte Sicherung einspielen (Dateinamen anpassen):

```bash
pct exec $CT -- runuser -u turnier -- cp /opt/turnier/daten/backups/turnier-2027-02-12-03-15-00.sqlite /opt/turnier/daten/turnier.sqlite
```

4. Starten und prüfen:

```bash
pct exec $CT -- systemctl start turnier
```

```bash
pct exec $CT -- curl -s http://127.0.0.1:3000/api/health
```

Sicherungen liegen im selben Container. Für eine Kopie außerhalb (z. B. auf den Rechner):

```bash
pct pull $CT /opt/turnier/daten/backups/$(pct exec $CT -- ls /opt/turnier/daten/backups | tail -1) /root/turnier-sicherung.sqlite
```

## Checkliste Turniertag

**Am Vortag**
- [ ] Turnier ist festgeschrieben, Spielplan stimmt (Teams, Gruppen, Zeiten).
- [ ] Turnierleitung → Teilen → „Unter /live und /beamer zeigen“ einschalten, damit die kurzen Adressen `turnier.oskarjacobsen.de/live` und `/beamer` auf dieses Turnier führen (sonst nehmen sie das zuletzt bearbeitete startklare Turnier).
- [ ] **Aushang drucken:** Turnierleitung → „Aushang drucken“ → Gruppenphase, A3. Einmal zum Aushängen (mit QR-Code zur Live-Ansicht), plus je ein Exemplar pro Halle als Papier-Backup. Nach der Gruppenphase dasselbe mit „Endrunde“.
- [ ] Schiri-Links pro Halle erzeugen (Turnierleitung → Schiri-Links) und an die Handys der Schiris schicken.
- [ ] Helfer eingeladen und eingeloggt (Turnierleitung → Helfer).
- [ ] QR-Code für Zuschauer ausdrucken (Turnierleitung → Teilen).
- [ ] Kein Update mehr einspielen.

**Morgens**
- [ ] Handys geladen, Powerbank dabei.
- [ ] WLAN der Halle getestet; **Plan B: Handy-Hotspot**. Fällt das Netz aus, sammeln die Handys die Eingaben und schicken sie nach („wird gesendet“ oben rechts) – Seite dabei **nicht** neu laden.
- [ ] Beamer: Browser mit `turnier.oskarjacobsen.de/beamer`, Doppelklick für Vollbild, Bildschirmschoner/Energiesparen aus.
- [ ] Einmal mit allen eingeloggt: Turnierleitung und Schiri-Links zeigen „gespeichert“.

**Während des Turniers**
- Anpfiff drücken, Tore mit +/–, am Ende **Abpfiff**. Korrigieren geht immer, jede Änderung steht im Protokoll und lässt sich rückgängig machen.
- Verzögerung? „Ab jetzt verschieben“ schiebt alle folgenden Spiele.
- Unentschieden im K.-o.-Spiel: Neunmeterschießen-Feld erscheint automatisch.
- Erscheint ein Hinweis **Losentscheid**: in der Halle losen, Reihenfolge in der App eintragen – erst dann werden die Halbfinals besetzt.

## Lokal entwickeln

```bash
npm ci
```

```bash
npm test
```

```bash
npm run build && COOKIE_SECURE=false npm run dev
```

```bash
npm run simulation
```

Die Simulation spielt einen ganzen Turniertag über die echte API durch (inkl. Los-Fall und Neunmeterschießen). Gegen einen laufenden Server, um `/live` und `/beamer` dabei zuzusehen:

```bash
npm run simulation -- --url http://localhost:3000 --pause 500
```
