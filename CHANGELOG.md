# Changelog

Versions follow [Semantic Versioning](https://semver.org): the first number changes when an update needs
action from you, the second for new features, the third for fixes.

## 1.4.0

- The dividend form has a price per share field. With Reinvested ticked, enter the shares and the price your broker shows, and the gross amount fills in. Typing the gross amount fills in the price instead.
- Data health finds dividends whose amount is the share price instead of the total, and corrects each one and its reinvestment buy with one click.

## 1.3.0

- TradeLantern can be installed as an app, in its own window with an icon in your dock, taskbar or home screen. See Install as an app in Settings. Browsers only allow this over HTTPS.
- When the server can't be reached, the app shows a page that says so instead of the browser's error.
- Activities now shows the shares and price of dividends reinvested into less than one share. Before, only reinvestments of more than one share showed them.

## 1.2.0

- New Default account setting under Settings > Portfolio: the account filter starts on that account each time you open TradeLantern. Choosing another account in the filter now lasts until you close the tab.

## 1.1.1

- News no longer shows article thumbnails. They loaded straight from each publisher's website, which security software could block as a threat.

## 1.1.0

- New Calendar page: earnings, dividends and splits for what you hold and watch, with the dividends you may get over the next year.
- Coming up on Overview now covers every holding and watchlist symbol, not only the first 25, and shows an unconfirmed earnings date once.

## 1.0.0

First public release.

- Portfolio tracking across accounts: holdings, lots, realized and unrealized gains, income, performance and allocation.
- Cost basis per account: first in first out, last in first out, highest cost, average, or lots you choose.
- Automatic stock splits, reinvested dividends in one step, and wash-sale adjustments.
- Imports from Ghostfolio, Robinhood's activity report and other CSV files; exports back to Ghostfolio.
- Live prices from Yahoo Finance, with optional Finnhub streaming and CNBC pre-market and after-hours prices.
- Data health: finds missing dividends, oversold positions, duplicates and price problems.
- Scheduled database backups, and a command to reset a forgotten password.
