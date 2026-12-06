# Launcher sync contract

This is what the Game Launcher (https://github.com/Clasic-Board-Games/Game-Launcher) needs to provide for
Low Tide, and what the game sends back. `packages/launcher-mock` implements every endpoint below, so you can
use it as a reference and run the game end to end before the real launcher is ready.

## What we decided

| Question | Decision |
| --- | --- |
| Where player data and ranks live | **The launcher owns everything.** The game stores no player records of its own, only live tables and results that haven't been delivered yet. |
| Who calculates ratings | **The launcher**, from the finishing order the game sends. |
| How results reach the launcher | **The game server sends them, signed.** It retries until the launcher confirms, and a match id stops a result from counting twice. |
| Rating system | **OpenSkill** (Plackett-Luce model), shown as `1200 + 40 × (mu − 3σ)`, so new players start at 1200. |
| How ranks are split | **Per game and ladder** (Low Tide: `classic`, `quick`, `marathon`), **plus one family-wide `overall` rank** across all games. |
| Profile settings | Mic, camera and volume settings are **shared across all games**. Low Tide-only settings (avatar, seat color, graphics, layout, video size) are saved in the launcher **under the game's id**. The chosen mic/speaker/camera *device* is remembered per device in the browser. |

## 1. Player tokens (launcher → game)

The launcher opens the game with a short-lived signed token:

```
https://play.example.com/#lt=<JWT>
```

The game reads the token from the URL fragment (fragments never reach server logs), keeps it in `sessionStorage`,
and removes it from the address bar.

**JWT claims**

| Claim | Value |
| --- | --- |
| `sub` | Stable player id. Never reused, never changes. This is the only id the game uses. |
| `name` | Display name (the game trims it to 24 characters). |
| `aud` | `low-tide` (set `LAUNCHER_AUDIENCE` on the game server if different) |
| `iss` | Launcher issuer string (optional check via `LAUNCHER_ISSUER`) |
| `exp` | About 1 hour ahead |

**Signing.** Preferred: RS256 or ES256, with public keys published as JWKS (`LAUNCHER_JWKS_URL`). Also supported: HS256 with a shared secret (`LAUNCHER_JWT_SECRET`).

The game server checks the token whenever a player joins the lobby or a table, or asks for a voice token.

**Refresh.** About 5 minutes before `exp`, the game calls:

```
POST {LAUNCHER_API}/v1/games/low-tide/token
Authorization: Bearer <current token>
→ 200 { "token": "<new JWT>" }
```

If that fails, the game asks the player to reopen it from the launcher.

## 2. Profile, settings and stats (game client → launcher)

The game's browser code calls these with `Authorization: Bearer <player token>`. The launcher must allow CORS from the game's origin.

```
GET  /v1/me                                   → { id, displayName }
GET  /v1/me/settings?game=low-tide   → { shared: {...}, game: {...} }
PUT  /v1/me/settings?game=low-tide   body { shared?: {...}, game?: {...} }  (merge, return the result)
GET  /v1/me/stats?game=low-tide      → { ladders: { classic: {rating, games, wins, losses}, ... },
                                                  overall: {rating, games, wins, losses} | null,
                                                  casual: { wins, losses }, recent: [ ... up to 25 ] }
GET  /v1/leaderboards/low-tide/classic   → [ { playerId, displayName, rating, games, wins, losses } ]
GET  /v1/leaderboards/all/overall                 → same shape, family-wide
```

**Settings keys the game uses**

* `shared` (every game): `micVolume` 0–100, `speakerVolume` 0–100, `noiseSuppression` boolean.
* `game` (Low Tide only): `avatar` (`initials` | `wave` | `anchor` | `star`), `seatColor` (hex), `graphics` (`auto` | `low` | `medium` | `high`), `layout` (`auto` | `phone` | `tablet` | `desktop`), `videoSize` (`s` | `m` | `l`).

The launcher should store any unknown keys as they are, so a game can add settings without a launcher change.

## 3. Match results (game server → launcher)

When a match ends, the game server writes the result to its outbox on disk, then sends:

```
POST {LAUNCHER_API}/v1/matches
Content-Type: application/json
Idempotency-Key: <matchId>
X-Game-Id: low-tide
X-Game-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
```

**Body**

```json
{
  "schema": 1,
  "matchId": "8a6c1d2e-…",
  "game": "low-tide",
  "ranked": true,
  "ladder": "classic",
  "tableName": "Saturday night",
  "rules": { "endPoints": { "on": true, "v": 100 }, "waves": "cols", "...": "full rules object" },
  "startedAt": "2026-12-05T20:01:12.000Z",
  "endedAt": "2026-12-05T20:48:40.000Z",
  "endReason": "Teo reached 100 points",
  "rounds": 6,
  "lowWins": true,
  "seed": 1234567,
  "seats": [
    { "seat": 0, "playerId": "p_ana", "displayName": "Ana", "bot": false, "botLevel": null,
      "place": 1, "finalScore": 64, "waves": 3, "undertows": 0, "roundsWon": 3, "leftEarly": false,
      "stats": { "finalScore": 64, "waves": 3, "undertows": 0, "roundsWon": 3 } },
    { "seat": 1, "playerId": null, "displayName": "Teo", "bot": true, "botLevel": 2,
      "place": 2, "finalScore": 104, "waves": 1, "undertows": 1, "roundsWon": 1, "leftEarly": false,
      "stats": { "finalScore": 104, "waves": 1, "undertows": 1, "roundsWon": 1 } }
  ]
}
```

* `place` 1 is the winner: the **lowest** `finalScore`. Equal totals share a place. Rate by `place`, never by score.
* `stats` repeats the per-seat numbers in the launcher's generic stats object; `games/low-tide/manifest.json` in the launcher picks which ones it shows.
* Ranked tables never have bots, so every seat of a ranked result is a person.
* `ranked` is true only when the table's rules exactly match an approved preset. `ladder` is null for casual tables.
* Bot seats have `playerId: null`.

**What the launcher should do**

1. Check the signature: same secret as `LAUNCHER_RESULT_SECRET` on the game server, and reject a timestamp more than 5 minutes off. Compare in constant time.
2. If `matchId` is already stored, return the stored reply with `200` (or `409`). The game treats both as delivered.
3. Every human seat gets a win (place 1) or a loss on its record. Ranked matches go on that ladder's record; casual matches go on the casual record.
4. Ratings change only when `ranked` is true **and** at least two humans played. Rate the humans only, by `place`, on both `"{game}:{ladder}"` and `overall`. Bots never affect ratings.
5. Treat `leftEarly` players as last place.
6. Reply `201` with the rating changes, which the game shows on the end screen:

```json
{ "matchId": "…", "ratings": [ { "playerId": "p_ana", "ladder": "classic", "before": 1200, "after": 1236, "overallBefore": 1200, "overallAfter": 1231 } ] }
```

**Headers.** These are the generic `X-Game-Id` / `X-Game-Signature` the Game Launcher accepts for any external game.

**Retries.** On a network error, a `5xx`, or a `408`, `425` or `429`, the game retries with back-off (5 s, 10 s, 20 s … up to 1 hour) for up to 7 days. Results are kept on disk across restarts. Any other `4xx` moves the result to `data/failed/` for a person to look at.

## 4. Reports (game server → launcher)

When a player taps **Report**, the game server stores it in `data/reports.jsonl` and also posts it, signed the same way, to:

```
POST {LAUNCHER_API}/v1/reports
X-Game-Id: low-tide
{ at, room, matchId, from, about, reason, recentChat: [ last 20 lines from that player ] }
```

## Game server settings for the launcher

| Env var | Meaning |
| --- | --- |
| `LAUNCHER_API_URL` | Launcher API base, for example `https://launcher.example.com/api` |
| `LAUNCHER_JWKS_URL` or `LAUNCHER_JWT_SECRET` | How to verify player tokens |
| `LAUNCHER_AUDIENCE`, `LAUNCHER_ISSUER` | Expected `aud` / `iss` |
| `LAUNCHER_RESULT_SECRET` | HMAC secret for results and reports |
| `GAME_ID` | Defaults to `low-tide` |

## Who's at the table (friends' invites and avatars)

`packages/client/src/launcher-bridge.ts` (the same file in every game) talks to the launcher page
this game is framed in, over `postMessage`. The waiting room tells the launcher which table you sit at,
shows every seated player with their launcher avatar, lists friends invited to the table (Invited, On the
way, Can't make it) and has an **Invite friends** button that opens the launcher's Friends drawer. A friend
who accepts opens the game with `#join=<table id>` and lands straight at your table. Protocol: "Who's at
the table" in the launcher's docs/LAUNCHER_SYNC.md. No server changes; outside the launcher nothing changes.
