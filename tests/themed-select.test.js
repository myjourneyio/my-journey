const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const INDEX_HTML = readRel('index.html');

// ============================================================================
// Lightweight Fake DOM + MutationObserver + History + Storage Test Harness
// ============================================================================

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function camelToKebab(str) {
  return String(str).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

function parseStyleString(raw) {
  const map = {};
  if (!raw) return map;
  raw.split(';').forEach((decl) => {
    const idx = decl.indexOf(':');
    if (idx === -1) return;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (prop) map[prop] = val;
  });
  return map;
}

function createStyleObj(initialStyleAttr) {
  const props = parseStyleString(initialStyleAttr || '');
  const styleObj = {
    setProperty(name, value) {
      props[String(name).toLowerCase()] = value == null ? '' : String(value);
    },
    removeProperty(name) {
      delete props[String(name).toLowerCase()];
    },
    getPropertyValue(name) {
      return props[String(name).toLowerCase()] || '';
    }
  };
  return new Proxy(styleObj, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== 'string') return undefined;
      return props[camelToKebab(prop)] || '';
    },
    set(_target, prop, value) {
      if (typeof prop === 'string') {
        if (prop === 'cssText') {
          Object.keys(props).forEach((k) => delete props[k]);
          Object.assign(props, parseStyleString(String(value || '')));
        } else {
          props[camelToKebab(prop)] = value == null ? '' : String(value);
        }
      }
      return true;
    }
  });
}

function splitCommaSelectors(sel) {
  const parts = [];
  let cur = '';
  let bracket = 0;
  let paren = 0;
  let quote = null;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === ',' && bracket === 0 && paren === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function tokenizeCompound(compound) {
  const tokens = [];
  let i = 0;
  while (i < compound.length) {
    const ch = compound[i];
    if (ch === '#') {
      let j = i + 1;
      while (j < compound.length && /[a-zA-Z0-9_-]/.test(compound[j])) j++;
      tokens.push({ type: 'id', value: compound.slice(i + 1, j) });
      i = j;
    } else if (ch === '.') {
      let j = i + 1;
      while (j < compound.length && /[a-zA-Z0-9_-]/.test(compound[j])) j++;
      tokens.push({ type: 'class', value: compound.slice(i + 1, j) });
      i = j;
    } else if (ch === '[') {
      let j = i + 1;
      let q = null;
      while (j < compound.length) {
        const c = compound[j];
        if (q) {
          if (c === q) q = null;
        } else if (c === '"' || c === "'") {
          q = c;
        } else if (c === ']') {
          break;
        }
        j++;
      }
      const inside = compound.slice(i + 1, j).trim();
      const eqIdx = inside.indexOf('=');
      if (eqIdx === -1) {
        tokens.push({ type: 'attr', name: inside.toLowerCase(), hasValue: false });
      } else {
        const attrName = inside.slice(0, eqIdx).trim().toLowerCase();
        let attrVal = inside.slice(eqIdx + 1).trim();
        if ((attrVal.startsWith('"') && attrVal.endsWith('"')) || (attrVal.startsWith("'") && attrVal.endsWith("'"))) {
          attrVal = attrVal.slice(1, -1);
        }
        tokens.push({ type: 'attr', name: attrName, hasValue: true, value: attrVal });
      }
      i = j + 1;
    } else if (ch === ':') {
      if (compound.startsWith(':not(', i)) {
        let depth = 1;
        let j = i + 5;
        while (j < compound.length && depth > 0) {
          if (compound[j] === '(') depth++;
          else if (compound[j] === ')') depth--;
          j++;
        }
        tokens.push({ type: 'not', inner: compound.slice(i + 5, j - 1).trim() });
        i = j;
      } else {
        let j = i + 1;
        while (j < compound.length && /[a-zA-Z0-9_-]/.test(compound[j])) j++;
        tokens.push({ type: 'pseudo', value: compound.slice(i + 1, j) });
        i = j;
      }
    } else if (ch === '*') {
      tokens.push({ type: 'tag', value: '*' });
      i++;
    } else {
      let j = i;
      while (j < compound.length && /[a-zA-Z0-9_-]/.test(compound[j])) j++;
      if (j > i) {
        tokens.push({ type: 'tag', value: compound.slice(i, j).toLowerCase() });
        i = j;
      } else {
        i++;
      }
    }
  }
  return tokens;
}

function matchesCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  const tokens = tokenizeCompound(compound);
  for (const tok of tokens) {
    if (tok.type === 'tag') {
      if (tok.value !== '*' && el.tagName.toLowerCase() !== tok.value) return false;
    } else if (tok.type === 'id') {
      if (el.id !== tok.value) return false;
    } else if (tok.type === 'class') {
      if (!el.classList.contains(tok.value)) return false;
    } else if (tok.type === 'attr') {
      const hasAttr = el.hasAttribute(tok.name);
      if (!tok.hasValue) {
        if (!hasAttr) return false;
      } else if (!hasAttr || String(el.getAttribute(tok.name)) !== tok.value) {
        return false;
      }
    } else if (tok.type === 'not') {
      if (matchesSimpleOrComplex(el, tok.inner)) return false;
    } else if (tok.type === 'pseudo') {
      if (tok.value === 'checked' && !el.checked) return false;
      if (tok.value === 'disabled' && !el.disabled) return false;
    }
  }
  return true;
}

