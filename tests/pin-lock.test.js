const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function makeEl(id, extra) {
  const handlers = {};
  const o = extra || {};
  return {
    id: id || "",
    tagName: (o.tagName || "DIV").toUpperCase(),
    style: { display: "" },
    value: "",
    checked: false,
    disabled: false,
    textContent: "",
    inert: Boolean(o.inert),
    attrs: { ...(o.attrs || {}) },
    children: o.children ? [...o.children] : [],
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((c) => c === target || (typeof c.contains === "function" && c.contains(target)));
    },
    addEventListener(evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); },
    async fire(evt, extraEvt) { for (const fn of handlers[evt] || []) await fn({ target: this, ...(extraEvt || {}) }); },
    focus() {},
    blur() { this.blurred = (this.blurred || 0) + 1; },
  };
}

function loadSecurity(settings, opts) {
  const o = opts || {};
  const bodySurfaceIds = [
    "sidebar", "sidebar-backdrop", "mobile-header", "main-content", "mobile-tab-bar",
    "mobile-fab", "mobile-create-scrim", "mobile-create-menu", "search-overlay",
    "ask-notes-chat", "ask-notes-modal", "ask-notes-fab", "modal-view-braindump",
    "modal-settings", "quick-capture-sheet", "toast-container", "skip-link"
  ];
  const lockScreenIds = [
    "unlock-pin-input", "btn-unlock-app", "lock-screen-desc", "btn-forgot-pin",
    "btn-forgot-pin-submit", "btn-forgot-pin-cancel", "forgot-pin-panel", "forgot-pin-form",
    "forgot-pin-password", "forgot-pin-msg", "lock-notice", "btn-lock-notice-ok"
  ];
  const controlIds = [
    "btn-save-pin", "security-pin-input", "security-pin-toggle", "security-pin-config",
    "security-pin-status-text", "security-privacy-blur", "security-autolock-select"
  ];
  const els = {};
  [...bodySurfaceIds, ...lockScreenIds, ...controlIds].forEach((id) => { els[id] = makeEl(id); });
  els["app-lock-screen"] = makeEl("app-lock-screen", {
    children: lockScreenIds.map((id) => els[id])
  });
  els["app-lock-screen"].style.display = "none";
  els["lock-notice"].style.display = "none";
  els["forgot-pin-panel"].style.display = "none";
  const bodyScript = makeEl("", { tagName: "SCRIPT" });
  const bodyChildren = [
    ...bodySurfaceIds.map((id) => els[id]),
    els["app-lock-screen"],
    bodyScript
  ];
  const activeObservers = new Set();
  class MockMutationObserver {
    constructor(cb) { this.cb = cb; this.target = null; }
    observe(target) { this.target = target; activeObservers.add(this); }
    disconnect() { this.target = null; activeObservers.delete(this); }
  }
  const clock = { t: Date.now() };
  const store = {};
  const winHandlers = {};
  const docHandlers = {};
  const classes = new Set();
  const toasts = [];
  let live = { ...settings };
  const win = {
    Settings: {
      getSecuritySettings: () => ({ ...live }),
      commitSecuritySettings: (patch) => {
        if (o.commitError) return o.commitError;
        Object.assign(live, patch);
        return null;
      },
    },
    App: { showToast: (m, kind) => toasts.push({ m, kind }) },
    addEventListener(evt, fn) { (winHandlers[evt] = winHandlers[evt] || []).push(fn); },
    crypto: undefined,
  };
  if (o.auth) win.Auth = o.auth;
  if (o.capacitor) win.Capacitor = o.capacitor;
  const doc = {
    activeElement: null,
    visibilityState: "visible",
    getElementById: (id) => els[id] || null,
    addEventListener(evt, fn) { (docHandlers[evt] = docHandlers[evt] || []).push(fn); },
    body: {
      children: bodyChildren,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      appendChild(node) {
        bodyChildren.push(node);
        if (node.id && !els[node.id]) els[node.id] = node;
        for (const obs of activeObservers) {
          if (obs.target === doc.body) obs.cb([{ type: "childList", addedNodes: [node] }]);
        }
        return node;
      }
    },
  };
  const sandbox = {
    window: win,
    document: doc,
    MutationObserver: o.disableMutationObserver ? undefined : MockMutationObserver,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); if (id && id.unref) id.unref(); return id; },
    clearTimeout,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); if (id && id.unref) id.unref(); return id; },
    clearInterval, console, TextEncoder,
    parseInt, Date: { now: () => clock.t }, Math, isNaN,
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, "..", "js", "settings", "security.js"), "utf8");
  vm.runInContext(src, sandbox);
  return {
    sec: win.SettingsSecurity, win, clock, doc, els, store, classes, toasts, bodyScript, activeObservers, makeEl,
    getLive: () => live,
    setLive: (v) => { live = v; },
    emitWin: (evt) => (winHandlers[evt] || []).forEach((fn) => fn()),
    emitDoc: (evt) => (docHandlers[evt] || []).forEach((fn) => fn()),
  };
}

