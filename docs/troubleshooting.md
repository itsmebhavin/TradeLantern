# Troubleshooting

## Installing and logging in

**"Port is already allocated" or "address already in use".** Another app uses that port. Set `TL_PORT` in `.env` to a free one, such as
8090, and run `docker compose up -d --build` again.

**What is the default login?** There isn't one. The first person to open the app creates it.

**"Sign-up is closed".** Someone already has an account. Log in, or set `ALLOW_SIGNUP=true` in `.env` and start the app again to let
another person join.

**I forgot my password.** [Reset it from the server](backups.md#forgot-your-password).

**"Too many attempts".** Wait 15 minutes and try again.

**It doesn't start.** Run `docker compose logs --tail 50` in the app's folder and read the last lines.

## Numbers that don't match your broker

Compare **shares first**, then cost, then gain. A wrong share count explains most other differences.

| What you see | Likely reason |
|---|---|
| Fewer shares than your broker | A missing buy or a missing reinvested dividend |
| Far too many or too few shares | A trade already adjusted for a split. See **Data health** |
| Shares match, average cost doesn't | A different cost-basis method, missing fees or a [wash sale](accounts-and-entries.md#wash-sales) |
| Realized gain differs | The account's cost-basis method is not the one your broker used |
| Total return is higher than your broker's | TradeLantern counts dividends. Many brokers show only the price gain |
| Cash is wrong | The account follows activities but some are missing. Record today's balance, or switch to recorded balances |
| Value differs by a little | Prices from different moments, or pre-market and after-hours prices |

## Prices

**A symbol has no price.** Check it on [Yahoo Finance](https://finance.yahoo.com). Stocks outside the US need an ending, such as `VWRL.L`.
**Data health → Change symbol** renames it everywhere.

**My fund isn't on Yahoo.** Open its page and enter its price yourself.

**Prices look old.** Press **Update prices now** on Data health. Any error from a price source shows under **Settings → Market data**.

**A new symbol shows no history.** Wait a minute or two after adding it, then reload.

## Known limits

- Wash sales are not detected. Enter your broker's adjustment by hand.
- Short positions and options are not supported. A sell larger than the position counts only the shares you held.
- Yahoo gives no country breakdown for funds. US stock funds are counted as 100% United States. For others, set the countries with
  **Edit classification**.
- English only.

## Still stuck?

Open an issue on GitHub with the version from the bottom of Settings and what you expected to see. **Never attach your database, a backup,
an export or a real broker report.**