function splitCombinators(branch) {
  const parts = [];
  let cur = '';
  let bracket = 0;
  let paren = 0;
  let quote = null;
  let pendingOp = null;

  const flush = (opAfter) => {
    if (cur.trim()) {
      parts.push({ op: pendingOp, compound: cur.trim() });
      cur = '';
    }
    pendingOp = opAfter;
  };

  for (let i = 0; i < branch.length; i++) {
    const ch = branch[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (bracket === 0 && paren === 0) {
      if (ch === '>') {
        flush('>');
        continue;
      }
      if (/\s/.test(ch)) {
        if (cur.trim()) {
          let k = i + 1;
          while (k < branch.length && /\s/.test(branch[k])) k++;
          if (branch[k] === '>') {
            flush('>');
            i = k;
          } else {
            flush(' ');
            i = k - 1;
          }
        }
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push({ op: pendingOp, compound: cur.trim() });
  return parts;
}

function matchesSimpleOrComplex(el, selector) {
  const branches = splitCommaSelectors(selector);
  for (const branch of branches) {
    const chain = splitCombinators(branch);
    if (chain.length === 0) continue;
    const checkChain = (node, idx) => {
      if (!node || !matchesCompound(node, chain[idx].compound)) return false;
      if (idx === 0) return true;
      const op = chain[idx].op;
      if (op === '>') {
        return checkChain(node.parentElement, idx - 1);
      }
      let p = node.parentElement;
      while (p) {
        if (checkChain(p, idx - 1)) return true;
        p = p.parentElement;
      }
      return false;
    };
    if (checkChain(el, chain.length - 1)) return true;
  }
  return false;
}

function createFakeDOM(htmlSource, domOpts = {}) {
  let activeElement = null;
  const docListeners = [];
  const observers = [];
  let mutationFlushScheduled = false;
  let suppressMutations = false;

  function scheduleObserverFlush() {
    if (mutationFlushScheduled) return;
    mutationFlushScheduled = true;
    queueMicrotask(() => {
      flushMutations();
    });
  }

  function recordMutation(type, target, addedNodes = [], removedNodes = []) {
    if (suppressMutations) return;
    let queued = false;
    for (const obs of observers) {
      if (obs.disconnected) continue;
      for (const watch of obs.observations) {
        const matchesType =
          (type === 'childList' && watch.options.childList) ||
          (type === 'attributes' && watch.options.attributes) ||
          (type === 'characterData' && watch.options.characterData);
        if (!matchesType) continue;
        const inScope = watch.target === target ||
          (watch.options.subtree && typeof watch.target.contains === 'function' && watch.target.contains(target));
        if (inScope) {
          obs.queue.push({ type, target, addedNodes, removedNodes });
          queued = true;
          break;
        }
      }
    }
    if (queued) scheduleObserverFlush();
  }

  function flushMutations() {
    mutationFlushScheduled = false;
    let guard = 0;
    while (guard++ < 20) {
      let ran = false;
      for (const obs of observers.slice()) {
        if (obs.disconnected || obs.queue.length === 0) continue;
        const batch = obs.queue.splice(0, obs.queue.length);
        ran = true;
        obs.callback(batch, obs.instance);
      }
      if (!ran) break;
    }
  }

  class FakeMutationObserver {
    constructor(callback) {
      this._rec = {
        callback,
        observations: [],
        queue: [],
        disconnected: false,
        instance: this
      };
      observers.push(this._rec);
    }
    observe(target, options = {}) {
      this._rec.disconnected = false;
      this._rec.observations.push({ target, options });
    }
    disconnect() {
      this._rec.disconnected = true;
      this._rec.queue.length = 0;
    }
    takeRecords() {
      return this._rec.queue.splice(0, this._rec.queue.length);
    }
  }

  class FakeTextNode {
    constructor(text) {
      this.nodeType = 3;
      this._text = String(text);
      this.parentNode = null;
    }
    get textContent() {
      return this._text;
    }
    set textContent(val) {
      this._text = val == null ? '' : String(val);
      recordMutation('characterData', this);
    }
  }

  let htmlEl;
  let headEl;
  let bodyEl;
  let doc;

  class FakeElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this._attrs = new Map();
      this._classes = new Set();
      this._listeners = [];
      this.childNodes = [];
      this.parentNode = null;
      this._style = createStyleObj('');
      this._value = undefined;
      this._checked = false;
      this._disabled = false;
      this._selected = undefined;
      this.inert = false;
      this.scrollTop = 0;

      this.classList = {
        add: (...names) => {
          names.forEach((n) => {
            if (n) this._classes.add(n);
          });
          this._syncClassAttr();
        },
        remove: (...names) => {
          names.forEach((n) => this._classes.delete(n));
          this._syncClassAttr();
        },
        contains: (name) => this._classes.has(name),
        toggle: (name, force) => {
          const shouldAdd = force !== undefined ? Boolean(force) : !this._classes.has(name);
          if (shouldAdd) this._classes.add(name);
          else this._classes.delete(name);
          this._syncClassAttr();
          return shouldAdd;
        }
      };

      this.dataset = new Proxy({}, {
        get: (_t, prop) => {
          if (typeof prop !== 'string') return undefined;
          const attr = 'data-' + camelToKebab(prop);
          return this._attrs.has(attr) ? this._attrs.get(attr) : undefined;
        },
        set: (_t, prop, val) => {
          if (typeof prop === 'string') {
            const attr = 'data-' + camelToKebab(prop);
            this._attrs.set(attr, String(val));
            recordMutation('attributes', this);
          }
          return true;
        },
        deleteProperty: (_t, prop) => {
          if (typeof prop === 'string') {
            this._attrs.delete('data-' + camelToKebab(prop));
            recordMutation('attributes', this);
          }
          return true;
        }
      });
    }

    _syncClassAttr() {
      const val = Array.from(this._classes).join(' ');
      if (val) this._attrs.set('class', val);
      else this._attrs.delete('class');
      recordMutation('attributes', this);
    }

    get isConnected() {
      return Boolean(htmlEl && htmlEl.contains(this));
    }

    get id() {
      return this._attrs.get('id') || '';
    }
    set id(val) {
      if (val) this._attrs.set('id', String(val));
      else this._attrs.delete('id');
      recordMutation('attributes', this);
    }

    get className() {
      return Array.from(this._classes).join(' ');
    }
    set className(val) {
      this._classes = new Set(String(val || '').split(/\s+/).filter(Boolean));
      this._syncClassAttr();
    }

    get style() {
      return this._style;
    }

    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }

    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
    }

    get nextElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const idx = sibs.indexOf(this);
      return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
    }

    get previousElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const idx = sibs.indexOf(this);
      return idx > 0 ? sibs[idx - 1] : null;
    }

    get type() {
      if (this._attrs.has('type')) return this._attrs.get('type');
      if (this.tagName === 'BUTTON') return 'submit';
      return '';
    }
    set type(val) {
      this._attrs.set('type', String(val));
    }

    get options() {
      if (this.tagName !== 'SELECT') return undefined;
      return this.querySelectorAll('option');
    }

    get selected() {
      if (this._selected !== undefined) return this._selected;
      return this._attrs.has('selected');
    }
    set selected(val) {
      this._selected = Boolean(val);
    }

    get text() {
      return this.textContent;
    }

    get label() {
      return this._attrs.get('label') || '';
    }
    set label(val) {
      this._attrs.set('label', String(val));
    }

    get value() {
      if (this._value !== undefined) return this._value;
      if (this.tagName === 'OPTION') {
        return this._attrs.has('value') ? this._attrs.get('value') : this.textContent.trim();
      }
      return this._attrs.get('value') || '';
    }
    set value(val) {
      this._value = val == null ? '' : String(val);
    }

    get checked() {
      return this._checked;
    }
    set checked(val) {
      this._checked = Boolean(val);
      if (this._checked) this._attrs.set('checked', '');
      else this._attrs.delete('checked');
    }

    get disabled() {
      return this._disabled || this._attrs.has('disabled');
    }
    set disabled(val) {
      this._disabled = Boolean(val);
      if (this._disabled) this._attrs.set('disabled', '');
      else this._attrs.delete('disabled');
      recordMutation('attributes', this);
    }

    get tabIndex() {
      if (this._attrs.has('tabindex')) {
        const n = parseInt(this._attrs.get('tabindex'), 10);
        return Number.isNaN(n) ? -1 : n;
      }
      if (['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName)) return 0;
      return -1;
    }
    set tabIndex(val) {
      this._attrs.set('tabindex', String(val));
    }

    get hidden() {
      return this._attrs.has('hidden');
    }
    set hidden(val) {
      if (val) this._attrs.set('hidden', '');
      else this._attrs.delete('hidden');
    }

    get offsetWidth() {
      return 100;
    }
    get offsetHeight() {
      return 44;
    }

    getBoundingClientRect() {
      if (this._mockRect) return { ...this._mockRect };
      if (this.classList.contains('themed-select-popover')) {
        return { top: 0, bottom: 180, left: 0, right: 200, width: 200, height: this._mockPopoverHeight || 180 };
      }
      return { top: 60, bottom: 104, left: 20, right: 220, width: 200, height: 44 };
    }

    getAttribute(name) {
      const key = String(name).toLowerCase();
      return this._attrs.has(key) ? this._attrs.get(key) : null;
    }

    hasAttribute(name) {
      return this._attrs.has(String(name).toLowerCase());
    }

    setAttribute(name, value) {
      const key = String(name).toLowerCase();
      const valStr = value === undefined ? '' : String(value);
      this._attrs.set(key, valStr);
      if (key === 'class') {
        this._classes = new Set(valStr.split(/\s+/).filter(Boolean));
      } else if (key === 'style') {
        this._style = createStyleObj(valStr);
      } else if (key === 'checked') {
        this._checked = true;
      } else if (key === 'disabled') {
        this._disabled = true;
      } else if (key === 'selected') {
        this._selected = true;
      } else if (key === 'value' && this._value === undefined) {
        this._value = valStr;
      }
      recordMutation('attributes', this);
    }

    removeAttribute(name) {
      const key = String(name).toLowerCase();
      this._attrs.delete(key);
      if (key === 'class') this._classes.clear();
      else if (key === 'checked') this._checked = false;
      else if (key === 'disabled') this._disabled = false;
      else if (key === 'selected') this._selected = false;
      recordMutation('attributes', this);
    }

    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      recordMutation('childList', this, [child], []);
      return child;
    }

    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        recordMutation('childList', this, [], [child]);
      }
      return child;
    }

    replaceChild(newChild, oldChild) {
      const idx = this.childNodes.indexOf(oldChild);
      if (idx === -1) return oldChild;
      if (newChild.parentNode && typeof newChild.parentNode.removeChild === 'function') {
        newChild.parentNode.removeChild(newChild);
      }
      newChild.parentNode = this;
      oldChild.parentNode = null;
      this.childNodes[idx] = newChild;
      recordMutation('childList', this, [newChild], [oldChild]);
      return oldChild;
    }

    remove() {
      if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
        this.parentNode.removeChild(this);
      }
    }

    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get textContent() {
      return this.childNodes.map((n) => n.textContent || '').join('');
    }
    set textContent(val) {
      const prev = this.childNodes.slice();
      this.childNodes = [];
      const added = [];
      if (val !== null && val !== undefined && val !== '') {
        const tn = new FakeTextNode(String(val));
        tn.parentNode = this;
        this.childNodes.push(tn);
        added.push(tn);
      }
      recordMutation('childList', this, added, prev);
    }

    get innerHTML() {
      return this.childNodes.map((n) => {
        if (n.nodeType === 3) return n.textContent;
        const tag = n.tagName.toLowerCase();
        const attrs = Array.from(n._attrs.entries())
          .map(([k, v]) => (v === '' ? k : `${k}="${v}"`))
          .join(' ');
        const open = attrs ? `<${tag} ${attrs}>` : `<${tag}>`;
        if (VOID_TAGS.has(tag)) return open;
        return `${open}${n.innerHTML}</${tag}>`;
      }).join('');
    }
    set innerHTML(html) {
      const removed = this.childNodes.slice();
      removed.forEach((n) => { n.parentNode = null; });
      this.childNodes = [];
      const wasSuppressed = suppressMutations;
      suppressMutations = true;
      try {
        parseHTMLInto(String(html || ''), this);
      } finally {
        suppressMutations = wasSuppressed;
      }
      const added = this.childNodes.filter((n) => n.nodeType === 1);
      if (added.length > 0 || removed.length > 0) {
        recordMutation('childList', this, added, removed);
      }
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (matchesSimpleOrComplex(child, selector)) out.push(child);
            walk(child);
          }
        }
      };
      walk(this);
      return out;
    }

    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSimpleOrComplex(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    addEventListener(type, fn, capture = false) {
      this._listeners.push({ type, fn, capture: Boolean(capture) });
    }

    removeEventListener(type, fn, capture = false) {
      const cap = Boolean(capture);
      this._listeners = this._listeners.filter(
        (l) => !(l.type === type && l.fn === fn && l.capture === cap)
      );
    }

    dispatchEvent(evt) {
      return dispatchDOMEvent(this, evt);
    }

    focus(opts) {
      if (this.disabled) return;
      this._lastFocusOpts = opts;
      const prev = activeElement;
      activeElement = this;
      if (prev !== this) {
        dispatchDOMEvent(this, { type: 'focus', bubbles: false });
      }
    }

    blur() {
      if (activeElement === this) {
        activeElement = bodyEl;
        dispatchDOMEvent(this, { type: 'blur', bubbles: false });
      }
    }

    click() {
      if (this.disabled) return;
      if (this.tagName === 'INPUT' && this.type.toLowerCase() === 'checkbox') {
        this.checked = !this.checked;
      }
      dispatchDOMEvent(this, { type: 'click', bubbles: true });
      if (this.tagName === 'INPUT' && this.type.toLowerCase() === 'checkbox') {
        dispatchDOMEvent(this, { type: 'change', bubbles: true });
      }
    }

    scrollIntoView(opts) {
      this._lastScrollIntoViewOpts = opts;
    }
  }

  // Native-like HTMLSelectElement subclass to also cover HTMLSelectElement.prototype descriptor path
  class FakeHTMLSelectElement extends FakeElement {
    constructor() {
      super('SELECT');
      this._nativeSelectedIndex = 0;
    }
    get selectedIndex() {
      const opts = this.options || [];
      if (opts.length === 0) return -1;
      const explicitIdx = opts.findIndex((o) => o.selected);
      if (explicitIdx >= 0) return explicitIdx;
      return Math.max(0, Math.min(this._nativeSelectedIndex, opts.length - 1));
    }
    set selectedIndex(idx) {
      const n = Number(idx);
      const opts = this.options || [];
      this._nativeSelectedIndex = Number.isNaN(n) ? -1 : n;
      opts.forEach((o, i) => {
        o.selected = i === this._nativeSelectedIndex;
      });
    }
    get value() {
      const opts = this.options || [];
      const idx = this.selectedIndex;
      return idx >= 0 && opts[idx] ? opts[idx].value : '';
    }
    set value(val) {
      const target = val == null ? '' : String(val);
      const opts = this.options || [];
      const idx = opts.findIndex((o) => o.value === target);
      this.selectedIndex = idx;
    }
  }

  function createElByTag(tag) {
    const upper = String(tag || 'div').toUpperCase();
    if (domOpts.useNativeSelectClass && upper === 'SELECT') {
      return new FakeHTMLSelectElement();
    }
    return new FakeElement(tag);
  }

  function parseAttrs(attrString, el) {
    const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = attrRe.exec(attrString)) !== null) {
      const name = m[1].toLowerCase();
      const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
      el.setAttribute(name, decodeEntities(val));
    }
  }

  function parseHTMLInto(html, rootEl) {
    const stack = [rootEl];
    let i = 0;
    const len = html.length;
    while (i < len) {
      const lt = html.indexOf('<', i);
      if (lt === -1) {
        const text = decodeEntities(html.slice(i));
        if (text) stack[stack.length - 1].appendChild(new FakeTextNode(text));
        break;
      }
      if (lt > i) {
        const text = decodeEntities(html.slice(i, lt));
        if (text) stack[stack.length - 1].appendChild(new FakeTextNode(text));
      }
      if (html.startsWith('<!--', lt)) {
        const endComment = html.indexOf('-->', lt + 4);
        i = endComment === -1 ? len : endComment + 3;
        continue;
      }
      if (html.startsWith('<!', lt)) {
        const endDecl = html.indexOf('>', lt + 2);
        i = endDecl === -1 ? len : endDecl + 1;
        continue;
      }
      if (html[lt + 1] === '/') {
        const gt = html.indexOf('>', lt + 2);
        if (gt === -1) break;
        const closeTag = html.slice(lt + 2, gt).trim().toLowerCase();
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].tagName.toLowerCase() === closeTag) {
            stack.length = k;
            break;
          }
        }
        i = gt + 1;
        continue;
      }
      let j = lt + 1;
      let q = null;
      while (j < len) {
        const ch = html[j];
        if (q) {
          if (ch === q) q = null;
        } else if (ch === '"' || ch === "'") {
          q = ch;
        } else if (ch === '>') {
          break;
        }
        j++;
      }
      if (j >= len) break;
      const rawTag = html.slice(lt + 1, j);
      const selfClosing = rawTag.endsWith('/');
      const cleaned = selfClosing ? rawTag.slice(0, -1).trim() : rawTag.trim();
      const spaceIdx = cleaned.search(/\s/);
      const tagName = (spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx)).toLowerCase();
      const attrPart = spaceIdx === -1 ? '' : cleaned.slice(spaceIdx + 1);

      const el = createElByTag(tagName);
      if (attrPart) parseAttrs(attrPart, el);
      stack[stack.length - 1].appendChild(el);

      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        if (tagName === 'script' || tagName === 'style') {
          const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
          const rest = html.slice(j + 1);
          const m = closeRe.exec(rest);
          if (m) {
            el.textContent = rest.slice(0, m.index);
            i = j + 1 + m.index + m[0].length;
            continue;
          }
        }
        stack.push(el);
      }
      i = j + 1;
    }
  }

  function makeEventObj(rawEvt, target) {
    return {
      type: rawEvt.type,
      bubbles: rawEvt.bubbles !== false,
      key: rawEvt.key,
      ctrlKey: Boolean(rawEvt.ctrlKey),
      metaKey: Boolean(rawEvt.metaKey),
      altKey: Boolean(rawEvt.altKey),
      shiftKey: Boolean(rawEvt.shiftKey),
      target,
      currentTarget: null,
      defaultPrevented: false,
      _propagationStopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this._propagationStopped = true;
      },
      stopImmediatePropagation() {
        this._propagationStopped = true;
        this._immediateStopped = true;
      }
    };
  }

  function dispatchDOMEvent(target, rawEvt) {
    const evt = makeEventObj(rawEvt, target);
    const pathNodes = [];
    let cur = target;
    while (cur && cur.nodeType === 1) {
      pathNodes.push(cur);
      cur = cur.parentElement;
    }

    for (const l of docListeners.slice()) {
      if (l.type === evt.type && l.capture) {
        evt.currentTarget = doc;
        l.fn(evt);
        if (evt._immediateStopped) return !evt.defaultPrevented;
      }
    }
    if (evt._propagationStopped) return !evt.defaultPrevented;

    for (let i = pathNodes.length - 1; i >= 1; i--) {
      const node = pathNodes[i];
      for (const l of node._listeners.slice()) {
        if (l.type === evt.type && l.capture) {
          evt.currentTarget = node;
          l.fn(evt);
          if (evt._immediateStopped) return !evt.defaultPrevented;
        }
      }
      if (evt._propagationStopped) return !evt.defaultPrevented;
    }

    if (target && target._listeners) {
      for (const l of target._listeners.slice()) {
        if (l.type === evt.type) {
          evt.currentTarget = target;
          l.fn(evt);
          if (evt._immediateStopped) return !evt.defaultPrevented;
        }
      }
    } else if (target === doc) {
      for (const l of docListeners.slice()) {
        if (l.type === evt.type && !l.capture) {
          evt.currentTarget = doc;
          l.fn(evt);
          if (evt._immediateStopped) return !evt.defaultPrevented;
        }
      }
      return !evt.defaultPrevented;
    }

    if (!evt.bubbles || evt._propagationStopped) return !evt.defaultPrevented;

    for (let i = 1; i < pathNodes.length; i++) {
      const node = pathNodes[i];
      for (const l of node._listeners.slice()) {
        if (l.type === evt.type && !l.capture) {
          evt.currentTarget = node;
          l.fn(evt);
          if (evt._immediateStopped) return !evt.defaultPrevented;
        }
      }
      if (evt._propagationStopped) return !evt.defaultPrevented;
    }

    for (const l of docListeners.slice()) {
      if (l.type === evt.type && !l.capture) {
        evt.currentTarget = doc;
        l.fn(evt);
        if (evt._immediateStopped) return !evt.defaultPrevented;
      }
    }
    return !evt.defaultPrevented;
  }

  const rootDoc = new FakeElement('document');
  suppressMutations = true;
  parseHTMLInto(htmlSource, rootDoc);
  suppressMutations = false;

  htmlEl = rootDoc.querySelector('html') || new FakeElement('html');
  headEl = rootDoc.querySelector('head') || new FakeElement('head');
  bodyEl = rootDoc.querySelector('body') || new FakeElement('body');
  if (!htmlEl.contains(bodyEl)) htmlEl.appendChild(bodyEl);

  doc = {
    nodeType: 9,
    readyState: domOpts.readyState || 'complete',
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    title: 'My Journey',
    hidden: false,
    get activeElement() {
      return activeElement || bodyEl;
    },
    set activeElement(el) {
      activeElement = el;
    },
    createElement(tag) {
      return createElByTag(tag);
    },
    createElementNS(_ns, tag) {
      return createElByTag(tag);
    },
    getElementById(id) {
      const target = String(id);
      const search = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (child.id === target) return child;
            const found = search(child);
            if (found) return found;
          }
        }
        return null;
      };
      return search(htmlEl);
    },
    querySelector(sel) {
      return htmlEl.querySelector(sel);
    },
    querySelectorAll(sel) {
      return htmlEl.querySelectorAll(sel);
    },
    contains(el) {
      return el === htmlEl || htmlEl.contains(el);
    },
    addEventListener(type, fn, capture = false) {
      docListeners.push({ type, fn, capture: Boolean(capture) });
    },
    removeEventListener(type, fn, capture = false) {
      const cap = Boolean(capture);
      for (let i = docListeners.length - 1; i >= 0; i--) {
        const l = docListeners[i];
        if (l.type === type && l.fn === fn && l.capture === cap) {
          docListeners.splice(i, 1);
        }
      }
    },
    dispatchEvent(evt) {
      return dispatchDOMEvent(doc, evt);
    }
  };

  return {
    document: doc,
    FakeElement,
    FakeHTMLSelectElement,
    MutationObserver: FakeMutationObserver,
    observers,
    docListeners,
    flushMutations
  };
}

