# How the numbers work

Use this page when you want to check a number by hand.

## Lots

Every buy opens a lot in its account. A sell closes lots in the same account only, chosen by that account's
[cost-basis method](accounts-and-entries.md#set-up-an-account).

**Example.** You buy 10 shares at $100, then 10 at $150. You sell 10 at $200, for $2,000.

| Method | Cost of the shares sold | Gain |
|---|---|---|
| FIFO | $1,000 | $1,000 |
| LIFO, or highest cost first | $1,500 | $500 |
| Average cost | $1,250 | $750 |

A gain is long term when the shares were held for more than one year, as in US tax rules.

## Fees

A buy's fee is added to the lot's cost. A sell's fee comes off the proceeds. Separate fees, and tax withheld on dividends, lower your
return.

## Currencies

Each lot's cost is kept in its own currency and in your base currency, at the rate of the trade day or the rate you enter. So a
currency moving in your favor shows up as a gain in your base currency.

## Splits

Prices are kept as they were on the day. On a split's date, the number of shares in every open lot changes and its total cost stays
the same, so a split never looks like a gain or a crash. Charts show older prices in today's shares.

## Prices

A holding is valued at the live price if there is one, then the latest close, then the price of your last trade. That last case, and
any price more than a week old, is flagged, so a holding is never quietly valued at what you paid.

## Returns

| Return | What it tells you |
|---|---|
| **Time-weighted** | How the investments did, ignoring when you added money. Compare this one with an index |
| **Your return** (money-weighted, XIRR) | What your money earned, given when you added it. Shown per year only for periods of a year or more |
| **Total return** on a holding | Unrealized gain + realized gain + dividends − fees, against everything you paid in |
| **Same money in a benchmark** | What you would have if each deposit and withdrawal had gone into the benchmark on the same day, dividends included |

The first two can be far apart if you added a lot of money just before a rise or a fall. Neither is wrong.

In the time-weighted return, buys count from the start of their day, and sells and dividends from the end. That keeps the first and last
day of a position right.

## Cash

Each account uses either the balances you record or a running total: your last recorded balance, plus every deposit, sale and dividend,
minus every buy, fee and withdrawal since.
