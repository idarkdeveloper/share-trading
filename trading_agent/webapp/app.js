import { ageText, chooseBase } from "/logic.js";

const KEY = "portfolio.connection";

// The only place the secret is stored or read. Storage may be missing or blocked: then nothing is kept.
export function loadConnection() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || "null");
    if (c && typeof c.address === "string" && typeof c.secret === "string") return c;
  } catch (e) { /* no storage or garbage: act as not connected */ }
  return null;
}
export function saveConnection(address, secret) {
  try { localStorage.setItem(KEY, JSON.stringify({ address, secret })); return true; } catch (e) { return false; }
}
export function clearConnection() {
  try { localStorage.removeItem(KEY); } catch (e) { /* nothing to clear */ }
}

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

function field(label, input, hint, hintId) {
  const l = el("label", { class: "field" }, el("span", { text: label }), input);
  if (hint) l.append(el("small", { id: hintId, text: hint }));
  return l;
}

async function testConnection(base, token) {
  const sameOrigin = base === location.origin;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(`${base}/v1/health`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctl.signal,
      cache: "no-store",
    });
    if (r.status === 200) {
      const body = await r.json().catch(() => ({}));
      return { ok: true, age: typeof body.feed_age_s === "number" ? body.feed_age_s : null };
    }
    if (r.status === 401) return { ok: false, text: "The server did not accept that secret." };
    if (r.status === 429) return { ok: false, text: "Too many tries. Wait a few minutes and try again." };
    return { ok: false, text: `The server answered with status ${r.status}.` };
  } catch (e) {
    return { ok: false, text: sameOrigin ? "Could not reach the server. Check your connection." : "This page can only talk to the address it was opened from." };
  } finally {
    clearTimeout(timer);
  }
}

function connectScreen(root) {
  const saved = loadConnection();
  const address = el("input", {
    id: "server-address", "aria-describedby": "server-address-hint", type: "text", inputmode: "url", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: location.origin,
  });
  address.value = saved ? saved.address : location.origin;
  const secret = el("input", {
    type: "password", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "Paste your device secret",
  });
  const status = el("p", { class: "status", role: "status", "aria-live": "polite" });
  const test = el("button", { class: "btn", type: "submit", text: "Test connection" });
  const actions = el("div", { class: "actions" }, test);
  const form = el("form", { novalidate: "", autocomplete: "off" },
    field("Server address", address, "Leave as it is when this page came from your server.", "server-address-hint"),
    field("Device secret", secret),
    actions);

  const say = (text, cls) => { status.className = `status ${cls || ""}`.trim(); status.textContent = text; };

  if (saved) {
    const forget = el("button", { class: "btn secondary", type: "button", text: "Forget this phone" });
    forget.addEventListener("click", () => { clearConnection(); connectScreen(root); });
    actions.append(forget);
    say("This phone is connected.", "ok");
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const base = chooseBase(address.value, location.origin);
    if (!base) { say("That address is not valid. Use https://your-server or http://100.x.y.z:8788.", "bad"); return; }
    address.value = base;
    const token = secret.value.trim();
    if (!token) { say("Enter the device secret.", "bad"); return; }
    if (!/^[!-~]+$/.test(token)) { say("The secret has a character that cannot be sent (spaces or non-English characters). Paste it again.", "bad"); return; }
    test.disabled = true;
    say("Testing...");
    const res = await testConnection(base, token);
    test.disabled = false;
    if (!res.ok) { say(res.text, "bad"); return; }
    const kept = saveConnection(base, token);
    secret.value = "";
    say(`Connected. Feed updated ${ageText(res.age)}.${kept ? "" : " This browser cannot save it, so you will need to enter it again next time."}`, "ok");
  });

  root.replaceChildren(
    el("h1", { text: "Portfolio" }),
    el("p", { text: "Connect this phone to your trading agent. Read-only: nothing here can place an order." }),
    el("section", { class: "card" }, el("h2", { text: "Connect" }), form, status));
}

connectScreen(document.getElementById("app"));
