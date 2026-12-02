# Deploying the EcoTrack backend (Render + Neon)

This repository is the backend. Its root contains `package.json`, so on Render
the **Root Directory stays empty**.

## 0. Before you push

1. Copy these files over your local copy: everything in this folder **except** `node_modules` and `.env`.
2. Delete leftovers from older versions if present: `_api-e2e.js`, `_client-e2e.js`, `_preload.js`, `_broker.js`, `prisma/schema.backup.prisma`, and a `reset-admin-password.js` in the repo root (the current one lives in `scripts/`).
3. Run `git status` and read the list. You must NOT see `.env`, `node_modules`, or any file starting with `_`.

## 1. Database (Neon)

1. Create a project at neon.com. Open **Connect** and turn **Connection pooling OFF** (the host must not contain `-pooler`).
2. Copy the string and add `&connect_timeout=15&connection_limit=5` to the end.
   It looks like `postgresql://…@ep-….neon.tech/neondb?sslmode=require&connect_timeout=15&connection_limit=5`.
3. From your own computer, apply the tables and create your admin:

```powershell
npm install
$env:DATABASE_URL="<the string, in quotes, on YOUR computer only>"
npx prisma migrate deploy
$env:ADMIN_NAME="Your Name"; $env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_PASSWORD="12+ character password"
npm run create-admin
Remove-Item Env:ADMIN_PASSWORD
```

## 2. Render

New, then Web Service, then pick this repository.

| Setting           | Value                                |
| ----------------- | ------------------------------------ |
| Root Directory    | (leave empty)                        |
| Build Command     | `npm install && npm run build:cloud` |
| Start Command     | `npm run start:cloud`                |
| Health Check Path | `/api/health`                        |

`build:cloud` checks your environment first and stops with a plain-English
message if something is wrong, then generates the Prisma client and applies the
database migrations.

### Environment variables (paste values WITHOUT quote marks)

| Name                   | Value                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | The Neon string from step 1 (not a localhost address)                                              |
| `JWT_SECRET`           | 48 random bytes in hex: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `SOCKET_GATEWAY_TOKEN` | A second, different value generated the same way                                                   |
| `CLIENT_ORIGIN`        | `http://localhost:3000` for now; replace with your Vercel address later                            |
| `TRUST_PROXY`          | `1`                                                                                                |
| `NODE_ENV`             | `production`                                                                                       |
| `MQTT_BROKER`          | First deploy: `mqtt://test.mosquitto.org:1883`. Later: your private broker                         |
| `MQTT_TOPIC`           | `ecotrack/demo/+/alaka/telemetry`                                                                  |
| `AUTO_REGISTER_BINS`   | `false`                                                                                            |

**Do NOT copy these from your laptop's `.env`:** `PORT`, `API_PORT`, `SOCKET_API_URL`. The host and `server.js` handle them.

## 3. What a good start looks like (Render, Logs)

```
Environment looks good.
EcoTrack API running at http://localhost:…
Authenticated IoT gateway connected: …
Connected to MQTT broker!
Subscribed to: ecotrack/demo/+/alaka/telemetry
```

Then open `https://<your-service>.onrender.com/api/health`. You should see `"database":"Connected"`.

## 4. After the website is on Vercel

Change `CLIENT_ORIGIN` to the exact Vercel address (`https://….vercel.app`, no trailing slash, https). Render redeploys by itself.

## 5. Free-plan note

A free Render service sleeps after about 15 minutes without requests, and
sensor readings are lost while it sleeps. Ping `/api/health` every 5 minutes
with a free monitor (UptimeRobot or cron-job.org), or pay for an always-on instance.
