# PIXYCLES

Online-Lightcycle-Spiel für 2 bis 6 Spieler im Browser – eine Hommage an „Ultimate Tron II“
von Oliver Stiller (C64, 1989). Code, Grafik und Texte sind eigenständig; vom Original wurde
nichts übernommen. Kein offizielles Produkt, keine Verbindung zum Autor oder den Rechteinhabern.

Der Startbildschirm zeigt die Version (aus `package.json`) und den Commit, aus dem gebaut wurde.

Jeder Spieler ist ein Pixel, zieht eine Spur und kann nur links oder rechts abbiegen.
Wer in eine Wand fährt, explodiert – und die Explosion reißt Löcher in Spuren und Rand.
Wer durch ein Loch im Rand entkommt, beendet die Runde sofort.

## Spielen

1. Namen eingeben, **CREATE ROOM** – oder Raum-Code eingeben und **JOIN**
   (ein Link mit `?room=CODE` füllt den Code aus; **COPY LINK** in der Lobby).
2. **READY** drücken. Der Host kann freie Plätze mit **+BOT** auffüllen und startet mit **START**,
   sobald mindestens 2 bereit sind.
3. Steuerung:
   - Tastatur: Pfeil links / Pfeil rechts (in der Lobby änderbar)
   - Touch: linke bzw. rechte Bildschirmhälfte antippen
4. Scorescreen: beliebige Taste (oder Tippen) für die nächste Runde. Host: ESC zurück zur Lobby.

Farbschema (Hintergrund, Rand, Spielerfarben) in Intro/Lobby per Klick bzw. F1/F3;
es wird im Browser gespeichert. Bei Verbindungsabbruch verbindet sich der Client automatisch
neu (der Spieler fährt bis dahin geradeaus); auch ein Neuladen des Tabs führt zurück ins Spiel.

## Entwicklung

Voraussetzung: Node.js 22 oder neuer.

```sh
npm install
npm run dev:server   # Spielserver auf :8080 (WebSocket /ws), lädt bei Änderungen neu
npm run dev:client   # Vite auf http://localhost:5173, leitet /ws an den Server weiter
npm test             # Vitest: Spiellogik, Bots, Server, Client-Logik
npm run typecheck
```

Produktions-Build und Start ohne Docker:

```sh
npm run build        # Client nach dist/client, Server nach dist/server
npm run start:server # http://localhost:8080
```

## Docker

```sh
docker build -t pixycles .
docker run -p 8080:8080 pixycles
```

Eigene Einstellungen per Config-Datei:

```sh
docker run -p 8080:8080 -v ./config.json:/app/config.json:ro \
  -e PIXYCLES_CONFIG=/app/config.json pixycles
```

Health-Check: `GET /health`.

## Fly.io

`fly.toml` ist vorbereitet (Region Frankfurt, HTTPS, höchstens 200 gleichzeitige Verbindungen):

```sh
fly launch --no-deploy --copy-config   # App anlegen, diese fly.toml übernehmen
fly deploy --ha=false                  # bauen und starten
```

Wichtig: Es darf nur **eine** Maschine laufen. Die Räume liegen im Arbeitsspeicher, zwei Maschinen
würden die Spieler auf getrennte Server verteilen. Daher `--ha=false`; prüfen mit `fly status`.

## Statistik

Mit `metricsPort` (oder `PIXYCLES_METRICS_PORT`) liefert der Server auf einem eigenen Port
`/metrics` im Prometheus-Format – getrennt vom Spielport, damit die Zahlen nicht öffentlich sind.
Erfasst werden nur Zahlen, keine Namen oder IP-Adressen:

| Messwert | Bedeutung |
| --- | --- |
| `pixycles_players_online` | verbundene menschliche Spieler |
| `pixycles_rooms`, `pixycles_rooms_playing` | vorhandene Räume, davon im Spiel |
| `pixycles_connections` | offene WebSocket-Verbindungen |
| `pixycles_rooms_created_total`, `pixycles_joins_total` | angelegte Räume, Beitritte (ohne Wiedereinstiege) |
| `pixycles_rounds_total{players,humans}` | beendete Runden nach Mitfahrenden und davon Menschen |
| `pixycles_rate_limited_total{kind}` | durch Schutzgrenzen Abgelehntes |

Bei Fly.io ist das in der `fly.toml` eingeschaltet; die Werte erscheinen in der Grafana unter
fly-metrics.net. Die Zähler beginnen nach einem Neustart bei 0 (Prometheus-Funktionen wie
`increase()` berücksichtigen das).

## Konfiguration

Alle Werte mit Standard stehen in [`config.example.json`](config.example.json). Die Datei wird
über die Umgebungsvariable `PIXYCLES_CONFIG` geladen; `PORT` überschreibt den Port,
`PIXYCLES_CLIENT_IP_HEADER` den Wert `clientIpHeader`, `PIXYCLES_METRICS_PORT` den Wert `metricsPort`.

| Bereich | Wichtige Werte |
| --- | --- |
| `game` | Feldgröße (`width`, `height`), `tickRate`, `inputDelayTicks`, Startabstand `startInset` |
| `game.explosion` | `particleCount`, `minRange`, `maxRange`, `particleStopsAtWall` |
| `server` | Countdown, Score-Timeout, Raumgröße, `reconnectGraceMs` |
| `server` (Statistik) | `metricsPort` (`null` = aus) |
| `server` (Schutz) | `maxConnectionsPerIp`, `messagesPerSecond`/`messageBurst`, `roomCreatesPerMinute`, `clientIpHeader` |

Gegen Missbrauch begrenzt der Server Verbindungen pro IP, Nachrichten pro Verbindung (wer zu viel
schickt, wird getrennt) und neue Räume pro IP. Hinter einem Proxy steht die echte IP in einem Header;
`clientIpHeader` (oder `PIXYCLES_CLIENT_IP_HEADER`) nur setzen, wenn der Proxy ihn garantiert setzt –
sonst könnten Clients eine IP vortäuschen. Die `fly.toml` setzt ihn auf `fly-client-ip`.

Die Punkteformel steht in [`src/game/scoring.ts`](src/game/scoring.ts) (`DEFAULT_SCORING`).

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/game` | Reine Spiellogik ohne Netzwerk: Feld, Bewegung, Kollision, Explosion, Punkte, Bots |
| `src/shared` | Nachrichtenprotokoll zwischen Client und Server |
| `src/server` | Räume, Tick-Schleife, WebSocket-Server, Auslieferung des Clients |
| `src/client` | Canvas-Rendering, Eingabe, Lobby, Scorescreen |
| `test` | Vitest-Tests (Zufall per festem Seed, damit Explosionen reproduzierbar sind) |

Der Server ist maßgeblich: Er würfelt die Explosionen und schickt den Clients nur das Ergebnis.

## Offene Annahmen

Noch mit dem Original-Verhalten abzugleichen: Feldgröße (320×200) und Geschwindigkeit,
Startpositionen bei 6 Spielern, Punkteformel.

## Autor

Erstellt von LordBen.

## Lizenzen

Schrift: eigene 8×8-Pixelschrift „Pixycles“, gehört zum Projekt. Die Zeichen sind als Raster in
[`src/client/font/glyphs.ts`](src/client/font/glyphs.ts) definiert; `npm run font` erzeugt daraus
`src/client/font/pixycles.otf` (mit [opentype.js](https://github.com/opentypejs/opentype.js), MIT,
nur zur Build-Zeit). Nach Änderungen an den Rastern `npm run font` ausführen und die Datei mit
einchecken; ein Test prüft, dass sie aktuell ist.
