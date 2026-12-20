// A small document model for the Screener page's checks under Node (there is no jsdom here). It parses the HTML the page writes, finds elements with the
// selectors the page uses (tag, .class, #id, [attr], [attr="v"], descendant, comma), bubbles events from the element that was hit up to the page's root, keeps
// focus, and offers fake timers and a fake window address. It is test scaffolding: invented names only, no network, no real clock.
"use strict";

// The runtime backstop: nothing in this document or its window can send, and no element that loads or submits anything can be made, whatever the page's words are. Each of these throws,
// so a page that got around the source scans still fails every check that touches it.
const NO_SEND = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"];
const NO_ELEMENT = new Set(["form", "script", "img", "iframe", "link", "meta"]);
const refuse = (what) => { throw new Error("the Screener page tried to " + what); };
const VOID = new Set(["br", "img", "input", "hr", "meta", "link", "wbr"]);
const ENT = {"&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'"};
const unent = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENT[m]);

function tokens(html) {
  const out = []; let i = 0;
  while (i < html.length) {
    if (html[i] === "<") {
      if (html.startsWith("<!--", i)) { const e = html.indexOf("-->", i); i = e < 0 ? html.length : e + 3; continue; }
      const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/.exec(html.slice(i));
      if (m) {
        const attrs = {}; const re = /([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g; let a;
        while ((a = re.exec(m[3]))) attrs[a[1]] = unent(a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : "");
        out.push({close: m[1] === "/", tag: m[2].toLowerCase(), attrs, selfClose: m[4] === "/"}); i += m[0].length; continue;
      }
    }
    let j = html.indexOf("<", i + 1); if (j < 0) j = html.length;
    out.push({text: unent(html.slice(i, j))}); i = j;
  }
  return out;
}

function parseCompound(s) {
  const c = {tag: null, id: null, classes: [], attrs: []};
  let rest = s.trim();
  const t = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(rest); if (t) { c.tag = t[0].toLowerCase(); rest = rest.slice(t[0].length); }
  while (rest.length) {
    let m;
    if ((m = /^#([\w-]+)/.exec(rest))) c.id = m[1];
    else if ((m = /^\.([\w-]+)/.exec(rest))) c.classes.push(m[1]);
    else if ((m = /^\[([\w:-]+)(?:(\^|\$|\*)?=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(rest))) c.attrs.push({name: m[1], op: m[2] || (m[3] !== undefined || m[4] !== undefined || m[5] !== undefined ? "=" : null), value: m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5]});
    else if ((m = /^:not\(([^)]*)\)/.exec(rest))) { c.not = (c.not || []).concat([parseCompound(m[1])]); }
    else throw new Error("selector not supported by the test document: " + s);
    rest = rest.slice(m[0].length);
  }
  return c;
}
// a selector string parses to the same chains every time, so each is parsed once (a selector that is not supported throws and is not kept)
const SELECTORS = new Map();
const parseSelector = (sel) => {
  let chains = SELECTORS.get(sel);
  if (chains === undefined) { chains = sel.split(",").map((part) => part.trim().split(/\s+/).map(parseCompound)); SELECTORS.set(sel, chains); }
  return chains;
};

class El {
  constructor(doc, tag, attrs) { this.doc = doc; this.tag = tag; this.tagName = tag.toUpperCase(); this.attrs = Object.assign({}, attrs || {}); this.children = []; this.parent = null; this.listeners = {}; this._html = ""; this._text = null; this._value = null; this.scrollLeft = 0; this.scrollTop = 0; this.scrollWidth = 0; this.clientWidth = 0; this.style = {}; this.removed = false; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  get id() { return this.attrs.id || ""; }
  get className() { return this.attrs["class"] || ""; }
  get disabled() { return "disabled" in this.attrs; }
  set disabled(v) { if (v) this.attrs.disabled = ""; else delete this.attrs.disabled; }
  get tabIndex() { return "tabindex" in this.attrs ? Number(this.attrs.tabindex) : -1; }
  get isConnected() { let e = this; while (e.parent) e = e.parent; return e === this.doc.documentElement && !this.removed; }
  get textContent() { return this._text !== null && !this.children.length ? this._text : this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this.children = []; this._text = String(v); this._html = ""; }
  get innerText() { return this.textContent; }
  get innerHTML() { return this._html; }
  set innerHTML(html) {
    html = String(html); this._html = html;
    for (const t of tokens(html)) if (t.tag !== undefined && !t.close && NO_ELEMENT.has(t.tag)) refuse("make a <" + t.tag + "> element by markup"); this._text = null; this.children.forEach((c) => { c.parent = null; c.removed = true; });
    this.children = []; const stack = [this];
    for (const t of tokens(html)) {
      const top = stack[stack.length - 1];
      if (t.text !== undefined) { if (t.text !== "") { const n = new El(this.doc, "#text", {}); n._text = t.text; n.parent = top; top.children.push(n); } continue; }
      if (t.close) { for (let k = stack.length - 1; k > 0; k--) if (stack[k].tag === t.tag) { stack.length = k; break; } continue; }
      const e = new El(this.doc, t.tag, t.attrs); e.parent = top; top.children.push(e);
      if (t.tag === "option" && "selected" in t.attrs) e._selected = true;
      if (!VOID.has(t.tag) && !t.selfClose) stack.push(e);
    }
  }
  get value() {
    if (this._value !== null) return this._value;
    if (this.tag === "select") { const opts = this.querySelectorAll("option"); const s = opts.find((o) => "selected" in o.attrs) || opts[0]; return s ? (s.attrs.value !== undefined ? s.attrs.value : s.textContent) : ""; }
    return this.attrs.value !== undefined ? this.attrs.value : "";
  }
  set value(v) { this._value = String(v); this._selS = this._selE = this._value.length; }   // (a script that sets the value puts the caret at its end, as a browser does)
  // the caret of a text field: a field made by the page's HTML starts with its caret at 0 (so a redraw that replaced it shows as a moved caret); setSelectionRange moves it
  get selectionStart() { return this.tag === "input" ? (this._selS === undefined ? 0 : this._selS) : null; }
  get selectionEnd() { return this.tag === "input" ? (this._selE === undefined ? 0 : this._selE) : null; }
  setSelectionRange(s, e) { const n = this.value.length; this._selS = Math.max(0, Math.min(s, n)); this._selE = Math.max(this._selS, Math.min(e, n)); }
  // one key of text typed at the caret (the selection is replaced), then the input event
  typeKey(ch) { const v = this.value, s = this.selectionStart, e = this.selectionEnd; this._value = v.slice(0, s) + ch + v.slice(e); this._selS = this._selE = s + ch.length; return this.fire("input"); }
  get checked() { return "checked" in this.attrs; }
  elements() { const out = []; (function walk(e) { for (const c of e.children) if (c.tag !== "#text") { out.push(c); walk(c); } })(this); return out; }
  matchCompound(c) {
    if (c.tag !== null && this.tag !== c.tag) return false;
    if (c.id !== null && this.id !== c.id) return false;
    if (c.classes.length) { const cls = this.className.split(/\s+/); if (!c.classes.every((x) => cls.includes(x))) return false; }
    for (const a of c.attrs) {
      if (!(a.name in this.attrs)) return false;
      const v = this.attrs[a.name];
      if (a.op === "=" && v !== a.value) return false;
      if (a.op === "^" && !v.startsWith(a.value)) return false;
      if (a.op === "$" && !v.endsWith(a.value)) return false;
      if (a.op === "*" && !v.includes(a.value)) return false;
    }
    if (c.not && c.not.some((n) => this.matchCompound(n))) return false;
    return true;
  }
  matches(sel) {
    return parseSelector(sel).some((chain) => {
      const last = chain[chain.length - 1]; if (!this.matchCompound(last)) return false;
      let e = this.parent, k = chain.length - 2;
      while (k >= 0 && e) { if (e.tag !== "#text" && e.matchCompound && e.matchCompound(chain[k])) k--; e = e.parent; }
      return k < 0;
    });
  }
  // one walk in document order; querySelector stops at the first match
  find(sel, first) { const out = []; const walk = (e) => { for (const c of e.children) { if (c.tag === "#text") continue; if (c.matches(sel)) { out.push(c); if (first) return true; } if (walk(c)) return true; } return false; }; walk(this); return out; }
  querySelectorAll(sel) { return this.find(sel, false); }
  querySelector(sel) { return this.find(sel, true)[0] || null; }
  closest(sel) { let e = this; while (e && e.tag !== "#text") { if (e.matches(sel)) return e; e = e.parent; } return null; }
  get ownerDocument() { return this.doc; }   // every way from an element to the window leads to the same window double, whose sending functions throw
  getRootNode() { return this.doc; }
  contains(o) { while (o) { if (o === this) return true; o = o.parent; } return false; }
  appendChild(c) { if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c); c.parent = this; c.removed = false; this.children.push(c); return c; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; this.removed = true; }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  focus() { if (!this.isConnected || this.disabled) return; this.doc.activeElement = this; this.doc.focusLog.push(this); }
  blur() { if (this.doc.activeElement === this) this.doc.activeElement = this.doc.body; }
  getBoundingClientRect() { return {top: 0, left: 0, width: 100, height: 44, right: 100, bottom: 44}; }
  dispatchEvent(ev) {
    ev.target = ev.target || this; let e = this;
    while (e && !ev.stopped) { ev.currentTarget = e; (e.listeners[ev.type] || []).slice().forEach((f) => f(ev)); e = e.parent; }
    if (!ev.stopped && this.isConnected) (this.doc.listeners[ev.type] || []).slice().forEach((f) => f(ev));
    return !ev.defaultPrevented;
  }
  fire(type, init) { const ev = Object.assign({type, view: this.doc.defaultView, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }}, init || {}); this.dispatchEvent(ev); return ev; }
  click() { if (this.disabled) return null; return this.fire("click"); }
  key(key, init) { return this.fire("keydown", Object.assign({key}, init || {})); }
  type(v) { this.value = v; return this.fire("input"); }
  choose(v) { this.value = v; return this.fire("change"); }
}

function createDom() {
  const doc = {listeners: {}, hidden: false, focusLog: [], activeElement: null};
  const html = new El(doc, "html", {}), body = new El(doc, "body", {});
  html.parent = null; body.parent = html; html.children.push(body);
  doc.documentElement = html; doc.body = body; doc.activeElement = body;
  doc.createElement = (tag) => { if (NO_ELEMENT.has(String(tag).toLowerCase())) refuse("make a <" + tag + "> element"); return new El(doc, tag.toLowerCase(), {}); };
  doc.querySelector = (sel) => html.querySelector(sel);
  doc.querySelectorAll = (sel) => html.querySelectorAll(sel);
  doc.addEventListener = (t, f) => { (doc.listeners[t] = doc.listeners[t] || []).push(f); };
  doc.removeEventListener = (t, f) => { doc.listeners[t] = (doc.listeners[t] || []).filter((x) => x !== f); };
  doc.fire = (t, init) => (doc.listeners[t] || []).slice().forEach((f) => f(Object.assign({type: t}, init || {})));
  doc.liveListeners = () => Object.values(doc.listeners).reduce((a, l) => a + l.length, 0);
  const win = {listeners: {}, location: {hash: ""}};
  for (const k of NO_SEND) win[k] = function () { refuse("use " + k); };
  win.navigator = {sendBeacon() { refuse("use sendBeacon"); }};
  win.open = function () { refuse("use window.open"); };
  win.addEventListener = (t, f) => { (win.listeners[t] = win.listeners[t] || []).push(f); };
  win.removeEventListener = (t, f) => { win.listeners[t] = (win.listeners[t] || []).filter((x) => x !== f); };
  win.fire = (t) => (win.listeners[t] || []).slice().forEach((f) => f({type: t}));
  win.liveListeners = () => Object.values(win.listeners).reduce((a, l) => a + l.length, 0);
  doc.defaultView = win; doc.getRootNode = () => doc; win.top = win; win.parent = win; win.frames = win; win.opener = null; win.document = doc;
  const history = {replaced: [], replaceState(a, b, url) { history.replaced.push(url); win.location.hash = url; }};
  return {doc, win, history, El};
}

// Timers on a clock the test moves. advance(ms) runs every interval and timeout that falls due, in order, one tick at a time.
function createTimers(start) {
  const t = {now: start, seq: 0, items: [], cleared: 0, started: 0};
  t.setInterval = (f, ms) => { const id = ++t.seq; t.items.push({id, f, ms, next: t.now + ms, every: true}); t.started++; return id; };
  t.setTimeout = (f, ms) => { const id = ++t.seq; t.items.push({id, f, ms, next: t.now + ms, every: false}); return id; };
  const clear = (id) => { const k = t.items.findIndex((x) => x.id === id); if (k >= 0) { t.items.splice(k, 1); t.cleared++; } };
  t.clearInterval = clear; t.clearTimeout = clear;
  t.live = () => t.items.length;
  t.liveIntervals = () => t.items.filter((x) => x.every).length;
  t.advance = (ms) => {
    const end = t.now + ms;
    for (;;) {
      const due = t.items.filter((x) => x.next <= end).sort((a, b) => a.next - b.next || a.id - b.id)[0];
      if (!due) break;
      t.now = Math.max(t.now, due.next);
      if (due.every) due.next += due.ms; else t.items.splice(t.items.indexOf(due), 1);
      due.f();
    }
    t.now = end;
  };
  return t;
}

module.exports = {createDom, createTimers, El, parseSelector, NO_SEND, refuse};