function createFakeHistory(win) {
  const stack = [{ state: null, url: '' }];
  let cursor = 0;
  const clone = (val) => (val == null ? null : JSON.parse(JSON.stringify(val)));
  return {
    get cursor() { return cursor; },
    get length() { return stack.length; },
    get state() { return stack[cursor] ? stack[cursor].state : null; },
    pushState(state, _title, url) {
      stack.length = cursor + 1;
      stack.push({
        state: clone(state),
        url: url !== undefined ? String(url) : (stack[cursor] ? stack[cursor].url : '')
      });
      cursor = stack.length - 1;
    },
    replaceState(state, _title, url) {
      const prevUrl = stack[cursor] ? stack[cursor].url : '';
      stack[cursor] = {
        state: clone(state),
        url: url !== undefined ? String(url) : prevUrl
      };
    },
    back() {
      if (cursor <= 0) return;
      cursor--;
      win.dispatchEvent({ type: 'popstate', state: clone(stack[cursor].state) });
    }
  };
}

function createFakeStorage(seed = {}) {
  const collections = {
    mj_braindump: [],
    mj_goals: [],
    mj_tasks: [],
    mj_events: [],
    mj_journal: [],
    mj_habits: [],
    mj_folders: [],
    ...seed
  };
  let idSeq = 1;
  return {
    generateId() { return 'id_' + idSeq++; },
    getData(col) { return collections[col] ? collections[col].map((i) => JSON.parse(JSON.stringify(i))) : []; },
    setData(col, items) { collections[col] = JSON.parse(JSON.stringify(items || [])); },
    getItem(col, id) {
      const found = (collections[col] || []).find((i) => i.id === id);
      return found ? JSON.parse(JSON.stringify(found)) : null;
    },
    addItem(col, item) {
      const created = {
        ...JSON.parse(JSON.stringify(item)),
        id: item.id || ('id_' + idSeq++),
        createdAt: item.createdAt || '2026-11-28T10:00:00.000Z'
      };
      if (!collections[col]) collections[col] = [];
      collections[col].push(created);
      return JSON.parse(JSON.stringify(created));
    },
    updateItem(col, id, updates) {
      const list = collections[col] || [];
      const idx = list.findIndex((i) => i.id === id);
      if (idx === -1) return null;
      list[idx] = { ...list[idx], ...JSON.parse(JSON.stringify(updates)) };
      return JSON.parse(JSON.stringify(list[idx]));
    },
    deleteItem(col, id) {
      collections[col] = (collections[col] || []).filter((i) => i.id !== id);
    },
    getAllItems() {
      return {
        braindump: this.getData('mj_braindump'),
        habits: this.getData('mj_habits'),
        goals: this.getData('mj_goals'),
        tasks: this.getData('mj_tasks'),
        journal: this.getData('mj_journal'),
        events: this.getData('mj_events')
      };
    }
  };
}

function createThemedSelectHarness(options = {}) {
  const html = options.html !== undefined ? options.html : INDEX_HTML;
  const dom = createFakeDOM(html, {
    useNativeSelectClass: Boolean(options.useNativeSelectClass),
    readyState: options.readyState || 'complete'
  });
  const doc = dom.document;
  const winListeners = {};
  const timers = [];
  let timerSeq = 1;

  const localStore = new Map();
  const localStorageMock = {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => { localStore.set(String(k), String(v)); },
    removeItem: (k) => { localStore.delete(k); },
    clear: () => { localStore.clear(); }
  };

  const win = {
    innerWidth: options.innerWidth !== undefined ? options.innerWidth : 1280,
    innerHeight: options.innerHeight !== undefined ? options.innerHeight : 800,
    scrollX: 0,
    scrollY: 0,
    localStorage: localStorageMock,
    navigator: { language: options.locale || 'en' },
    location: { reload() {} },
    scrollTo(x, y) {
      win.scrollX = x;
      win.scrollY = y;
    },
    escapeHTML(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    },
    sanitizeHTML(s) { return String(s || ''); },
    lucide: { createIcons() {} },
    matchMedia(query) {
      return {
        matches: query.includes('768px') ? win.innerWidth <= 768 : false,
        addEventListener() {},
        addListener() {}
      };
    },
    getComputedStyle(el) {
      if (!el) return { display: 'none', visibility: 'hidden', zIndex: '0' };
      const inlineDisplay = el.style && el.style.display;
      let display = inlineDisplay || 'block';
      if (!inlineDisplay && el.classList && el.classList.contains('modal-overlay')) {
        display = el.classList.contains('active') ? 'flex' : 'none';
      }
      return { display, visibility: 'visible', zIndex: (el.style && el.style.zIndex) || '0' };
    },
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(evt) {
      (winListeners[evt.type] || []).slice().forEach((fn) => fn(evt));
    }
  };

  const fakeHistory = createFakeHistory(win);
  win.history = fakeHistory;
  win.MJStorage = createFakeStorage(options.storageSeed || {});

  if (options.withQuill !== false) {
    win.Quill = function FakeQuill(selector) {
      const el = typeof selector === 'string' ? doc.querySelector(selector) : selector;
      this.root = el || doc.createElement('div');
      this._handlers = {};
      this.on = (evt, fn) => {
        if (!this._handlers[evt]) this._handlers[evt] = [];
        this._handlers[evt].push(fn);
      };
      this.setText = (txt) => { this.root.textContent = txt || ''; };
      this.getText = () => this.root.textContent || '';
      this.update = () => {};
      this.clipboard = { convert: (h) => h };
      this.setContents = (d) => { this.root.innerHTML = typeof d === 'string' ? d : ''; };
      this.history = { clear() {} };
      this.focus = () => { if (this.root && this.root.focus) this.root.focus(); };
    };
  }

  const fakeSetTimeout = (fn, delay = 0) => {
    const id = timerSeq++;
    timers.push({ id, fn, delay, cleared: false });
    return id;
  };
  const fakeClearTimeout = (id) => {
    const t = timers.find((item) => item.id === id);
    if (t) t.cleared = true;
  };

  const consoleLogs = [];
  const recConsole = (level) => (...args) => {
    consoleLogs.push({ level, args });
  };

  win.window = win;
  win.document = doc;
  win.localStorage = localStorageMock;

  function FakeEvent(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
  }
  function FakeCustomEvent(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.detail = init.detail;
  }

  const sandbox = {
    window: win,
    document: doc,
    localStorage: localStorageMock,
    navigator: win.navigator,
    Quill: win.Quill,
    MutationObserver: options.disableMutationObserver ? undefined : dom.MutationObserver,
    HTMLSelectElement: options.useNativeSelectClass ? dom.FakeHTMLSelectElement : undefined,
    Event: FakeEvent,
    CustomEvent: FakeCustomEvent,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: () => timerSeq++,
    clearInterval: () => {},
    console: {
      log: recConsole('log'),
      warn: recConsole('warn'),
      error: recConsole('error'),
      info: recConsole('info'),
      debug: recConsole('debug')
    },
    JSON,
    Math,
    Date,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    Map,
    Set,
    parseInt,
    parseFloat,
    isNaN,
    globalThis: win,
    module: { exports: {} }
  };

  vm.createContext(sandbox);

  const loadModule = (relPath) => {
    const code = readRel(relPath);
    vm.runInContext(code, sandbox, { filename: path.join(ROOT, relPath) });
  };

  const modules = options.modules || [
    'js/i18n.js',
    'js/folders.js',
    'js/search.js',
    'js/ai-notes.js',
    'js/reminders.js',
    'js/settings.js',
    'js/settings/appearance.js',
    'js/settings/ai.js',
    'js/settings/notifications.js',
    'js/settings/security.js',
    'js/ai-provider.js',
    'js/ai-assistant.js',
    'js/braindump.js',
    'js/goals.js',
    'js/tasks.js',
    'js/calendar.js',
    'js/progress.js',
    'js/journal.js',
    'js/themed-select.js',
    'js/quick-parse.js',
    'js/quick-capture.js',
    'js/app.js',
    'js/mobile-nav.js'
  ];

  modules.forEach(loadModule);

  if (options.initApp !== false && win.App && typeof win.App.init === 'function') {
    if (win.Settings && typeof win.Settings.init === 'function') win.Settings.init();
    if (win.AIAssistant && typeof win.AIAssistant.init === 'function') win.AIAssistant.init();
    win.App.init();
  }

  function flushTimers(maxDelay) {
    let guard = 0;
    while (guard++ < 50) {
      const ready = timers.filter((t) => !t.cleared && (maxDelay === undefined || t.delay <= maxDelay));
      if (ready.length === 0) break;
      ready.forEach((t) => {
        const idx = timers.indexOf(t);
        if (idx !== -1) timers.splice(idx, 1);
        if (!t.cleared && typeof t.fn === 'function') t.fn();
      });
    }
  }

  function dispatchKey(key, extra = {}, targetEl = null) {
    const target = targetEl || doc.activeElement || doc.body;
    return target.dispatchEvent({ type: 'keydown', key, bubbles: true, ...extra });
  }

  function cleanup() {
    timers.length = 0;
    dom.observers.forEach((o) => o.instance.disconnect());
    if (win.QuickCapture && typeof win.QuickCapture._resetForTesting === 'function') {
      win.QuickCapture._resetForTesting();
    }
    if (win.ThemedSelect && typeof win.ThemedSelect._resetForTesting === 'function') {
      win.ThemedSelect._resetForTesting();
    }
    if (win.Tasks && typeof win.Tasks._resetGroupStateForTesting === 'function') {
      win.Tasks._resetGroupStateForTesting();
    }
    if (win.Reminders && typeof win.Reminders._resetForTest === 'function') {
      win.Reminders._resetForTest();
    }
    if (win.MobileNav && typeof win.MobileNav._resetForTesting === 'function') {
      win.MobileNav._resetForTesting();
    }
  }

  return {
    window: win,
    document: doc,
    history: fakeHistory,
    storage: win.MJStorage,
    dom,
    timers,
    winListeners,
    consoleLogs,
    loadModule,
    flushTimers,
    flushMutations: dom.flushMutations,
    dispatchKey,
    cleanup
  };
}

