# Trading Agent runbook

How to run the dashboard (GUI) on your laptop, how the `.env` settings work, how to run things through
Claude Code, and how to operate the Oracle Cloud server. Commands are copy-paste ready.

> Safety first: nothing sends a real order unless **both** `GROWW_LIVE_ORDERS=true` and `AUTO_TRADE=true` are set
> (or you approve an offer with `LIVE_APPROVAL=true`, section 8 below; the dashboard has no other live-order button). Keep both `false` until the live test is done.
> Never paste keys, secrets or `.env` contents into chats, screenshots or GitHub.

---

## 1. Where things are

| What | Laptop | Server |
|---|---|---|
| Code | `C:\projects\Share Trade` (your working copy) and `C:\projects\Share Trade\idev` (a clean clone) | `/opt/trading-agent` (owned by user `agent`) |
| Python | `.venv` inside the project | `/opt/trading-agent/.venv` |
| Settings | `.env` in the project folder | `/opt/trading-agent/.env` (mode 600, only `agent` can read it) |
| State (accounts, caches, logs) | `state\` in the project folder | `/opt/trading-agent/state/` |
| Dashboard | http://127.0.0.1:8787/ | http://127.0.0.1:8788/ on the laptop, through the SSH tunnel (section 4) |
| Repo | https://github.com/idarkdeveloper/share-trading (public; renamed from idev on 19 Oct 2026, the old address redirects) | same, pulled over HTTPS |

Server: Oracle Cloud, region India West (Mumbai), Ubuntu 24.04 on Ampere A1 (2 cores, 12 GB), reserved public
IP **<server-ip>** (registered with Groww as the static IP). Login user `ubuntu`, SSH key `C:\Users\<you>\.ssh\oracle_agent`.
`<server-ip>` is your server's reserved public address (Oracle console, Networking, Reserved public IPs); it is also the address registered with Groww. Wherever this runbook writes `<server-ip>`, type that address.

**One-time step on the Windows laptop:** the two helper scripts in `deploy\windows` read the server address from a setting on your PC, so it is not stored in the code. Open PowerShell once and run `setx TRADING_SERVER_IP "<server-ip>"` (with your real address in place of `<server-ip>`), then close that window and open a new one. If you skip this, the scripts stop and tell you how to set it.

---

## 2. Run the dashboard on the laptop

Open **PowerShell** (prompt starts with `PS C:\`):

```powershell
cd "C:\projects\Share Trade"
.\.venv\Scripts\Activate.ps1          # prompt now starts with (.venv)
python -m trading_agent ui            # opens http://127.0.0.1:8787/ in your browser
```

Useful variants:

```powershell
python -m trading_agent ui --no-open         # don't open a browser tab
python -m trading_agent ui --port 8790       # another port (e.g. if 8787 is busy)
python -m trading_agent ui --demo            # offline sample data, never touches Groww or your .env
```

Pages: **Live** `/` (your real account, real orders only), **Demo** `/demo` (same real data, practice money),
**Replay** `/replay` (practise on a past date). Theme switch (Dark / Light / Auto) is top right.

Stop it with **Ctrl+C** in that PowerShell window.

First time on a new laptop (or after `git pull` brought new packages):

```powershell
cd "C:\projects\Share Trade"
py -3.15 -m venv .venv                       # only if .venv does not exist yet
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env                       # then fill it in (section 3)
python -m pytest -q                          # optional: all tests should pass, offline
```

If PowerShell refuses to run `Activate.ps1`: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, once.

> Run **one** watch at a time. If the server runs `trading-agent-watch`, don't also run `watch` on the laptop,
> or every alert and daily email arrives twice. The laptop dashboard alone (`ui`) is fine.

---

## 3. The `.env` settings

The `.env` file holds your keys and switches. It is in `.gitignore` and must never be committed. Each machine has
its own (laptop: project folder; server: `/opt/trading-agent/.env`). Edit on the laptop:

```powershell
notepad "C:\projects\Share Trade\.env"
```

Edit on the server (after `ssh`, section 4):

```bash
sudo -u agent nano /opt/trading-agent/.env      # Ctrl+W find · Ctrl+O then Enter save · Ctrl+X exit
sudo systemctl restart trading-agent-watch trading-agent-dashboard   # apply
```

If the phone bridge is installed (section 18), add `trading-agent-app-bridge` to that command. The bridge also restarts itself within about a second when it sees `.env` change; a restart can take up to 4 1/2 minutes if an approval is in flight.

### Keys (secrets — never share)

| Setting | What |
|---|---|
| `ANTHROPIC_API_KEY` | Claude, for the daily check and (fallback) email summaries |
| `GROWW_API_KEY` + `GROWW_TOTP_SECRET` | Groww login without daily approval (recommended, used on the server). The TOTP secret is 32 characters, A–Z and 2–7 only. |
| `GROWW_API_SECRET` | Older login: needs **Approve** on Groww's API page every day. Leave empty when using TOTP. |
| `GROWW_ACCESS_TOKEN` | Optional: a token you generated yourself (expires 06:00 IST) |
| `RESEND_API_KEY` | Email delivery |
| `NOTIFY_WEBHOOK_URL` | Optional Slack / Discord / n8n webhook |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | Optional Telegram alerts (section 13); `TELEGRAM_ALERTS=false` switches them off |
| `HEARTBEAT_URL` | Optional dead-man's switch ping URL, healthchecks.io style (section 12) |
| `TA_ALLOWED_HOSTS` | Optional, extra dashboard Host names for phone access (section 15) |

### Safety switches (keep as shown until the live test)

Switching a safeguard to its less safe position (the four buy filters, the pre-market check and the GTT stop-losses off; the T1 guard and the DDPI
warning on; the market to US) needs the typed word `OFF`, and is refused while trading is stopped: section 16c.

| Setting | Value | Meaning |
|---|---|---|
| `GROWW_LIVE_ORDERS` | `false` | `true` = orders go to Groww with real money |
| `AUTO_TRADE` | `false` | `true` = the agent may place orders by itself. With `GROWW_LIVE_ORDERS=true` these are real orders, so any Settings save that would leave the saved `.env` placing real orders by itself needs you to type `REAL`: turning it on, and every other change while it stays on (a save that changes nothing, or that turns it off, needs no word). It decides from the bytes it would write to the `.env` file only (read two ways: exactly as on Linux, and with names in any case as on Windows; armed under either way needs the word): `AUTO_TRADE`, `GROWW_LIVE_ORDERS`, `BROKER` or Groww credentials set only in the service's own environment are not seen by it. Nor is the `--auto-trade` flag of `watch` and `check`. With Docker, Settings changes to `.env` do not reach the watch at all: the dashboard container has no `.env` mounted, so a save writes a file inside that container that is lost when it is recreated, while the watch takes the host's `../.env` through `env_file`; the check cannot see what the watch runs with, so under Docker edit `../.env` on the host and recreate the containers. The dashboard and the watch must use the same `.env`. A save judges and writes the exact bytes of the file (one at a time, replaced atomically, so a refused or failed save leaves the file as it was); a `.env` that is not UTF-8 is refused (nothing saved). A save replaces the file, so its owner becomes the dashboard's user and a hard link is broken (harmless when the dashboard and the watch run as the same user, as the shipped units do); the lock covers one dashboard process; a saved change applies at the next watch start. Real orders here means Groww only |
| `GROWW_GTT_STOPS` | `false` | `true` = keep a stop-loss (GTT) at Groww for each live holding |
| `GROWW_ALLOWED_IP` | `<server-ip>` | live orders are refused from any other IP |
| `MAX_SLIPPAGE_PCT` | `0.5` | live limit orders are placed within this % of the last price |

### Strategy, alerts and daily emails

| Setting | Example | Meaning |
|---|---|---|
| `MARKET` | `in` | India (NSE + Groww) |
| `INVESTORS` | `ASHISH KACHOLIA, VIJAY KEDIA` | up to 10 names, comma separated |
| `WATCH_SOURCE` | `deals` | `deals` (bulk + block), `bulk`, `block`, `insider` (instead of deals), `all` (deals + insider filings) |
| `PAPER_STARTING_CASH` | `100000` | practice account size |
| `NOTIFY_EMAIL_TO` / `NOTIFY_EMAIL_FROM` | `you@example.com` / `Trading Agent <you@example.com>` | with Resend's test sender, mail only reaches your Resend account address; verify a domain at resend.com/domains to use any address. Settings saves one plausible address for `NOTIFY_EMAIL_TO`; `NOTIFY_WEBHOOK_URL` must be an `https` address that is not this computer or a private network (section 16c) |
| `NEWS_TAGGER` | `auto` | Ollama if running, else none (Claude only if set to `claude`) |
| `NEWS_ALERT_CHANNELS` | empty | Where each news alert goes: `telegram` (push only, no email), `email`, or `both`. Empty = Telegram when `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and `TELEGRAM_ALERTS` are set, else email. A Telegram failure sends that one alert by email. By email at most one alert per stock per 30 min; all of them are in the digests' "News today". To stop the news emails: `NEWS_ALERT_CHANNELS=telegram` (or leave it empty with Telegram set up), then restart the watch service. |
| `OLLAMA_URL` / `OLLAMA_MODEL` | `http://127.0.0.1:11434` / `qwen2.5:3b` | local language model for news tags and email summaries |
| `DIGEST_ENABLED`, `DIGEST_MORNING_ON`, `DIGEST_EVENING_ON` | `true` | daily emails on/off |
| `DIGEST_MORNING` / `DIGEST_EVENING` | `09:00` / `15:45` | IST send times (before the open / after the close) |
| `DIGEST_UNIVERSE` / `DIGEST_TOP` | `NIFTYMIDCAP150` / `10` | where the morning buy ideas come from |
| `DIGEST_WRITER` | `auto` | summary by Ollama, else Claude (`DIGEST_CLAUDE_MODEL`), else none |

The dashboard's **Settings** (Live page only) can change the non-secret settings safely; keys are edited in `.env`.

---

## 4. Use the server's dashboard from the laptop (GUI from the cloud)

The server's dashboard listens only on the server itself. Reach it through an SSH tunnel.

**One click** (recommended):

```powershell
powershell -ExecutionPolicy Bypass -File "C:\projects\Share Trade\deploy\windows\open-server-dashboard.ps1"
```

It opens a window titled *Trading Agent tunnel* and then your browser at http://127.0.0.1:8788/. Close that window
when you're done. To make a desktop icon: right-click the desktop → New → Shortcut → paste
`powershell -ExecutionPolicy Bypass -File "C:\projects\Share Trade\deploy\windows\open-server-dashboard.ps1"`.

**By hand** — on the **laptop**, not inside the server:

```powershell
ssh -i $HOME\.ssh\oracle_agent -N -L 8788:127.0.0.1:8787 ubuntu@<server-ip>
```

The window stays silent; that is the tunnel. Browse to http://127.0.0.1:8788/, Ctrl+C to stop.

Which prompt am I at? `PS C:\...>` = laptop. `ubuntu@trading-agent:~$` = server (type `exit` to go back).

---

## 5. Operate the server

Log in (from the laptop):

```powershell
ssh -i $HOME\.ssh\oracle_agent ubuntu@<server-ip>
```

Everyday commands (on the server):

```bash
# are the services running?
systemctl status trading-agent-watch trading-agent-dashboard --no-pager

# live logs (Ctrl+C to stop); last 100 lines
sudo journalctl -u trading-agent-watch -f
sudo journalctl -u trading-agent-watch -n 100 --no-pager
sudo journalctl -u trading-agent-dashboard -n 100 --no-pager

# restart after editing .env (add trading-agent-app-bridge if section 18 is installed: it also restarts itself within about a
# second when it sees .env change, and a restart can take up to 4 1/2 minutes if an approval is in flight)
sudo systemctl restart trading-agent-watch trading-agent-dashboard

# run any agent command as the agent user (same CLI as on the laptop)
cd /opt/trading-agent
sudo -u agent .venv/bin/python -m trading_agent groww-check --ip   # which IP Groww sees (no login)
sudo -u agent .venv/bin/python -m trading_agent groww-check        # read-only Groww check (one login)
sudo -u agent .venv/bin/python -m trading_agent holdings           # your Groww holdings
sudo -u agent .venv/bin/python -m trading_agent news --check-tagger
sudo -u agent .venv/bin/python -m trading_agent digest morning     # preview the morning email (prints)
sudo -u agent .venv/bin/python -m trading_agent digest evening --send   # build and email it now

# disk, memory, Ollama
df -h / && free -h
systemctl status ollama --no-pager && ollama list
```

**Update the server to the latest code.** One click (recommended):

```powershell
powershell -ExecutionPolicy Bypass -File "C:\projects\Share Trade\deploy\windows\update-server.ps1"
```

It pulls the latest code, installs new requirements, restarts both services, shows whether they are running and the
commit they run, and waits for Enter. To make a desktop icon: right-click the desktop → New → Shortcut → paste
`powershell -ExecutionPolicy Bypass -File "C:\projects\Share Trade\deploy\windows\update-server.ps1"` → name it
*Update server*.

The same as one line:

```powershell
ssh -i $HOME\.ssh\oracle_agent ubuntu@<server-ip> "cd /opt/trading-agent && sudo -u agent git pull && sudo -u agent .venv/bin/python -m pip install -q -r requirements.txt && sudo systemctl restart trading-agent-watch trading-agent-dashboard"
```

