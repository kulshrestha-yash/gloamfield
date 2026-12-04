# GLOAMFIELD

Real-time 3D multiplayer wizard-PvP set in a sunlit afternoon meadow (220 × 220 m), playable by 2–8 friends in desktop and mobile browsers via a shared link.

## Quick Start

```bash
npm install
npm start
```

The server serves both the web client and WebSocket on a single port (default `3000`, override with `PORT=8080 npm start`) and prints the local and LAN URLs in the terminal.

- **Play with friends on the same Wi-Fi/LAN:** Share the printed `http://<YOUR_LAN_IP>:3000` URL or use the **Copy Invite Link** button in the lobby.
- **Solo Testing (`?debug`):** Open `http://localhost:3000/?debug` to drop straight into a solo meadow with stationary and moving dummy targets.
- **Two-Tab Multiplayer Test:** Open `http://localhost:3000` in Tab 1 (Create Room), copy the 4-letter code or invite link into Tab 2 (Join Room), click **Start Match** in Tab 1.

## Controls

- `WASD`: Move
- `Mouse`: Aim (click anywhere in-game to lock cursor)
- `Space`: Jump | `Shift`: Sprint | `C`: Crouch | `X` / `Middle Click`: Swap Shoulder
- `Hold F`: Attune (roots you, rapidly draws gloam from nearby glowing grass)
- `LMB`: Spark Bolt (Free, fast projectile)
- `RMB`: Ember Lob (35 Gloam, arcing fireball + burning grass)
- `E`: Windstep (20 Gloam, 8 m directional dash)
- `Q`: Stone Ward (30 Gloam, destructible 6 s stone cover)
- `R`: Cataclysm (100 Gloam, drains all, 1.5 s global warning ring -> meteor shatter)
- `Tab`: Scoreboard
- **Mobile Touch:** Left virtual stick (outer edge = sprint), right-side touch drag to aim, tap/hold `BOLT` and spell buttons (`EMBER`, `DASH`, `WARD`, `METEOR`), hold `ATTUNE`, `JUMP`, `CROUCH`, `CAM` shoulder swap.

## Exposing Over the Internet (Playing with Remote Friends)

Because everything runs on a single HTTP + WebSocket port, any standard tunnel or Node host works out of the box:

### Option A: Quick Free Tunnel (No Deployment)
1. Start the server: `npm start`
2. Using **Cloudflare Quick Tunnel** (free, no account needed):
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
   Share the printed `https://*.trycloudflare.com` link with your friends (`wss://` upgrades automatically).
3. Or using **ngrok**:
   ```bash
   ngrok http 3000
   ```

### Option B: Free Cloud Host (Render / Railway / Fly.io)
- Deploy this repo as a Node web service with start command `npm start`.
- The server binds to `process.env.PORT` and `0.0.0.0`, and automatically switches `ws://` to `wss://` when served over HTTPS.
