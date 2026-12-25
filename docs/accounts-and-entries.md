# Accounts and entries

Everything TradeLantern shows comes from two things: your **accounts** and the **activities** in them.

- [Set up an account](#set-up-an-account)
- [Buys and sells](#buys-and-sells)
- [Dividends](#dividends)
- [Interest, fees and cash](#interest-fees-and-cash)
- [Splits](#splits)
- [Wash sales](#wash-sales)
- [A house, a private company, a loan](#a-house-a-private-company-a-loan)
- [Keep it simple: one entry per fund](#keep-it-simple-one-entry-per-fund)
- [Fix a mistake](#fix-a-mistake)

## Set up an account

Open **Accounts → Add account**. Make one for each real account: a brokerage and an IRA at the same broker are two accounts,
because a sell may only use shares from its own account.

**Cost basis for sells** decides which shares a sell uses. Choose what your broker uses, so gains match your tax form:

| Method | What is sold first |
|---|---|
| FIFO | The oldest shares. The usual default for US stocks |
| LIFO | The newest shares |
| Highest cost first | The most expensive shares, which usually gives the smallest gain |
| Average cost | Every share costs the same average. Common for mutual funds and outside the US |
| Specific lots | You choose on each sell. Anything you don't choose is sold FIFO |

Changing the method later recalculates every past sell in that account.

**Cash balance** can work in two ways:

- **Use the balances I record**: you type in the cash balance now and then. Less work.
- **Follow deposits, trades, dividends and fees from my last recorded balance**: cash changes with each entry. This is only
  right if you record everything, deposits and withdrawals included.

To record a balance, open the account with the pencil button. The section appears once the account is saved.

**Leave this account out of totals and performance** keeps an account's records without counting it.

## Buys and sells

Open **Activities → Add activity**, or use **Buy** and **Sell** on a holding's page.

- **Symbol**: search by name or ticker, using Yahoo's symbols. Stocks outside the US have an ending, such as `VWRL.L` or
  `SAP.DE`. Crypto looks like `BTC-USD`.
- **Date and price**: exactly as they were on the day. Never adjust for a later split.
- **Quantity**: use every decimal your broker shows.
- **Fee**: a buy's fee is added to its cost; a sell's fee comes off what you received.
- **Time**: only matters when you trade the same thing more than once in a day.
- **Exchange rate**: for trades in another currency, enter your broker's rate if you have it.

When you enter a sell, **What this sell does** shows the lots it uses and the gain before you save.

## Dividends

Choose **Dividend** and enter the **gross amount**, the whole dividend before tax, plus any **tax withheld**. Shares are
optional. With shares, you can enter the **dividend per share** instead, and the total is worked out for you.

**If the dividend bought more shares**, tick **Reinvested** and enter the shares you received and the **price per share** your
broker shows. The gross amount fills in as shares × price. If your broker shows the total instead, type that in **Gross amount**
and the price fills in. TradeLantern saves two entries: the dividend, which counts as income, and a buy, which adds the shares
and their cost. Don't add the buy yourself as well.

![The dividend form with Reinvested ticked](images/reinvested-dividend.webp)

If you change or delete one of the two later, do the same to the other.

**If a dividend's amount is really the share price**, for example 670.69 for 1.0064 shares when VOO traded near 670, Data
health points it out and **Make it …** corrects the dividend and its buy together.

**If you missed some**, Data health lists dividends that were paid while you held the shares and can add them. It records them
as paid in cash. If they were reinvested, enter them yourself instead, so the shares are right.

## Interest, fees and cash

| Type | Use it for |
|---|---|
| Interest | Interest paid on cash |
| Fee | Costs not tied to a trade, such as a subscription or an ADR fee |
| Deposit, Withdrawal | Money moving between your bank and the account. Needed only if the account's cash follows activities |

## Splits

You don't enter splits. They are found automatically and applied on their date: your share count changes, your total cost does
not. If one is missing or wrong, the admin can change it under **Splits & dividends** on the holding's page.

## Wash sales

If you sell at a loss and buy again within 30 days, a US broker adds that loss to the cost of the new shares. TradeLantern does
not detect this. When your broker shows a wash-sale adjustment, enter it on the holding's page under **Wash-sale adjustments**.
Your average cost will then match your broker's.

## A house, a private company, a loan

**Something you own.** Choose **Accounts → Add manual asset**, give it a name and an asset class, then add a **Buy** for it with
what you paid. From time to time, open its page and record what it is worth now under **Valuations**.

**Something you owe.** Add a manual asset with the asset class **None (a liability)**. Then add *one* activity of type
**Liability** with the amount owed. As you pay it down, record the new balance under **Valuations**. Don't add a second Liability
for the same loan: it counts as another loan.

## Keep it simple: one entry per fund

You don't have to record every trade. For a retirement account with payroll purchases every two weeks, this is enough:

1. Add one **Buy** per fund with your total shares. For the price, use total cost divided by shares.
2. Every few months, edit that buy to match the quantity and cost your broker shows.

Your current value and unrealized gain will be right. Past performance, purchase dates and dividend income will not, because
those purchases are missing. Dismiss the missing-dividend messages in Data health for these funds, because your updated share count
already includes them.

## Fix a mistake

Find the entry on **Activities** (you can search and filter), then use **Edit**. To delete several, tick them and press
**Delete**. Everything is recalculated straight away. Before a big change, make a backup under **Settings → Backups**.
