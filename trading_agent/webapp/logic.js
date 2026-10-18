// Pure helpers for the phone page: no DOM, no network, no storage.
const MINUS = "\u2212";
const num = (n) => typeof n === "number" && Number.isFinite(n);
// toFixed switches to exponent form from 1e21, which no money or percentage here can reach
const shown = (n) => num(n) && Math.abs(n) < 1e21;

function indian(intDigits) {
  if (intDigits.length <= 3) return intDigits;
  const head = intDigits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return head + "," + intDigits.slice(-3);
}

export function fmtMoney(n, opts = {}) {
  if (!shown(n)) return "-";
  const [i, f] = Math.abs(n).toFixed(2).split(".");
  const zero = Number(i + "." + f) === 0;
  const sign = zero ? "" : n < 0 ? MINUS : opts.sign ? "+" : "";
  return `${sign}₹${indian(i)}.${f}`;
}

export function fmtPct(x) {
  if (!num(x) || !shown(x * 100)) return "-";
  const s = Math.abs(x * 100).toFixed(1);
  if (Number(s) === 0) return "0.0%";
  return `${x < 0 ? MINUS : "+"}${s}%`;
}

export function pnlClass(n) {
  return !num(n) || n === 0 ? "flat" : n > 0 ? "gain" : "loss";
}

export function ageText(seconds) {
  if (!num(seconds) || seconds < 0) return "-";
  if (seconds < 60) return "just now";
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

export function bannerFor({ feed, fetchedAtMs, nowMs, online, error }) {
  const extra = num(fetchedAtMs) && num(nowMs) ? Math.max(0, (nowMs - fetchedAtMs) / 1000) : 0;
  const age = ageText(feed && num(feed.age_s) ? feed.age_s + extra : null);
  const since = (lead) => (age === "-" ? "" : ` ${lead} ${age}`);
  if (online === false) return { kind: "offline", text: feed ? `Offline.${since("Showing numbers from")}` : "Offline" };
  if (error) return { kind: "error", text: String(error) };
  if (!feed) return { kind: "nodata", text: "No portfolio data yet" };
  if (feed.market_closed) return { kind: "closed", text: `Market closed.${since("Last update")}` };
  if (feed.stale) return { kind: "stale", text: `Numbers may be old.${since("Last update")}` };
  return { kind: "none", text: "" };
}

const r1 = (x) => Math.round(x * 10) / 10;

// Points for the numeric values only; x follows the position in the full series so gaps keep their width.
function points(values, w, h) {
  const pad = 1;
  const ok = values.map((v, i) => [i, v]).filter(([, v]) => num(v));
  if (ok.length < 2) return [];
  const lo = Math.min(...ok.map(([, v]) => v));
  const hi = Math.max(...ok.map(([, v]) => v));
  const last = values.length - 1;
  return ok.map(([i, v]) => [
    r1((i / last) * w),
    hi === lo ? r1(h / 2) : r1(h - pad - ((v - lo) / (hi - lo)) * (h - 2 * pad)),
  ]);
}

const toPath = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");

export function sparkPath(values, w, h) {
  return toPath(points(values, w, h));
}

export function areaPath(pts, w, h) {
  const p = points(pts.map((q) => q.value), w, h);
  if (!p.length) return { line: "", area: "" };
  const line = toPath(p);
  return { line, area: `${line} L${p[p.length - 1][0]},${h} L${p[0][0]},${h} Z` };
}

export function normalizeAddress(text) {
  if (typeof text !== "string") return null;
  const t = text.trim().replace(/\/+$/, "");
  const https = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?$/;
  const http = /^http:\/\/\d{1,3}(\.\d{1,3}){3}(:\d{1,5})?$/;
  return https.test(t) || http.test(t) ? t : null;
}

// The page can only talk to its own origin (connect-src 'self'), so an empty field or the origin itself always works.
export function chooseBase(typed, origin) {
  const t = typeof typed === "string" ? typed.trim() : "";
  return t === "" || t === origin ? origin : normalizeAddress(t);
}