// ============================================================================
// 1. Static, Precaching, i18n, CSS, Privacy & Zero-Emoji Invariants
// ============================================================================

test('ThemedSelect static invariants: sw.js v89 precache order, index.html script order & fixed labels, 4-catalog i18n, CSS & zero-console/emoji', () => {
  // sw.js CACHE_NAME and ASSETS order
  const sw = readRel('sw.js');
  const cacheMatch = sw.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(cacheMatch, 'sw.js must define CACHE_NAME');
  assert.equal(cacheMatch[1], 'my-journey-v613');

  const swI18nIdx = sw.indexOf("'./js/i18n.js'");
  const swThemedIdx = sw.indexOf("'./js/themed-select.js'");
  const swAppIdx = sw.indexOf("'./js/app.js'");
  assert.ok(swI18nIdx > -1 && swThemedIdx > -1 && swAppIdx > -1);
  assert.ok(swI18nIdx < swThemedIdx && swThemedIdx < swAppIdx, 'sw.js ASSETS must list ./js/themed-select.js after i18n.js and before app.js');

  // sw.js ASSETS must include quick-parse.js and quick-capture.js
  assert.ok(sw.includes("'./js/quick-parse.js'") || sw.includes('"./js/quick-parse.js"'), 'sw.js ASSETS must include ./js/quick-parse.js');
  assert.ok(sw.includes("'./js/quick-capture.js'") || sw.includes('"./js/quick-capture.js"'), 'sw.js ASSETS must include ./js/quick-capture.js');

  // index.html script order
  const htmlI18nIdx = INDEX_HTML.indexOf('<script src="js/i18n.js"></script>');
  const htmlThemedIdx = INDEX_HTML.indexOf('<script src="js/themed-select.js"></script>');
  const htmlAppIdx = INDEX_HTML.indexOf('<script src="js/app.js"></script>');
  const htmlBootIdx = INDEX_HTML.indexOf('<script src="js/boot.js"></script>');
  assert.ok(htmlI18nIdx > -1 && htmlThemedIdx > -1 && htmlAppIdx > -1 && htmlBootIdx > -1);
  assert.ok(htmlI18nIdx < htmlThemedIdx && htmlThemedIdx < htmlAppIdx && htmlAppIdx < htmlBootIdx);

  // 4 previously unclosed label/option pairs are properly closed so translateDOM does not wipe selects
  assert.match(INDEX_HTML, /<label[^>]*for="ai-wording-mode"[^>]*>[^<]*<\/label>/);
  assert.match(INDEX_HTML, /<label[^>]*for="notif-start-of-week"[^>]*>[^<]*<\/label>/);
  assert.match(INDEX_HTML, /<label[^>]*for="notif-sound-select"[^>]*>[^<]*<\/label>/);
  assert.match(INDEX_HTML, /<label[^>]*for="security-autolock-select"[^>]*>[^<]*<\/label>/);

  // 4-catalog i18n parity + genuine Arabic + zero emojis
  const enJson = JSON.parse(readRel('locales/en.json'));
  const arJson = JSON.parse(readRel('locales/ar.json'));
  const i18nSandbox = { window: {}, document: undefined, localStorage: undefined, navigator: undefined };
  i18nSandbox.window = i18nSandbox;
  vm.createContext(i18nSandbox);
  vm.runInContext(readRel('js/i18n.js'), i18nSandbox);
  const I18n = i18nSandbox.I18n;

  assert.deepEqual(Object.keys(enJson).sort(), Object.keys(arJson).sort());

  const requiredKeys = ['themed_select.choose', 'themed_select.close', 'themed_select.no_options'];
  for (const key of requiredKeys) {
    assert.ok(enJson[key] && enJson[key].trim().length > 0, `locales/en.json missing ${key}`);
    assert.ok(arJson[key] && arJson[key].trim().length > 0, `locales/ar.json missing ${key}`);
    assert.equal(I18n.locales.en[key], enJson[key], `js/i18n.js EN mismatch for ${key}`);
    assert.equal(I18n.locales.ar[key], arJson[key], `js/i18n.js AR mismatch for ${key}`);
    assert.ok(/[\u0600-\u06FF]/.test(arJson[key]), `AR value for ${key} must contain Arabic script`);
    assert.equal(EMOJI_REGEX.test(enJson[key]), false);
    assert.equal(EMOJI_REGEX.test(arJson[key]), false);
  }

  // CSS invariants: 3 prefers-reduced-motion blocks across css/, single balanced @media (max-width: 768px) and zero 26px in css/mobile.css
  const cssFiles = fs.readdirSync(path.join(ROOT, 'css')).filter((f) => f.endsWith('.css'));
  let reducedMotionCount = 0;
  for (const f of cssFiles) {
    const src = readRel(path.join('css', f));
    const m = src.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g);
    if (m) reducedMotionCount += m.length;
    assert.equal(EMOJI_REGEX.test(src), false, `css/${f} must contain zero emojis`);
  }
  assert.equal(reducedMotionCount, 3, 'css/ must keep exactly 3 prefers-reduced-motion blocks');

  const mobileCss = readRel('css/mobile.css');
  const componentsCss = readRel('css/components.css');
  assert.equal(mobileCss.includes('26px'), false, 'css/mobile.css must contain zero 26px occurrences');
  assert.equal((mobileCss.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g) || []).length, 0);

  const mobileStripped = mobileCss.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(mobileStripped, /^@media\s*\(\s*max-width:\s*768px\s*\)\s*\{/);
  let depth = 0;
  let closedAt = -1;
  for (let i = 0; i < mobileStripped.length; i++) {
    if (mobileStripped[i] === '{') depth++;
    else if (mobileStripped[i] === '}') {
      depth--;
      if (depth === 0) {
        closedAt = i;
        break;
      }
      assert.ok(depth > 0);
    }
  }
  assert.equal(depth, 0);
  assert.equal(mobileStripped.slice(closedAt + 1).trim(), '', 'css/mobile.css must have a single top-level @media (max-width: 768px) wrapper');

  assert.match(componentsCss, /\.themed-select-option\s*\{[^}]*min-height:\s*44px/m);
  assert.match(componentsCss, /\.themed-select-trigger\s*\{[^}]*min-height:\s*44px/m);
  assert.match(componentsCss, /\[data-contrast="high"\]\s*\.themed-select-trigger/m);
  assert.match(componentsCss, /\[data-reduced-motion="true"\]\s*\.themed-select-popover/m);
  assert.match(mobileCss, /\.themed-select-trigger,\s*\.themed-select--compact\s+\.themed-select-trigger\s*\{[^}]*min-height:\s*44px\s*!important/m);
  assert.match(mobileCss, /\.themed-select-popover\.is-sheet\s*\{/m);

  // Zero emojis and zero console.* in js/themed-select.js and js/tasks.js
  for (const jsRel of ['js/themed-select.js', 'js/tasks.js']) {
    const src = readRel(jsRel);
    assert.equal(EMOJI_REGEX.test(src), false, `${jsRel} must contain zero emojis`);
    assert.equal(/\bconsole\s*\./.test(src), false, `${jsRel} must contain zero console.* calls`);
  }
});

// ============================================================================
// 2. Progressive Enhancement & Full Inventory (Static + Dynamic)
// ============================================================================

test('ThemedSelect wraps all 11 static settings/feedback selects, wires labels/ARIA, forwards focus, and stays idempotent', () => {
  const h = createThemedSelectHarness();
  try {
    const doc = h.document;
    const { ThemedSelect } = h.window;

    const staticIds = [
      'ui-font-family',
      'ui-font-size',
      'setting-language',
      'notes-default-sort',
      'ai-wording-mode',
      'ai-mode-select',
      'ai-provider-select',
      'notif-start-of-week',
      'notif-sound-select',
      'security-autolock-select',
      'feedback-type'
    ];

    for (const id of staticIds) {
      const sel = doc.getElementById(id);
      assert.ok(sel, `#${id} must exist in DOM`);
      const wrapper = sel.parentElement;
      assert.ok(wrapper && wrapper.classList.contains('themed-select'), `#${id} must be wrapped in .themed-select`);
      assert.equal(sel.classList.contains('themed-select-native'), true, `#${id} must have .themed-select-native`);
      assert.equal(sel.tabIndex, -1, `#${id} native select must have tabIndex -1`);
      assert.equal(sel.getAttribute('aria-hidden'), 'true', `#${id} native select must be aria-hidden="true"`);
      assert.ok(sel.querySelectorAll('option').length >= 2, `#${id} must preserve all <option>s inside DOM`);

      const trigger = wrapper.querySelector('.themed-select-trigger');
      assert.ok(trigger, `#${id} must have .themed-select-trigger button`);
      assert.equal(trigger.tagName, 'BUTTON');
      assert.equal(trigger.getAttribute('type'), 'button');
      assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.match(trigger.getAttribute('aria-controls') || '', /^ts-listbox-\d+$/);

      const labelEl = doc.querySelector(`label[for="${id}"]`);
      assert.ok(labelEl, `#${id} has associated <label for>`);
      assert.ok(labelEl.id, `<label for="${id}"> must have an id assigned`);
      assert.equal(trigger.getAttribute('aria-labelledby'), labelEl.id, `#${id} trigger must wire aria-labelledby to label`);

      // Focus forwarding when native <select> receives focus (e.g. clicking <label for>)
      sel.dispatchEvent({ type: 'focus', bubbles: false });
      assert.equal(doc.activeElement, trigger, `focusing native #${id} must forward focus to themed trigger`);
    }

    // Inline flex preserved on #notif-sound-select
    assert.equal(doc.getElementById('notif-sound-select').parentElement.style.flex, '1');

    // Repeat enhanceAll() is idempotent and does not double-wrap
    const countBefore = doc.querySelectorAll('.themed-select').length;
    const added = ThemedSelect.enhanceAll(doc);
    assert.equal(added.length, 0, 'Repeat enhanceAll must return empty list');
    assert.equal(doc.querySelectorAll('.themed-select').length, countBefore, 'Repeat enhanceAll must not double-wrap');
  } finally {
    h.cleanup();
  }
});

