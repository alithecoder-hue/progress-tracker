# Markbook Link relay (optional, for away-from-home)

Direct LAN + Tailscale work without this. Deploy only if you want
phone↔laptop sync away from home without Tailscale.

## Free deploy options (your account, ~5 minutes)
- **Render**: New → Web Service → this repo, Root Directory `relay`,
  Build Command: *(empty)*, Start Command: `node server.js`. Free tier.
- **Fly.io**: `fly launch` in `relay/` (uses fly.toml), `fly deploy`.
- **Cloudflare Workers**: needs a Workers port of server.js (long-poll
  shape is compatible); Render/Fly are simpler.

Then in Markbook phone Settings → Laptop connection, the relay address
can be set once pairing exists. Pairing code = shared secret; relay only
stores its hash and opaque payloads, messages expire after 7 days.
