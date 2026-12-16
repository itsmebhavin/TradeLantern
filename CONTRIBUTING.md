# Contributing

Bug reports, broker import formats and fixes are welcome.

## Before you share anything

Your portfolio is private. **Never attach your database, `secret.key`, a backup, an export or a real
broker report** to an issue or pull request. Make up a few rows with the same layout instead, and
check screenshots for balances and account names (**Hide amounts** in the menu helps).

## Set up

```bash
npm install
npm run mock                                     # terminal 1: offline Yahoo + Finnhub stand-in on :4010
MOCK_API=http://localhost:4010 npm run dev       # terminal 2: API on :8080, UI on :5173
npm test
npm run typecheck
```

The mock answers with the real response shapes and includes the awkward cases: NVDA's 10-for-1
and VGT's 8-for-1 splits, a London ETF quoted in pence, a euro stock, crypto trading on weekends.

To try your changes in a container, build the image under the name `docker-compose.yml` uses, then start it:
`docker build -t itsmebhavin/tradelantern:latest . && docker compose up -d`.

```
shared/engine/     the calculation engine: lots, splits, FX, cash, daily series, TWR, XIRR, periods (pure functions)
shared/            settings, market data types, country/region tables
server/            Hono API: auth, SQLite, import/export, portfolio views, data health, backups
server/market/     Yahoo, Finnhub and CNBC clients behind one cached front door
server/live.ts     live quotes: one shared poller plus Finnhub's trade stream, sent to browsers as server-sent events
src/               React UI; charts are hand-drawn SVG (src/charts), no chart or UI library
tests/             engine, importer, market data and backup tests
scripts/           mock market API, server bundler, web page builder
site/              the project's web page
```

## Pull requests

- Every change to `main` goes through a pull request, and its CI check must pass.
- `npm test` and `npm run build` must pass.
- A change to a calculation or an importer needs a test with numbers that can be checked by hand.
- Keep the calculation engine (`shared/engine`) free of database, network and clock access.
- Avoid new dependencies where a few lines will do; the app ships as one small bundle.

## Releasing

1. Add a `## 1.2.0` section to [CHANGELOG.md](CHANGELOG.md), written for people who use the app.
2. Run `npm version 1.2.0 --no-git-tag-version` to update `package.json`. Commit both and merge them through a pull request.
3. Tag the merged commit: `git switch main && git pull && git tag v1.2.0 && git push origin v1.2.0`.

GitHub then tests that version, publishes the Docker image to `ghcr.io` and Docker Hub, and creates the release with those notes.

## The web page

`site/index.html` is the page at https://itsmebhavin.github.io/TradeLantern/. `npm run build:site` puts it together in
`dist/site` with the screenshots from `docs/images`. Merging a change to `main` publishes it.

## Adding a broker's report

`server/robinhood.ts` is an example. A reader recognizes the file from its header and turns it into
an `ImportPlan`; the preview, duplicate check and saving are shared. Name what it cannot read in
`warnings` instead of guessing.

Contributions are licensed under the MIT license, like the rest of the project.