test('ThemedSelect enhances all 7 dynamic inventory selects (#task-priority, #sort-select, #goal-status, #ev-type, and .ai-*-select) via MutationObserver and render()', async () => {
  const h = createThemedSelectHarness({
    storageSeed: {
      mj_tasks: [{ id: 't1', title: 'Alpha task', priority: 'medium', status: 'todo', createdAt: '2026-11-28T09:00:00Z' }],
      mj_goals: [{ id: 'g1', title: 'Alpha goal', status: 'active', milestones: [] }]
    }
  });
  try {
    const doc = h.document;
    const { App, Tasks, Goals, Calendar, QuickCapture } = h.window;

    // 1. Tasks list (#sort-select), QuickCapture priority selects, and Tasks edit form (#task-priority)
    App.navigate('tasks');
    const sortSel = doc.getElementById('sort-select');
    assert.ok(sortSel && sortSel.parentElement.classList.contains('themed-select'));
    assert.equal(sortSel.parentElement.classList.contains('themed-select--inline'), true, '#sort-select has width:auto -> --inline');
    assert.equal(sortSel.parentElement.querySelector('.themed-select-trigger').getAttribute('aria-label'), 'Sort tasks by');

    const qcInlinePriority = doc.getElementById('qc-inline-task-priority');
    assert.ok(qcInlinePriority && qcInlinePriority.parentElement.classList.contains('themed-select'), 'QuickCapture inline priority <select> must be enhanced');
    assert.ok(qcInlinePriority.parentElement.querySelector('.themed-select-trigger').classList.contains('qc-chip-priority'));

    QuickCapture.open({ kind: 'task', source: 'tasks' });
    const qcSheetPriority = doc.getElementById('qc-sheet-priority');
    assert.ok(qcSheetPriority && qcSheetPriority.parentElement.classList.contains('themed-select'), 'QuickCapture sheet priority <select> must be enhanced');
    QuickCapture.close();

    doc.querySelector('#section-tasks .task-item[data-id="t1"] .edit-btn').click();
    const taskPriority = doc.getElementById('task-priority');
    assert.ok(taskPriority && taskPriority.parentElement.classList.contains('themed-select'));
    assert.equal(taskPriority.parentElement.querySelector('.themed-select-trigger').getAttribute('aria-label'), 'Task priority');

    // Re-render Tasks and verify #sort-select and #qc-inline-task-priority re-enhance cleanly
    Tasks.render();
    assert.ok(doc.getElementById('sort-select').parentElement.classList.contains('themed-select'));
    assert.ok(doc.getElementById('qc-inline-task-priority').parentElement.classList.contains('themed-select'));

    // 2. Goals edit form (#goal-status) via MutationObserver after innerHTML render
    App.navigate('goals');
    doc.querySelector('#section-goals .goal-card[data-id="g1"] .edit-btn').click();
    await h.flushMutations();
    const goalStatus = doc.getElementById('goal-status');
    assert.ok(goalStatus && goalStatus.parentElement.classList.contains('themed-select'), '#goal-status enhanced via MutationObserver');
    assert.equal(goalStatus.parentElement.querySelector('.themed-select-trigger').getAttribute('aria-label'), 'Goal status');

    // 3. Calendar (#ev-type)
    App.navigate('calendar');
    await h.flushMutations();
    const evType = doc.getElementById('ev-type');
    assert.ok(evType && evType.parentElement.classList.contains('themed-select'), '#ev-type enhanced via MutationObserver');
    Calendar.render();
    await h.flushMutations();
    assert.ok(doc.getElementById('ev-type').parentElement.classList.contains('themed-select'));

    // 4. AI Extract & Organize review selects (.ai-task-priority-select, .ai-org-priority-select, .ai-org-category-select)
    const aiWrap = doc.createElement('div');
    aiWrap.id = 'test-ai-selects-host';
    doc.body.appendChild(aiWrap);
    aiWrap.innerHTML = `
      <select class="ai-task-priority-select input" data-index="0">
        <option value="high">High Priority</option>
        <option value="medium" selected>Medium Priority</option>
        <option value="low">Low Priority</option>
      </select>
      <select class="ai-org-priority-select input" data-index="0">
        <option value="high">High</option>
        <option value="medium" selected>Medium</option>
        <option value="low">Low</option>
      </select>
      <select class="ai-org-category-select input" data-index="1">
        <option value="Personal" selected>Personal</option>
        <option value="Career">Career</option>
        <option value="Health">Health</option>
      </select>
    `;
    await h.flushMutations();

    for (const cls of ['ai-task-priority-select', 'ai-org-priority-select', 'ai-org-category-select']) {
      const sel = aiWrap.querySelector('.' + cls);
      assert.ok(sel && sel.parentElement.classList.contains('themed-select'), `.${cls} must auto-enhance via MutationObserver`);
      assert.equal(sel.parentElement.classList.contains('themed-select--compact'), true, `.${cls} must get .themed-select--compact`);
      const trig = sel.parentElement.querySelector('.themed-select-trigger');
      assert.equal(trig.getAttribute('aria-label'), 'Choose an option', `.${cls} falls back to translated Choose an option`);
    }
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 3. Untouched Controls Verification
// ============================================================================

test('Untouched controls: date/time inputs, custom-folder-dropdown, Quill .ql-* pickers, [data-no-themed-select], and custom card/swatch controls are NOT wrapped', async () => {
  const h = createThemedSelectHarness({
    storageSeed: {
      mj_tasks: [{ id: 't1', title: 'Untouched task', priority: 'medium', status: 'todo', createdAt: '2026-11-28T09:00:00Z' }],
      mj_goals: [{ id: 'g1', title: 'Untouched goal', status: 'active', milestones: [] }]
    }
  });
  try {
    const doc = h.document;
    const { App, ThemedSelect } = h.window;

    // 1. Settings custom controls & #notif-daily-time
    assert.equal(doc.getElementById('notif-daily-time').closest('.themed-select'), null);
    assert.equal(doc.querySelector('.theme-choice-card').closest('.themed-select'), null);
    assert.equal(doc.getElementById('accent-swatches').closest('.themed-select'), null);
    assert.equal(doc.querySelector('.density-segmented-control').closest('.themed-select'), null);
    assert.equal(doc.querySelector('.view-choice-grid').closest('.themed-select'), null);

    // 2. Folder dropdowns (#view-folder-dropdown-container and Keep composer #quick-folder-dropdown-container)
    assert.equal(doc.getElementById('view-folder-dropdown-container').closest('.themed-select'), null);
    assert.equal(doc.getElementById('view-folder-dropdown-container').querySelector('.themed-select'), null);

    App.navigate('braindump');
    await h.flushMutations();
    const keepTrigger = doc.getElementById('keep-bar-trigger');
    if (keepTrigger) keepTrigger.click();
    await h.flushMutations();
    const quickFolder = doc.getElementById('quick-folder-dropdown-container');
    assert.ok(quickFolder, '#quick-folder-dropdown-container must render in expanded Keep composer');
    assert.equal(quickFolder.closest('.themed-select'), null);
    assert.equal(quickFolder.querySelector('.themed-select'), null);

    // 3. Task, Goal, Calendar, Journal, QuickCapture date inputs
    App.navigate('tasks');
    const qcTaskDate = doc.querySelector('#section-tasks .qc-date-input');
    assert.ok(qcTaskDate && qcTaskDate.closest('.themed-select') === null);
    doc.querySelector('#section-tasks .task-item[data-id="t1"] .edit-btn').click();
    assert.equal(doc.getElementById('task-due').closest('.themed-select'), null);

    App.navigate('goals');
    // The quick-capture goal form no longer renders its own date input (the due chip owns the date).
    assert.equal(doc.getElementById('qc-inline-goal-goal-deadline'), null);
    doc.querySelector('#section-goals .goal-card[data-id="g1"] .edit-btn').click();
    assert.equal(doc.getElementById('goal-deadline').closest('.themed-select'), null);

    App.navigate('calendar');
    assert.equal(doc.getElementById('ev-date').closest('.themed-select'), null);

    App.navigate('journal');
    doc.getElementById('new-entry-btn').click();
    assert.equal(doc.getElementById('journal-date').closest('.themed-select'), null);

    // 4. Quill toolbar selects (.ql-toolbar, .ql-snow, .ql-container, .ql-*) and [data-no-themed-select] + .ai-task-due-input
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    host.innerHTML = `
      <div class="ql-toolbar ql-snow">
        <select class="ql-header">
          <option value="1">H1</option>
          <option selected></option>
        </select>
        <select class="ql-color"></select>
      </div>
      <div class="ql-container"><select class="plain-inside-ql"><option value="a">A</option></select></div>
      <select class="ql-align"><option value="center">Center</option></select>
      <div data-no-themed-select><select id="optout-select"><option value="1">One</option></select></div>
      <input type="date" class="ai-task-due-input" value="2026-12-01">
    `;
    await h.flushMutations();
    ThemedSelect.enhance(host);

    assert.equal(host.querySelector('.ql-header').closest('.themed-select'), null);
    assert.equal(host.querySelector('.ql-color').closest('.themed-select'), null);
    assert.equal(host.querySelector('.plain-inside-ql').closest('.themed-select'), null);
    assert.equal(host.querySelector('.ql-align').closest('.themed-select'), null);
    assert.equal(host.querySelector('#optout-select').closest('.themed-select'), null);
    assert.equal(host.querySelector('.ai-task-due-input').closest('.themed-select'), null);
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 4. Two-Way Binding, Disabled / Optgroup, Native & Mock Paths, App Listeners
// ============================================================================

test('Two-way binding: clicking option updates native select + dispatches input/change; programmatic .value/.selectedIndex updates button; disabled/optgroup/empty respected', () => {
  for (const useNative of [false, true]) {
    const h = createThemedSelectHarness({
      useNativeSelectClass: useNative,
      initApp: false,
      modules: ['js/i18n.js', 'js/themed-select.js'],
      html: `
        <!DOCTYPE html>
        <html>
          <body>
            <label for="fruit-sel">Favorite Fruit</label>
            <select id="fruit-sel" aria-labelledby="custom-lbl">
              <optgroup label="Citrus">
                <option value="lemon">Lemon</option>
                <option value="lime" disabled>Lime (Out)</option>
              </optgroup>
              <optgroup label="Blocked Group" disabled>
                <option value="blocked">Blocked Option</option>
              </optgroup>
              <option value="berry" selected>Berry</option>
            </select>
            <span id="custom-lbl">Fruit Picker</span>
            <select id="disabled-sel" disabled aria-label="Disabled picker">
              <option value="a">Alpha</option>
              <option value="b">Beta</option>
            </select>
            <select id="empty-sel" aria-label="Empty picker"></select>
          </body>
        </html>
      `
    });
    try {
      const doc = h.document;
      const { ThemedSelect } = h.window;
      const sel = doc.getElementById('fruit-sel');
      const wrapper = sel.parentElement;
      const trigger = wrapper.querySelector('.themed-select-trigger');
      const valSpan = trigger.querySelector('.themed-select-value');

      assert.equal(trigger.getAttribute('aria-labelledby'), 'custom-lbl', 'explicit select aria-labelledby takes precedence');
      assert.equal(valSpan.textContent, 'Berry');
      assert.equal(sel.value, 'berry');
      assert.equal(sel.selectedIndex, 3);

      const events = [];
      sel.addEventListener('input', (e) => events.push({ type: e.type, bubbles: e.bubbles, val: sel.value }));
      sel.addEventListener('change', (e) => events.push({ type: e.type, bubbles: e.bubbles, val: sel.value }));

      // Open and verify optgroup + disabled options + aria-selected
      trigger.click();
      assert.equal(ThemedSelect.isOpen(sel), true);
      assert.equal(trigger.getAttribute('aria-expanded'), 'true');
      const listbox = doc.querySelector('.themed-select-listbox');
      assert.ok(listbox);
      assert.equal(listbox.getAttribute('role'), 'listbox');

      const groupLabels = listbox.querySelectorAll('.themed-select-group-label');
      assert.deepEqual(groupLabels.map((g) => g.textContent), ['Citrus', 'Blocked Group']);
      groupLabels.forEach((g) => assert.equal(g.getAttribute('role'), 'presentation'));

      const optBtns = listbox.querySelectorAll('.themed-select-option');
      assert.equal(optBtns.length, 4);
      assert.equal(optBtns[0].getAttribute('aria-selected'), 'false');
      assert.equal(optBtns[1].disabled, true, 'disabled <option> button must be disabled');
      assert.equal(optBtns[1].getAttribute('aria-disabled'), 'true');
      assert.equal(optBtns[2].disabled, true, 'option inside <optgroup disabled> must be disabled');
      assert.equal(optBtns[2].getAttribute('aria-disabled'), 'true');
      assert.equal(optBtns[3].getAttribute('aria-selected'), 'true');

      // Clicking disabled option does nothing and leaves popup open
      optBtns[1].click();
      assert.equal(sel.value, 'berry');
      assert.equal(events.length, 0);
      assert.equal(ThemedSelect.isOpen(sel), true);

      // Clicking enabled option 'lemon' updates native select, fires input + change, closes popup, restores focus
      optBtns[0].click();
      assert.equal(sel.value, 'lemon');
      assert.equal(sel.selectedIndex, 0);
      assert.equal(valSpan.textContent, 'Lemon');
      assert.equal(ThemedSelect.isOpen(), false);
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(doc.activeElement, trigger);
      assert.deepEqual(events, [
        { type: 'input', bubbles: true, val: 'lemon' },
        { type: 'change', bubbles: true, val: 'lemon' }
      ]);

      // Clicking already-selected option closes WITHOUT dispatching redundant change
      events.length = 0;
      trigger.click();
      doc.querySelector('.themed-select-option[data-value="lemon"]').click();
      assert.equal(events.length, 0);
      assert.equal(ThemedSelect.isOpen(), false);

      // Programmatic select.value and select.selectedIndex assignment without infinite recursion
      sel.value = 'berry';
      assert.equal(valSpan.textContent, 'Berry');
      assert.equal(sel.selectedIndex, 3);
      sel.selectedIndex = 0;
      assert.equal(valSpan.textContent, 'Lemon');
      assert.equal(sel.value, 'lemon');

      // Direct option text change + ThemedSelect.sync()
      sel.querySelector('option[value="lemon"]').textContent = 'Meyer Lemon';
      ThemedSelect.sync(sel);
      assert.equal(valSpan.textContent, 'Meyer Lemon');

      // Disabled select cannot open; dynamically enabling allows opening
      const disabledSel = doc.getElementById('disabled-sel');
      const disabledWrapper = disabledSel.parentElement;
      const disabledTrig = disabledWrapper.querySelector('.themed-select-trigger');
      assert.equal(disabledTrig.disabled, true);
      assert.equal(disabledWrapper.classList.contains('themed-select--disabled'), true);
      assert.equal(ThemedSelect.open(disabledSel), false);
      assert.equal(ThemedSelect.isOpen(), false);

      disabledSel.disabled = false;
      assert.equal(disabledTrig.disabled, false);
      assert.equal(disabledWrapper.classList.contains('themed-select--disabled'), false);
      assert.equal(ThemedSelect.open(disabledSel), true);
      assert.equal(ThemedSelect.isOpen(disabledSel), true);
      ThemedSelect.close();

      // Empty select shows no_options text on trigger and inside listbox
      const emptySel = doc.getElementById('empty-sel');
      const emptyTrig = emptySel.parentElement.querySelector('.themed-select-trigger');
      assert.equal(emptyTrig.querySelector('.themed-select-value').textContent, 'No options available');
      emptyTrig.click();
      assert.equal(doc.querySelector('.themed-select-empty').textContent, 'No options available');
      ThemedSelect.close();
    } finally {
      h.cleanup();
    }
  }
});

test('Real settings & AI listeners continue working through ThemedSelect interaction (BYOK toggle, sound test, language switch, tasks sort, AI extract/organize)', async () => {
  const h = createThemedSelectHarness({
    storageSeed: {
      mj_tasks: [
        { id: 't1', title: 'Low task', priority: 'low', dueDate: '2026-12-01', status: 'todo', createdAt: '2026-11-28T09:00:00Z' },
        { id: 't2', title: 'High task', priority: 'high', dueDate: '2026-12-10', status: 'todo', createdAt: '2026-11-28T10:00:00Z' }
      ]
    }
  });
  try {
    const doc = h.document;
    const { App, ThemedSelect, I18n, AIAssistant, AIProvider } = h.window;

    // 1. #ai-mode-select -> 'byok' toggles #byok-settings-panel visible
    const aiMode = doc.getElementById('ai-mode-select');
    const byokPanel = doc.getElementById('byok-settings-panel');
    assert.equal(byokPanel.style.display, 'none');
    ThemedSelect.open(aiMode);
    doc.querySelector('.themed-select-option[data-value="byok"]').click();
    assert.equal(aiMode.value, 'byok');
    assert.equal(byokPanel.style.display, 'block', '#ai-mode-select change listener must reveal #byok-settings-panel');

    // 2. #notif-sound-select -> 'gentle' updates value and #btn-test-sound plays gentle oscillator
    const playedOscTypes = [];
    h.window.AudioContext = function FakeAudioContext() {
      this.currentTime = 0;
      this.destination = {};
      this.createOscillator = () => ({
        type: '',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start() { playedOscTypes.push(this.type); },
        stop() {}
      });
      this.createGain = () => ({
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}
      });
    };
    const soundSel = doc.getElementById('notif-sound-select');
    ThemedSelect.open(soundSel);
    doc.querySelector('.themed-select-option[data-value="gentle"]').click();
    assert.equal(soundSel.value, 'gentle');
    doc.getElementById('btn-test-sound').click();
    assert.deepEqual(playedOscTypes, ['sine'], 'Test sound must read #notif-sound-select.value ("gentle" -> sine)');

    // 3. #setting-language -> 'ar' updates locale and refreshes visible button text, then restore 'en'
    const langSel = doc.getElementById('setting-language');
    ThemedSelect.open(langSel);
    doc.querySelector('.themed-select-option[data-value="ar"]').click();
    assert.equal(langSel.value, 'ar');
    assert.equal(I18n.getLocale(), 'ar');
    assert.equal(doc.getElementById('ui-font-family').parentElement.querySelector('.themed-select-value').textContent, I18n.locales.ar['settings.font_modern']);

    ThemedSelect.open(langSel);
    doc.querySelector('.themed-select-option[data-value="en"]').click();
    assert.equal(I18n.getLocale(), 'en');

    // 4. #sort-select -> 'priority' sorts tasks high-before-low
    App.navigate('tasks');
    const sortSel = doc.getElementById('sort-select');
    ThemedSelect.open(sortSel);
    doc.querySelector('.themed-select-option[data-value="priority"]').click();
    const titles = doc.querySelectorAll('#section-tasks .task-item .task-main-row span').filter((s) => !s.classList.contains('tag') && !s.classList.contains('status-badge')).map((s) => s.textContent);
    assert.equal(titles[0], 'High task');
    assert.equal(titles[1], 'Low task');

    // 5. AI Extract Tasks (.ai-task-priority-select) & AI Organize (.ai-org-priority-select, .ai-org-category-select) listeners
    App.navigate('journal');
    doc.getElementById('new-entry-btn').click();
    const journalContent = doc.getElementById('journal-content');
    assert.ok(journalContent, 'Journal form must render #journal-content');
    journalContent.value = 'Draft sprint plan and launch health goal';
    AIProvider.extractTasks = async () => [{ title: 'Extracted task', priority: 'low', category: 'Work' }];
    AIProvider.organizeBrainDump = async () => JSON.stringify({
      tasks: [{ title: 'Org task', priority: 'low' }],
      goals: [{ title: 'Org goal', category: 'Personal' }],
      habits: [],
      ideas: []
    });

    await AIAssistant.runAction('tasks', 'journal');
    await h.flushMutations();
    const aiTaskSel = doc.querySelector('.ai-task-priority-select');
    assert.ok(aiTaskSel && aiTaskSel.parentElement.classList.contains('themed-select--compact'));
    ThemedSelect.open(aiTaskSel);
    doc.querySelector('.themed-select-option[data-value="high"]').click();
    doc.getElementById('btn-save-extracted-tasks').click();
    const savedExtracted = h.storage.getData('mj_tasks').find((t) => t.title === 'Extracted task');
    assert.equal(savedExtracted && savedExtracted.priority, 'high', 'ThemedSelect change on .ai-task-priority-select must flow into AIAssistant');

    await AIAssistant.runAction('organize_dump', 'journal');
    await h.flushMutations();
    const orgPrioSel = doc.querySelector('.ai-org-priority-select');
    const orgCatSel = doc.querySelector('.ai-org-category-select');
    assert.ok(orgPrioSel && orgPrioSel.parentElement.classList.contains('themed-select--compact'));
    assert.ok(orgCatSel && orgCatSel.parentElement.classList.contains('themed-select--compact'));

    ThemedSelect.open(orgPrioSel);
    doc.querySelector('.themed-select-option[data-value="high"]').click();
    ThemedSelect.open(orgCatSel);
    doc.querySelector('.themed-select-option[data-value="Health"]').click();
    doc.getElementById('btn-create-organized-items').click();

    const savedOrgTask = h.storage.getData('mj_tasks').find((t) => t.title === 'Org task');
    const savedOrgGoal = h.storage.getData('mj_goals').find((g) => g.title === 'Org goal');
    assert.equal(savedOrgTask && savedOrgTask.priority, 'high', 'ThemedSelect change on .ai-org-priority-select must flow into AIAssistant');
    assert.equal(savedOrgGoal && savedOrgGoal.category, 'Health', 'ThemedSelect change on .ai-org-category-select must flow into AIAssistant');
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 5. Keyboard & Focus Contract
// ============================================================================

test('Keyboard navigation: ArrowDown/ArrowUp skip disabled, Home/End, 600ms type-ahead, Enter/Space commit, Escape cancels, Tab closes synchronously without preventDefault', () => {
  const h = createThemedSelectHarness({
    initApp: false,
    modules: ['js/i18n.js', 'js/themed-select.js'],
    html: `
      <!DOCTYPE html>
      <html>
        <body>
          <button id="before-btn" type="button">Before</button>
          <label for="kbd-sel">Country</label>
          <select id="kbd-sel">
            <option value="ar">Argentina</option>
            <option value="au" disabled>Australia</option>
            <option value="br" selected>Brazil</option>
            <option value="jp">Japan</option>
            <option value="jo">Jordan</option>
          </select>
          <button id="after-btn" type="button">After</button>
        </body>
      </html>
    `
  });
  try {
    const doc = h.document;
    const { ThemedSelect } = h.window;
    const sel = doc.getElementById('kbd-sel');
    const trig = sel.parentElement.querySelector('.themed-select-trigger');
    const valSpan = trig.querySelector('.themed-select-value');

    // Trigger ArrowDown opens and focuses currently selected option (Brazil)
    trig.focus();
    const openEvt = h.dispatchKey('ArrowDown', {}, trig);
    assert.equal(openEvt, false, 'ArrowDown on trigger must preventDefault');
    assert.equal(ThemedSelect.isOpen(sel), true);
    assert.equal(doc.activeElement.getAttribute('data-value'), 'br');

    // ArrowDown moves to Japan, ArrowDown to Jordan, ArrowDown wraps to Argentina (skipping disabled Australia)
    h.dispatchKey('ArrowDown');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jp');
    h.dispatchKey('ArrowDown');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jo');
    h.dispatchKey('ArrowDown');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'ar');

    // ArrowUp from Argentina wraps back to Jordan
    h.dispatchKey('ArrowUp');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jo');

    // ArrowUp from Brazil skips disabled Australia and lands on Argentina
    h.dispatchKey('Home');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'ar');
    h.dispatchKey('End');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jo');
    h.dispatchKey('ArrowUp');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jp');
    h.dispatchKey('ArrowUp');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'br');
    h.dispatchKey('ArrowUp');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'ar', 'ArrowUp must skip disabled option Australia');

    // 600ms Type-ahead: 'j' -> Japan, 'o' within 600ms -> Jordan
    h.dispatchKey('j');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jp');
    h.dispatchKey('o');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jo');

    // After 600ms timer expires, typing 'b' jumps to Brazil
    h.flushTimers(600);
    h.dispatchKey('b');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'br');

    // Escape closes without changing value and restores focus to trigger
    h.dispatchKey('ArrowDown');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'jp');
    const escRes = h.dispatchKey('Escape');
    assert.equal(escRes, false, 'Escape must call preventDefault');
    assert.equal(ThemedSelect.isOpen(), false);
    assert.equal(sel.value, 'br', 'Escape must NOT commit focused option');
    assert.equal(valSpan.textContent, 'Brazil');
    assert.equal(doc.activeElement, trig, 'Escape must restore focus to trigger');

    // Trigger ArrowUp opens with focus on selected option (or last if none), Enter commits
    const enterChanges = [];
    sel.addEventListener('change', () => enterChanges.push(sel.value));
    h.dispatchKey(' ', {}, trig);
    assert.equal(ThemedSelect.isOpen(sel), true);
    h.dispatchKey('End');
    const entRes = h.dispatchKey('Enter');
    assert.equal(entRes, false, 'Enter must call preventDefault');
    assert.equal(ThemedSelect.isOpen(), false);
    assert.equal(sel.value, 'jo');
    assert.equal(valSpan.textContent, 'Jordan');
    assert.equal(doc.activeElement, trig);
    assert.deepEqual(enterChanges, ['jo']);

    // Space commits focused option too
    h.dispatchKey('Enter', {}, trig);
    h.dispatchKey('Home');
    const spaceRes = h.dispatchKey(' ');
    assert.equal(spaceRes, false, 'Space must call preventDefault');
    assert.equal(ThemedSelect.isOpen(), false);
    assert.equal(sel.value, 'ar');
    assert.equal(doc.activeElement, trig);

    // Tab closes synchronously, restores focus to trigger synchronously, and does NOT call preventDefault
    trig.click();
    assert.equal(ThemedSelect.isOpen(sel), true);
    h.dispatchKey('ArrowDown');
    assert.equal(doc.activeElement.getAttribute('data-value'), 'br');
    const tabEvt = {
      type: 'keydown',
      key: 'Tab',
      bubbles: true,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }
    };
    let preventDefaultCalled = false;
    const origTabTarget = doc.activeElement;
    const tabReturned = origTabTarget.dispatchEvent({
      type: 'keydown',
      key: 'Tab',
      bubbles: true
    });
    // dispatchDOMEvent returns !evt.defaultPrevented; also test direct keydown capture assertion
    assert.equal(tabReturned, true, 'Tab MUST NOT call e.preventDefault()');
    assert.equal(ThemedSelect.isOpen(), false, 'Tab must close listbox synchronously');
    assert.equal(doc.activeElement, trig, 'Tab must return focus synchronously to trigger so native Tab moves forward cleanly');
    assert.equal(sel.value, 'ar', 'Tab must not commit unconfirmed option');
    void tabEvt;
    void preventDefaultCalled;
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 6. Layering, Mobile Sheet vs Popover, RTL, inert Cleanup, i18n & Reset
// ============================================================================

test('Layering & Hardware Back: single open listbox, App.openLayer/closeLayer integration, Back closes list without leaving section, and clears aria-expanded/inert', () => {
  const h = createThemedSelectHarness({
    innerWidth: 390,
    innerHeight: 340
  });
  try {
    const doc = h.document;
    const { App, ThemedSelect } = h.window;

    App.navigate('tasks');
    const cursorAtTasks = h.history.cursor;
    assert.equal(App.getActiveSection(), 'tasks');

    const selA = doc.getElementById('ui-font-family');
    const selB = doc.getElementById('ui-font-size');
    const trigA = selA.parentElement.querySelector('.themed-select-trigger');
    const trigB = selB.parentElement.querySelector('.themed-select-trigger');

    // Place triggers near vertical midpoint of 340px viewport so neither spaceAbove nor spaceBelow fits 180px popover -> triggers .is-sheet
    trigA._mockRect = { top: 150, bottom: 194, left: 16, right: 374, width: 358, height: 44 };
    trigB._mockRect = { top: 150, bottom: 194, left: 16, right: 374, width: 358, height: 44 };

    ThemedSelect.open(selA);
    assert.equal(ThemedSelect.isOpen(selA), true);
    assert.equal(trigA.getAttribute('aria-expanded'), 'true');
    assert.equal(App.getLayers().map((l) => l.id).join(','), 'themed-select');
    assert.equal(h.history.cursor, cursorAtTasks + 1);

    // Opening selB closes selA (only one open listbox at a time) and replaces/updates single layer
    ThemedSelect.open(selB);
    assert.equal(ThemedSelect.isOpen(selA), false);
    assert.equal(ThemedSelect.isOpen(selB), true);
    assert.equal(trigA.getAttribute('aria-expanded'), 'false');
    assert.equal(trigB.getAttribute('aria-expanded'), 'true');
    assert.equal(App.getLayers().length, 1);
    assert.equal(App.getLayers()[0].id, 'themed-select');

    // Verify mobile sheet + inert applied behind sheet (when no modal-overlay.active is open)
    const popover = doc.querySelector('.themed-select-popover');
    const scrim = doc.querySelector('.themed-select-scrim');
    assert.equal(popover.classList.contains('is-sheet'), true, 'mobile viewport with tight space must switch to .is-sheet');
    assert.equal(scrim.classList.contains('is-sheet'), true);
    const mainContent = doc.getElementById('main-content');
    const toastContainer = doc.getElementById('toast-container');
    assert.equal(mainContent.inert, true, 'background #main-content must be inert while bottom sheet is open');
    assert.equal(toastContainer.inert, false, '#toast-container must NOT be made inert');

    // Hardware Back closes listbox cleanly without leaving Tasks section
    h.history.back();
    assert.equal(ThemedSelect.isOpen(), false);
    assert.equal(trigB.getAttribute('aria-expanded'), 'false');
    assert.equal(App.getLayers().length, 0);
    assert.equal(App.getActiveSection(), 'tasks', 'Hardware Back must close themed-select without navigating away');
    assert.equal(h.history.cursor, cursorAtTasks);
    assert.equal(mainContent.inert, false, 'closing via Back must clear inert');
    assert.equal(mainContent.hasAttribute('inert'), false);
    assert.equal(doc.activeElement, trigB);

    // Closing via App.closeLayer('themed-select') directly also cleans up completely
    ThemedSelect.open(selB);
    assert.equal(mainContent.inert, true);
    assert.equal(App.closeLayer('themed-select'), true);
    assert.equal(ThemedSelect.isOpen(), false);
    assert.equal(trigB.getAttribute('aria-expanded'), 'false');
    assert.equal(mainContent.inert, false);
    assert.equal(mainContent.hasAttribute('inert'), false);

    // When a .modal-overlay.active is open, sheet must not clobber background inert
    App.openModal('modal-settings');
    ThemedSelect.open(selA);
    assert.equal(doc.getElementById('modal-settings').inert, false);
    ThemedSelect.close();
    App.closeModal('modal-settings');
  } finally {
    h.cleanup();
  }
});

test('Responsive positioning: mobile compact popover vs flip-up and desktop RTL clamping', () => {
  // 1. Mobile with ample space keeps compact anchored popover (no .is-sheet)
  const hMob = createThemedSelectHarness({
    innerWidth: 390,
    innerHeight: 844,
    initApp: false,
    modules: ['js/i18n.js', 'js/themed-select.js'],
    html: `<!DOCTYPE html><html><body>
      <select id="s1" aria-label="Pick"><option value="1">One</option><option value="2">Two</option></select>
    </body></html>`
  });
  try {
    const doc = hMob.document;
    const { ThemedSelect } = hMob.window;
    const sel = doc.getElementById('s1');
    const trig = sel.parentElement.querySelector('.themed-select-trigger');
    trig._mockRect = { top: 680, bottom: 724, left: 20, right: 220, width: 200, height: 44 };
    ThemedSelect.open(sel);
    const pop = doc.querySelector('.themed-select-popover');
    assert.equal(pop.classList.contains('is-sheet'), false, 'ample space on mobile uses compact popover instead of bottom sheet');
    assert.equal(pop.classList.contains('is-flip'), true, 'low trigger flips popover upward');
    ThemedSelect.close();
  } finally {
    hMob.cleanup();
  }

  // 2. Desktop RTL anchors to right edge (rect.right - popWidth) clamped inside viewport
  const hDesk = createThemedSelectHarness({
    innerWidth: 1024,
    innerHeight: 768,
    initApp: false,
    modules: ['js/i18n.js', 'js/themed-select.js'],
    html: `<!DOCTYPE html><html dir="rtl"><body>
      <select id="s2" aria-label="RTL Pick"><option value="1">One</option><option value="2">Two</option></select>
    </body></html>`
  });
  try {
    const doc = hDesk.document;
    const { ThemedSelect } = hDesk.window;
    const sel = doc.getElementById('s2');
    const trig = sel.parentElement.querySelector('.themed-select-trigger');
    trig._mockRect = { top: 100, bottom: 144, left: 700, right: 900, width: 200, height: 44 };
    ThemedSelect.open(sel);
    const pop = doc.querySelector('.themed-select-popover');
    // popWidth in fake DOM is 200, rect.right = 900 -> left = 700px
    assert.equal(pop.style.left, '700px');
    assert.equal(pop.style.top, '148px');
    ThemedSelect.close();
  } finally {
    hDesk.cleanup();
  }
});

test('i18n reactivity (myjourney:locale-changed), MutationObserver disconnect cleanup, and _resetForTesting() full reset', async () => {
  const h = createThemedSelectHarness({
    innerWidth: 390,
    innerHeight: 340
  });
  try {
    const doc = h.document;
    const { I18n, ThemedSelect } = h.window;

    // 1. Switching locale to 'ar' translates <option>s and window 'myjourney:locale-changed' updates button labels + open sheet strings
    const fontFamily = doc.getElementById('ui-font-family');
    const fontTrig = fontFamily.parentElement.querySelector('.themed-select-trigger');
    const fontValSpan = fontTrig.querySelector('.themed-select-value');
    assert.equal(fontValSpan.textContent, 'Modern (Inter)');

    I18n.setLocale('ar', false);
    assert.equal(fontValSpan.textContent, I18n.locales.ar['settings.font_modern'], 'myjourney:locale-changed must re-sync visible button label');

    // Open sheet in AR and switch back to EN while open -> sheet title & close aria-label refresh
    fontTrig._mockRect = { top: 150, bottom: 194, left: 16, right: 374, width: 358, height: 44 };
    ThemedSelect.open(fontFamily);
    const closeBtn = doc.querySelector('.themed-select-sheet-close');
    assert.equal(closeBtn.getAttribute('aria-label'), I18n.locales.ar['themed_select.close']);

    I18n.setLocale('en', false);
    assert.equal(fontValSpan.textContent, I18n.locales.en['settings.font_modern']);
    assert.equal(closeBtn.getAttribute('aria-label'), I18n.locales.en['themed_select.close']);

    // 2. Removing a dynamic select cleans up its instance via MutationObserver
    const dynHost = doc.createElement('div');
    doc.body.appendChild(dynHost);
    dynHost.innerHTML = '<select id="temp-dyn" aria-label="Temp"><option value="x">X</option></select>';
    await h.flushMutations();
    const tempSel = doc.getElementById('temp-dyn');
    assert.ok(tempSel.parentElement.classList.contains('themed-select'));
    const tempWrapper = tempSel.parentElement;
    tempWrapper.remove();
    await h.flushMutations();

    // 3. _resetForTesting() closes open popup, clears inert, disconnects ALL observers, restores descriptors, and allows clean re-init
    assert.equal(ThemedSelect.isOpen(), true);
    const mainContent = doc.getElementById('main-content');
    assert.equal(mainContent.inert, true);

    const activeObserversBefore = h.dom.observers.filter(
      (o) => !o.disconnected && o.observations.some((ob) => ob.target === doc.body || ob.target.tagName === 'SELECT')
    ).length;
    assert.ok(activeObserversBefore > 0, 'ThemedSelect MutationObservers must be active before _resetForTesting');

    ThemedSelect._resetForTesting();

    assert.equal(ThemedSelect.isOpen(), false, '_resetForTesting must close open popup');
    assert.equal(doc.querySelector('.themed-select-popover'), null);
    assert.equal(doc.querySelector('.themed-select-scrim'), null);
    assert.equal(mainContent.inert, false, '_resetForTesting must clear inert');
    assert.equal(mainContent.hasAttribute('inert'), false);

    // Every MutationObserver created by ThemedSelect (docObserver + per-select observers) must be disconnected
    const tsObserversRemaining = h.dom.observers.filter(
      (o) => !o.disconnected && o.observations.some((ob) => ob.target === doc.body || ob.target.tagName === 'SELECT')
    );
    assert.equal(tsObserversRemaining.length, 0, '_resetForTesting must disconnect all ThemedSelect MutationObservers');

    // Re-init works cleanly after reset
    const freshWrap = doc.createElement('div');
    doc.body.appendChild(freshWrap);
    freshWrap.innerHTML = '<select id="post-reset-sel" aria-label="Post"><option value="1">One</option></select>';
    ThemedSelect.init();
    assert.ok(doc.getElementById('post-reset-sel').parentElement.classList.contains('themed-select'));

    // Zero console.* messages emitted by ThemedSelect
    assert.equal(h.consoleLogs.length, 0, 'ThemedSelect must never log option labels or selected values');
  } finally {
    h.cleanup();
  }
});

test('AI Settings checkboxes use their own visible localized title and description', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    const rows = [
      ['ai-preserve-style', 'ai_preserve_voice'],
      ['ai-auto-metadata', 'ai_auto_metadata'],
      ['ai-allow-remote', 'ai_remote_processing']
    ];
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      for (const [id, key] of rows) {
        const input = doc.getElementById(id);
        assert.equal(input.getAttribute('type'), 'checkbox');
        assert.equal(input.getAttribute('role'), null);
        for (const [attr, suffix] of [['aria-labelledby', 'title'], ['aria-describedby', 'desc']]) {
          const visibleText = doc.getElementById(input.getAttribute(attr));
          assert.equal(visibleText.textContent, I18n.locales[locale][`settings.${key}_${suffix}`]);
          assert.equal(visibleText.closest('.settings-toggle-row'), input.closest('.settings-toggle-row'));
        }
      }
    }
  } finally {
    h.cleanup();
  }
});

test('Daily reminder time has a localized name distinct from the native daily reminder checkbox', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    const input = doc.getElementById('notif-daily-time');
    const toggle = doc.getElementById('notif-daily-toggle');
    assert.equal(input.getAttribute('type'), 'time');
    assert.equal(input.getAttribute('role'), null);
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      const toggleTitle = doc.getElementById(toggle.getAttribute('aria-labelledby'));
      const timeLabel = I18n.locales[locale]['settings.notif_daily_reminder_time_aria'];
      assert.equal(input.getAttribute('aria-label'), timeLabel);
      assert.notEqual(input.getAttribute('aria-label'), toggleTitle.textContent);
      assert.equal(input.value, '20:00');
    }
  } finally {
    h.cleanup();
  }
});

