# Project: browser pixel trail game (homage to "Ultimate Tron II", C64, 1989)

Build an online multiplayer game for 2 to 6 players in the browser. The game principle
is a homage to "Ultimate Tron II" (C64). Code, graphics, texts and sounds of the
original are NOT taken over. Own title (not "Tron"): working title "PIXYCLES".

## Stack

- Server: Node.js + TypeScript, WebSockets (`ws`), authoritative game state
- Client: vanilla TypeScript + HTML5 canvas, no framework needed, built with Vite
- Tests: Vitest for the game logic (runs without networking)
- Deployment: Dockerfile, a single container is enough

## Playing field

- Logical grid of 320x200 pixels (assumption: C64 resolution, configurable), 1 cell = 1 pixel
- Scaled by an integer factor in the client (nearest-neighbor, `image-rendering: pixelated`)
- Surrounded by a 1 pixel wide border (wall)
- State: cell array (empty / wall trail of a player / border)

## Players and controls

- Every player is 1 pixel in size and moves 1 pixel per tick
- It draws a 1x1 pixel trail behind it
- ONLY two commands: turn left and turn right (relative, 90 degrees)
- Desktop: own keys (default: arrow left / arrow right, configurable),
  mobile: two touch areas left/right
- Start positions: players stand on their side (left/right of the field, with 6
  players 3 per side, spread vertically) and initially drive horizontally
  towards the opposite side

## Collision and explosion

- If a player drives into a wall (border or any trail, including its own), it explodes
- Explosion: pixel particles fly away from the point of impact in all directions (360 degrees)
- As in the original, the spread is RANDOM: direction (and range within the
  configured limits) of every particle are rolled anew for every explosion
- Every wall cell a particle hits is deleted (trails AND border)
- This creates holes in the outer border
- Configurable in a config file: number of particles, minimum/maximum range
- The server rolls the dice (authoritative) and sends the clients only the result
  (particle positions and deleted cells), so everybody sees the same
- For tests the random number generator is injectable (real randomness in the game,
  a fixed seed in tests)
- Head-on collision of two players in the same tick: both die, both count
  as a mutual kill (message e.g. "EGON KILLS WHATEVER")

## Escaping

- If a player leaves the playing field through a hole in the border, the round ends
  immediately and this player has "escaped"

## End of round

The round ends immediately when

1. all players but one are dead (the survivor wins), or
2. a player has escaped, or
3. everybody dies at the same time (draw)

## Points (score screen)

Columns as in the original: GAME, KILLS, KILLED, ESCAPE, TOTAL, one entry per player.
After every round the values are recalculated and shown, with messages like
"X KILLS Y" and "Z WINS GAME!". The exact scoring formula lives in `scoring.ts`
and is easy to change. Suggestion for the start:

- GAME: points by placement (survived longer = more)
- KILLS: +1 per kill, KILLED: +1 per own death, ESCAPE: bonus for escaping
- TOTAL: accumulated over all rounds

Continue with any key (in multiplayer: when everybody is ready or after a timeout).

## Screens

1. Intro/lobby: enter a name, create a room or join by room code,
   set the color scheme (background, border, player colors; in the original via function keys),
   started by the host as soon as at least 2 are ready
2. Game: only the playing field, no HUD elements
3. Score: see above

## Look

- C64 feel: grey field, black lines, strong C64 palette for the players
- Include a C64-like font with a free license (check the license)
- The color scheme is stored in the browser (localStorage)

## Networking

- Fixed server tick (start value 42 ticks/s – reduced from 60 to 70 % after play testing; explosion particles 0.04 instead of 0.15 cells/ms –, configurable). The host picks a speed per room in the lobby: SLOW (70 %), NORMAL (100 %) or FAST (120 % of the configured tick rate); the explosion particles keep their speed
- The client only sends "left"/"right" (with a sequence number)
- The server applies inputs in the next tick; input buffer per player,
  so fast double taps are not lost
- Optional: fixed input delay of 1 to 2 ticks for more fairness (config)
- The server sends events in batches (positions, explosions, deleted cells,
  end of round), the client renders from them
- Reconnect after a dropped connection (the player keeps driving straight until then)
- Bots for free slots (simple AI: avoids walls, uses holes to escape),
  also for tests

## Approach

1. Game logic as pure functions/classes without networking, with tests: movement,
   turning, collision, explosion, holes, escaping, end of round, points
2. Server with rooms and tick loop
3. Client: canvas rendering and input, then lobby, score screen, color scheme
4. Bots, reconnect, mobile controls
5. Dockerfile and a short README

Start with step 1 and ask before changing assumptions from this file.

## Open assumptions (to be compared with the original's behavior later)

- Field size (320x200) and game speed
- Start positions with 6 players
- Scoring formula
