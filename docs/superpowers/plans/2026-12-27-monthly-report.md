# Plan: a monthly report, "Did my shares beat the index fund?"

Status: draft, 27 Dec 2026. Nothing is built. Three choices for the owner are at the end; each has a default.

**Goal.** Once a month, one short message that says, in rupees and after charges, whether the owner's real shares did
better than the same money in a Nifty 50 fund, which shares caused it, and whether too much sits in one share.

**It is information only.** It places no order, gives no buy or sell advice, feeds no rule and makes no Claude call.

## What exists already (not built again)

| Already there | Where |
|---|---|
| Return per year (XIRR), and the same money on the same days in three index funds | `report_analysis.returns_summary`; dashboard and phone |
| Realised profit, charges, dividends | `report_analysis`; dashboard and phone |
| Open profit by share, largest holding, top 3 | the phone's Analytics tab |
| Reading Groww's Stocks P&L and Dividend reports, and joining several | `groww_reports.py` |
| Sending emails on a schedule | `digest_schedule.py` |

## What is missing

1. **Rupees.** The comparison is a yearly rate, which hides how much money is involved.
2. **Charges.** The owner's return is shown before charges.
3. **Which shares helped or hurt against the index.** Today's list shows profit only: a share up 5% while the index rose
   12% looks like a winner.
4. **This month.** Everything is since the first buy.
5. **It has to be looked for.** Nothing arrives by itself.

## What the message looks like (invented figures)

> **Your shares and the Nifty 50 fund, to 31 Jan**
> Your shares: **+₹18,400** after charges
> Same money in the Nifty 50 fund: **+₹21,900**
> **You are ₹3,500 behind.** Last month you were ₹5,100 behind, so January was ₹1,600 better.
>
> **Helped most:** ALPHA +₹4,200 · BRAVO +₹1,900
> **Hurt most:** CHARLIE −₹6,300 · DELTA −₹2,000
> **Large holding:** ALPHA is 24% of your shares.
> Charges so far: ₹1,150. Dividends so far: ₹820. Before tax.

"Helped" and "hurt" mean against the index fund, not profit or loss.

## How it is worked out

- **Source.** Groww's own Stocks P&L report. Groww's API gives only today's orders and current holdings, so past buys
  and sales cannot be read from it. **The owner has to import one file a month**: the new month's report, which joins the
  earlier ones.
- **Each purchase in the report** is compared with the same rupees put into NIFTYBEES on the same day and taken out on the
  day of the sale, or on the report's last day. The difference is that purchase's result against the index. Added up they
  give each share's result and the total, so the list always adds up to the headline (before charges and dividends).
- **Charges.** Yours are the report's own total. The index side is charged with the project's cost estimate for the same
  buys and sales (`costs.py`), so neither side gets free trades.
- **Dividends.** Yours come from the Dividend Report. The fund's are inside its adjusted price.
- **The month** is this report's lead or gap less the one saved with the last month's report. The first report has no
  month line.
- **Size warning.** A share above the limit is named, with its share of the total. It says nothing about selling.

**When it will not give a total.** If sales are missing (the reports start after the first buy, or there is a gap between
them), if no price is known for a needed day, or if the last report does not reach the month's end, it says what is
missing and gives no headline. A wrong total is worse than none. If only the Dividend Report is missing or old, the total is given with
a line saying so.

**One month proves nothing.** The message says so until there are 12 months.

## When it arrives

1. **First trading day of the month, 10:00 IST:** a short reminder naming the file to download, its dates and where to
   import it.
2. **After the import:** the report, once for that month. A second import for the same month updates the dashboard but
   sends nothing.
3. **No import:** one more reminder a week later, then silence until next month.

## Parts

**Part 1: the numbers and the dashboard card.** New `monthly_report.py` with pure functions: result per purchase, per
share, total, month and the warnings. The saved monthly figures go in `state/monthly_report.json`, private like the other
state files. A command, `python -m trading_agent monthly-report`, prints it and sends nothing. The dashboard's returns
card shows it.

**Part 2: the reminder and the message** by Telegram and email, on the watch service's clock. A new setting,
`MONTHLY_REPORT`, is off by default. A failure here can never stop or delay the watch.

**Part 3: the phone.** The server adds the report to the feed the app already reads. Computer-Resolver adds the card to
the app.

Each part is its own pull request and is useful alone.

## Checks before each merge

- Two hand-worked examples with invented shares match to the rupee, one with a part sale.
- The per-share results add up to the total.
- Buying only the fund gives a gap of zero before charges.
- A missing sale, a gap between reports, a missing price and an old report each give a reason and no total.
- Two imports or a restart send one message, not two.
- Nothing calls Groww or Claude, and no client code, PAN or bank detail is ever kept.
- The owner's real report files are never committed; every fixture is invented.

## Not in this plan

Tax sums, mutual funds and bonds, US, UK or Japanese shares, a comparison for the practice accounts (they have their
own), and any advice on what to buy or sell.

## The owner's choices

1. **How it arrives.** Default: Telegram and email.
2. **When a holding is called large.** Default: above 10% of your shares.
3. **Which index fund is the headline.** Default: Nifty 50. The Midcap 150 and Smallcap 250 funds can be shown as extra
   lines, which is fairer if most of your shares are small companies.