test('Reminder preference checkboxes reference the matching translated row text', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    const rows = [
      ['notif-daily-toggle', 'notif_daily_reflection'],
      ['notif-due-toggle', 'notif_due_dates'],
      ['notif-streak-toggle', 'notif_streak'],
      ['notif-weekly-digest', 'notif_digest']
    ];
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      for (const [id, key] of rows) {
        const input = doc.getElementById(id);
        assert.equal(input.getAttribute('type'), 'checkbox');
        assert.equal(input.getAttribute('role'), null);
        for (const [attr, suffix] of [['aria-labelledby', 'title'], ['aria-describedby', 'desc']]) {
          const visibleText = doc.getElementById(input.getAttribute(attr));
          assert.equal(visibleText.textContent, I18n.locales[locale][`settings.${key}_${suffix}`]);
          assert.equal(visibleText.closest('.settings-toggle-row'), input.closest('.settings-toggle-row'));
        }
      }
      assert.equal(doc.getElementById('notif-daily-time').value, '20:00');
    }
  } finally {
    h.cleanup();
  }
});

test('Passcode setup field references its own localized title and current instruction', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      const input = doc.getElementById('security-pin-input');
      const panel = doc.getElementById('security-pin-config');
      const title = doc.getElementById(input.getAttribute('aria-labelledby'));
      const desc = doc.getElementById(input.getAttribute('aria-describedby'));
      assert.ok(panel.contains(title) && panel.contains(desc));
      assert.equal(title.textContent, I18n.locales[locale]['settings.privacy_pin_title']);
      assert.equal(desc.id, 'security-pin-status-text');
      assert.equal(desc.textContent, I18n.locales[locale]['settings.privacy_pin_hint']);
      assert.equal(input.getAttribute('type'), 'password');
      assert.equal(input.getAttribute('maxlength'), '4');
    }
  } finally {
    h.cleanup();
  }
});

