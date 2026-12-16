# Getting started

First [install TradeLantern](installing.md), then open it in your browser.

## 1. Create your login

The first person to sign up becomes the admin, so do this as soon as the app is running. After that, sign-up is
closed unless you [open it](installing.md#options). There is no default username or password.

## 2. Check two settings

Open **Settings** and check:

- **Base currency**: the currency your totals are shown in.
- **Time zone**: decides which day a trade belongs to.

Press **Save settings**.

## 3. Get your history in

Choose the way that suits each account. You can mix them.

| You have | Do this |
|---|---|
| Ghostfolio | [Import its export file](importing.md#from-ghostfolio). Accounts and history come across together |
| Robinhood | [Import its activity report](importing.md#from-robinhood) |
| Another broker with a CSV download | [Import the CSV](importing.md#from-any-other-csv) |
| A few trades, or a broker with no useful download | Add an account under **Accounts**, then [enter trades by hand](accounts-and-entries.md) |
| A retirement account you only check now and then | [Enter one buy per fund](accounts-and-entries.md#keep-it-simple-one-entry-per-fund) and update it every few months |

Prices, splits and dividend dates for new symbols load in the background. Give it a minute or two.

## 4. Check it

1. Open **Data health** and deal with anything it lists.
2. Compare the share counts and average costs on **Holdings** with your broker's positions page. If they match, your
   entries are right.

If something is off, see [Troubleshooting](troubleshooting.md).

## Try it with demo data

[demo-portfolio.json](demo-portfolio.json) is a made-up portfolio with three accounts and about five years of trades.
The screenshots in these guides use it.

1. Download the file. On GitHub, open it and use the download button.
2. Under **Import & export**, choose the file and press **Import**.

To remove it, delete its three accounts under **Accounts**. Their activities go with them.