const PIN_ON = { pinEnabled: true, hashedPin: "abc", privacyBlur: false, autoLock: "never" };

test("lockApp shows the lock screen when a PIN is enabled and configured", () => {
  const h = loadSecurity(PIN_ON);
  h.sec.lockApp();
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
});

test("lockApp does nothing when PIN is disabled", () => {
  const h = loadSecurity({ ...PIN_ON, pinEnabled: false, hashedPin: "" });
  h.sec.lockApp();
  assert.equal(h.els["app-lock-screen"].style.display, "none");
});

test("hidden document adds the blur class and visible removes it", () => {
  const h = loadSecurity({ ...PIN_ON, privacyBlur: true });
  h.sec.initSecurity();
  h.doc.visibilityState = "hidden";
  h.emitDoc("visibilitychange");
  assert.ok(h.classes.has("privacy-blurred"));
  h.doc.visibilityState = "visible";
  h.emitDoc("visibilitychange");
  assert.ok(!h.classes.has("privacy-blurred"));
});

test("no blur when privacyBlur is off", () => {
  const h = loadSecurity({ ...PIN_ON, privacyBlur: false });
  h.sec.initSecurity();
  h.doc.visibilityState = "hidden";
  h.emitDoc("visibilitychange");
  assert.ok(!h.classes.has("privacy-blurred"));
});

test("window focus does not undo the blur while the document is still hidden", () => {
  const h = loadSecurity({ ...PIN_ON, privacyBlur: true });
  h.sec.initSecurity();
  h.emitWin("blur");
  h.doc.visibilityState = "hidden";
  h.emitDoc("visibilitychange");
  h.emitWin("focus");
  assert.ok(h.classes.has("privacy-blurred"));
  h.doc.visibilityState = "visible";
  h.emitDoc("visibilitychange");
  assert.ok(!h.classes.has("privacy-blurred"));
});

test("autoLock blur locks once when the app goes to the background", () => {
  const h = loadSecurity({ ...PIN_ON, autoLock: "blur" });
  h.sec.initSecurity();
  h.emitWin("blur");
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
  h.els["app-lock-screen"].style.display = "none";
  h.doc.visibilityState = "hidden";
  h.emitDoc("visibilitychange");
  assert.equal(h.els["app-lock-screen"].style.display, "none", "second signal for the same background trip must not lock again");
});

test("timed autoLock locks on return only after the delay", () => {
  const h = loadSecurity({ ...PIN_ON, autoLock: "1" });
  h.sec.initSecurity();
  h.doc.visibilityState = "hidden";
  h.emitDoc("visibilitychange");
  h.clock.t += 30 * 1000;
  h.doc.visibilityState = "visible";
  h.emitDoc("visibilitychange");
  assert.equal(h.els["app-lock-screen"].style.display, "none", "30s is under the 1 minute rule");
  h.doc.visibilityState = "hidden";
  h.emitDoc("visibilitychange");
  h.clock.t += 61 * 1000;
  h.doc.visibilityState = "visible";
  h.emitDoc("visibilitychange");
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
});

test("Capacitor appStateChange drives the same background and foreground path", () => {
  let cb = null;
  const capacitor = { Plugins: { App: { addListener: (evt, fn) => { if (evt === "appStateChange") cb = fn; } } } };
  const h = loadSecurity({ ...PIN_ON, privacyBlur: true }, { capacitor });
  h.sec.initSecurity();
  assert.equal(typeof cb, "function");
  cb({ isActive: false });
  assert.ok(h.classes.has("privacy-blurred"));
  cb({ isActive: true });
  assert.ok(!h.classes.has("privacy-blurred"));
});