test('Privacy preference checkboxes reference the matching translated row text', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    const rows = [
      ['security-pin-toggle', 'privacy_passcode'],
      ['security-privacy-blur', 'privacy_blur']
    ];
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      for (const [id, key] of rows) {
        const input = doc.getElementById(id);
        assert.equal(input.getAttribute('type'), 'checkbox');
        assert.equal(input.getAttribute('role'), null);
        for (const [attr, suffix] of [['aria-labelledby', 'title'], ['aria-describedby', 'desc']]) {
          const visibleText = doc.getElementById(input.getAttribute(attr));
          assert.equal(visibleText.textContent, I18n.locales[locale][`settings.${key}_${suffix}`]);
          assert.equal(visibleText.closest('.settings-toggle-row'), input.closest('.settings-toggle-row'));
        }
      }
    }
  } finally {
    h.cleanup();
  }
});

test('Accessibility preference checkboxes each reference their own localized row', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    const rows = [
      ['access-auto-detect-dir', 'auto_detect_dir', 'auto_detect_dir_desc'],
      ['access-high-contrast', 'access_high_contrast_title', 'access_high_contrast_desc'],
      ['access-reduce-motion', 'access_reduce_motion_title', 'access_reduce_motion_desc']
    ];
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      for (const [id, titleKey, descKey] of rows) {
        const input = doc.getElementById(id);
        assert.equal(input.getAttribute('type'), 'checkbox');
        assert.equal(input.getAttribute('role'), null);
        for (const [attr, key] of [['aria-labelledby', titleKey], ['aria-describedby', descKey]]) {
          const visibleText = doc.getElementById(input.getAttribute(attr));
          assert.equal(visibleText.textContent, I18n.locales[locale][`settings.${key}`]);
          assert.equal(visibleText.closest('.settings-toggle-row'), input.closest('.settings-toggle-row'));
        }
      }
    }
  } finally {
    h.cleanup();
  }
});

