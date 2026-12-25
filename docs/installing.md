# Installing

- [Docker Compose](#docker-compose)
- [CasaOS](#casaos)
- [Without Docker](#without-docker)
- [Updating](#updating)
- [Reaching it from outside your home](#reaching-it-from-outside-your-home)
- [Installing it as an app](#installing-it-as-an-app)
- [Options](#options)

It is made for ordinary PCs and servers (amd64) and 64-bit ARM machines. The container is limited to 256 MB of memory.

## Docker Compose

```bash
mkdir tradelantern && cd tradelantern
curl -fsSLO https://raw.githubusercontent.com/itsmebhavin/TradeLantern/main/docker-compose.yml
docker compose up -d
```

Open `http://<server>:8080` and create your login.

This downloads the ready-made image from [Docker Hub](https://hub.docker.com/r/itsmebhavin/tradelantern). The same image is on
GitHub as `ghcr.io/itsmebhavin/tradelantern`. To stay on one version, change `latest` in `docker-compose.yml` to a version number,
such as `1.0.0`.

To change the port, data folder or time zone, download the example settings, edit them, and start it again:

```bash
curl -fsSL https://raw.githubusercontent.com/itsmebhavin/TradeLantern/main/.env.example -o .env
nano .env
docker compose up -d
```

Choose the data folder (`TL_DATA`) before you enter anything. If you change it later, stop the app and move the old
folder's contents across first.

## CasaOS

You can install it from the CasaOS screen or from a terminal. Either way, it shows on the dashboard like any other app. Choose one, and
don't run both: two copies must never share a data folder.

### From the CasaOS screen

1. Press **+**, then **Install a customized app**, then **Import**.
2. Paste this, with your own [time zone](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones):

   ```yaml
   name: tradelantern
   services:
     tradelantern:
       image: itsmebhavin/tradelantern:latest
       container_name: tradelantern
       restart: unless-stopped
       ports:
         - "8090:8080"
       volumes:
         - /DATA/AppData/tradelantern:/data
       environment:
         TZ: America/Chicago
       mem_limit: 256m
   x-casaos:
     architectures: [amd64, arm64]
     main: tradelantern
     port_map: "8090"
     title:
       en_us: TradeLantern
     icon: https://itsmebhavin.github.io/TradeLantern/apple-touch-icon.png
     category: Finance
   ```

3. Install it, open `http://<server>:8090` and create your login.

Port 8080 is often taken on CasaOS, so this uses 8090. `/DATA/AppData` is where CasaOS apps keep their data.

Installed this way, there is no app folder. Stop and start the app from the dashboard, and where these guides say
`docker compose exec tradelantern`, use `docker exec -it tradelantern` instead.

### From a terminal

1. Connect to your CasaOS machine: `ssh <user>@<server>`. CasaOS also has a terminal in its web page.
2. Download the two files it needs:

   ```bash
   mkdir ~/tradelantern && cd ~/tradelantern
   curl -fsSLO https://raw.githubusercontent.com/itsmebhavin/TradeLantern/main/docker-compose.yml
   curl -fsSL https://raw.githubusercontent.com/itsmebhavin/TradeLantern/main/.env.example -o .env
   nano .env
   ```

3. Set these lines, then save (in nano: Ctrl+O, Enter, Ctrl+X):

   ```bash
   TL_PORT=8090
   TL_DATA=/DATA/AppData/tradelantern
   TL_ICON=http://<server>:8090/icon-192.png
   TZ=America/Chicago
   ```

   Use the same port in `TL_ICON`, with your server's address.

4. Start it: `docker compose up -d`.
5. Open `http://<server>:8090` and create your login.

If Docker says "permission denied", put `sudo` in front of the `docker` commands.

With this method, change settings in `.env`, not in CasaOS's own settings window. The next update uses `.env` and would undo changes made there.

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
   docker compose pull
   docker compose up -d
   ```

   Without Docker: `git pull`, `npm ci`, `npm run build`, then start it again.

Your data folder is not touched. The bottom of **Settings** shows the version you are running.

If you cloned the project to install it, run `git pull` once before step 3, to switch from building the image to downloading it.

## Reaching it from outside your home

TradeLantern holds private financial data, so don't open its port to the internet. Safer ways:

- **A VPN** such as Tailscale or WireGuard. This is the simplest and safest.
- **A reverse proxy with HTTPS**, such as Caddy, Traefik or Nginx Proxy Manager. The login cookie is marked secure when
  the site is served over HTTPS.

If you already use Authelia, Authentik or oauth2-proxy, `AUTH_PROXY_HEADER` can take the username from them. Set it only
when nobody can reach the app except through that proxy. Otherwise anyone could pretend to be you.

## Installing it as an app

TradeLantern can run in its own window, with an icon in your dock, taskbar or home screen. Open **Settings** and press
**Install TradeLantern** under **Install as an app**. Where there is no button, Settings says which menu to use instead.

Browsers only install apps from **https** addresses, or from `localhost` on the same computer. Plain addresses such as
`http://192.168.1.20:8090` don't qualify, so first make TradeLantern reachable over HTTPS:

- **Tailscale.** Install Tailscale on the server and on your devices, then run `tailscale serve --bg 8090` on the server.
  TradeLantern is then at `https://<server name>.<your tailnet>.ts.net` from any of your devices, at home or away, with a
  real certificate.
- **A reverse proxy with HTTPS**, such as Caddy, Traefik or Nginx Proxy Manager, with a certificate your devices trust.

The installed app is the same TradeLantern, so it needs your server, and it updates when you update the server. It keeps
no portfolio data on the device. When the server can't be reached, it shows a page that says so.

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
