<p align="center"><img src="public/icon-192.png" width="96" alt=""></p>

<h1 align="center">TradeLantern</h1>

**Your whole portfolio, in a clear light.**

TradeLantern is a self-hosted portfolio tracker for people who want numbers they can check. It brings your brokerage, retirement and crypto accounts together, follows every tax lot, and shows how each gain was worked out.

It runs as one small container on a home server, with no separate database to look after. Coming from Ghostfolio? Import your export file, and take your data back out whenever you like.

![The Overview page: net worth, a value chart and returns](docs/images/overview.webp)

<sub>Every screenshot shows a made-up demo portfolio. You can [load it yourself](docs/getting-started.md#try-it-with-demo-data).</sub>

## Quick start

You need [Docker](https://docs.docker.com/get-docker/).

```bash
mkdir tradelantern && cd tradelantern
curl -fsSLO https://raw.githubusercontent.com/itsmebhavin/TradeLantern/main/docker-compose.yml
docker compose up -d
```

Open `http://<server>:8080` and create your login straight away: the first person to sign up becomes the admin.

The image is on [Docker Hub](https://hub.docker.com/r/itsmebhavin/tradelantern), for amd64 and arm64 machines.

Using CasaOS, or want another port or data folder? See [Installing](docs/installing.md).

## Documentation

| Guide | What it covers |
|---|---|
| [Getting started](docs/getting-started.md) | Your first ten minutes, and a demo portfolio to try |
| [Installing](docs/installing.md) | Docker Compose, CasaOS, no Docker, updating, access from outside, every option |
| [Accounts and entries](docs/accounts-and-entries.md) | How to record buys, sells, dividends, cash, loans, a house, wash sales and splits |
| [Importing and exporting](docs/importing.md) | Ghostfolio, Robinhood, any other CSV, and getting your data out |
| [The pages](docs/pages.md) | What each page shows |
| [How the numbers work](docs/calculations.md) | Lots, fees, currencies, splits, prices and returns |
| [Settings and market data](docs/settings.md) | Display, limits, price sources and API keys |
| [Backups and passwords](docs/backups.md) | Backing up, restoring, moving to a new machine, a forgotten password |
| [Troubleshooting](docs/troubleshooting.md) | Common problems, and known limits |

## Features

**Holdings and tax lots**
- All your accounts in one place: stocks, ETFs, mutual funds, crypto, and things without a ticker, such as a house or a loan
- Cost basis per account: first in first out, last in first out, highest cost first, average cost, or lots you choose
- A sell shows which lots it closes, and the short-term and long-term gain, before you save it
- Stock splits applied automatically, reinvested dividends in one step, wash-sale adjustments
- Many currencies, using the exchange rate of the trade day or your broker's own rate

**Performance and planning**
- Time-weighted and money-weighted returns, a monthly grid, calendar years, worst drop and volatility
- The same money in a benchmark, such as SPY, bought on the same days
- Allocation by class, sector, region, country, currency and account, including what your funds hold
- Target mix with the amounts to buy or sell, and an X-ray that checks concentration, costs and cash against your own limits
- Dividends by month, the next 12 months' expected income, and yield on cost
- Realized gains by tax year, lot by lot, with a CSV download
- A FIRE calculator

**Markets**
- Live prices, with optional pre-market and after-hours prices
- Calendar of earnings, dividends and splits for what you hold and watch
- Watchlist, news about what you hold, insider buying and selling

**Your data**
- Imports from Ghostfolio, Robinhood and most CSV files, with a preview and a duplicate check
- Exports to Ghostfolio's format and to CSV
- Data health finds missing dividends, duplicates, oversold positions and price problems, and can fix several for you
- Scheduled backups. No account with us, no tracking, no ads
- Light and dark themes, a phone layout, and a button that hides amounts

## Screenshots

| | |
|---|---|
| ![Holdings](docs/images/holdings.webp) | ![One holding, with its price chart and trades](docs/images/holding.webp) |
| ![Performance against SPY](docs/images/performance.webp) | ![Allocation and targets](docs/images/allocation.webp) |
| ![Dividend income](docs/images/income.webp) | ![Realized gains](docs/images/realized-gains.webp) |
| ![Adding a reinvested dividend](docs/images/reinvested-dividend.webp) | ![Dark theme](docs/images/overview-dark.webp) |

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) to help or to run it for development, and [SECURITY.md](SECURITY.md) to
report a security problem. Never post your database, exports or broker reports in an issue.
[CHANGELOG.md](CHANGELOG.md) lists what changed in each version.

## Acknowledgements

Built with help from [Claude Code](https://claude.com/claude-code).

## Disclaimer

TradeLantern is a record-keeping tool, not financial or tax advice. Check its numbers against your broker's
statements and tax forms before relying on them.

It is an independent project, not affiliated with or endorsed by Ghostfolio, Robinhood, Yahoo, CNBC, Finnhub or any
other company named here. Their names are used only to say what TradeLantern works with.

## License

[MIT](LICENSE). TradeLantern does not include Ghostfolio's code; it reads and writes its export files. The open-source
packages it uses keep their own licenses, which the build collects in `dist/THIRD-PARTY-LICENSES.txt`.
