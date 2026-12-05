# PIXYCLES

Online pixel trail game for 2 to 6 players in the browser – a homage to "Ultimate Tron II"
by Oliver Stiller (C64, 1989). Code, graphics and texts are original; nothing was taken from the
original game. Not an official product, no affiliation with the author or the rights holders.

The start screen shows the version (from `package.json`) and the commit it was built from;
"CREATED BY LORDBEN" links to this repository, the version to the commit that is running.

Privacy policy (German and English): [`src/client/privacy.html`](src/client/privacy.html), served at `/privacy.html`.

Every player is a pixel, draws a trail and can only turn left or right.
Whoever drives into a wall explodes – and the explosion blasts holes into trails and border.
Whoever escapes through a hole in the border ends the round immediately.

## Playing

1. Enter a name, then
   - **with friends:** **CREATE** a private room with the suggested room code (or type your own:
     4 letters, no I or O), or type a friend's code and **JOIN** (a link with `?room=CODE` fills
     in the code; **COPY LINK** in the lobby);
   - **with anyone:** **PLAY NOW** joins an open public room or opens one. Public rooms have no
     host: the game starts by itself 10 seconds after at least 2 players are ready and goes back
     to the lobby after 5 rounds; no bots, normal speed.
2. Press **READY**. In a private room The host can fill free slots with **+BOT**, choose the **SPEED** (SLOW / NORMAL / FAST) and starts with **START**
   as soon as at least 2 players are ready.
   Between rounds (lobby and score screen) everybody can chat in the panel next to the screen
   (**ENTER** to type; click a name to mute that player).
3. Controls:
   - Keyboard: arrow left / arrow right (can be changed under **+ SETTINGS**)
   - Touch: tap the left or right half of the screen
4. Score screen: any key (or tap) for the next round. Host: ESC back to the lobby.

Color scheme (background, border, player colors) under **+ SETTINGS** on the start screen and in
the lobby, by click, or with F1/F3 even when collapsed; it is stored in the browser. If the connection drops, the client
reconnects automatically (the player keeps driving straight until then); reloading the tab also
leads back into the game.

## Development

Requirement: Node.js 22 or newer.

```sh
npm install
npm run dev:server   # game server on :8080 (WebSocket /ws), reloads on changes
npm run dev:client   # Vite on http://localhost:5173, forwards /ws to the server
npm test             # Vitest: game logic, bots, server, client logic
npm run typecheck
```

Production build and start without Docker:

```sh
npm run build        # client to dist/client, server to dist/server
npm run start:server # http://localhost:8080
```

## Docker

```sh
docker build -t pixycles .
docker run -p 8080:8080 pixycles
```

Custom settings via a config file:

```sh
docker run -p 8080:8080 -v ./config.json:/app/config.json:ro \
  -e PIXYCLES_CONFIG=/app/config.json pixycles
```

Health check: `GET /health`.

## Fly.io

`fly.toml` is prepared (region Frankfurt, HTTPS, at most 200 concurrent connections):

```sh
fly launch --no-deploy --copy-config   # create the app, use this fly.toml
fly deploy --ha=false                  # build and start
```

Important: only **one** machine may run. Rooms live in memory; two machines would split the
players across separate servers. Hence `--ha=false`; check with `fly status`.

### Automatic deployment

The GitHub Action [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs typecheck,
tests and build on every push and pull request. Pushes to `main` are then deployed to Fly.io
(token in the repository secret `FLY_API_TOKEN`). Every deployment restarts the server; running
games are lost.

## Metrics

With `metricsPort` (or `PIXYCLES_METRICS_PORT`) the server serves `/metrics` in Prometheus format
on a separate port – apart from the game port, so the numbers are not public.
Only numbers are recorded, no names or IP addresses:

| Metric | Meaning |
| --- | --- |
| `pixycles_players_online` | connected human players |
| `pixycles_rooms`, `pixycles_rooms_playing` | existing rooms, of which in a game |
| `pixycles_connections` | open WebSocket connections |
| `pixycles_rooms_created_total`, `pixycles_joins_total` | rooms created, joins (without rejoins) |
| `pixycles_rounds_total{players,humans}` | finished rounds by participants and how many of them are human |
| `pixycles_rate_limited_total{kind}` | what was rejected by the protection limits |

On Fly.io this is enabled in `fly.toml`; the values appear in Grafana at fly-metrics.net.
Counters start at 0 after a restart (Prometheus functions like `increase()` account for that).

## Configuration

All values with their defaults are in [`config.example.json`](config.example.json). The file is
loaded via the environment variable `PIXYCLES_CONFIG`; `PORT` overrides the port,
`PIXYCLES_CLIENT_IP_HEADER` the value `clientIpHeader`, `PIXYCLES_METRICS_PORT` the value `metricsPort`.

| Section | Important values |
| --- | --- |
| `game` | field size (`width`, `height`), `tickRate`, `inputDelayTicks`, start distance `startInset` |
| `game.explosion` | `particleCount`, `minRange`, `maxRange`, `particleStopsAtWall` |
| `server` | countdown, score timeout, room size, `reconnectGraceMs` |
| `server` (metrics) | `metricsPort` (`null` = off) |
| `server` (protection) | `maxConnectionsPerIp`, `messagesPerSecond`/`messageBurst`, `roomCreatesPerMinute`, `clientIpHeader` |

Against abuse, the server limits connections per IP, messages per connection (whoever sends too
much is disconnected) and new rooms per IP. Behind a proxy the real IP is in a header; only set
`clientIpHeader` (or `PIXYCLES_CLIENT_IP_HEADER`) if the proxy is guaranteed to set it –
otherwise clients could fake an IP. `fly.toml` sets it to `fly-client-ip`.

The scoring formula is in [`src/game/scoring.ts`](src/game/scoring.ts) (`DEFAULT_SCORING`).

## Structure

| Folder | Content |
| --- | --- |
| `src/game` | Pure game logic without networking: field, movement, collision, explosion, scoring, bots |
| `src/shared` | Message protocol between client and server |
| `src/server` | Rooms, tick loop, WebSocket server, serving the client |
| `src/client` | Canvas rendering, input, lobby, score screen |
| `scripts` | Font generator (`npm run font`) |
| `test` | Vitest tests (randomness with a fixed seed so explosions are reproducible) |

The server is authoritative: it rolls the explosions and sends the clients only the result.

## Open assumptions

Still to be compared with the original's behavior: field size (320×200) and speed,
start positions with 6 players, scoring formula.

## Author

Created by LordBen.

## Licenses

Code: [MIT](LICENSE), © 2026 LordBen.

Font: custom 8×8 pixel font "Pixycles", part of this project. The glyphs are defined as bitmaps in
[`src/client/font/glyphs.ts`](src/client/font/glyphs.ts); `npm run font` generates
`src/client/font/pixycles.otf` from them (using [opentype.js](https://github.com/opentypejs/opentype.js), MIT,
build time only). After changing the bitmaps, run `npm run font` and commit the file as well;
a test checks that it is up to date.
