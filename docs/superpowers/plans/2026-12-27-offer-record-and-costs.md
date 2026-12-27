# Plan: what each offer costs, and a lasting record of what was approved and skipped

Status: draft, 27 Dec 2026. Nothing is built. Three choices for the owner are at the end; each has a default.

**Goal.** Two questions the app cannot answer today:

1. Before approving: *what will this order cost me, and how far must the price rise before I am ahead?*
2. After some months: *were the orders I approved better than the ones I skipped?*

**It is information only.** It places, changes, blocks or delays no order, feeds no rule or gate, and makes no Claude call.
It tests no trading signal, so it uses no research trial.

## What exists already (not built again)

| Already there | Where |
|---|---|
| Groww's charges for a buy and a sell | `costs.py` |
| Result of each of Claude's calls after 5, 20 and 60 trading days against its own index fund | `scorecard.py` |
| Every offer with its status, times and fill | `state/live_offers.json` |

## What is missing

1. **An offer shows its value but not its cost.**
2. **Offers are deleted.** The offer book keeps about 300: the oldest finished ones go first. The list of calls keeps 500.
3. **Nothing joins the two.** The scorecard does not know which calls were approved, rejected or left to expire.

## Part 1: the cost on every offer

A buy offer gets one more line (figures from `costs.py`):

> BUY 50 × ALPHA, price 200.00, about ₹10,000
> **Charges about ₹69 to buy and later sell. The price must rise 0.70% before you are ahead.**

A small order also gets:

> Small order: charges take a large share of it.

A sell offer shows the charges of that sale only ("Charges about ₹46").

| Order | Charges, buy and sell | Rise needed |
|---|---|---|
| ₹3,000 | ₹42 | 1.40% |
| ₹5,000 | ₹47 | 0.93% |
| ₹10,000 | ₹69 | 0.70% |
| ₹25,000 | ₹126 | 0.51% |
| ₹50,000 | ₹182 | 0.36% |

- **Where.** The Telegram and email message, the Approvals page of both dashboards, and the feed the phone reads.
  Computer-Resolver adds the line to the app.
- **How.** Worked out when the offer is shown, from its value and `costs.py`. The code that makes, checks and places an
  offer is not touched.
- **It is an estimate and says "about".** It leaves out tax and the gap between the offer price and the price paid.
- If the cost cannot be worked out, the offer goes out without the line. A cost line can never stop an offer.

## Part 2: the lasting record

A new file, `state/offer_record.json`, private like the other state files. A `.json` file, because the daily backup copies
only those.

- **What is kept.** Every offer: share, side, quantity, price, practice or real, when it was offered, how it ended
  (approved, rejected, expired, refused by a check), how long the answer took, the fill, and the call behind it (investor,
  headline, confidence). Also every buy or sell call that never became an offer, marked as such.
- **How.** The watch service reads the offer book and the list of calls every few minutes and copies what is new or changed.
  It only reads them, so the order path is unchanged, and a failure here cannot stop the watch or an order.
- **The start.** The first run copies everything still kept today. Anything already deleted cannot be brought back.
- **Never deleted by the app.** A damaged file is set aside and reported, never overwritten.

This part comes before any scoring: what is not saved is lost.

## Part 3: did approving and skipping help?

A card on both dashboards and a command, `python -m trading_agent offer-record`. Invented figures:

> **Your choices, buy offers, after 60 trading days**
> Approved (24): **1.2% behind** the index fund on average
> Rejected (9): 3.0% behind
> Left to expire (31): 0.4% ahead
> **Doing every offer** would have been 0.7% behind.
> Approved orders filled 0.2% above the offer price on average.

- **Result.** The existing scorecard's own method: from the first close after the offer, against the share's own index fund,
  less charges. The same start for approved and skipped, so they are compared fairly.
- **Rejected and expired are separate.** One is a decision; the other may only mean the phone was not looked at.
- **Repeats count once.** Offers for the same share and side within 5 trading days are one decision. It counts as approved
  if any of them was.
- **Practice and real are never mixed.** Calls that got no offer are a third group, never counted as the owner's skip.
- **Sells** are listed with what the share did afterwards, and not averaged with buys.
- **No average below 20 finished decisions in a group.** Until then the card shows only how many there are and how many are
  still needed.
- **It says every time** that the figures are a record and not proof. The first real look is set now: 12 months after the
  record starts. No rule is changed because of the card before then.

## Order of work

Part 2 is built with Part 1 in one pull request, because each day without the record loses data and both are small. Part 3 is
its own pull request later: the first results at 60 trading days are about three months away.

## Checks before each merge

- Charges and the rise needed match hand-worked examples for a small and a large order.
- With the cost lines and the record failing on purpose, an offer is still made, sent, approved and rejected as before.
- The files that make, check and place orders (`live_offers.py` apart from its message text) are unchanged.
- The record keeps an offer after the offer book has deleted it, survives a restart, and never holds a duplicate.
- A practice offer never appears among real ones.
- Every page and the phone feed show offers as before when the cost is missing.
- Invented share names only. No test or tool uses real Groww settings.

## Not in this plan

- Fixed rules to test whether following deals works, and the "likely worse" list as a block. Each needs its own rules, written
  before the first look. This record will supply their data.
- Blocking small orders, or changing the size of an order.
- Tax: the offer book does not know how long a share was held.

## Choices for the owner

1. **When is an order called small?** Default: when the price must rise more than 0.75% to cover charges, which is an order
   under about ₹8,000. It is only a note.
2. **Keep calls that never became an offer?** Default: yes. They are needed to judge deal following as a whole.
3. **How long before a verdict?** Default: at least 20 finished decisions in a group, and 12 months before changing any rule.
