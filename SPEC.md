# Projekt: Browser-Lightcycle-Spiel (Hommage an "Ultimate Tron II", C64, 1989)

Baue ein Online-Multiplayer-Spiel für 2 bis 6 Spieler im Browser. Das Spielprinzip
ist eine Hommage an "Ultimate Tron II" (C64). Code, Grafiken, Texte und Sounds des
Originals werden NICHT übernommen. Eigener Titel (nicht "Tron"): Arbeitstitel "PIXYCLES".

## Stack

- Server: Node.js + TypeScript, WebSockets (`ws`), autoritativer Spielzustand
- Client: Vanilla TypeScript + HTML5 Canvas, kein Framework nötig, Build mit Vite
- Tests: Vitest für die Spiellogik (läuft ohne Netzwerk)
- Deployment: Dockerfile, ein Container reicht

## Spielfeld

- Logisches Raster 320x200 Pixel (Annahme: C64-Auflösung, in der Config änderbar), 1 Zelle = 1 Pixel
- Im Client ganzzahlig skaliert (nearest-neighbor, `image-rendering: pixelated`)
- Umgeben von einem 1 Pixel breiten Rand (Wand)
- Zustand: Zellen-Array (leer / Wand-Spur eines Spielers / Rand)

## Spieler und Steuerung

- Jeder Spieler ist 1 Pixel groß und bewegt sich pro Tick 1 Pixel weiter
- Er zieht eine 1x1-Pixel-Spur hinter sich her
- NUR zwei Steuerbefehle: links abbiegen und rechts abbiegen (relativ, 90 Grad)
- Desktop: eigene Tasten (Standard: Pfeil links / Pfeil rechts, konfigurierbar),
  Mobil: zwei Touch-Flächen links/rechts
- Startpositionen: Spieler stehen auf ihrer Seite (links/rechts im Feld, bei 6
  Spielern je 3 pro Seite, vertikal verteilt) und fahren anfangs horizontal
  zur gegenüberliegenden Seite

## Kollision und Explosion

- Fährt ein Spieler in eine Wand (Rand oder beliebige Spur, auch die eigene), explodiert er
- Explosion: Pixel-Partikel fliegen in alle Richtungen (360 Grad) vom Aufprallpunkt weg
- Die Streuung ist wie im Original ZUFÄLLIG: Richtung (und Reichweite innerhalb
  der konfigurierten Grenzen) jedes Partikels werden bei jeder Explosion neu gewürfelt
- Jede Wand-Zelle, die ein Partikel trifft, wird gelöscht (Spuren UND Rand)
- Dadurch entstehen Löcher im äußeren Rand
- Konfigurierbar in einer Config-Datei: Partikelanzahl, minimale/maximale Reichweite
- Der Server würfelt (autoritativ) und schickt den Clients nur das Ergebnis
  (Partikelpositionen und gelöschte Zellen), damit alle dasselbe sehen
- Für Tests wird der Zufallsgenerator injizierbar gemacht (im Spiel echter Zufall,
  in Tests ein fester Seed)
- Frontale Kollision zweier Spieler im selben Tick: beide sterben, beide zählen
  als gegenseitiger Kill (Meldung z. B. "EGON KILLS WHATEVER")

## Entkommen

- Verlässt ein Spieler das Spielfeld durch ein Loch im Rand, ist die Runde sofort
  beendet und dieser Spieler hat "escaped"

## Rundenende

Die Runde endet sofort, wenn

1. alle bis auf einen Spieler tot sind (der Überlebende gewinnt), oder
2. ein Spieler entkommen ist, oder
3. alle gleichzeitig sterben (Unentschieden)

## Punkte (Scorescreen)

Spalten wie im Original: GAME, KILLS, KILLED, ESCAPE, TOTAL, ein Eintrag pro Spieler.
Nach jeder Runde werden die Werte neu berechnet und angezeigt, mit Meldungen wie
"X KILLS Y" und "Z WINS GAME!". Die genaue Punktformel liegt in `scoring.ts`
und ist leicht änderbar. Vorschlag für den Start:

- GAME: Punkte nach Platzierung (länger überlebt = mehr)
- KILLS: +1 pro Kill, KILLED: +1 pro eigenem Tod, ESCAPE: Bonus für Entkommen
- TOTAL: kumuliert über alle Runden

Weiter mit beliebiger Taste (im Multiplayer: wenn alle bereit sind oder nach Timeout).

## Screens

1. Intro/Lobby: Name eingeben, Raum erstellen oder per Raum-Code beitreten,
   Farbschema einstellen (Hintergrund, Rand, Spielerfarben; im Original per Funktionstasten),
   Start durch den Host, sobald mindestens 2 bereit sind
2. Spiel: nur Spielfeld, keine HUD-Elemente
3. Score: siehe oben

## Optik

- C64-Anmutung: graues Feld, schwarze Linien, kräftige C64-Palette für Spieler
- C64-ähnliche Schrift mit freier Lizenz einbinden (Lizenz prüfen)
- Farbschema wird im Browser gespeichert (localStorage)

## Netzwerk

- Server-Tick fest (Startwert 42 Ticks/s – nach Spieltest von 60 auf 70 % reduziert; Explosionspartikel 0,04 statt 0,15 Zellen/ms –, per Config änderbar)
- Client sendet nur "links"/"rechts" (mit laufender Nummer)
- Der Server wendet Eingaben im nächsten Tick an; Eingabepuffer pro Spieler,
  damit schnelle Doppeltipps nicht verloren gehen
- Optional: feste Eingabeverzögerung von 1 bis 2 Ticks für mehr Fairness (Config)
- Der Server sendet Ereignisse gebündelt (Positionen, Explosionen, gelöschte Zellen,
  Rundenende), der Client rendert daraus
- Reconnect-Möglichkeit bei Verbindungsabbruch (Spieler fährt bis dahin geradeaus)
- Bots für freie Slots (einfache KI: weicht Wänden aus, nutzt Löcher zum Entkommen),
  auch für Tests

## Vorgehen

1. Spiellogik als reine Funktionen/Klassen ohne Netzwerk, mit Tests: Bewegung,
   Abbiegen, Kollision, Explosion, Löcher, Entkommen, Rundenende, Punkte
2. Server mit Räumen und Tick-Loop
3. Client: Canvas-Rendering und Eingabe, danach Lobby, Score-Screen, Farbschema
4. Bots, Reconnect, Mobile-Steuerung
5. Dockerfile und kurze README

Beginne mit Schritt 1 und frage nach, bevor du Annahmen aus dieser Datei änderst.

## Offene Annahmen (später mit Original-Verhalten abgleichen)

- Feldgröße (320x200) und Spielgeschwindigkeit
- Startpositionen bei 6 Spielern
- Punkteformel
