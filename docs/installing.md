# Installing

- [Docker Compose](#docker-compose)
- [CasaOS](#casaos)
- [Without Docker](#without-docker)
- [Updating](#updating)
- [Reaching it from outside your home](#reaching-it-from-outside-your-home)
- [Options](#options)

It is made for ordinary PCs and servers (amd64) and 64-bit ARM machines. The container is limited to 256 MB of memory.

## Docker Compose

```bash
git clone https://github.com/itsmebhavin/TradeLantern.git tradelantern
cd tradelantern
docker compose up -d --build
```

Open `http://<server>:8080` and create your login.

To change the port, data folder or time zone, copy the example settings, edit the copy, and start it again:

```bash
cp .env.example .env
nano .env
docker compose up -d --build
```

Choose the data folder (`TL_DATA`) before you enter anything. If you change it later, stop the app and move the old
folder's contents across first.

## CasaOS

TradeLantern is built on your machine, so you install it from a terminal once. After that it shows on the CasaOS dashboard
like any other app.

1. Connect to your CasaOS machine: `ssh <user>@<server>`. CasaOS also has a terminal in its web page.
2. Download it and create its settings file:

   ```bash
   git clone https://github.com/itsmebhavin/TradeLantern.git ~/tradelantern
   cd ~/tradelantern
   cp .env.example .env
   nano .env
   ```

3. Set these lines, then save (in nano: Ctrl+O, Enter, Ctrl+X):

   ```bash
   TL_PORT=8090
   TL_DATA=/DATA/AppData/tradelantern
   TL_ICON=http://<server>:8090/icon-192.png
   TZ=America/Chicago
   ```

   Port 8080 is often taken on CasaOS, so this uses 8090. Use the same port in `TL_ICON`, with your server's address.
   `/DATA/AppData` is where CasaOS apps keep their data.

4. Start it: `docker compose up -d --build`. The first build takes a few minutes.
5. Open `http://<server>:8090` and create your login.

If Docker says "permission denied", put `sudo` in front of the `docker` commands.

Change settings in `.env`, not in CasaOS's own settings window. The next update uses `.env` and would undo changes made there.

## Without Docker

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/itsmebhavin/TradeLantern.git tradelantern
cd tradelantern
npm ci
npm run build
npm start
```

Open `http://localhost:8080`. Only that computer can reach it. To allow other devices, start it with
`HOST=0.0.0.0 npm start`.

## Updating

1. Make a backup: **Settings → Backups → Back up now**.
2. Read [CHANGELOG.md](../CHANGELOG.md) for anything you need to do.
3. In the app's folder:

   ```bash
   git pull
   docker compose up -d --build
   ```

   Without Docker: `git pull`, `npm ci`, `npm run build`, then start it again.

Your data folder is not touched. The bottom of **Settings** shows the version you are running.

## Reaching it from outside your home

TradeLantern holds private financial data, so don't open its port to the internet. Safer ways:

- **A VPN** such as Tailscale or WireGuard. This is the simplest and safest.
- **A reverse proxy with HTTPS**, such as Caddy, Traefik or Nginx Proxy Manager. The login cookie is marked secure when
  the site is served over HTTPS.

If you already use Authelia, Authentik or oauth2-proxy, `AUTH_PROXY_HEADER` can take the username from them. Set it only
when nobody can reach the app except through that proxy. Otherwise anyone could pretend to be you.

## Options

With Docker Compose, set these in `.env`:

| Option | Default | |
|---|---|---|
| `TL_PORT` | `8080` | Port you open in the browser |
| `TL_DATA` | `./data` | Folder for the database, encryption key and backups |
| `TL_ICON` | | CasaOS dashboard icon |
| `TZ` | `UTC` | Server time zone, used in backup names. Each person's own time zone is in Settings |
| `FINNHUB_API_KEY` | | Optional [Finnhub key](settings.md#market-data). You can set it in the app instead |
| `ALLOW_SIGNUP` | `false` | `true` lets more people sign up. Each person sees only their own portfolio |
| `AUTH_PROXY_HEADER` | | Login header from a trusted proxy, such as `Remote-User` |

These work without Docker. To use one with Docker, add it under `environment` in `docker-compose.yml`:

| Option | Default | |
|---|---|---|
| `PORT` | `8080` | Port to listen on. With Docker, use `TL_PORT` |
| `HOST` | `127.0.0.1` | Address to listen on. Docker uses `0.0.0.0` |
| `DATA_DIR` | `./data` | Data folder. With Docker, use `TL_DATA` |
| `QUOTE_INTERVAL` | `60` | Seconds between price checks. A choice made in Settings wins |
| `SYNC_HOURS` | `4` | Hours between price-history updates |
| `SECURE_COOKIES` | automatic | Forces secure cookies on or off |
