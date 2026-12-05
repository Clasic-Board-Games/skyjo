# Low Tide

A 3D online draw-and-swap card game for family play, built for the family Game Launcher. Every player has a pool of
12 cards (3 rows of 4), mostly face down. On your turn you draw from the deck or take the top card of the shore,
then swap it into your pool, or toss it and flip a hidden card. Three matching face-up cards in a column wash away
(a **Wave**). When someone has every card face up, everyone else gets one last turn, and if they didn't have the
lowest score their round points are doubled (the **undertow**). Lowest total when someone passes the point limit wins.

Everything here is original: the name, the logo, the card art and the rules text. The game uses common
draw-and-swap card mechanics; it is not a copy of any published game. The codebase follows Skyline Syndicate
(the Acquire repo) and shares its look, its launcher connection and its lobby, voice and moderation features.

| Package | What it is |
| --- | --- |
| `packages/rules` | The game rules as one pure TypeScript module: the 150-card deck, dealing, opening flips, draw/take/swap/toss/flip, Waves, the final lap, undertow, every end condition, ranked-preset matching, four bot levels, and what each player may see. The server runs it for real. The client only uses its types. |
| `packages/server` | The game server (Node.js + [Colyseus](https://colyseus.io) 0.16): lobby with live table list and chat, tables with host controls, bots (casual only), reconnects, spectators, host kick, reports. No turn timers. Sends signed match results to the launcher and hands out LiveKit voice tokens. |
| `packages/client` | The 3D client (Vite + three.js): lobby with a Ranked games section, create-table screen with Ranked/Casual and presets, the 3D table (click or drag cards; drop on the shore to toss), profile with mic/speaker/camera settings, and rankings. Works on phones upright or sideways (tap the 3D cards or the big pool overlay, slide-in panel, video bubbles) and installs as a web app. |
| `packages/launcher-mock` | A stand-in for the Game Launcher for local development: sign-in, settings, stats, leaderboards and OpenSkill ratings. See `docs/launcher-sync.md`. |

## How the pieces fit

```
 Game Launcher ──(signed player token in the URL: #lt=JWT)──► Browser (packages/client)
      ▲   ▲                                                     │   │
      │   └──── settings, stats, leaderboards (player token) ───┘   │ WebSocket: lobby, tables, moves, chat
      │                                                             ▼
      └──── signed match results + reports (HMAC, retried) ─── Game server (packages/server)
                                                                    │ LiveKit tokens (seated players only)
                                                                    ▼
                                                        Self-hosted LiveKit (voice + video)
```

* The **launcher owns all player data and ranks**. The game keeps no player database. It holds only live tables and an outbox of results waiting to be sent.
* The **server owns the game**. Face-down cards and the deck order never leave it. Every move is checked by `packages/rules`.
* **Ranked** tables play a built-in preset exactly (Classic to 100, Quick to 50, Marathon to 200) and only people sit at them: no bots, at least 2 people to start. Anything else is casual.
* **Nothing starts on its own.** Creating a table opens a waiting room, and a game (or a rematch) starts only when the host presses Start.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

This starts the dev launcher on :4000, the game server on :2567 and the client on http://localhost:5173.
Open the client, type a name to sign in through the dev launcher, and play. Open a second browser (or a private
window) with another name to play against yourself, or set up a casual table and let bots fill the empty seats.

The game server reads local dev defaults from `packages/server/dev.env` (they match the dev launcher). To change them, copy `packages/server/.env.example` to `packages/server/.env`. The defaults are:

```
LAUNCHER_API_URL=http://localhost:4000
LAUNCHER_JWT_SECRET=dev-launcher-secret
LAUNCHER_ISSUER=lowtide-dev-launcher
LAUNCHER_RESULT_SECRET=dev-result-secret
```

Voice and video need a LiveKit server. Without one, the game runs fine and shows "Voice is not configured".

### Tests

```bash
npm run build   # rules first, then everything else
npm test        # rules engine (full bot games, Waves, undertow, hidden cards) and server integration tests
```

## Deploying

### Same server as the Game Launcher (the plan for games.hardynetworks.net)

One container runs the game server **and** serves the built client:

```bash
docker build -f deploy/Dockerfile --build-arg VITE_BASE=/play/low-tide/ -t low-tide .
```

* The launcher's Caddy sends `/play/low-tide/*` to this container on port 2567 with the prefix stripped (`handle_path`), WebSockets included.
* In a build the client finds everything on its own origin: the game server at `wss://<site>/play/low-tide` and the launcher API at `https://<site>/api`. No client env vars are needed. Dev sign-in is off in the image.
* Container env: `LAUNCHER_API_URL`, `LAUNCHER_JWKS_URL`, `LAUNCHER_ISSUER`, `LAUNCHER_AUDIENCE`, `LAUNCHER_RESULT_SECRET`, `CLIENT_ORIGINS`, `DATA_DIR=/data` (mount a volume), and the three `LIVEKIT_*` values. Inside the compose network the launcher URLs can be internal, for example `http://launcher:3000/api`.
* Run **one** game container: tables live in memory.

**Voice and video on the shared games server.** The launcher's own `docker-compose.yml` runs LiveKit (its `voice/compose.yml`, host networking, keys from `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` in the launcher's `.env`). Caddy serves LiveKit at `VOICE_ADDRESS`, which defaults to `voice.hardynetworks.net`, and the game container gets `LIVEKIT_URL=wss://voice.hardynetworks.net` and the same key pair automatically. Nothing extra is needed on the game side. (`deploy/docker-compose.livekit.yml` and `deploy/livekit.yaml` are only for running the game on its own server.)

### Separate hosting (alternative)

1. **Game server.** Use `deploy/Dockerfile` with `deploy/fly.toml` (Fly.io), or any Docker host with a small persistent disk at `/data`.
2. **Client.** Either let the server serve it (as above), or build it with `VITE_SERVER_URL=wss://your-server`, `VITE_LAUNCHER_API=https://your-launcher/api` and `VITE_DEV_LOGIN=0`, then host `packages/client/dist` on any static host.
3. **LiveKit.** Run `deploy/docker-compose.livekit.yml` with `deploy/livekit.yaml` on host networking behind TLS on its own subdomain (LiveKit doesn't work behind a path prefix). Open UDP 50000–60000 and TCP 7881, then set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` on the game server.
4. **Launcher.** Implement `docs/launcher-sync.md`, share the result secret, and open the game at `https://<game-url>/#lt=<player token>`.

## Game decisions this build follows

* 2 to 8 players. Up to 4 sit front, left, far and right like Skyline Syndicate; more sit round an oval.
* Ranked: Classic, Quick and Marathon ladders, people only, rules locked. Ratings are OpenSkill, kept by the launcher, with tiers Minnow, Diver (1300), Navigator (1450) and Captain (1600), plus a family-wide overall rank.
* Casual: any rules (point limit, round limit, time limit, Waves in columns or also rows or off, undertow on or off, 0/2/3 opening flips) and bots at Easy, Normal, Hard, Expert or mixed levels. Saved presets live on the launcher account.
* No turn timers. If a person leaves mid-game: in casual an Easy bot finishes for them; in ranked their turns are auto-played with the simplest move (draw and toss) and they are rated last.
* Voice in the lobby (push-to-talk) and at the table (open mic, push-to-talk optional). Cameras start off. Video floats beside each seat. Spectators get the table and chat only.
* Moderation: mute, block, report, and host kick.
