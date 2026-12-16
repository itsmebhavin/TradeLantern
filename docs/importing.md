# Importing and exporting

Open **Import & export**, choose a file and check the preview. Nothing is saved until you press **Import**. Rows already in
the account are skipped, so importing the same file twice is safe.

## From Ghostfolio

1. In Ghostfolio, open your account settings (or the menu on the Activities page) and choose **Export Data**.
2. In TradeLantern, choose that file and import it. Accounts, cash balances, platforms, tags, loans and manual assets with
   their valuations come across. Into an empty portfolio, your base currency does too.
3. Open **Data health**. If you divided old trades by a split ratio by hand, it finds them, and **Restore as-traded values**
   fixes them, because TradeLantern applies splits itself.
4. Under **Accounts**, check each account's cost-basis method. New accounts use your default, which is FIFO unless you changed it.
   Ghostfolio uses average cost, so gains on past sells can differ.

You can keep Ghostfolio running until you are happy with the numbers.

## From Robinhood

1. In Robinhood: **Account → Menu → Reports and statements → Reports → Generate new report**.
2. Import the CSV it gives you.

For later imports, start the report a week or more before your last one. Anything already saved is skipped.

| In the report | What happens |
|---|---|
| Buys, sells, interest, fees | Imported |
| Dividends | Imported. A reinvested dividend is paired with the buy it paid for |
| Splits | Left out, because TradeLantern applies them itself |
| Bank transfers | Left out |
| Anything else | Listed in the preview for you to add by hand |

Crypto is not in Robinhood's report. Enter it by hand.

**Entered something by hand already?** If a row looks like one you saved, with a slightly different date, size or price, it is
marked **Possible duplicate** and left out. Tick it only if it really is a separate trade.

## From any other CSV

Most broker files work if they have these columns. The order doesn't matter, and the names can be in English, German, French,
Spanish or Dutch.

| Column | Other names that work | Needed |
|---|---|---|
| Date | Trade date, Transaction date | Yes |
| Type | Action, Side, Transaction type | Yes |
| Symbol | Ticker, Code, Instrument | For buys and sells |
| Quantity | Qty, Shares, Units | For buys and sells |
| Price | Unit price, Price per share | Yes |
| Fee | Commission, Charges | No |
| Currency | CCY, Trade currency | No. Your base currency is assumed |
| Account | Portfolio | No. You choose an account on the page |
| Note | Comment, Description | No |
| Exchange rate | FX rate | No |

Type can be Buy, Sell, Dividend, Interest, Fee, Deposit, Withdrawal or Liability, or common words for them.

A small example:

```csv
Date,Type,Symbol,Quantity,Price,Fee,Currency,Account
2025-01-15,Buy,VTI,10,290.00,0,USD,Brokerage
2025-03-27,Dividend,VTI,10,0.98,0,USD,Brokerage
2025-06-02,Sell,VTI,4,295.00,1.00,USD,Brokerage
```

For a dividend, quantity times price must equal the amount paid. The preview says how it read your dates and decimals. If
03/04 was read the wrong way round, change **Dates are written**.

**For a dividend reinvested through a CSV**, include two rows: the dividend and the buy.

Is your broker's file not working? [Open an issue](../CONTRIBUTING.md) with a few *made-up* rows in the same layout.

## Getting your data out

| Button | What you get |
|---|---|
| Export for Ghostfolio | A JSON file, for one account or all. Ghostfolio can read it, and so can TradeLantern |
| Activities CSV | Every activity, for a spreadsheet |
| Realized gains CSV | Every sale, matched to its lots |

For a complete copy of the app, use a [backup](backups.md).

**Replacing an account in Ghostfolio**

1. In Ghostfolio, choose **Export Data** and keep that file as a backup.
2. Filter by the account, then choose **Delete Activities** on the Activities page. If you skip this, every trade is counted twice.
3. Import the file from TradeLantern.

Trades made before a split are exported in today's shares, so don't add that split in Ghostfolio as well.
