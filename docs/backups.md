# Backups and passwords

Everything private is in one folder: `TL_DATA` with Docker (`./data` unless you changed it). Only the app's own user can open it.

| In the folder | |
|---|---|
| `tradelantern.db` | Accounts, activities, prices, settings and logins |
| `secret.key` | Unlocks the API key you saved in Settings |
| `backups/` | Automatic backups |

## Automatic backups

The app backs itself up every week and keeps the newest 3. The admin can change both, or back up at once, under
**Settings → Backups**.

![Backup settings](images/backups.webp)

Backups are on the same disk as the app, so they don't help if that disk fails. Every so often, press **Download the newest** and keep
the file somewhere private. A backup is not encrypted: anyone who has it can read your portfolio.

## Restore a backup

These steps replace what is in the app now with what was in the backup.

1. In the app's folder, stop the app: `docker compose stop`
2. In the data folder, delete `tradelantern.db-wal` and `tradelantern.db-shm` if they are there. They belong to the database you are
   replacing.
3. Copy the backup over `tradelantern.db`.
4. Start the app: `docker compose start`

You may need `sudo` for steps 2 and 3. Example, for a data folder on CasaOS:

```bash
cd ~/tradelantern
docker compose stop
sudo rm -f /DATA/AppData/tradelantern/tradelantern.db-wal /DATA/AppData/tradelantern/tradelantern.db-shm
sudo cp /DATA/AppData/tradelantern/backups/<backup file> /DATA/AppData/tradelantern/tradelantern.db
docker compose start
```

## Move to a new machine

1. Stop the app on the old machine.
2. [Install TradeLantern](installing.md) on the new one, but don't start it yet.
3. Copy the whole data folder across, `secret.key` included.
4. Start it and log in as before.

If you only have a backup file, put it in the data folder as `tradelantern.db`. Without `secret.key`, you will need to paste your Finnhub
key again. Everything else works.

## Forgot your password?

Run this in the app's folder on the server. It asks for a new password and changes nothing else:

```bash
docker compose exec tradelantern node dist/reset-password.js <username>
```

Leave the username out to see who has an account. Without Docker: `npm run reset-password -- <username>`.