Use `.venv/bin/python -m pip`, not `.venv/bin/pip`: the Python 3.15 environment made by `deploy/upgrade-python.sh` has
no `pip` script, so the old form stops before the restart.

**The server can update itself.** After a one-time install, the server takes each new version by itself, so "merged" also
means "running on the server" a little later. A timer runs `python -m trading_agent.self_update` every 15 minutes as the
`agent` user. One run:

1. **Waits out market hours.** On weekdays from 08:00 to 16:30 IST it does nothing, so an update never lands during the
   morning email, the session or the jobs after the close. A merge at 11:00 goes live at about 16:30.
2. **Looks at GitHub's `master`.** Nothing new: done.
3. **Waits for CI.** It takes a commit only when every GitHub check on it has finished and passed. Checks failed: one alert
   ("not updated: CI failed on ..."), and the server stays where it is until a commit passes.
4. **Updates and restarts.** It moves the code forward, installs the requirements if `requirements.txt` changed, and
   restarts the services that are enabled (watch, dashboard and, if installed, the phone API).
5. **Checks, and goes back if needed.** Each restarted service must stay up for 40 seconds and the watch must tick again. If
   not, the server goes back to the version it had, restarts, sends one alert, and never tries that commit again (it
   tries the next one).

Every update, refusal and roll back is one alert on the usual channels, with a subject starting `[SERVER]`.

Install it once. The server must already run this code, so the line below is the usual update followed by the installer:

```powershell
ssh -i $HOME\.ssh\oracle_agent ubuntu@<server-ip> "cd /opt/trading-agent && sudo -u agent git pull && sudo -u agent .venv/bin/python -m pip install -q -r requirements.txt && sudo systemctl restart trading-agent-watch trading-agent-dashboard && sudo bash deploy/install-self-update.sh"
```

The installer adds a `sudo` rule that lets `agent` restart the watch, the dashboard and the three phone services (`trading-agent-app-api`, `-app-actions`, `-app-bridge`) and start the update unit, and nothing
else; it installs the timer and ends with a dry run that prints what an update would do right now.

| To | Run on the server |
|---|---|
| see what is running and what the last run did | `sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent.self_update --status` |
| read its log | `journalctl -u trading-agent-update --since today --no-pager` |
| update now, in market hours too | `sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent.self_update --now` |
| stop automatic updates | `sudo systemctl disable --now trading-agent-update.timer` |
| start them again | `sudo systemctl enable --now trading-agent-update.timer` |

**From your phone (Telegram).** With `TELEGRAM_COMMANDS=true`, these commands reach the server without SSH:

- `/server` shows the code the server runs (commit, title and time), the last self-update run, whether the watch, the
  dashboard and the three phone services (`app-api`, `app-actions`, `app-bridge`) are running, whether the timer is on, the watch's last check, open files and free disk.
- `/update` installs the newest version now. It first asks GitHub: nothing newer, checks still running or checks failed
  each get a plain answer and nothing happens. If a passed version is waiting, it shows what would be installed (and warns
  in market hours) with **⬆️ Update now** / Cancel, good for 2 minutes. On Update now the bot only *asks* for the update:
  it leaves a request and starts the update unit, which then does everything above (restart, check, roll back) and sends
  the `[SERVER]` alert. The update never runs inside the watch, because restarting the watch would stop it half way.
  A request is good for 30 minutes and is used once.
- `/health` is the short answer: which parts are running, the watch's last check, free disk, the version, and whether the
  monthly message is on.
- `/restart` restarts the watch and the dashboard after a confirm, through the same update unit and with the same two minutes
  to confirm. It is refused while an approved order is being placed. A `[SERVER]` message says whether both came back. It leaves
  the phone services alone, changes no code or setting, and does not release the kill switch.
- `/monthly on` and `/monthly off` save `MONTHLY_REPORT` in `.env` after a confirm. No restart is needed. It is the only setting
  Telegram can save, and it is refused while automatic real trading is armed.

There is no command that runs text you send: only the commands in `/help` exist.

`/update` starts at once when the installer's current `sudo` rule is in place. On a server installed before `/update`
existed it says "queued" and the timer takes the request within 15 minutes; run
`sudo bash deploy/install-self-update.sh` once more to make it immediate.

What it will not do:

- **An update never touches `.env`, `state/` or the unit files in `/etc/systemd/system`.** When an update changed a unit file, the
  alert names the file and the command that applies it.
- **It never overwrites work on the server.** If a tracked file was edited there, or the server has commits GitHub does
  not have, it refuses, says so once and leaves everything as it is.
- **It does not run as root.** Code from GitHub runs as `agent`, as it always has.

Worth knowing: with this on, whatever reaches `master` and passes CI is running on the server within about 15 minutes
(after 16:30 on a trading day), with nobody looking first. Anyone who can push to the repository can therefore run code on the server, so keep
two-factor sign-in on the GitHub account. `update-server.ps1` still works and is the way to update in a hurry. If the
repository is ever made private, GitHub stops answering the CI question without a login: put a read-only token in `.env`
as `SELF_UPDATE_GITHUB_TOKEN`, or the server will wait and tell you after two hours.

**Copy a file to the server** (example: a holdings snapshot):

```powershell
scp -i $HOME\.ssh\oracle_agent $HOME\Downloads\groww_holdings.json ubuntu@<server-ip>:/tmp/
ssh -i $HOME\.ssh\oracle_agent ubuntu@<server-ip> "sudo install -o agent -g agent -m 600 /tmp/groww_holdings.json /opt/trading-agent/state/groww_holdings.json && rm /tmp/groww_holdings.json"
```

**Back up the server's state** to the laptop (accounts, saved holdings, logs; not `.env`):

```powershell
ssh -i $HOME\.ssh\oracle_agent ubuntu@<server-ip> "sudo tar czf /tmp/agent-state.tgz -C /opt/trading-agent state && sudo chown ubuntu /tmp/agent-state.tgz"
scp -i $HOME\.ssh\oracle_agent ubuntu@<server-ip>:/tmp/agent-state.tgz $HOME\Downloads\
```

### What runs on the server

| Service | Does | Starts |
|---|---|---|
| `trading-agent-watch` | deals, announcements, news, stops every minute in market hours; daily emails; the paper forward test after the close; heartbeat | at boot, restarts on failure |
| `trading-agent-dashboard` | the web page on 127.0.0.1:8787 (tunnel only) | at boot |
| `ollama` | local language model (news tags, email summaries) on 127.0.0.1:11434 | at boot |
| `trading-agent-app-api`, `-app-actions`, `-app-bridge` | the phone app's read, action and bridge services (section 18), only if you started them | at boot |
| `trading-agent-update.timer` | the self-update above, if installed | every 15 minutes |

Only port 22 (SSH) is open to the internet. Unit files: `deploy/systemd/*.service`.

### Oracle Cloud console notes

- Region **India West (Mumbai)**; instance **trading-agent**; reserved IP **trading-agent-ip = <server-ip>**.
- Always Free: Ampere A1 up to 4 cores / 24 GB, 200 GB disk. Check Billing after changes.
- Don't release the reserved IP: Groww allows changing the registered static IP only once every 7 days.
- Rebooting the instance is safe; the services come back by themselves.

---

## 6. Groww login: what to know

- A Groww login token expires every day at **06:00 IST**. The agent creates one per day and reuses it.
- Groww allows **150 token requests per 24 hours** and **30 per minute** (account-wide, any key, any machine).
  Too many → `429 Too Many Requests`. The agent then **waits** (15 min, doubling, up to 6 h; until 06:00 IST for
  the daily cap) instead of retrying, and keeps working on Yahoo prices.
- Never loop `groww-token` / `groww-check`. `--force` skips the wait and can lengthen Groww's block.
- When Groww is unavailable the dashboard and emails use the **saved holdings** (`state/groww_holdings.json`),
  priced from Yahoo and marked "saved".