test("initSecurity works when Capacitor is absent", () => {
  const h = loadSecurity(PIN_ON);
  assert.doesNotThrow(() => h.sec.initSecurity());
});

test("privacy blur CSS covers content, modals, header, tab bar, sidebar, quick capture and toasts", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "css", "components.css"), "utf8");
  const m = css.match(/body\.privacy-blurred[^{]*\{/);
  assert.ok(m, "blur rule exists");
  const sel = m[0];
  ["#main-content", ".modal-overlay", "#mobile-header", "#mobile-tab-bar", "#sidebar", "#quick-capture-sheet", "#quick-capture-scrim", "#toast-container"].forEach((s) => assert.ok(sel.includes(s), s));
});

test("changing the PIN after Cancel saves the new hashed PIN", async () => {
  const h = loadSecurity({ pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" });
  let current = { pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" };
  const saved = [];
  const options = {
    markSettingsDirty() {},
    saveSettings() { saved.push(JSON.parse(JSON.stringify(current))); },
    getSecuritySettings: () => current,
  };
  h.sec.setupEventListeners(options);

  // Set a PIN once, then cancel: Settings replaces the object.
  h.els["security-pin-input"].value = "1111";
  await h.els["btn-save-pin"].fire("click");
  current = { pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" };

  // Open settings again (handlers registered again), then set a new PIN.
  h.sec.setupEventListeners(options);
  h.els["security-pin-input"].value = "2222";
  const expected = await h.sec.hashPin("2222");
  saved.length = 0;
  // Both the old and the new handler sets run, as in the app.
  await h.els["btn-save-pin"].fire("click");
  assert.ok(saved.length > 0);
  assert.equal(saved[saved.length - 1].hashedPin, expected);
  assert.equal(current.hashedPin, expected);
  assert.equal(current.pinEnabled, true);
});

test("toggling the PIN off writes to the live settings object after it was replaced", async () => {
  const h = loadSecurity(PIN_ON);
  let current = { ...PIN_ON };
  h.sec.setupEventListeners({ markSettingsDirty() {}, saveSettings() {}, getSecuritySettings: () => current });
  current = { ...PIN_ON };
  await h.els["security-pin-toggle"].fire("change", { target: { checked: false } });
  assert.equal(current.pinEnabled, false);
  assert.equal(current.hashedPin, "");
});

function authStub(user, result) {
  const calls = [];
  return {
    calls,
    getUser: () => user,
    reauthenticateWithPassword: async (pw) => { calls.push(typeof pw); return result; },
  };
}

test("forgot PIN with successful re-auth clears the PIN and the counters", async () => {
  const auth = authStub({ id: "u1", email: "a@b.c", app_metadata: { provider: "email" } }, { success: true });
  const h = loadSecurity(PIN_ON, { auth });
  h.store.mj_pin_failed_attempts = "4";
  h.store.mj_pin_lockout_until = String(Date.now() + 60000);
  h.sec.lockApp();
  h.sec.startForgotPin();
  assert.equal(h.els["forgot-pin-panel"].style.display, "block");
  h.els["forgot-pin-password"].value = "secret-pass";
  const res = await h.sec.submitForgotPin();
  assert.equal(res.success, true);
  assert.equal(h.getLive().pinEnabled, false);
  assert.equal(h.getLive().hashedPin, "");
  assert.equal(h.store.mj_pin_failed_attempts, undefined);
  assert.equal(h.store.mj_pin_lockout_until, undefined);
  assert.equal(h.els["app-lock-screen"].style.display, "none");
  assert.equal(h.els["forgot-pin-password"].value, "");
  assert.ok(h.toasts.some((t) => t.kind === "success"));
});

test("forgot PIN when the settings write fails keeps the PIN and says storage failed", async () => {
  const auth = authStub({ id: "u1", email: "a@b.c", app_metadata: { provider: "email" } }, { success: true });
  const h = loadSecurity(PIN_ON, { auth, commitError: new Error("QuotaExceededError") });
  h.sec.lockApp();
  h.sec.startForgotPin();
  h.els["forgot-pin-password"].value = "secret-pass";
  const res = await h.sec.submitForgotPin();
  assert.equal(res.success, false);
  assert.equal(res.reason, "storage");
  assert.equal(h.getLive().pinEnabled, true, "the PIN is still stored, so it stays on");
  assert.equal(h.els["app-lock-screen"].style.display, "flex", "the lock is not dropped");
  assert.ok(!h.toasts.some((t) => t.kind === "success"), "no success message");
  assert.ok(h.toasts.some((t) => t.kind === "error"), "the storage failure is reported");
});

test("a new PIN that storage refuses is not announced as saved", async () => {
  const h = loadSecurity({ pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" },
    { commitError: new Error("QuotaExceededError") });
  const liveSettings = { ...PIN_ON, pinEnabled: false, hashedPin: "" };
  h.sec.setupEventListeners({
    markSettingsDirty() {},
    saveSettings() {},
    getSecuritySettings: () => liveSettings,
    commitSecurity: (patch) => h.win.Settings.commitSecuritySettings(patch),
  });
  h.els["security-pin-input"].value = "4321";
  await h.els["btn-save-pin"].fire("click");
  assert.ok(!h.toasts.some((t) => t.kind === "success"), "no passcode-saved message");
  assert.ok(h.toasts.some((t) => t.kind === "error"), "the storage failure is reported");
  assert.equal(h.els["security-pin-input"].value, "4321", "the typed PIN is kept so it can be retried");
});

test("forgot PIN with failed re-auth keeps the PIN and the lock", async () => {
  const auth = authStub({ id: "u1", email: "a@b.c" }, { success: false, reason: "invalid" });
  const h = loadSecurity(PIN_ON, { auth });
  h.store.mj_pin_failed_attempts = "4";
  h.sec.lockApp();
  h.sec.startForgotPin();
  h.els["forgot-pin-password"].value = "wrong";
  const res = await h.sec.submitForgotPin();
  assert.equal(res.success, false);
  assert.equal(h.getLive().pinEnabled, true);
  assert.equal(h.getLive().hashedPin, "abc");
  assert.equal(h.store.mj_pin_failed_attempts, "4");
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
  assert.equal(h.els["forgot-pin-password"].value, "");
});

test("forgot PIN when signed out shows the no-reset message and offers no form", async () => {
  const auth = authStub(null, { success: false, reason: "signed_out" });
  const h = loadSecurity(PIN_ON, { auth });
  h.sec.lockApp();
  h.sec.startForgotPin();
  assert.equal(h.els["forgot-pin-form"].style.display, "none");
  assert.match(h.els["forgot-pin-msg"].textContent, /PIN cannot be reset/);
  assert.equal(h.getLive().hashedPin, "abc");
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
  const res = await h.sec.submitForgotPin();
  assert.equal(res.success, false);
  assert.equal(auth.calls.length, 0, "no re-auth attempt without a password");
  assert.equal(h.getLive().hashedPin, "abc");
});

test("one-time notice shows until the user dismisses it", () => {
  const h = loadSecurity(PIN_ON);
  h.sec.initSecurity();
  h.sec.lockApp();
  assert.equal(h.els["lock-notice"].style.display, "block");
  assert.equal(h.store.mj_pin_lock_notice_seen, undefined, "not marked seen just by showing it");
  // Locked again without dismissing: the notice is still due.
  h.els["app-lock-screen"].style.display = "none";
  h.els["lock-notice"].style.display = "none";
  h.sec.lockApp();
  assert.equal(h.els["lock-notice"].style.display, "block");
  h.els["btn-lock-notice-ok"].fire("click");
  assert.equal(h.els["lock-notice"].style.display, "none");
  assert.equal(h.store.mj_pin_lock_notice_seen, "1");
  h.els["app-lock-screen"].style.display = "none";
  h.sec.lockApp();
  assert.equal(h.els["lock-notice"].style.display, "none");
});

test("notice flag set by saving a new PIN suppresses the notice", async () => {
  const h = loadSecurity({ pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" });
  let current = { pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" };
  h.sec.setupEventListeners({ markSettingsDirty() {}, saveSettings() {}, getSecuritySettings: () => current });
  h.els["security-pin-input"].value = "4321";
  await h.els["btn-save-pin"].fire("click");
  assert.equal(h.store.mj_pin_lock_notice_seen, "1");
});

test("lock screen markup and i18n keys are wired", () => {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  ["btn-forgot-pin", "forgot-pin-panel", "forgot-pin-password", "btn-forgot-pin-submit", "lock-notice"].forEach((id) =>
    assert.ok(html.includes('id="' + id + '"'), id));
  assert.ok(html.includes('id="forgot-pin-password"') && /id="forgot-pin-password"[^>]*autocomplete="off"/.test(html));
  const en = JSON.parse(fs.readFileSync(path.join(root, "locales", "en.json"), "utf8"));
  const ar = JSON.parse(fs.readFileSync(path.join(root, "locales", "ar.json"), "utf8"));
  ["lock.forgot_pin", "lock.reset_failed", "lock.reset_done", "lock.reset_signed_out", "lock.notice_body", "lock.reset_rate_limited", "lock.reset_no_password", "settings.pin_signed_out_warning"].forEach((k) => {
    assert.ok(en[k] && ar[k], k);
    assert.ok(!/encrypt/i.test(en[k]), k + " must not call the PIN encryption");
  });
});

test("launch order: init with a saved PIN shows the lock screen and the notice together", () => {
  const root = path.join(__dirname, "..");
  const lockScreen = makeEl();
  lockScreen.style.display = "none";
  const notice = makeEl();
  notice.style.display = "none";
  const real = { "app-lock-screen": lockScreen, "lock-notice": notice };
  function loose() {
    const f = function () {};
    return new Proxy(f, {
      get: (t, k) => {
        if (k === Symbol.toPrimitive) return () => "";
        if (k === "then") return undefined;
        if (k === "length") return 0;
        if (k === "value" || k === "textContent" || k === "innerHTML") return "";
        return loose();
      },
      set: () => true,
      apply: () => loose(),
    });
  }
  const store = { mj_security_settings: JSON.stringify({ pinEnabled: true, hashedPin: "abc", privacyBlur: false, autoLock: "never" }) };
  const doc = {
    visibilityState: "visible",
    getElementById: (id) => real[id] || loose(),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => loose(),
    body: loose(),
    documentElement: loose(),
  };
  const win = { addEventListener() {}, navigator: { onLine: true }, matchMedia: () => ({ matches: false, addEventListener() {} }), App: { showToast() {} } };
  const sandbox = {
    window: win, document: doc, navigator: win.navigator, console,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    TextEncoder, Date, Math, JSON, parseInt, isNaN, Promise,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "js", "settings.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "js", "settings", "security.js"), "utf8"), sandbox);
  win.Settings.init();
  assert.equal(lockScreen.style.display, "flex");
  assert.equal(notice.style.display, "block");
});

test("lockApp while already locked keeps the typed password and the open forgot panel", () => {
  const auth = authStub({ id: "u1", email: "a@b.c" }, { success: true });
  const h = loadSecurity(PIN_ON, { auth });
  h.sec.lockApp();
  h.sec.startForgotPin();
  h.els["forgot-pin-password"].value = "typing-in-progress";
  h.els["unlock-pin-input"].value = "12";
  h.sec.lockApp();
  h.sec.onBackground();
  assert.equal(h.els["forgot-pin-password"].value, "typing-in-progress");
  assert.equal(h.els["unlock-pin-input"].value, "12");
  assert.equal(h.els["forgot-pin-panel"].style.display, "block");
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
});

test("rate limited re-auth says try again later", async () => {
  const auth = authStub({ id: "u1", email: "a@b.c" }, { success: false, reason: "rate_limited" });
  const h = loadSecurity(PIN_ON, { auth });
  h.sec.lockApp();
  h.sec.startForgotPin();
  h.els["forgot-pin-password"].value = "x";
  await h.sec.submitForgotPin();
  assert.match(h.els["forgot-pin-msg"].textContent, /Try again later/);
  assert.doesNotMatch(h.els["forgot-pin-msg"].textContent, /did not work/);
  assert.equal(h.getLive().hashedPin, "abc");
});

test("account without a password gets the no-password message instead of the form", () => {
  const auth = authStub({ id: "u1", email: "a@b.c", app_metadata: { provider: "google" } }, { success: false });
  const h = loadSecurity(PIN_ON, { auth });
  h.sec.lockApp();
  h.sec.startForgotPin();
  assert.equal(h.els["forgot-pin-form"].style.display, "none");
  assert.match(h.els["forgot-pin-msg"].textContent, /without a password/);
});

test("signed-out message is honest about clearing app data", () => {
  const h = loadSecurity(PIN_ON, { auth: authStub(null, {}) });
  h.sec.lockApp();
  h.sec.startForgotPin();
  const m = h.els["forgot-pin-msg"].textContent;
  assert.match(m, /clearing the app data/);
  assert.match(m, /deletes the notes/);
  assert.doesNotMatch(m, /notes stay on this device/i);
});

test("signed-out user saving a PIN gets a warning, signed-in user does not", async () => {
  for (const [user, expectWarn] of [[null, true], [{ id: "u1", email: "a@b.c" }, false]]) {
    const h = loadSecurity({ pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" }, { auth: authStub(user, {}) });
    let current = { pinEnabled: false, hashedPin: "", privacyBlur: false, autoLock: "never" };
    h.sec.setupEventListeners({ markSettingsDirty() {}, saveSettings() {}, getSecuritySettings: () => current });
    h.els["security-pin-input"].value = "4321";
    await h.els["btn-save-pin"].fire("click");
    const warned = h.toasts.some((t) => t.kind === "warning" && /clearing the app data/.test(t.m));
    assert.equal(warned, expectWarn);
    assert.equal(current.hashedPin.length > 0, true, "PIN still saved, no bypass or block");
  }
});

test("window blur without focus does not leave the backgrounded flag stuck", () => {
  const h = loadSecurity({ ...PIN_ON, privacyBlur: true });
  h.sec.initSecurity();
  h.emitWin("blur");
  assert.ok(h.classes.has("privacy-blurred"));
  h.emitDoc("visibilitychange"); // document is visible
  assert.ok(!h.classes.has("privacy-blurred"));
  h.emitWin("blur");
  assert.ok(h.classes.has("privacy-blurred"), "a later blur is handled again");
});

const ISOLATED_IDS = [
  "sidebar", "sidebar-backdrop", "mobile-header", "main-content", "mobile-tab-bar",
  "mobile-fab", "mobile-create-scrim", "mobile-create-menu", "search-overlay",
  "ask-notes-chat", "ask-notes-modal", "ask-notes-fab", "modal-view-braindump",
  "modal-settings", "quick-capture-sheet", "toast-container", "skip-link"
];

test("lockApp isolates all document.body children (including modals and dynamic overlays) while keeping #app-lock-screen interactive", () => {
  const h = loadSecurity(PIN_ON);
  h.doc.activeElement = h.els["modal-view-braindump"];
  h.sec.lockApp();
  assert.equal(h.els["app-lock-screen"].style.display, "flex");
  assert.equal(h.els["modal-view-braindump"].blurred, 1, "active workspace element must blur when locking");
  ISOLATED_IDS.forEach((id) => {
    assert.equal(h.els[id].inert, true, id + " must be inert while locked");
    assert.equal(h.els[id].attrs["inert"], "", id + " must carry the inert attribute");
    assert.equal(h.els[id].attrs["aria-hidden"], "true", id + " must be hidden from assistive tech while locked");
  });
  assert.equal(h.els["app-lock-screen"].inert, false, "lock screen itself stays interactive");
  assert.equal(h.els["app-lock-screen"].hasAttribute("aria-hidden"), false, "lock screen must stay exposed to assistive tech");
  assert.equal(h.bodyScript.inert, false, "non-UI tags (SCRIPT) are skipped cleanly");
  assert.equal(h.bodyScript.hasAttribute("aria-hidden"), false);

  // Calling setWorkspaceIsolated(true) while focused inside lock screen does not blur lock input
  h.doc.activeElement = h.els["unlock-pin-input"];
  h.sec.setWorkspaceIsolated(true);
  assert.equal(h.els["unlock-pin-input"].blurred || 0, 0, "focus inside #app-lock-screen must not be blurred");
});

test("lockApp with no PIN configured does not isolate the workspace", () => {
  const h = loadSecurity({ ...PIN_ON, pinEnabled: false, hashedPin: "" });
  h.sec.lockApp();
  ISOLATED_IDS.forEach((id) => {
    assert.equal(h.els[id].inert, false, id + " must stay usable when no PIN is set");
  });
});

test("unlocking restores every element's exact prior inert and aria-hidden state", async () => {
  const h = loadSecurity(PIN_ON);
  const hashed = await h.sec.hashPin("2580");
  h.setLive({ ...PIN_ON, hashedPin: hashed });

  // Pre-lock state: #main-content was inert (e.g. create menu open),
  // #modal-settings had aria-hidden="true", #modal-view-braindump was normal.
  h.els["main-content"].inert = true;
  h.els["main-content"].setAttribute("inert", "");
  h.els["modal-settings"].setAttribute("aria-hidden", "true");

  h.sec.lockApp();
  ISOLATED_IDS.forEach((id) => assert.equal(h.els[id].inert, true, id + " isolated before unlock"));

  await h.sec.attemptUnlock("2580");
  assert.equal(h.els["app-lock-screen"].style.display, "none");

  assert.equal(h.els["main-content"].inert, true, "prior inert prop must be preserved after unlock");
  assert.equal(h.els["main-content"].hasAttribute("inert"), true, "prior inert attr must be preserved after unlock");
  assert.equal(h.els["main-content"].hasAttribute("aria-hidden"), false, "added aria-hidden must be removed");

  assert.equal(h.els["modal-settings"].inert, false);
  assert.equal(h.els["modal-settings"].hasAttribute("inert"), false);
  assert.equal(h.els["modal-settings"].getAttribute("aria-hidden"), "true", "prior aria-hidden=\"true\" must be preserved after unlock");

  ["sidebar", "modal-view-braindump", "ask-notes-modal", "ask-notes-fab", "quick-capture-sheet", "skip-link"].forEach((id) => {
    assert.equal(h.els[id].inert, false, id + " usable after unlock");
    assert.ok(!("inert" in h.els[id].attrs), id + " inert attribute removed");
    assert.ok(!("aria-hidden" in h.els[id].attrs), id + " aria-hidden removed");
  });
});

test("a failed unlock keeps all workspace surfaces and modals isolated", async () => {
  const h = loadSecurity(PIN_ON);
  const hashed = await h.sec.hashPin("2580");
  h.setLive({ ...PIN_ON, hashedPin: hashed });
  h.sec.lockApp();
  await h.sec.attemptUnlock("9999");
  assert.equal(h.els["app-lock-screen"].style.display, "flex", "lock screen stays up");
  ISOLATED_IDS.forEach((id) => {
    assert.equal(h.els[id].inert, true, id + " still isolated");
    assert.equal(h.els[id].getAttribute("aria-hidden"), "true", id + " still hidden from assistive tech");
  });
});

test("elements appended to document.body while locked are isolated via observer and restored cleanly on unlock", async () => {
  const h = loadSecurity(PIN_ON);
  const hashed = await h.sec.hashPin("2580");
  h.setLive({ ...PIN_ON, hashedPin: hashed });

  h.sec.lockApp();
  assert.equal(h.activeObservers.size, 1, "MutationObserver attaches while locked");

  const dynamicOverlay = h.makeEl("themed-select-popover");
  const dynamicScript = h.makeEl("late-script", { tagName: "SCRIPT" });
  h.doc.body.appendChild(dynamicOverlay);
  h.doc.body.appendChild(dynamicScript);

  assert.equal(dynamicOverlay.inert, true, "dynamically appended overlay must be isolated immediately");
  assert.equal(dynamicOverlay.getAttribute("inert"), "");
  assert.equal(dynamicOverlay.getAttribute("aria-hidden"), "true");
  assert.equal(dynamicScript.inert, false, "dynamically appended SCRIPT must be ignored");

  await h.sec.attemptUnlock("2580");
  assert.equal(h.activeObservers.size, 0, "MutationObserver disconnects on unlock");
  assert.equal(dynamicOverlay.inert, false, "dynamically appended overlay restored on unlock");
  assert.equal(dynamicOverlay.hasAttribute("inert"), false);
  assert.equal(dynamicOverlay.hasAttribute("aria-hidden"), false);

  // Appending after unlock no longer isolates
  const postUnlockEl = h.makeEl("post-unlock-overlay");
  h.doc.body.appendChild(postUnlockEl);
  assert.equal(postUnlockEl.inert, false);
});

test("skip link carries the lock-isolation id so it is unreachable while locked", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('<a href="#main-content" id="skip-link"'), "skip link keeps its target and gains the id");
});