test('Notes preference checkboxes use their own visible translated title and description', () => {
  const h = createThemedSelectHarness();
  try {
    const { I18n } = h.window;
    const doc = h.document;
    const entries = [
      ['notes-show-preview', 'notes_show_preview'],
      ['notes-show-timestamps', 'notes_show_timestamps'],
      ['notes-confirm-delete', 'notes_confirm_delete']
    ];
    for (const locale of ['en', 'ar']) {
      I18n.setLocale(locale, false);
      for (const [id, key] of entries) {
        const input = doc.getElementById(id);
        assert.equal(input.getAttribute('type'), 'checkbox');
        assert.equal(input.getAttribute('role'), null);
        const title = doc.getElementById(input.getAttribute('aria-labelledby'));
        const desc = doc.getElementById(input.getAttribute('aria-describedby'));
        assert.equal(title.textContent, I18n.locales[locale][`settings.${key}_title`]);
        assert.equal(desc.textContent, I18n.locales[locale][`settings.${key}_desc`]);
        assert.equal(title.closest('.settings-toggle-row'), input.closest('.settings-toggle-row'));
        assert.equal(desc.closest('.settings-toggle-row'), input.closest('.settings-toggle-row'));
      }
    }
  } finally {
    h.cleanup();
  }
});

test('Notes default color swatches expose their own draft and do not mislabel custom colors', () => {
  const h = createThemedSelectHarness();
  try {
    const { Settings, SettingsAppearance, localStorage } = h.window;
    const doc = h.document;
    const swatches = [...doc.querySelectorAll('#notes-default-color-swatches .accent-swatch-btn')];
    const states = () => swatches.map(btn => [btn.classList.contains('active'), btn.getAttribute('aria-pressed')]);
    const expected = color => swatches.map(btn => [btn.dataset.color === color, String(btn.dataset.color === color)]);
    assert.equal(swatches.length, 6);
    assert.deepEqual(states(), expected('#FFF9C4'));
    const before = localStorage.getItem('mj_note_settings');
    doc.querySelector('#notes-default-color-swatches [data-color="#B3E5FC"]').click();
    assert.equal(Settings.getNoteSetting('defaultColor'), '#B3E5FC');
    assert.deepEqual(states(), expected('#B3E5FC'));
    assert.equal(localStorage.getItem('mj_note_settings'), before);
    SettingsAppearance.syncControls(Settings.getSettings(), { ...Settings.getNoteSettings(), defaultColor: '#123456' });
    assert.deepEqual(states(), expected('#123456'));
    assert.equal(doc.querySelector('[data-accent="default"]').getAttribute('aria-pressed'), 'true');
  } finally {
    h.cleanup();
  }
});

test('Modal translation preserves localized notification permission labels', () => {
  const h = createThemedSelectHarness();
  try {
    const { SettingsNotifications, I18n } = h.window;
    const modal = h.document.getElementById('modal-settings');
    const badge = h.document.getElementById('notification-permission-badge');
    const button = h.document.getElementById('btn-notification-perm-text');
    for (const [permission, status, action] of [
      [null, 'unsupported', 'unavailable'],
      ['default', 'not_enabled', 'enable_btn'],
      ['denied', 'blocked', 'blocked_browser'],
      ['granted', 'active', 'enabled']
    ]) {
      if (permission) h.window.Notification = { permission };
      SettingsNotifications.updateNotificationBadge();
      for (const locale of ['en', 'ar']) {
        I18n.setLocale(locale);
        I18n.translateDOM(modal);
        assert.equal(badge.textContent, I18n.t('settings.notif_' + status));
        assert.equal(button.textContent, I18n.t('settings.notif_' + action));
      }
    }
  } finally {
    h.cleanup();
  }
});

test('Language switch persists direction without saving Appearance previews on discard', () => {
  const h = createThemedSelectHarness();
  try {
    const { Settings, ThemedSelect, localStorage } = h.window;
    const doc = h.document;
    doc.getElementById('settings-btn').click();
    const before = localStorage.getItem('mj_ui_settings');
    doc.querySelector('[data-accent="ocean"]').click();
    doc.querySelector('.density-btn[data-density="compact"]').click();
    ThemedSelect.open(doc.getElementById('setting-language'));
    doc.querySelector('.themed-select-option[data-value="ar"]').click();
    assert.equal(Settings.getSettings().accentColor, 'ocean');
    assert.equal(doc.body.dataset.density, 'compact');
    Settings.cancelSettings();
    assert.equal(Settings.getSettings().accentColor, 'default');
    assert.equal(doc.body.dataset.density, 'comfortable');
    assert.equal(localStorage.getItem('mj_locale'), 'ar');
    assert.equal(localStorage.getItem('mj_language'), 'ar');
    assert.equal(JSON.parse(localStorage.getItem('mj_accessibility_settings')).textDirection, 'rtl');
    assert.equal(localStorage.getItem('mj_ui_settings'), before);
  } finally {
    h.cleanup();
  }
});

test('Appearance swatches expose only the current accent without changing Notes swatches', () => {
  const h = createThemedSelectHarness();
  try {
    const { Settings, SettingsAppearance, localStorage } = h.window;
    const doc = h.document;
    const swatches = [...doc.querySelectorAll('.accent-swatch-btn[data-accent]')];
    const notes = [...doc.querySelectorAll('#notes-default-color-swatches .accent-swatch-btn')];
    const states = () => swatches.map(btn => [btn.classList.contains('active'), btn.getAttribute('aria-pressed')]);
    const expected = accent => swatches.map(btn => [btn.dataset.accent === accent, String(btn.dataset.accent === accent)]);
    const noteState = () => notes.map(btn => [btn.classList.contains('active'), btn.getAttribute('aria-pressed')]);
    assert.equal(swatches.length, 7);
    assert.equal(notes.length, 6);
    assert.deepEqual(states(), expected('default'));
    const originalNotes = noteState();
    const before = localStorage.getItem('mj_ui_settings');
    doc.querySelector('[data-accent="ocean"]').click();
    assert.equal(Settings.getSettings().accentColor, 'ocean');
    assert.deepEqual(states(), expected('ocean'));
    assert.equal(localStorage.getItem('mj_ui_settings'), before);
    SettingsAppearance.syncControls({ ...Settings.getSettings(), accentColor: 'default' }, Settings.getNoteSettings());
    assert.deepEqual(states(), expected('default'));
    assert.deepEqual(noteState(), originalNotes);
  } finally {
    h.cleanup();
  }
});

test('Density buttons expose the same exclusive state as the live layout preview', () => {
  const h = createThemedSelectHarness();
  try {
    const { Settings, SettingsAppearance, localStorage } = h.window;
    const buttons = ['comfortable', 'compact'].map(density => h.document.querySelector(`.density-btn[data-density="${density}"]`));
    const states = () => buttons.map(btn => [btn.classList.contains('active'), btn.getAttribute('aria-pressed')]);
    assert.deepEqual(states(), [[true, 'true'], [false, 'false']]);
    const before = localStorage.getItem('mj_ui_settings');
    buttons[1].click();
    assert.equal(h.document.body.dataset.density, 'compact');
    assert.deepEqual(states(), [[false, 'false'], [true, 'true']]);
    assert.equal(localStorage.getItem('mj_ui_settings'), before);
    SettingsAppearance.syncControls({ ...Settings.getSettings(), density: 'comfortable' }, Settings.getNoteSettings());
    assert.deepEqual(states(), [[true, 'true'], [false, 'false']]);
  } finally {
    h.cleanup();
  }
});

test('Notes layout buttons expose one pressed view through drafts and persisted updates', () => {
  const h = createThemedSelectHarness();
  try {
    const { Settings, localStorage } = h.window;
    const grid = h.document.querySelector('[data-view-choice="grid"]');
    const list = h.document.querySelector('[data-view-choice="list"]');
    const states = () => [grid, list].map(card => [card.classList.contains('active'), card.getAttribute('aria-pressed')]);
    assert.deepEqual(states(), [[true, 'true'], [false, 'false']]);
    const before = localStorage.getItem('mj_note_settings');
    list.click();
    assert.deepEqual(states(), [[false, 'false'], [true, 'true']]);
    assert.equal(localStorage.getItem('mj_note_settings'), before);
    Settings.setNoteSetting('defaultView', 'grid');
    assert.deepEqual(states(), [[true, 'true'], [false, 'false']]);
    assert.equal(JSON.parse(localStorage.getItem('mj_note_settings')).defaultView, 'grid');
  } finally {
    h.cleanup();
  }
});

test('ThemedSelect supports DOMContentLoaded auto-boot when document.readyState === "loading"', () => {
  const h = createThemedSelectHarness({
    readyState: 'loading',
    initApp: false,
    modules: ['js/i18n.js', 'js/themed-select.js'],
    html: '<!DOCTYPE html><html><body><select id="boot-sel" aria-label="Boot"><option value="1">One</option></select></body></html>'
  });
  try {
    const doc = h.document;
    const sel = doc.getElementById('boot-sel');
    assert.equal(sel.parentElement.classList.contains('themed-select'), false, 'must wait for DOMContentLoaded when readyState is loading');

    doc.readyState = 'interactive';
    doc.dispatchEvent({ type: 'DOMContentLoaded', bubbles: false });
    assert.equal(sel.parentElement.classList.contains('themed-select'), true, 'must auto-enhance on DOMContentLoaded');
  } finally {
    h.cleanup();
  }
});