- TOTP login (`GROWW_API_KEY` + `GROWW_TOTP_SECRET`) needs no daily Approve; keep the server clock synced (it is).
- Every token request is counted in `state/groww_logins.jsonl` before more are allowed. If that file cannot be read (a folder in its place,
  no permission, not text) or a request could not be written down, **no token request is sent** and the dashboard and emails use the saved
  holdings, with a sentence saying why. Repair or remove the file (and restart the watch if it said a request could not be written down).
  A missing file just means no requests yet.
  **One failed write of the login log stops further Groww logins in THAT process until that process is restarted**, even after the disk or the
  file is fixed. The watch and the dashboard are two separate processes and each remembers on its own, so each may need restarting
  (`sudo systemctl restart` the watch service and the dashboard service). The Health page cannot show this for the watch: it reads the file
  (which can look fine) and the Groww panel's "this process" line shows only the dashboard's own state. A login log that could not be
  trimmed after a request was written is not that: the request stays counted, nothing is blocked, every line is kept and the trim is tried
  again at the next request (the dashboard's "this process" line says so while it is failing).

---

## 7. Running things through Claude Code

Open Claude Code in `C:\projects\Share Trade` and ask in plain words, for example:

| Ask Claude | What happens |
|---|---|
| "start the dashboard" | runs `python -m trading_agent ui` from the project's venv |
| "open the server dashboard" | runs `deploy\windows\open-server-dashboard.ps1` |
| "check the server" / "show the watch log" | `ssh` + `systemctl status` / `journalctl`, read-only |
| "update the server" | the one-line update from section 5 |
| "preview tomorrow's morning email" | `digest morning` on the server |
| "update coverage" | refreshes the coverage page |

Claude never sees your `.env` values: checks report only "filled / empty". Claude does not place real orders or
call Groww with your keys unless you explicitly ask for a specific live action.

---

## 8. Times (India vs Germany)

| Event | IST | Germany until 25 Oct 2026 (CEST) | Germany from 25 Oct (CET) |
|---|---|---|---|
| Groww token reset | 06:00 | 02:30 | 01:30 |
| Morning email | 09:00 | 05:30 | 04:30 |
| Market open | 09:15 | 05:45 | 04:45 |
| Market close | 15:30 | 12:00 | 11:00 |
| Evening email | 15:45 | 12:15 | 11:15 |

Markets are closed on weekends and NSE holidays; the agent knows the holiday list and sends nothing then.

---

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| `Identity file ... not accessible` | you ran a laptop command inside the server: type `exit`, run it in `PS C:\` |
| Dashboard tunnel: `bind ... address already in use` | a tunnel is already open: just browse to http://127.0.0.1:8788/ |
| "Groww refused a new login token (429)" | wait until the time shown; don't retry; see section 6 |
| Email not arriving | check Spam; with `onboarding@resend.dev` only your Resend account address gets mail |
| Holdings card says "saved" | Groww is unavailable right now; numbers use Yahoo prices |
| `.env` changes ignored | restart the services (section 5); if section 18 is installed also `trading-agent-app-bridge` |
| News tags missing | `news --check-tagger`; on the server `systemctl status ollama` |
| Alerts arrive twice | a watch runs on both laptop and server: stop one |

## 10. Before the first live trade

1. `groww-check` works on the server (holdings read, IP <server-ip>).
2. During NSE hours, run once on the server:
   `sudo -u agent .venv/bin/python -m trading_agent groww-check --live-test TATASTEEL --i-understand-real-orders`
   (places and cancels a 1-share limit order below the market and a 1-share GTT).
3. Only then consider `GROWW_LIVE_ORDERS=true`; `AUTO_TRADE=true` is a separate, later decision.
4. If you live in Germany long-term you may count as NRI: check with Groww or a tax adviser whether your account
   type is right before trading live.

---

## 11. One engine: the server (and what is left of GitHub Actions)

The Oracle server (`trading-agent-watch`) is the **only** engine: deals, stops, announcements, news, the two daily
emails and the paper forward test (once per trading day after the close, 16:10 IST; a claim file
`state/forward_<day>.claim` stops a restart from running it twice). `.github/workflows/routine.yml` no longer has a
schedule. It is a **manual dry run**: Actions, *trading-agent manual dry run*, **Run workflow**. It fetches deals and
prints what a check would do, with no Groww login, no Claude call, no email and no order.

**One-time steps after deploying this version**

1. On the server, update and restart:
   ```bash
   cd /opt/trading-agent && sudo -u agent git pull
   sudo -u agent .venv/bin/python -m pip install -r requirements.txt
   sudo systemctl restart trading-agent-watch trading-agent-dashboard
   ```
   (if the phone bridge is installed (section 18), add `trading-agent-app-bridge` to that command. The bridge also restarts itself within about a second when it sees `.env` change; a restart can take up to 4 1/2 minutes if an approval is in flight.)
2. Recreate the forward test (its state used to live only in the GitHub Actions cache), once:
   ```bash
   cd /opt/trading-agent
   sudo -u agent .venv/bin/python -m trading_agent forward --rebuild-from 2026-10-09 --universe NIFTYMIDCAP150
   ```
   It ranks the index members **on that date** (point-in-time membership from the NSE index notices; it stops with a
   clear message if that history only starts after the date), buys the top 20 in equal weights with the same charges
   at the close of 9 Oct 2026 and puts the same capital into MID150BEES, the way the first routine run did. Fills and
   the account start are stamped 9 Oct, not today. Every pick and the benchmark need a price bar dated exactly 9 Oct:
   a pick without one is left out and listed in the output (no older close is used); weekends and NSE holidays are
   refused. It refuses if a forward account already exists; add `--force` to delete that account and rebuild. Check
   with `... forward --status`. Days between 9 Oct and today have no daily point (the curves start again from the first
   server run). Use the same `--top` and `--capital` (default `PAPER_STARTING_CASH`) as before if you changed them.
   Also put `FORWARD_START=2026-10-09` in `/opt/trading-agent/.env` (it is in `.env.example`). The server never
   starts a fresh forward account silently: with no account it rebuilds from `FORWARD_START`, or, without that
   setting, does nothing and sends one `[FORWARD]` alert a day until you run the rebuild.
3. In GitHub, **Settings, Secrets and variables, Actions**: delete these secrets: `GROWW_API_KEY`,
   `GROWW_API_SECRET`, `GROWW_TOTP_SECRET`, `GROWW_ALLOWED_IP`, `GROWW_PROXY_URL`, `ANTHROPIC_API_KEY`,
   `RESEND_API_KEY`, `NOTIFY_WEBHOOK_URL`, `QUIVER_API_KEY`, `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` (the dry run
   uses none of them). Delete these variables: `AUTO_TRADE`, `GROWW_LIVE_ORDERS`, `GROWW_GTT_STOPS`,
   `MAX_SLIPPAGE_PCT`, `NOTIFY_EMAIL_TO`, `NOTIFY_EMAIL_FROM`, `FORWARD_UNIVERSE`. Keep `MARKET`, `INVESTORS`,
   `WATCH_INVESTOR`, `WATCH_SOURCE`, `PAPER_STARTING_CASH` if you set them (they only steer the dry run).
4. Optional: *Actions, Caches*: delete the old `trading-agent-state-*` caches.

If you ever see two engines (alerts arriving twice, Groww 429), check that nothing else runs `watch`.

---

## 12. Dead-man's switch (heartbeat)

If the server or the watch service dies, nothing tells you. Set `HEARTBEAT_URL` and a monitoring site will email you
when the pings stop. A separate heartbeat thread calls the URL **every 60 seconds, at any hour** (weekends too), with a 10
second timeout, and only while the watch loop is making progress (the loop stamps its progress between the steps of a
tick, so a long tick that keeps moving is not a stall). If the loop has not moved for 3 minutes in the market window
(09:15 to 15:30 IST on a trading day; 3 x the check interval if that is longer), or for max(3 x the check interval, 20
minutes) outside it, the thread sends `/fail` with "watch loop stalled N min" instead of an
ok ping, and a tick that raised sends `/fail` with the error text at once. The next healthy moment pings ok at once.
The loop marks progress between the steps of a tick and names the step it is in, so a stall reads "watch loop stalled
3 min in broker login" (steps: digest, market data, insider book, scheduled jobs, broker login, day brake, check,
then announcements, news and trailing stops once per stock, as "news RELIANCE", and live sync). Progress is marked per
stock because each stock's news read (12 s) and Ollama tagging (up to 120 s) can be slow at the open, so a long list of
stocks is busy, not stalled. The main check, which fetches the deals and may run Claude on anything new, is allowed 10
minutes before it counts as a stall. A step that runs longer than a minute is logged with its name:
`journalctl -u trading-agent-watch | grep "watch step"` shows which one it was and how long it took.
`/fail` is sent only to hc-ping.com addresses (or when `HEARTBEAT_FAIL=true`); other providers just stop getting
pings, which their own grace period turns into an alert. The URL and the bot token are never logged (redacted even
with `-v`), only "heartbeat ok" / "heartbeat failed". After changing `HEARTBEAT_URL` or the Telegram settings, restart
`trading-agent-watch` (the dashboard Settings dialog saves them to `.env` but the running service keeps its old ones).

**Free healthchecks.io check**

1. Sign up at https://healthchecks.io, **Add Check**. Name: `trading-agent-watch`.
2. **Period** 1 minute, **Grace** 2 minutes. (The service pings every minute around the clock, so a dead service is
   reported about 3 minutes after the last ping, at any hour. No schedule or cron setting is needed.)
3. **Integrations**: make sure *Email* has your address, and add the **Telegram** integration (healthchecks.io:
   Integrations, *Telegram*, follow its bot link) so a missed ping reaches your phone at once.
4. Copy the check's **ping URL** (`https://hc-ping.com/<uuid>`), then on the server:
   ```bash
   sudo -u agent nano /opt/trading-agent/.env     # add the line: HEARTBEAT_URL=https://hc-ping.com/xxxxxxxx-...
   sudo systemctl restart trading-agent-watch
   ```
   (The dashboard Settings dialog can set it too, but keep the URL out of screenshots.)
5. Within a minute the check turns green. Test it: `sudo systemctl stop trading-agent-watch`, wait about 3 minutes in
   market hours for the Telegram message and email, then start it again.

Better Stack and UptimeRobot heartbeat monitors work the same way: paste their heartbeat URL (it must be `https://`).

**"Too many open files" (`OSError: [Errno 24]`)**

A service starts with a limit on open files (1024 under systemd). Sockets, pipes and files all count. When the watch reaches
it, it cannot even open `state/state.json`, every tick fails, and the heartbeat gets a `/fail` with that text (this is what
the 20 Nov alert said). The process keeps running, so systemd does not restart it by itself. What the app does now:

- **The limit is lifted at start.** The watch and the dashboard raise their own soft limit to 65536 (or the hard limit if
  lower), and the unit files carry `LimitNOFILE=65536`. To take the unit files:
  `sudo cp deploy/systemd/trading-agent-watch.service deploy/systemd/trading-agent-dashboard.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl restart trading-agent-watch trading-agent-dashboard`
  (name the two files: `deploy/systemd/*.service` would also copy the phone API's unit over the installed one, which carries
  your own `APP_API_HOST` line).
- **The watch counts its open files every tick.** From half the limit it logs what they are, at most every 30 minutes:
  `journalctl -u trading-agent-watch | grep "open files"`. A line like `open files 600 of 65536: socket CLOSE_WAIT to
  203.0.113.10:443 x580, ...` names the leak: CLOSE_WAIT sockets are connections the other side has closed and this program
  never did, and the address says which service they go to. From 70% it tries one garbage collection and sends **one alert a
  day** (Telegram or email, whichever is set), then the log lines above say what holds the files.
- **The failure ping says what held them** when it can: `... Too many open files | open files 1019 of 1024: socket CLOSE_WAIT ...`
  (the last breakdown, since listing the handles needs a handle).

If the alert comes, restart the watch (`sudo systemctl restart trading-agent-watch`) and send the `open files` log lines.
To look by hand before restarting: `sudo ls -l /proc/$(systemctl show -p MainPID --value trading-agent-watch)/fd | awk '{print $NF}' | sed 's/[0-9]\+/N/g' | sort | uniq -c | sort -rn | head`.

---

## 13. Telegram alerts

With a bot token and a chat id every alert (deals, stops, news, orders) and both daily emails also go to Telegram:
the short summary and the key lines (portfolio total, buy ideas, holdings to watch), and the evening bulletin's chart
pictures as one album. A Telegram failure never stops an email. The token is part of Telegram's request URL, so it is
redacted (`bot***`) from every log line.

1. In Telegram, open **@BotFather**, send `/newbot`, pick a name and a username ending in `bot`. It replies with a
   token like `123456789:AAH...`. Keep it secret.
2. Open your new bot and press **Start** (send `/start`). A bot can only message people who started it.
3. Get your chat id: open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser (put the token in) and find
   `"chat":{"id":123456789`. A group id is negative (`-100...`); a public channel can use `@channelname` (add the bot as
   an admin). Do this on a private computer: the URL contains the token.
4. On the server:
   ```bash
   sudo -u agent nano /opt/trading-agent/.env
   #   TELEGRAM_BOT_TOKEN=123456789:AAH...
   #   TELEGRAM_CHAT_ID=123456789
   sudo systemctl restart trading-agent-watch
   ```
   `TELEGRAM_ALERTS=false` (or the dashboard's *Telegram alerts* switch) turns it off without removing the token.

---

## 14. Email that lands in the inbox: your own sender domain

With Resend's test sender (`onboarding@resend.dev`) mail only reaches your own Resend address and is easily marked as
spam. With a verified domain, the agent also adds the `List-Unsubscribe` and `List-Unsubscribe-Post` headers (Gmail and
Yahoo expect them). It does so only when `NOTIFY_EMAIL_FROM` is not on `resend.dev`.

1. resend.com, **Domains, Add Domain** (a subdomain such as `mail.yourdomain.com` is best).
2. Add the DNS records Resend shows at your DNS host: **SPF** (a `TXT` record on the `send` subdomain), **DKIM** (a `TXT`
   record named `resend._domainkey`), and the MX record for bounces. Press **Verify** until it shows *Verified*.
3. Add **DMARC** as a `TXT` record named `_dmarc.yourdomain.com`. Start in monitoring mode:
   `v=DMARC1; p=none; rua=mailto:you@yourdomain.com`. After two to four weeks of clean reports (everything passes SPF
   and DKIM) change it to `p=quarantine`.
4. In `.env`: `NOTIFY_EMAIL_FROM=Trading Agent <agent@mail.yourdomain.com>`, then restart the watch service.

Note: the headers are `List-Unsubscribe: <mailto:...>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. A
mailto-only `List-Unsubscribe` with the `-Post` header is not RFC 8058 one-click (that needs an https URL that accepts
the POST); it still gives Gmail and Yahoo an unsubscribe address, but do not count on the one-click button. These are
single-recipient alerts to yourself, so this is a deliverability nicety, not a mailing-list feature.

Subjects stay plain and free of promotional words (no "free", "offer", "!!!"); a test lists the current ones.

## 15. Phone access (Tailscale)

The dashboard only answers to `127.0.0.1`, `localhost` and `[::1]` (with or without its port). A request with any other
`Host` header gets HTTP 421: that is what stops a malicious website from reaching the dashboard through DNS rebinding.
To use it from a phone, run `tailscale serve` on the machine (it proxies `https://<host>.<tailnet>.ts.net` to
`127.0.0.1:8787`) and add that exact name to `.env`:

    TA_ALLOWED_HOSTS=box.tail1234.ts.net

Several names are comma separated; wildcards are refused. Restart the dashboard after editing. Every POST must also be
JSON and same-origin: a browser's `Origin` must match an allowed host, and `X-Forwarded-Host` / `X-Forwarded-Proto` are
trusted only from a proxy on localhost and only for an allowed host. Page loads and API reads from another site are
refused too (`Sec-Fetch-Site`).

---

## 16. Pre-market check, clock, circuit breaker and backups

**Pre-market check (the canary).** At 08:30 IST on trading days the watch service reads NSE, BSE, Yahoo, NSE's archive
files, the server clock, and (with an already cached token only) your Groww holdings, order list and available cash. It
never places an order and never asks Groww for a new token. The result is `state/integration_check.json`; the dashboard
shows `Integration: ok 08:30 · 9 passed` beside the freshness chip (steps with nothing to check are said as skipped, for example
`· 2 passed, 5 skipped`, and never counted as passed), and the morning email carries `Pre-market check: ok: 9 passed, 3 skipped`
or `FAILED: ...` (a result file that cannot be read says so; section 16c). If a step fails, or the check has not run by 09:10, `state/canary_failed.json` is written: **automated
buys are refused** (the agent's paper and live buys and any live Groww buy) with the reason `pre-market check failed:
<steps>`, an amber banner shows on the dashboard, and one alert goes out by email, webhook and Telegram. Sells and stop
exits are never blocked. It clears on the next passing run. To clear it after fixing the cause:

```bash
sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent integration-check
```

(or the *Run integration check* button in Settings). Turn the whole thing off with `INTEGRATION_CHECK=false`.

**Server clock.** Groww TOTP logins need a correct clock. At start-up, and as a pre-market step, the service reads
`timedatectl show -p NTPSynchronized` and the offset from `timedatectl timesync-status` or `chronyc tracking`; it fails
when NTP is not synchronised or the offset is over 1 second (one alert a day). Fix: `sudo timedatectl set-ntp true`,
then restart `trading-agent-watch`. On Windows nothing is checked.

**NSE / Yahoo circuit breaker.** After 3 refusals in a row (403, 429, 5xx, a timeout) NSE calls are skipped for 30 s, then
60 s, then 300 s instead of retried, and resume after the first success; the log says `NSE connection degraded` and
`NSE connection recovered` once each, and the dashboard chip shows `NSE degraded`. Yahoo history fetches work the same way.

**Backups.** Every save of `state/state.json` first keeps the old file as `state/state.json.bak`. Once a trading day after
the close (16:00 IST) the watch service copies `state/*.json` and the price archive (`state/prices/archive.sqlite`, via
SQLite's backup API) into `state/backups/YYYYMMDD/`, and keeps 30 days. `.env` and anything with "token" or "secret" in
its name are never copied. **Restore:**

```bash
sudo systemctl stop trading-agent-watch trading-agent-dashboard
cd /opt/trading-agent/state
ls backups                                   # pick a day
sudo -u agent cp backups/20261012/state.json state.json          # or any *.json from that folder
sudo -u agent cp backups/20261012/archive.sqlite prices/archive.sqlite
sudo systemctl start trading-agent-watch trading-agent-dashboard
```

If only the latest save went wrong, `cp state.json.bak state.json` is enough.

---

## 16b. The new laptop shell (`/next`)

The new shell is served at `/next`, beside the current dashboard, which is unchanged. It is read-only except its Stop button.
Stop is the real kill switch: it asks you to type HALT, then stops all trading by the agent. Stop-losses already placed at the
broker stay in place. The shell cannot undo a stop. The only way to release it is `python -m trading_agent kill-switch --release`,
run on the server.

---

## 16c. Stopping, the word OFF and what Health says (stage 9, part A)

This section says in plain words what the engine now does. It is built in the server, so it holds on the current dashboard and
will hold on the new one too. Nothing here switches anything on: after you update, the settings you had are the settings you have.

### The typed word OFF

Some settings guard you against a loss. Moving one of them to its less safe position needs the typed word **`OFF`** (capitals, no
spaces; `off`, ` OFF` and `Off` are refused). The server checks it, not the page. The eight safeguards, and the market switch:

| Safeguard (setting) | Less safe position, which needs `OFF` |
|---|---|
| Price-band filter (`PRICE_BAND_FILTER`) | switched **off** |
| ASM/GSM filter (`ASM_GSM_FILTER`) | switched **off** |
| Results blackout (`RESULTS_BLACKOUT_FILTER`) | switched **off** |
| Pledge filter (`PLEDGE_FILTER`) | switched **off** |
| Pre-market check and its buy block (`INTEGRATION_CHECK`) | switched **off** |
| GTT stop-losses at Groww (`GROWW_GTT_STOPS`) | switched **off** |
| T1 guard (`GROWW_SELL_T1`) | switched **on** (live sells may then include T1 shares: short-delivery risk) |
| DDPI warning (`GROWW_DDPI_CONFIRMED`) | switched **on** (it silences the daily "sells may be rejected" warning) |
| Market (`MARKET`) | changed from India to US (that drops the price-band list, the four Indian filters and the pre-market block) |

Two of these are risky **when ON**, not when off: the T1 guard and the DDPI warning. Moving a safeguard to its safe position needs
no word. In the dashboard's Settings, press Save; if a word is needed, a box "Type OFF to switch a safeguard off" appears with the
server's sentence ("This save switches off ... Type OFF to confirm, or leave them on."); type the word and press Save again. The box
is emptied every time it closes or a save fails, so an old word is never reused.

How the server decides: from the saved `.env` file, not from what the page sent. A save that leaves every safeguard where the file
already has it needs no word, so an unrelated save (a new email time) never asks. A file already in a less safe position is not
"switched off again". The file is read the two ways the watch may read it (exactly, as on Linux; and with names in any case, as on
Windows), and a change counts if either reading shows it. If real orders are on by themselves (section 3, the word `REAL`), `REAL` is
asked for first and then `OFF`; one does not stand in for the other. `GROWW_LIVE_ORDERS` still cannot be changed from any dashboard.

### While trading is stopped (the kill switch)

When Stop (the kill switch) is on, the server refuses everything that would let more money be traded. The answer is the stop's own
sentence ("HALT is set since ...: refusing to ... Release with: `python -m trading_agent kill-switch --release`"), and **no word lifts it**:

- **Refused:** enabling real orders on the Approvals card (even with `ENABLE`); raising the approvals budget (even with `RAISE`);
  raising the per-order limit; a Settings save that switches automatic trading on; a Settings save that moves any safeguard above (or
  the market to US) to its less safe position (even with `OFF`). On top of this, as before: placing or approving an order, closing or
  selling a practice position, copying or resetting the practice account, the Groww connection test, a Groww refresh, resetting the
  seen deals, and starting the pre-market check.
- **Still works:** the Stop button itself; disabling real orders (back to the practice run); lowering the budget or the per-order limit;
  posting the current value to cancel a waiting raise; rejecting an offer; and every Settings save that does not add risk: switching
  automatic trading off, moving a safeguard to its safe position, alerts, Telegram, the investors, the daily emails.
- **Releasing a stop** is still only `python -m trading_agent kill-switch --release` on the server. The dashboard, the phone and
  Telegram cannot do it.
- A stop file that cannot be read still counts as a stop.

**A raise that is already waiting when Stop is pressed is cancelled.** While trading is stopped, a waiting raise of the budget or of the
per-order limit is never applied: the engine cancels it (when Stop is engaged, when it is released, and at every read of the budget while
stopped). On Stop the cancel runs last, after everything that stops trading (the file, the watch, the Groww orders, the token, the alert), and waits at most one second for the budget file; if it cannot, the next read of the budget cancels the raise and leaves a plain note on the approvals card ("A waiting raise to ₹X was cancelled at <time> IST because trading was stopped. Ask
again after release."). Stop never raises or lowers a limit, and after release nothing is restored: ask again if you still want it. One rare
exception: if the budget file is damaged or locked both when Stop is pressed and when it is released, and nothing read the budget in between,
the raise can still be waiting; look at the approvals card after releasing. Orders themselves stop too, because every order path refuses
while stopped.

### The approvals limits: RAISE and the 10-minute wait

On the Approvals card (section 8): **lowering** the budget or the per-order limit is at once and needs no word. **Raising** either needs the
typed word `RAISE` (the budget's word, and now the per-order limit's too) and takes effect only after **10 minutes**. While it waits the
card says so ("raise to ... at ... IST" for the budget, "per-order raise to ...% (...) at ... IST" for the limit) and shows **Cancel the waiting per-order raise**; to cancel a waiting budget raise
save the current budget. The per-order limit is never above 20 % of the budget: a raise that is above it when its wait ends lands at
the cap, and the card says so. A damaged waiting raise (for example one with no time zone) makes the budget file unreadable: new buys
are off and sells stay allowed, as for any damaged budget file.

### What the Health page says now

Health no longer looks fine because something is missing or broken. Each source has one of these words (the engine decides, the page
only shows it):

| Word | Meaning |
|---|---|
| failing | the last run failed, or the watch heartbeat is far too old while the market is open |
| **unreadable** ("file unreadable") | a status file exists but cannot be read (damaged, not text, a folder). The row names the file |
| **unknown** | nothing is known: for example the watch service has never written a heartbeat on this machine, or its heartbeat is dated more than 2 minutes in the future so its age cannot be told |
| **late** | it ran, but not as recently as it should |
| ok | fine |
| not configured | switched off by you |

The count of things **that need you** is `failing + unreadable + unknown + late`, worked out by the engine and shown on the Health
tab, its badge and the "What needs you today" chip. Notes:

- The **watch service** stays on the page after the market closes, as "Market closed. Last seen 19:58 IST (2 min ago)." It turns **late**
  when its heartbeat is older than the red line (at least 15 minutes) even outside market hours, because it also runs the emails and
  the evening data.
- The **pre-market check** shows what it did: "2 passed, 5 skipped" (and "1 failed, 1 passed, 5 skipped"). Skipped steps (for example Groww
  with no cached token, BSE off, the Claude step off) are shown as skipped and never counted as passed. A result file that cannot be
  read shows "result file unreadable", never "not run yet".
  A damaged result file counts as **no result** for the buy block: with real orders on, after 09:10 on a trading day, new buys stay off
  ("pre-market check has not passed today") and the failure file is written, until a good check runs. This is on purpose (it fails closed).
- **Current behaviour, not changed:** a run whose steps were *all* skipped still counts as a pass for the buy block, so it lifts a
  pre-market buy block (it now reads "0 passed, 5 skipped"). The owner is deciding about that one.
- A pre-market failure file that cannot be read **does** block buys exactly as a sound one does. The flag, sound or damaged, holds: the agent's own automated buys (its order tool, whether the account behind it is the practice account, paper or real), real Groww buys and approved offers; it never holds a sell. It does NOT hold a buy you place yourself on the practice account (the dashboard's practice form and Telegram go through `runner.practice_gate`, which checks only the stop, the day brake and the early opening window).
  The reason reads: "the pre-market failure record could not be read; buys are held until the pre-market check passes
  again or the file is repaired". A passing check removes it; if it is a folder or cannot be removed, the reason says to repair it by hand
  (`rm -r state/canary_failed.json` or rename it). The health row says it is unreadable.
- The Groww panel says only what the saved token's times show. Nothing on this page calls Groww to ask whether the token works.
- The phone's system feed carries the same words.

### Alert addresses are checked

Settings saves one plausible email address for `NOTIFY_EMAIL_TO` and an `https` address for `NOTIFY_WEBHOOK_URL`. Both refuse hidden
characters (control characters, zero-width marks, direction marks). The webhook also refuses a user name or password in the address and a
host that is this computer or a private network, that is: `localhost`; names ending `.localhost`, `.local`, `.internal`, `.lan` or `.home.arpa` (and those words alone); any single-label name with no dot (a name on the local network, such as `router`); an IP address in a loopback, private, link-local, unspecified, multicast or carrier range (`100.64.0.0/10`, which includes every Tailscale `100.x` address) and the deprecated site-local IPv6 range; an IPv4 address written inside an IPv6 one (mapped, NAT64, 6to4, SIIT and IPv4-compatible forms) when that IPv4 address is one of those; the old whole-number and hex spellings of an IPv4 address; and any `%` in the host part.
A tailnet `*.ts.net` name is accepted while a `100.x` tailnet address is refused: the check is on the text only, and a name that merely ends in `.ts.net` looks like any public name (nothing is looked up), whereas a `100.64.0.0/10` address is recognised as a private range on sight. So a `*.ts.net` name that points at a private address is **not** caught, exactly like any public name that does. These are text checks: a public name that points at a private address is **not**
caught. A value already saved is accepted unchanged, so a file with an old odd value still loads and saves.

### After merging this

1. Let the server take it (section 5: the self-update runs every 15 minutes and waits out market hours), or run the update by hand
   (the update script, or the one-line `git pull` and restart in section 5). Restart `trading-agent-watch` and `trading-agent-dashboard`, and
   `trading-agent-app-bridge` too if the phone bridge is installed (section 18).
2. **Once, on the Windows laptop:** the two scripts in `deploy\windows` need your server address. In PowerShell run
   `setx TRADING_SERVER_IP "<server-ip>"` (your real address in place of `<server-ip>`), then close that window and open a new one.
   Without it they stop and say so.
3. Open the Health tab. Rows may now read **unknown** or **unreadable** where they used to look fine (for example a watch service that
   has not written a heartbeat). That is the honest state; fix the cause, do not ignore it.
4. In Settings, switching a filter off now asks for `OFF`. Nothing you saved earlier changes.
5. Before real approvals are ever relied on, the section 8 checklist **"Before relying on this: place one tiny real order and record
   Groww's real answers"** still applies, and trading must not be stopped while you do it (a stop refuses the order).

---

## 17. Phone app (read-only, stage 1)

The phone app reads `state/app/` through a separate web service (`trading-agent-app-api`). That service sees only the
Python environment, the package code and `state/app/`; the keys file and the Groww token do not exist inside it. For
reaching the server from the phone over Tailscale, step 4 below gives the one recommended way (the `tailscale serve` of section 15 is for the dashboard, not for this service).

1. Pull the merged code: `cd /opt/trading-agent && sudo -u agent git pull`.
2. The venv's Python is the uv-managed interpreter under the agent's home, so the unit uses `ProtectHome=tmpfs` (the
   whole of `/home` is hidden) and binds back only `/home/agent/.local/share/uv/python`, read-only. Check where the
   interpreter really is: `sudo -u agent readlink -f /opt/trading-agent/.venv/bin/python` (it must be under
   `/home/agent/.local/share/uv/python/`; if not, edit the second `BindReadOnlyPaths=` line in the unit to that
   folder). With a plain `ProtectHome=true` the service fails to start with `status=203/EXEC`. If you installed a
   test override earlier at `/etc/systemd/system/trading-agent-app-api.service.d/python-home.conf`, delete it
   (`sudo rm -r /etc/systemd/system/trading-agent-app-api.service.d`) once the unit file has these lines.
3. Create the folders as `agent` BEFORE starting the unit. The unit's mount rules need all of them to exist: its unit hides
   the folder `requests` (nothing in it is ever shown to this service), and with any of them missing the service does not
   start at all and `systemctl status trading-agent-app-api` says `status=226/NAMESPACE`. Section 18 uses the same folders
   for Stop and Approve; make them now so that this section can be followed on its own:

       sudo -u agent mkdir -p /opt/trading-agent/state/app/requests/stop /opt/trading-agent/state/app/results
       sudo chmod 700 /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/requests/stop /opt/trading-agent/state/app/results
       stat -c '%U %a %n' /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/requests/stop /opt/trading-agent/state/app/results

   All four lines must start with `agent 700` (use your service user's name instead of `agent` if it is different). If
   `state/app` or one of these folders is ever deleted and made again (a restore, a manual fix), restart
   `trading-agent-app-api` afterwards (and `trading-agent-app-actions` if you use section 18): a service's view of a folder is
   fixed when it starts, and keeps pointing at the old deleted one.
4. Install the unit: `sudo cp deploy/systemd/trading-agent-app-api.service /etc/systemd/system/`. The unit file says
   `APP_API_HOST=127.0.0.1` (only this machine). To let the phone in over Tailscale, do NOT edit the unit file (an update would
   undo it): make a small override file instead. `tailscale ip -4` prints the server's Tailscale address (for example
   `100.101.102.103`); then run `sudo systemctl edit trading-agent-app-api`, type exactly this in the editor that opens (with your
   own address), save and close it:

       [Unit]
       After=tailscaled.service
       [Service]
       Environment=APP_API_HOST=100.101.102.103

   Then `sudo systemctl daemon-reload`, `systemd-analyze verify /etc/systemd/system/trading-agent-app-api.service` and
   `systemd-analyze security trading-agent-app-api`, then `sudo systemctl enable --now trading-agent-app-api`. Do not use
   `tailscale serve` for this port (section 18, step 4 says why). **Never put a public address there.**
5. Prove the isolation: `PID=$(sudo systemctl show -p MainPID --value trading-agent-app-api)`.
   `sudo nsenter -t $PID -m ls -A /opt/trading-agent` must list only `.venv`, `trading_agent`, `state`.
   `sudo nsenter -t $PID -m ls -A /opt/trading-agent/state` must list only `app`; `sudo nsenter -t $PID -m ls -A /opt/trading-agent/state/app` must list only the app files (and, once section 18 is in use, the `requests` folder may be listed but must be empty or say `Permission denied` when opened). Anything else: stop the service.
6. Create the phone's secret, only the owner, in their own terminal (it is printed once; never paste it into a chat):
   `sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent app-device --state-dir /opt/trading-agent/state add phone`
7. Enabling the feed is a separate step, only on the owner's explicit word: set `APP_FEED=true` in the server's `.env`,
   `sudo systemctl restart trading-agent-watch`, then during market hours check that
   `/opt/trading-agent/state/app/app_feed.json` exists and that an authenticated request to `/v1/health` answers.
8. Revoke a lost phone: `sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent app-device --state-dir /opt/trading-agent/state revoke phone`.
9. Run every `app-device` command as the same user the services run as (`sudo -u agent ...`, as above). The devices file and its lock file in `state/app` are private to whoever created them; if they were created as root, the bridge cannot store a phone's key. Fix: `sudo chown agent state/app/app_devices.json state/app/app_devices.lock` (use the service user's name).

### Groww live prices (optional, read-only)

`LIVE_PRICES=true` (with `APP_FEED=true`, Groww linked, a Groww plan that includes Live Data) makes the watch service call
Groww's `live-data/ltp` once a minute (`LIVE_PRICES_EVERY_S`, minimum 30) while the NSE is open, for the holdings in the
feed (up to 50 per call; BSE-only holdings stay on Yahoo), and write `state/app/live_prices.json`. The dashboard uses it
for a holding's price only while the file is under 180 s old and shows "Groww live · as of HH:MM IST"; otherwise Yahoo's
delayed price. Load: 1 Live Data call a minute (limit 300/min, shared with quote/ohlc). No token is created by it beyond
the one the feed already uses. A failure (no Live Data plan, 401/403/429, cool-down) logs one warning and backs off up to
10 minutes; nothing else changes. While it is on, the same fresh prices also feed the dashboard's sell preview, copy-to-practice,
digest preview and the Telegram bot's display; that is display and practice orders only, never a trading decision (the agent
keeps its own Yahoo/Groww reads). To turn it off set `LIVE_PRICES=false` and restart `trading-agent-watch`.

Gate checklist before relying on it:

- Alert when the feed's `window_end` date is not today on a trading day: a dead watch reads "closed, not stale" the next morning.
- The 150-login cap is unaffected: the feed reuses the cached token, it does not log in.
- Revoking a phone works (step 8) and the revoked secret gets 401.

## 18. Phone app: stop and approve

Section 17 gave the phone a way to **look**. This section gives it a way to **act**: press Stop, and approve or reject an
offer, with your fingerprint. It is made of three small services. Read this paragraph first.

| Service | What it does | What it can never do |
|---|---|---|
| `trading-agent-app-api` (section 17) | Shows the phone what is on the server. Answers questions only. | Change anything. |
| `trading-agent-app-actions` | Checks the phone's secret and writes one small request file into `state/app/requests`. | Place an order, stop trading or read your keys: it has no keys and cannot see `.env`. |
| `trading-agent-app-bridge` | Reads the request files about once a second and does what they ask, using the same code as the dashboard's Stop and Approve buttons. | Log in to Groww just to show you something, or release a stop. |

**Updating the server switches none of this on.** An update only restarts these services if you already started them with
the steps below. Until then the phone can look and nothing else.

**Nothing here makes real orders easier.** Real orders still need everything in the section "Approving real orders yourself (LIVE_APPROVAL)" at the end of this
file (the scorecard, the word ENABLE typed on the dashboard's Approvals card). The phone only adds one more place to press the same button, and it
needs your fingerprint to do so.

The bridge can only write inside `/opt/trading-agent/state` (its unit makes the rest read-only), so `STATE_DIR` in `.env`
must stay there, which is the default, while the phone services are used.

### Steps

1. **Update the server and its two libraries.** The libraries are `cryptography` (checks your fingerprint's signature) and
   `segno` (draws the pairing code in the terminal). The automatic update installs them for you. To do it by hand:
   `cd /opt/trading-agent && sudo -u agent git pull && sudo -u agent .venv/bin/python -m pip install -q -r requirements.txt`

2. **Make the folders** the services use, owned by `agent`, private to it (do this BEFORE starting a service; the
   actions service needs the first one to exist). Section 17 step 3 already made them; running this again changes nothing
   that is right:

       sudo -u agent mkdir -p /opt/trading-agent/state/app/requests/stop /opt/trading-agent/state/app/results
       sudo chown agent:agent /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/results /opt/trading-agent/state/app/requests/stop
       sudo chmod 700 /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/results /opt/trading-agent/state/app/requests/stop
       stat -c '%U %a %n' /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/results /opt/trading-agent/state/app/requests/stop

   (Use your service user's name instead of `agent` if it is different.) All four lines must start with `agent 700`. (`requests/stop` is where Stop requests go: the bridge reads it first on every pass, so a Stop is never lost behind a pile of other requests.) If a folder is ever deleted and made again, restart BOTH
   `trading-agent-app-api` and `trading-agent-app-actions` afterwards (each one's view of its folders is fixed when it starts):
   `sudo systemctl restart trading-agent-app-api trading-agent-app-actions`.

3. **Install the three units and check them.** (The actions unit has the same Python-folder line as section 17, step 2: if `readlink -f`
   there showed another folder, change the `BindReadOnlyPaths=/home/agent/...` line in it to that folder too. The read service's
   unit file gained the same protection lines as the actions unit in this release, so it is installed again here.)

       cd /opt/trading-agent
       sudo cp deploy/systemd/trading-agent-app-api.service deploy/systemd/trading-agent-app-actions.service deploy/systemd/trading-agent-app-bridge.service /etc/systemd/system/
       sudo systemctl daemon-reload
       systemd-analyze verify /etc/systemd/system/trading-agent-app-api.service /etc/systemd/system/trading-agent-app-actions.service /etc/systemd/system/trading-agent-app-bridge.service
       systemd-analyze security trading-agent-app-api
       systemd-analyze security trading-agent-app-actions
       systemd-analyze security trading-agent-app-bridge

   `verify` must print nothing about these three files. `security` prints a table for each. Measured on copies of the unit files
   (systemd 255): the read service scores **1.4 (OK)**, the actions service **1.4 (OK)** and the bridge **3.5 (OK)**; anything above 2.5
   for the first two means a line was lost when you edited a file. The bridge has to reach Groww, Yahoo and NSE and write `state/`,
   so it scores higher. Do not change the bridge's `TimeoutStopSec=270` or its `KillSignal`/`KillMode` lines (step 11 says why).
   If you made the override for the read service in section 17, step 4, it is kept (it lives in its own file).

   These units only let your own machine and the Tailscale network connect (`IPAddressDeny=any` with `IPAddressAllow=...`). systemd
   can only enforce that if the kernel supports it; if not, it only WARNS and still starts the service. So after you have started the
   services (step 5), run

       sudo journalctl -b | grep -i "IP firewall"

   No output means the address allow-list is enforced. A warning line means it is **not active on this server**: the services still run,
   but the Tailscale access rules of step 4 are then the only network limit, so do them carefully. (What exactly the warning says
   differs between systemd versions; any line about the IP firewall counts.) I could not run systemd where this was written, so what
   happens on a server without the feature is as systemd's documentation describes it: not verified here.

   **The folders must exist before the units start** (step 2). `InaccessiblePaths=` has no "-" on purpose: with a folder missing the
   service does not start at all, and `systemctl status trading-agent-app-api` (or `-actions`) shows `status=226/NAMESPACE`
   ("Failed to set up mount namespacing") instead of running without the protection. The fix is step 2 (make the folders, then
   `sudo systemctl restart` the service).

4. **Choose the address both phone services listen on: the server's Tailscale address, nothing else.** Both unit files say
   `127.0.0.1` (only this machine). Make an override file for each (an update of the unit files then never undoes it).
   `tailscale ip -4` prints the address (for example `100.101.102.103`). Run

       sudo systemctl edit trading-agent-app-actions

   and in the editor that opens type exactly this (with your own address), then save and close:

       [Unit]
       After=tailscaled.service
       [Service]
       Environment=APP_ACTIONS_HOST=100.101.102.103

   (`After=tailscaled.service` makes the service wait for Tailscale at boot. If it still starts before Tailscale has given the server
   its address, it cannot listen on it and stops with an error; the unit then tries again every 30 seconds (`Restart=on-failure`,
   `RestartSec=30`) until Tailscale is up, so no action is needed.)

   Then do the same for the read service, as in section 17 step 4 (`sudo systemctl edit trading-agent-app-api`, with
   `Environment=APP_API_HOST=100.101.102.103`). Run `sudo systemctl daemon-reload`. **Never put a public address there.** Neither
   port (8788 and 8789) may be open to the internet.

   **Do not use `tailscale serve` for ports 8788 and 8789.** Behind it every phone looks like the same caller (the services would
   only see `127.0.0.1`), so the services' limits on wrong guesses and on request counts would be shared by every phone.
   (Section 15's `tailscale serve` is for the dashboard only.)

   **Then limit who on your Tailscale network can reach these two ports to your phone.** Tailscale's rules only ever ALLOW. A new
   rule for your phone changes nothing while the default rule that lets every device reach every device is still there. So, in the
   Tailscale admin page (<https://login.tailscale.com/admin/acls>, "Access controls"):

   1. **Replace** the default allow-everything rule (`"src": ["*"], "dst": ["*:*"]`); do not just add to it.
   2. Keep an explicit rule so that your own laptop can still reach this server (ssh, and the dashboard's port from section 15).
   3. Add the rule that lets only your phone reach ports 8788 and 8789 of this server.

   A minimal example of the `"acls"` list. Use the devices' Tailscale addresses (`tailscale ip -4` on each device prints it; here
   100.101.102.103 is the server, 100.111.112.113 your phone and 100.121.122.123 your laptop) or `tag:` names, not bare device names:

       "acls": [
         {"action": "accept", "src": ["100.121.122.123"], "dst": ["100.101.102.103:22,<the dashboard's port>"]},
         {"action": "accept", "src": ["100.111.112.113"], "dst": ["100.101.102.103:8788,8789"]}
       ]

   The exact wording of rules changes over time: follow Tailscale's own help page if the editor refuses this example. The admin page's
   preview (next) is the real check, not this text.

   4. Then check it with the admin page's own rule preview (the "Preview rules" tab, or the policy editor's tests): pick a device that is
      NOT your phone and see that it cannot reach this server's ports 8788 and 8789, and that your laptop still reaches port 22.

   **A mistake here can lock you out of ssh over Tailscale.** Keep another way in (the hosting provider's console, or ssh on the
   public address if you have one) open until you have tested the new rules, and do not close that way in before you have seen your
   laptop get in over Tailscale with the new rules saved.

   Use the matching `--server http://100.101.102.103:8789` address in step 7.

5. **Start the bridge first, then the actions service:**

       sudo systemctl enable --now trading-agent-app-bridge
       sudo systemctl enable --now trading-agent-app-actions
       systemctl is-active trading-agent-app-bridge trading-agent-app-actions

   It must print `active` twice. If not: `sudo journalctl -u trading-agent-app-bridge -n 50 --no-pager` (and the same for
   `-actions`). Run the installer again now, so that the next automatic update may restart the two new services:
   `cd /opt/trading-agent && sudo bash deploy/install-self-update.sh` (without it the next `/update` is refused with "not allowed to restart").
   Both phone services are limited to 64 threads (`TasksMax=64`) and 256 MB. They serve at most 48 connections at once and at most 8
   from any one address, give each request 10 seconds in all, and close an extra connection at once. So one misbehaving device
   cannot hold more than 8 of the 48 connections and cannot keep your Stop out on its own. Several devices together still could,
   which is why the access rules of step 4 (only your phone reaches these two ports) matter. The dashboard's Stop button, the
   Telegram bot and the server command always remain.
   Restart the read service too, so it runs with its new unit file: `sudo systemctl restart trading-agent-app-api`.

6. **Prove the actions service is shut in.** It must not see `.env` or the Groww token, and may write only into
   `state/app/requests`:

       PID=$(sudo systemctl show -p MainPID --value trading-agent-app-actions)
       sudo nsenter -t $PID -m ls -A /opt/trading-agent
       sudo nsenter -t $PID -m ls -A /opt/trading-agent/state
       sudo nsenter -t $PID -m cat /opt/trading-agent/.env
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/state/app/probe
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/state/app/requests/probe
       sudo rm -f /opt/trading-agent/state/app/requests/probe
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/state/app/requests/stop/probe
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups rm /opt/trading-agent/state/app/requests/stop/probe

   Expected, line by line: the first lists only `.venv`, `state`, `trading_agent`; the second lists only `app`; the third
   says `No such file or directory`; the fourth says `Read-only file system`; the fifth prints nothing (it worked: this is
   the one place it may write). The last two lines, which make a file inside `requests/stop` and remove it again, must also print
   nothing: that is the folder your Stop requests are written into, so if either says `Read-only file system` or `Permission
   denied`, a Stop from the phone could not be written (check step 2, restart the actions service, and do not go on). Also `sudo nsenter -t $PID -m ls -A /opt/trading-agent/state/app/results` must show nothing
   (the results folder is hidden from this service). Anything else: `sudo systemctl stop trading-agent-app-actions` and do not go on.

   And for the read service, which must see no request files and write nothing:

       PID=$(sudo systemctl show -p MainPID --value trading-agent-app-api)
       sudo nsenter -t $PID -m cat /opt/trading-agent/.env
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/state/app/probe
       sudo nsenter -t $PID -m ls -A /opt/trading-agent/state/app/requests
       sudo grep Seccomp: /proc/$PID/status

   Expected: `No such file or directory`; `Read-only file system`; nothing listed (it may say `Permission denied`); and `Seccomp:	2`
   (the system-call filter is on). The same last line for the actions service (`trading-agent-app-actions`) must also say `Seccomp:	2`.
   An authenticated request to `/v1/health` must still answer (the Python program runs fine under the filter).

   Then the same kind of proof for the bridge, which must never be able to change `.env` or the code (it may write only
   `state/`). `touch` makes a harmless empty file; do not use `echo >> .env`:

       PID=$(sudo systemctl show -p MainPID --value trading-agent-app-bridge)
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/.env-probe
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/trading_agent/probe
       sudo nsenter -t $PID -m setpriv --reuid=agent --regid=agent --init-groups touch /opt/trading-agent/state/probe
       sudo rm -f /opt/trading-agent/state/probe

   The first two must say `Read-only file system`; the third prints nothing. If either of the first two worked, remove the
   probe file it made and stop the bridge: the unit lost its `ReadOnlyPaths=` line.

7. **Pair a phone.** Run this as the service user, in your own terminal, and look at the screen yourself (it prints the
   phone's secret and a square code):

       cd /opt/trading-agent
       sudo -u agent .venv/bin/python -m trading_agent app-device --state-dir /opt/trading-agent/state add pixel --server <ADDRESS>

   `<ADDRESS>` is the address the phone will use to reach the **actions** service, as chosen in step 4: the Tailscale address,
   `--server http://100.101.102.103:8789` (your own `tailscale ip -4`, port 8789, plain `http`: the traffic is inside Tailscale's
   encrypted tunnel). The phone must be able to reach **both** the read service (port 8788) and the actions service (port 8789)
   over Tailscale, so the pairing code carries both addresses: `server=` (the actions service) and `api=` (the read service).
   The read address is taken to be the same address on port 8788; only if yours is different, add it yourself:
   `--api http://100.101.102.103:8788`. The name you give the phone is 1 to 40 ordinary characters with no space at the
   start or end; the command says so and adds nothing if it is not.

   Use the name you like instead of `pixel`. **Anyone who can see that code or the secret can pair as your phone: do not
   photograph it, paste it into a chat or run this on a shared screen.** In the app, start pairing, scan the code, and set
   the fingerprint lock when it asks. **As soon as the phone has paired, type `clear` and press Enter, so the secret is not left on
   the screen** (and close the terminal window if it keeps a history of what was shown). You have **10 minutes**; if they pass, the app says "The pairing time has passed":
   run `sudo -u agent .venv/bin/python -m trading_agent app-device --state-dir /opt/trading-agent/state pair-again pixel --server <ADDRESS>`
   and scan again. **`pair-again` gives the phone a NEW secret** (the old one stops working at once, and the old key is forgotten),
   and prints the new secret and code exactly as `add` did.

   **Then confirm the phone's key on the server. Until you do, the phone can read, reject an offer and press Stop, but it
   cannot approve anything.** After pairing, the app shows a code of four groups of four letters and digits: the app worked it out
   itself from its own key. **Type the code shown on the PHONE's own screen. Never copy it from `app-device list`, from the
   Telegram or email message, or from anywhere else: those show what the server stored, which is exactly what you are checking.**
   (If the phone's code and the server's differ, the app shows a red warning: do not confirm, revoke the phone.) Type it on the server:

       sudo -u agent .venv/bin/python -m trading_agent app-device --state-dir /opt/trading-agent/state confirm pixel 1a2b3c4d5e6f7a8b

   (spaces and capital letters do not matter, but all 16 characters are needed). It says "key confirmed" when the code is the
   right one and refuses when it is not. Check with `... app-device --state-dir /opt/trading-agent/state list`: it must show
   `pixel  (added ...)  key 1a2b 3c4d 5e6f 7a8b (confirmed)`; before you confirm it says `(NOT confirmed: cannot approve)`.
   If the code you typed does not match the one on the phone, or you did not just pair, run `revoke pixel` and start again.
   **You also get a Telegram or email message for every new phone key** ("A phone key was added for pixel: ..."). If you did
   not just pair a phone, run `revoke pixel` at once. Every `app-device` command must be run as `agent` (`sudo -u agent`),
   never as root: a file made by root cannot be changed by the bridge.

8. **First use is a dry run.** (The words of the app's buttons may differ a little from the ones below; the steps are the same.) In `.env` set `LIVE_APPROVAL=true` and keep `AUTO_TRADE=false` and `GROWW_LIVE_ORDERS=false`
   (the section "Approving real orders yourself" at the end of this file), then `sudo systemctl restart trading-agent-watch trading-agent-dashboard trading-agent-app-bridge`. (The bridge would notice the `.env` change and restart itself within about a second anyway, and says "The server's settings changed. Try again in a minute." until it is back; a restart can take up to 4 1/2 minutes if an approval is in flight.) The phone's badge reads
   "Dry run: approvals go to practice". When an offer appears (Offers tab) do this, and it should feel exactly like a real
   one:
   1. Open the offer and press **Review**. The server checks the price, your cash, the market hours and the stop switch, and
      the phone shows each check. All must be ticked.
   2. Press **Approve** and give your fingerprint. The phone signs the mode (practice or real), buy or sell, the share and the quantity, as well as the offer, the code and the time, and sends that.
   3. Within a few seconds the offer says "done" and the practice account (`state/live_approval_dry.json`, shown on the
      dashboard's Approvals card) holds the shares. No order went to Groww.
   4. Press Approve again on the same offer: the answer is "Review this order again." and nothing more is bought. That is
      correct.
   Do this a few times, and try Reject once, before you think about real orders.

9. **Real orders come later and only from the dashboard.** When the scorecard is green, the steps of the section "Approving real orders yourself" apply unchanged:
   `GROWW_LIVE_ORDERS=true` in `.env` and a restart of the watch, the dashboard and `trading-agent-app-bridge` (it also restarts itself within about a second when it sees `.env` change; a restart can take up to 4 1/2 minutes if an approval is in flight), and you type ENABLE on the dashboard's Approvals card. The phone cannot do that for you. Whenever you switch real orders or approvals **off**, do the same restart: until the bridge has restarted it refuses review and approve rather than work from the old settings.
   After that the badge reads "Real orders: you approve each" and the same four steps place a real order at Groww.

### To prove on your server before real approvals

I could not run systemd, Tailscale or a phone where this was written, so these are the things to prove on your own server.
Do each one once and tick it off. Every command is typed on the server.

1. **The system-call filter is on and both phone services answer.** `PID=$(sudo systemctl show -p MainPID --value trading-agent-app-api)`
   then `sudo grep Seccomp: /proc/$PID/status` must say `Seccomp:	2`; the same with `trading-agent-app-actions`. Then
   `curl -s -o /dev/null -w '%{http_code}\n' http://100.101.102.103:8788/v1/health` prints `401` (no secret) and
   `curl -s -o /dev/null -w '%{http_code}\n' http://100.101.102.103:8789/v1/stop` prints `405` (answering, and it only takes POST). Use your own address.
2. **The address allow-list is enforced:** `sudo journalctl -b | grep -i "IP firewall"` prints nothing (step 3).
3. **A missing folder stops the service (optional test):** `sudo systemctl stop trading-agent-app-api`, `sudo -u agent mv /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/requests.off`,
   `sudo systemctl start trading-agent-app-api` must fail, and `systemctl status trading-agent-app-api` shows `status=226/NAMESPACE`. Put it back:
   `sudo -u agent mv /opt/trading-agent/state/app/requests.off /opt/trading-agent/state/app/requests` and `sudo systemctl start trading-agent-app-api`.
4. **The bridge can write only under `state/`, and a Stop still works:** the probes of step 6 passed, and then, in dry run only, press Stop on the
   phone. The phone says trading is stopped. `sudo journalctl -u trading-agent-app-bridge --since "10 minutes ago" --no-pager | grep -i -E "read-only|permission denied"`
   prints nothing. Then release it on the server (step 10).
5. **The Tailscale rules work:** your phone opens `http://100.101.102.103:8788/v1/health` in its browser and gets an answer (the words `unauthorised`); another device
   on your Tailscale network gets none; your laptop still gets in with ssh (step 4).
6. **The services come up after a reboot:** `sudo reboot`, wait, then `systemctl is-active trading-agent-app-bridge trading-agent-app-actions trading-agent-app-api` prints `active` three times,
   `ss -ltn | grep -E ':(8788|8789)'` shows only the Tailscale address, and `sudo journalctl -b | grep -i "IP firewall"` prints nothing.
7. **The actions service can write `requests/stop`:** the last two lines of step 6 printed nothing.
8. **Several dry-run approvals** worked (step 8), and a rejected one, and an approve repeated on the same offer was refused.

### Before you switch real approvals on

Go through this list on the day. If any line is not true, stay on the dry run (step 8).

1. **Dry run done** (step 8): you reviewed and approved several offers on the phone, rejected one, saw "done", and the practice
   account holds the shares. Nothing went to Groww.
2. **The phone is confirmed**: `app-device ... list` shows `key ... (confirmed)` for your phone, and you typed the code from
   the phone's own screen yourself (step 7).
3. **The fingerprint matched**: the four groups the phone shows are the same as `list` shows, and you typed the one from the PHONE's screen, never one copied from `list`, the message or anywhere else, and the app showed no red warning. You received the "A phone key was
   added" message for that phone, and for no other.
4. **Access rules**: both services listen on the Tailscale address only, no `tailscale serve` for ports 8788 and 8789, and the Tailscale
   access rule lets only your phone reach them (step 4).
5. **The proofs of step 6 passed** for all three services, `systemd-analyze security` gave about 1.4, 1.4 and 3.5, and every line of
   "To prove on your server before real approvals" above is ticked.
6. **The three other ways to Stop work, and you tried each once on a quiet day**: the dashboard's Stop button, the Telegram bot's stop,
   and `sudo -u agent .venv/bin/python -m trading_agent kill-switch` on the server. None of them depends on the phone services, so
   they work even if these three are down. (Then release it again at the server, as step 10 says.)
7. You know what to do if the phone is lost (step 12).

### What someone could do with...

| If someone has... | They can | They cannot |
|---|---|---|
| **your phone's secret, but not your fingerprint** | Read what the app shows, reject an offer, press Stop, look shares up. | Approve an order. Release a Stop. |
| **a taken-over READ service** (`trading-agent-app-api`) | See what every phone reads, and each phone's secret (a phone sends it with every request), and show a phone wrong information. It cannot write requests itself. | Get a key confirmed, as long as you type the code from the phone's own screen and the app shows no red warning. Approve an order. Release a Stop. |
| **a taken-over ACTIONS service** (`trading-agent-app-actions`) | Forge Stop, reject, review, look-up and pair requests for any device (they could try to pair their own key), and see each phone's secret. | Get that key confirmed, as long as you type the code from the phone's own screen and the app shows no red warning (the server can show you a false code, never the phone). Approve an order (that needs your fingerprint's signature from a confirmed key). Release a Stop. |
| **anything on the phone path at all** | Nothing | Release a Stop: only the server command in step 10, typed by you on the server, does. |

### Stop from the phone

10. The Stop button halts trading at once. In order: the stop file is written first (so nothing new can be placed), then the
    agent's open orders at Groww are cancelled, **including orders you approved from the phone or the dashboard**, then the
    cached Groww login is deleted. Stop-losses (GTT) already at Groww are **kept**, unless you asked for them to be
    cancelled too when you pressed Stop. The answer on the phone says plainly how many orders could not be cancelled, or that Groww could not be
    reached; in either case **open the Groww app and look**.
    **Releasing a stop is never possible from the phone, the app or any of these services.** Only this, typed on the server
    by you: `sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent kill-switch --release`

### Restarting and updating

11. **The bridge may take up to 4 1/2 minutes to stop. This is deliberate.** If an approval is being carried out when you
    restart it, it finishes that order, writes the answer, and then stops (a Stop from the phone is still carried out during
    that wait). Its unit therefore says `TimeoutStopSec=270`. Be patient: `sudo systemctl restart trading-agent-app-bridge`
    can sit for a while. **Never `kill -9` it, never `systemctl kill` it, never `systemctl reload`** (there is nothing to
    reload). The automatic update waits for this too. If the bridge's log (`sudo journalctl -u trading-agent-app-bridge
    --since today --no-pager`) ever says **"an approval was still in flight at exit"**, do this before anything else: open
    the Groww app and look at today's orders, then look at that offer on the dashboard's Approvals card, and only then
    carry on. If you raise `BUY_TIMEOUT_S` in `.env`, also raise `TimeoutStopSec` in the bridge unit (`sudo systemctl edit --full trading-agent-app-bridge`) to `BUY_TIMEOUT_S` plus 150 (270 at the default 120), then `sudo systemctl daemon-reload`. The automatic update already waits `BUY_TIMEOUT_S` plus 210 seconds for the bridge.

### If a phone is lost or stolen

12. On the server: `sudo -u agent /opt/trading-agent/.venv/bin/python -m trading_agent app-device --state-dir /opt/trading-agent/state revoke pixel`.
    It takes effect on that phone's very next request. What someone holding your phone, without your fingerprint, **could**
    do until then: read what the app shows, reject an offer, press Stop. What they **could not** do: approve an order
    (that needs a signature from the key behind your fingerprint, which never leaves the phone, and a key you confirmed on the server)
    or release a stop (nothing can, except you at the server's keyboard). Pair a new phone with a new name (step 7).

### If it does not work

13. Match the words on the phone:
    - **"no data yet"** (the app shows an empty screen, the read service answers 503): the watch service has not written its
      files yet. Wait for the next watch pass (a few minutes), or `sudo systemctl status trading-agent-watch`. For the offers
      and mode screens it is the bridge that writes them: check `trading-agent-app-bridge` is `active`.
    - **"Mode not known: could not read the engine"**: the bridge could not read `.env` or the stop file. Check
      `sudo journalctl -u trading-agent-app-bridge -n 50 --no-pager`; the bridge must run from `/opt/trading-agent`
      (its unit does) and `agent` must be able to read `.env`.
    - **"This phone cannot approve yet. Pair it on the server."**: this device has no key. Run `app-device list`: it says
      "no key yet". Run `pair-again` (step 7).
    - **"This phone cannot approve yet. Confirm it on the server."**: the phone has a key that you have not confirmed. Run
      `app-device list`: it says "(NOT confirmed: cannot approve)". Type the code from the phone's screen with
      `app-device confirm pixel <the code>` (step 7).
    - **"This phone is already paired."** right after you added the device: someone else paired first (they held the secret). Run
      `app-device revoke pixel`, add it again (step 7), and check who can reach the server (step 4's access rules).
    - **"Review this order again."**: the review code is gone: it lives two minutes, works once, and is forgotten when the
      bridge restarts. Press Review, then Approve.
    - **"This request is too old. Try again."**: the request waited more than 60 seconds, usually because the bridge is
      stopped. `systemctl is-active trading-agent-app-bridge`.
    - **A phone service will not start and `systemctl status` says `status=226/NAMESPACE`**: a folder it hides is missing. Do step 2, then
      `sudo systemctl restart trading-agent-app-api trading-agent-app-actions`.
    - **"The server cannot take requests right now."**: the actions service cannot write into `state/app/requests` (folder
      missing, wrong owner, or disk full), or the bridge is stopped and more than 200 requests are waiting (then only Stop is
      taken: start the bridge, `sudo systemctl start trading-agent-app-bridge`). Repeat step 2 and `df -h`. If it happens to ONE
      phone only, that phone's name breaks the name rule (an old name with a space at the end, or a very long one): run
      `app-device list`, then `revoke` that name and `add` the phone again with a plain name (1 to 40 ordinary characters).
    - **"Live approvals are switched off."**: `LIVE_APPROVAL=false` in `.env` (the section "Approving real orders yourself" at the end of this file). If you have just switched it on, restart the bridge (`sudo systemctl restart trading-agent-app-bridge`) and wait a minute.
    - **`systemctl status trading-agent-app-bridge` says "failed"**: run
      `sudo systemctl reset-failed trading-agent-app-bridge && sudo systemctl start trading-agent-app-bridge`, then look at
      `sudo journalctl -u trading-agent-app-bridge -n 50 --no-pager`. The unit is set to restart without a limit, so this
      should be rare. Meanwhile you can always stop trading: the dashboard's Stop button, Telegram and
      `python -m trading_agent kill-switch` on the server do not depend on the bridge.
    - **"The server's settings changed. Try again in a minute."**: you edited `.env`; the bridge is restarting itself with the new settings (up to 4 1/2 minutes if an approval was in flight). Wait, then try again.
    - **"The server is busy. Try again."**: many things at once, or the bridge is shutting down. Try again in a minute.
    - **"The approval could not be verified."**: most often the phone's clock is more than 5 minutes away from the server's. Set
      the phone's clock to automatic, then press Review and Approve again. If the clock is right and it keeps happening, pair
      the phone again (step 7).
    - **"This offer was made in practice mode and approvals are now real. Wait for a new offer."**
      or the other way round, **"This offer was made with real orders and approvals are now practice. Wait for a new offer."**:
      you switched modes after the offer was made. Seen right after switching: wait for the agent's next offer.
    - **"Unknown request."**: the phone was revoked, or the same request arrived twice. Open the app again and try once. If the
      phone was revoked (`app-device list` no longer shows it), add the phone again (step 7).
    - **"The server could not do that."**: something went wrong inside the bridge that it does not show on the phone. Look at
      `sudo journalctl -u trading-agent-app-bridge -n 50 --no-pager`.
    - **"Too many look-ups. Try again in a few minutes."**: one phone may look up 20 shares in 10 minutes. Wait.
    - **"That is not a share this app can look up."**: the share code is not one the app can look up (upper-case letters, digits
      and `& . _ -`, up to 20). Check the spelling.
    - **"That key is not valid."**: the phone sent a key the server cannot use. Pair again (`pair-again`, step 7).
    - **The badge reads "Mode not known: settings changed, restarting"**: you changed `.env`; the bridge is restarting itself. Wait a minute.
    - **The services answer 401** (the phone is refused without a reason): the phone's secret no longer works, because you ran
      `pair-again` (it gives the phone a NEW secret) or `revoke` for it. Pair the phone again (step 7).
    - **The services answer 429** (too many requests): too many requests from that phone, or too many wrong secrets from that address. Wait a
      minute and try again. Stop has its own allowance, separate from everything else.
    - The app cannot connect at all: Tailscale on the phone and the server, then step 4 (the address) and
      `systemctl is-active trading-agent-app-actions`.

---

## Install on your phone

The dashboard is an installable web app (manifest, icons and a small service worker; nothing is stored that holds money data).

* **Android (Chrome):** open the HTTPS Tailscale address (for example `https://trading-agent.tail2f4b4a.ts.net:8443/`) with Tailscale
  connected, then the menu (three dots) > **Install app** (or **Add to Home screen**). Open it from the home-screen icon: it runs
  without the address bar. Chrome offers the install only over HTTPS (the `tailscale serve` certificate is fine) or on `localhost`.
* **iPhone (Safari):** Share > **Add to Home Screen**.
* **Offline:** the pages and every number come from the server, so with no connection (for example Tailscale switched off) the app
  shows "Trading Agent is offline: check that Tailscale is connected, then reload" with a Reload button. Nothing from the
  API (`/api/`, `/demo/api/`, `/replay/api/`) or any page is ever kept by the app; only scripts, styles, fonts and icons.
* **Updates:** after a deploy the page opens the new version by itself (scripts and styles are fetched fresh when online). If the
  home-screen app looks stale, pull down to reload or close and reopen it once; to force the service worker to refresh, clear the
  site data in Chrome (Site settings) once.
* **Host check:** the manifest, `/sw.js` and the icons are plain files served under the same `TA_ALLOWED_HOSTS` rule as every page; the
  `/api` protections are unchanged.

## Research tools: price cache and warm-up

The factor screen, portfolio backtest, signal lab, deals backtest and the screener page read price histories through an
in-memory cache (10 minutes per series, 30 minutes for series loaded by the start-up warm-up outside market hours).
`RESEARCH_CACHE_MAX` (default 600) is the most series kept: about 150 KB for a 2-year series and 900 KB for a 10-year one,
so the worst case is about 540 MB (NIFTY200's 10-year series alone are about 180 MB). `RESEARCH_WARM=false` turns the warm-up
off. The warm-up starts 30 s after the dashboard, fetches from Yahoo (0.5 s between symbols), so it is skipped, with one INFO
line, while the NSE is open, and it stops if the market opens; it mainly prepares the price archive and the disk cache.
The order-form price line, Look up and the agent never use this cache.

## Voice and Ask

The Ctrl+K palette (every page) understands sentences: type or tap the microphone and say "tell me Tata Motors detail" (opens its
page), "show Infosys chart", "position size for TCS", "go to screener", "show my portfolio", "health", "any news on Infosys" or
"read today's news" (the headlines are shown and read aloud, with Pause and Stop). It only opens pages and reads the news: a
request to buy or sell is refused, and nothing can prepare an order.

* Rules answer first (offline, instant). Only when no rule fits, the local Ollama model (`OLLAMA_MODEL`, default `qwen2.5:3b`,
  8 s limit) is asked for ONE intent from a fixed list; its answer is validated like untrusted input, company names are
  resolved by the dashboard itself, and a down Ollama just gives a hint with example commands.
* The microphone uses the browser's speech recognition (Chrome on Android; the audio goes to Google's speech service, which
  needs the internet and HTTPS, so open the Tailscale HTTPS address). The first use asks for microphone permission; if it was
  blocked, allow it in the site settings. Reading aloud uses the phone's own voices (`en-IN` when it has one).
* Settings (env only): `ASK_ENABLED` (default true), `ASK_OLLAMA` (default true), `ASK_RATE_PER_MIN` (default 30 per client).
  The log keeps the intent and whether rules or Ollama answered, not the sentence (60 characters at debug level only).
* Privacy and limits: a company-name lookup (for example a US, UK or Japan name) may send the name fragment to Yahoo search; the Ask and news rate limits are per client address, and behind `tailscale serve` every device shares one address, so they share one limit.

### Voice assistant bar

An "Ask about your market..." bar sits at the bottom of every page (a round microphone button on a phone; press Space on a
computer to talk, Esc to close). It grows into a voice card: it listens, shows what it is doing, then reads the answer aloud with
the words lighting up, and keeps the last six turns of the conversation in the page (nothing is stored). The Look up card has the
same bar scoped to its stock ("Ask about RELIANCE"). It is part of Ask: it opens pages and reads the news and your own figures,
it never places or prepares an order, and the rate limits are Ask's. The speaker icon is the mute switch (text only; it is
remembered in the browser).

* Setting (env only): `VOICE_UI` (default true). `VOICE_UI=false`, or `ASK_ENABLED=false`, and the bar is not rendered at all.
* The voice is chosen in this order: an Indian English voice (`en-IN`), else British English (`en-GB`), else any English one,
  else the browser's default. The voice button in the card (the sliders icon) lists the English voices on the device and has a
  "Test voice" button; your choice is remembered in the browser. Voices load late on some phones; the page waits at most 1.5 s.
* Android, to get an English (India) voice: Settings, System, Languages, Text-to-speech output, make "Speech Recognition and
  Synthesis from Google" (Google Text-to-speech) the preferred engine, open its settings, Install voice data, choose English
  (India), and download the voice. Speech recognition for the microphone needs "Google Speech Services" (the Google app) and the
  internet. If the device has no English voice at all, the card says so and the answers stay text-only.

### Telegram alert design

Every Telegram alert (a [DEAL] recommendation, a news headline, grouped exchange filings, the morning and evening briefs) has one look:
the first line is the whole story (`▼ SOLD XPROINDIA · Kacholia`; the marker ▲ ▼ ● always sits next to a word), then three or four
short fact lines with the numbers in monospace, one "Why" line of at most two sentences, and the full original text in a collapsed
(expandable) quote. What shows without opening anything is at most 900 characters, the whole message at most 4,096. Buttons are links
only: "Open <stock>" (the dashboard's stock page), "All deals", "Read on <source>"; nothing in an alert acts.

* The buttons need the dashboard's address: set `DASHBOARD_URL` (for example `https://box.tailnet.ts.net`), or leave it empty and the
  first real host name in `TA_ALLOWED_HOSTS` is used; with neither there are no link buttons.
* Telegram clients that do not draw the collapsed quote show it as a normal quote; if Telegram refuses a message's formatting the
  same message is sent once as plain text, with everything in it.
* Email, the webhook, the alert triggers, `NEWS_ALERT_CHANNELS` and the rate limits are unchanged.
* See how each looks without sending anything: `python -m trading_agent telegram-preview --type deal|news|group|brief|all`.

## 8. Approving real orders yourself (LIVE_APPROVAL)

Design and decisions: `docs/design-live-approval.html`. Off by default.

**Turn it on (practice run first):** in `.env` set `LIVE_APPROVAL=true` and keep `AUTO_TRADE=false` (the feature refuses to work with
`AUTO_TRADE=true`: two ways to place orders is one too many), then restart the watch and dashboard services (and `trading-agent-app-bridge` if section 18 is installed: it also restarts itself within about a second when it sees `.env` change, and a restart can take up to 4 1/2 minutes if an approval is in flight). Every buy or sell
recommendation that passes the rules (market open, not before 09:17 or after 15:15 IST, the Indian filters, the day brake, size
within the budget) becomes an **offer** in Telegram (buttons Review and Reject), by email, and on the Overview's **Approvals** card.
In this practice run, **Place** sends the order to a separate practice account (`state/live_approval_dry.json`), never to Groww.

**Limits** (kept in `state/live_budget.json`, changed on the Approvals card): a budget of ₹1,00,000 (`LIVE_APPROVAL_BUDGET` is only
the starting value); one order at most 20% of it; no fixed number of orders a day. Lowering the budget is immediate; raising needs
the word RAISE and takes effect after 10 minutes. The per-order limit works the same way (lowering at once; raising needs RAISE
and waits 10 minutes, shown on the card and cancelled by saving the current value). While trading is stopped (the kill switch),
real orders cannot be enabled and neither the budget nor the per-order limit can be raised; disabling and lowering still work. Sells only for positions bought through an offer (older holdings are sold in the
Groww app). An offer lasts 30 minutes (`LIVE_APPROVAL_TTL_MIN`), never past 15:15 IST, and works once: pressing Place in Telegram and
in the app together places one order.

**Going live:** the card shows the **paper scorecard** (4 weeks, 20 practice orders, a result after charges not worse than the Nifty 50
fund, friction gate not tripped). When it is green, `GROWW_LIVE_ORDERS=true` is set and you type ENABLE on the card, offers become
real: Place sends a DAY limit order to Groww (the same code the agent used, with its collar and slippage rules). **Back to the practice
run** on the card switches it off again at any time. `GROWW_GTT_STOPS` is a separate decision and places orders by itself: leave it
`false` unless you want that.

**Where state lives:** `state/live_offers.json` (offers and what the feature holds), `state/live_budget.json`,
`state/live_approval.json` (the Enable switch), and the real orders also appear in the order history (source `approval`).
`state/offer_record.json` is a lasting copy of every offer and every buy or sell call: the watch service adds to it every five minutes,
because the offers file keeps about 300 offers and the list of calls 500. It is information only: no rule or order reads it. If it cannot
be read it is set aside as `state/offer_record.damaged-<time>.json`, a new one is started, and you are told; an earlier copy is in
`state/backups`.

**The monthly message** (your shares against the same money in a Nifty 50 fund) is off until you switch it on. Send `/monthly on` to the Telegram bot, or on the server:

```bash
printf '\nMONTHLY_REPORT=true\n' | sudo -u agent tee -a /opt/trading-agent/.env > /dev/null
sudo systemctl restart trading-agent-watch
```

`state/monthly_sent.json` remembers what was sent, so a restart or a second import never sends it twice. To switch it off, change the
line to `MONTHLY_REPORT=false` and restart the watch again.

**The cost line on an offer** ("Charges about ₹69 to buy and later sell. The price must rise 0.70% before you are ahead.") is an estimate
from Groww's charges for the offer's value. It leaves out tax and the gap between the offer price and the price paid. "Small order" is added
when the rise needed is above 0.75%, an order under about ₹8,000. It is a note: nothing is blocked by it.


**If an order's outcome is not known** (a message "outcome NOT KNOWN", or "Outcome not known: check Groww" on a page). The engine sent an
approved order to Groww and did not get a clear answer: the request may have reached Groww. The engine never says "placed" and never says
"NOT placed" for it, and it never sends that order again. Open the Groww app now and look for that stock, side and quantity
(the message gives the reference, `AP-` and the offer's id in capitals). The offer keeps counting against the budget and blocks a new
offer for the same stock and side until it is resolved; other stocks are not affected. Pressing Place again shows: "This offer's order may have reached Groww and its outcome is not known. Check Groww." (and sends nothing).

- The watch looks the order up at Groww by its reference, read-only, at most once a minute and 30 times (about 30 minutes). Each
  failed look-up (an outage, a token cool-down) also uses up one of the 30. When it is found, you get one message and the offer becomes
  placed, done or (if Groww itself says it was rejected with nothing filled) failed. After the 30th look-up you get one message and nothing
  more happens by itself.
- Look again now, on the server: `python -m trading_agent offer-outcome 3F9A` (the offer's 4-character code or 12-character id). It only
  reads. If Groww answers with something it cannot read or use, it says so; marking then needs `--without-lookup`.
- Groww has no such order (you checked the app): `python -m trading_agent offer-outcome 3F9A --not-placed`. The budget and the stock are free
  again. If the look-up failed, or its answer could not be used, add `--without-lookup` once you have checked the Groww app yourself.
- It was placed and filled, and the look-up cannot show it: `python -m trading_agent offer-outcome 3F9A --placed 47 419.50` (quantity, then
  average price). The quantity is a whole number from 1 to the offer's; a price more than 20% from the offer's needs `--price-checked`.
  This records a fill; it cannot record an order that is still open at Groww. Nothing is sent to Groww.
- These commands only work on the server's command line (not from the dashboards, the phone or Telegram) and are refused while the kill
  switch is on. Each one prints what it did and adds a line (no amounts) to `state/offer_outcome.log`.
- If you mark an order not placed and a look-up then finds it at Groww, the engine counts it again and tells you loudly ("found at Groww
  AFTER it was marked not placed"): check Groww at once.
- An order found open (not filled yet) stays `placed`: nothing updates it automatically, check the fill in Groww.
- The kill switch looks each such order up once and cancels it only if Groww's answer is clearly this offer's open order; otherwise it
  prints "NOT CONFIRMED ... CHECK THE GROWW APP". If Groww does not give the symbol and side in that answer, it never cancels by reference
  (it reports NOT CONFIRMED instead). A Stop that reports one is not final: Stop again, and check the app.
- The command may make one Groww login if the cached token has expired (it is a separate process).
- Before rolling the server back to an older version, resolve every offer whose outcome is not known: the old code does not know the
  status and would stop counting it.
- If the approvals file cannot be read (damaged, wrong permissions), approvals switch off with the message "The approvals file could not be
  read; approvals are off until it is repaired: <path>"; the file is never overwritten. Restore it from a backup or repair it by hand.
- An offer stuck "being placed" (`executing`): the server stopped, or the result could not be written, after the order was sent. It keeps
  counting as money at work and blocking its stock and side. Wait until it has been being placed for more than 15 minutes (`offer-outcome
  --list` shows how long, and says "old enough for --stuck"), check the Groww app for that stock, side and quantity, then run
  `python -m trading_agent offer-outcome 3F9A --stuck`. It moves the offer to "outcome not known" (it never talks to Groww and works while the
  kill switch is on; a younger offer is refused with the time left). From then on the usual handling applies: the watch looks the order up by
  its reference about once a minute, and `offer-outcome 3F9A`, `--not-placed` and `--placed` work as above. If the original approval was
  still running and finishes afterwards, it changes nothing and tells you to check Groww.

**Orders that stay open, and what blocks a stock.** A buy or sell that Groww accepted and did not finish (a LIMIT order that waits, or a
buy whose timeout-cancel failed) is `placed and not fully filled yet`. While it is, a new offer for the same stock and side is not made,
and an approve for one is refused, with the sentence "An offer to buy ITC is already open (#3F9A): placed and not fully filled yet."; a
recommendation that could not become an offer for that reason is also told to you once a day for that stock. The watch reconciles such an
order by itself: about once a minute it reads one placed order at Groww (read-only; by order id, else by reference), and when Groww shows it
filled it records the fill (once), when Groww shows it rejected, cancelled or expired with nothing filled it marks the offer failed
("Groww shows this order as REJECTED, with nothing filled."). A read that failed or does not match the offer changes nothing. Look now, or
resolve it yourself, with the same command: `python -m trading_agent offer-outcome 3F9A` (it also takes an offer whose state is
`placed`; `--not-placed` is refused while Groww shows the order or any of it is filled; `--placed QTY PRICE` records the final fill (if the engine already holds a larger fill, it says "The engine already holds a larger fill of N for this order; nothing was changed."), and is refused while Groww shows the order as still open: "Groww shows this order as OPEN: it is still open at Groww, so a final fill cannot be recorded (the rest can still fill). Cancel it in the Groww app, or wait until it has finished.").
`python -m trading_agent offer-outcome --list` lists every live offer that is unknown, placed or executing, and says whether the approvals
file can be read: that is the check before rolling back.

**When a money file cannot be read** (damaged, truncated, wrong permissions): the engine never treats it as empty and never overwrites it.
- The approvals file: "The approvals file could not be read; approvals are off until it is repaired: <path>". No offers, approvals or
  rejections work until it is repaired; the pages show the sentence; you are told once (until the file changes).
- The budget file `state/live_budget.json`: "The budget file could not be read; buys are off until it is repaired: <path>". Buys are off
  (the default budget is NOT used); sells and the kill switch work. A MISSING budget file is a fresh install and uses
  LIVE_APPROVAL_BUDGET (₹1,00,000 by default).
- The day-brake file: "day brake: its file could not be read, so the brake counts as ON: no new buys until it is repaired: <path>". The
  day-brake check never overwrites it. Repair it, or move it away (`mv state/day_brake.json state/day_brake.json.damaged`): the next check
  creates a fresh one. Sells and the kill switch work meanwhile.
- A damaged budget or day-brake file turns off BUYS only: the pages, the phone feed and the dashboard show "buys off" with the sentence
  (`buys_off`), and a sell can still be reviewed and placed. A damaged approvals file switches everything off (`approvals_error`).
- The last good copy of the approvals file is kept beside it as `state/live_offers.json.bak` (the copy from before the latest save; the
  other files have none). It is never restored by itself. To restore: stop the watch, dashboard and app-bridge services; look at both files
  (`python -m json.tool state/live_offers.json.bak > /dev/null` says whether the copy reads); keep the damaged file
  (`cp state/live_offers.json state/live_offers.json.damaged`); `cp state/live_offers.json.bak state/live_offers.json`; start the services; run
  `python -m trading_agent offer-outcome --list`. Anything decided since that copy (an offer made, a fill recorded) is not in it: check Groww
  for orders from that time and resolve them with `offer-outcome`.
- Offers files written by this version carry `"schema": 2`. An older version of the code ignores that marker and does not know the `unknown`
  and `placed`-with-a-fill handling, which is why the rollback rule above matters.

**Reading the commands correctly.** Exactly what each flag does: `--not-placed` marks the order not placed (refused whenever Groww showed it open, or any of it is filled,
in this command or before: no flag overrides an answer Groww gave). `--without-lookup` only means "the look-up failed or could not be used,
and I checked the Groww app myself"; it lets `--not-placed` or `--placed` go ahead after a failed, unreadable or mismatching look-up, and
the command then prints "Nothing was checked at Groww for this order: you said you checked the Groww app yourself (--without-lookup)."
`--price-checked` only confirms a `--placed` price more than 20% from the offer's. `offer-outcome` only READS Groww, but it writes locally: it counts a look-up and records a result it
finds in `state/live_offers.json`. The Groww app may not show the reference (`AP-` and the offer id): match the order on stock, side,
quantity and time. Marking an order NOT placed when it was in fact placed leaves the ledger without it; for a SELL that means the shares
still look held and a second sell can be offered, so check the app's holdings before `--not-placed` on a sell. If a later look-up finds the
order, the engine counts it again and tells you loudly.

**Before relying on this: place one tiny real order and record Groww's real answers.** The engine was written from Groww's documented
answers and fakes. Place ONE small real order (the cheapest share, through an approved offer), then, on the server in the project folder with the
token cached (`python -m trading_agent groww-token` if needed), run these read-only checks and keep the output (hide nothing but the account):

1. While the order is open, then again after it has filled: `python -c "from trading_agent.config import load_settings; from trading_agent.runner import make_groww, free_prices; s=load_settings(); g=make_groww(s, free_prices(s)); print(g.order_status_by_reference('AP-<OFFER ID IN CAPITALS>'))"`
2. A reference Groww does not know: the same command with `AP-NOSUCHORDER1`. Note the HTTP status and body: the engine treats HTTP 404 or an empty answer as "no such order"; anything else needs `--without-lookup`.
3. Whether the answer carries `trading_symbol`, `transaction_type`, `order_reference_id`, `filled_quantity` and `average_fill_price`. If it omits the symbol or side, the kill switch will report NOT CONFIRMED rather than cancel by reference; if it omits `average_fill_price` the fill cannot be recorded from the look-up (use `--placed`).
4. The next day, repeat step 1 for yesterday's reference: does Groww still find an order from an earlier day?

If any answer differs from these assumptions, tell the engineer before real approvals are switched on.
