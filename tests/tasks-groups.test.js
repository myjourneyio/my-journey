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

// Reuse lightweight FakeDOM tailored for Tasks + MobileNav + Scroll + Focus assertions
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
    setProperty(name, value) { props[String(name).toLowerCase()] = value == null ? '' : String(value); },
    removeProperty(name) { delete props[String(name).toLowerCase()]; },
    getPropertyValue(name) { return props[String(name).toLowerCase()] || ''; }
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
  for (const tok of tokenizeCompound(compound)) {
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
      if (chain[idx].op === '>') return checkChain(node.parentElement, idx - 1);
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

function createTasksEnv(options = {}) {
  let activeElement = null;
  const docListeners = [];
  const winListeners = {};
  let winRef = null;

  class FakeTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.textContent = String(text);
      this.parentNode = null;
    }
  }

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
      this.scrollTop = 0;

      this.classList = {
        add: (...names) => {
          names.forEach((n) => { if (n) this._classes.add(n); });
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
        get: (_t, prop) => (typeof prop === 'string' ? (this._attrs.get('data-' + camelToKebab(prop)) ?? undefined) : undefined),
        set: (_t, prop, val) => {
          if (typeof prop === 'string') this._attrs.set('data-' + camelToKebab(prop), String(val));
          return true;
        }
      });
    }

    _syncClassAttr() {
      const val = Array.from(this._classes).join(' ');
      if (val) this._attrs.set('class', val);
      else this._attrs.delete('class');
    }

    get id() { return this._attrs.get('id') || ''; }
    set id(val) {
      if (val) this._attrs.set('id', String(val));
      else this._attrs.delete('id');
    }
    get className() { return Array.from(this._classes).join(' '); }
    set className(val) {
      this._classes = new Set(String(val || '').split(/\s+/).filter(Boolean));
      this._syncClassAttr();
    }
    get style() { return this._style; }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const idx = sibs.indexOf(this);
      return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
    }
    get type() { return this._attrs.get('type') || ''; }
    set type(val) { this._attrs.set('type', String(val)); }
    get value() {
      if (this._value !== undefined) return this._value;
      return this._attrs.get('value') || '';
    }
    set value(val) { this._value = val == null ? '' : String(val); }
    get checked() { return this._checked; }
    set checked(val) {
      this._checked = Boolean(val);
      if (this._checked) this._attrs.set('checked', '');
      else this._attrs.delete('checked');
    }
    get disabled() { return this._disabled || this._attrs.has('disabled'); }
    set disabled(val) {
      this._disabled = Boolean(val);
      if (this._disabled) this._attrs.set('disabled', '');
      else this._attrs.delete('disabled');
    }
    get hidden() { return this._attrs.has('hidden'); }
    set hidden(val) {
      if (val) this._attrs.set('hidden', '');
      else this._attrs.delete('hidden');
    }
    get isConnected() {
      return Boolean(htmlEl && htmlEl.contains(this));
    }
    remove() {
      if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
        this.parentNode.removeChild(this);
      }
    }
    blur() {
      if (activeElement === this) activeElement = doc.body;
    }
    getAttribute(name) {
      const key = String(name).toLowerCase();
      return this._attrs.has(key) ? this._attrs.get(key) : null;
    }
    hasAttribute(name) { return this._attrs.has(String(name).toLowerCase()); }
    setAttribute(name, value) {
      const key = String(name).toLowerCase();
      const valStr = value === undefined ? '' : String(value);
      this._attrs.set(key, valStr);
      if (key === 'class') this._classes = new Set(valStr.split(/\s+/).filter(Boolean));
      else if (key === 'style') this._style = createStyleObj(valStr);
      else if (key === 'checked') this._checked = true;
      else if (key === 'disabled') this._disabled = true;
      else if (key === 'value' && this._value === undefined) this._value = valStr;
    }
    removeAttribute(name) {
      const key = String(name).toLowerCase();
      this._attrs.delete(key);
      if (key === 'class') this._classes.clear();
      else if (key === 'checked') this._checked = false;
      else if (key === 'disabled') this._disabled = false;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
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
      return oldChild;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent() { return this.childNodes.map((n) => n.textContent || '').join(''); }
    set textContent(val) {
      this.childNodes = [];
      if (val !== null && val !== undefined && val !== '') {
        const tn = new FakeTextNode(String(val));
        tn.parentNode = this;
        this.childNodes.push(tn);
      }
    }
    get innerHTML() {
      return this.childNodes.map((n) => {
        if (n.nodeType === 3) return n.textContent;
        const tag = n.tagName.toLowerCase();
        const attrs = Array.from(n._attrs.entries()).map(([k, v]) => (v === '' ? k : `${k}="${v}"`)).join(' ');
        const open = attrs ? `<${tag} ${attrs}>` : `<${tag}>`;
        return VOID_TAGS.has(tag) ? open : `${open}${n.innerHTML}</${tag}>`;
      }).join('');
    }
    set innerHTML(html) {
      this.childNodes.forEach((n) => { n.parentNode = null; });
      this.childNodes = [];
      // Simulate real-browser scroll clamping when replacing container innerHTML
      if (options.simulateScrollResetOnInnerHTML && this.id === 'section-tasks') {
        this.scrollTop = 0;
        const main = doc.getElementById('main-content');
        if (main) main.scrollTop = 0;
        if (winRef) {
          winRef.scrollX = 0;
          winRef.scrollY = 0;
        }
      }
      parseHTMLInto(String(html || ''), this);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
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
      this._listeners = this._listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === cap));
    }
    dispatchEvent(evt) { return dispatchDOMEvent(this, evt); }
    focus(opts) {
      this._lastFocusOpts = opts;
      activeElement = this;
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
        const end = html.indexOf('-->', lt + 4);
        i = end === -1 ? len : end + 3;
        continue;
      }
      if (html.startsWith('<!', lt)) {
        const end = html.indexOf('>', lt + 2);
        i = end === -1 ? len : end + 1;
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

      const el = new FakeElement(tagName);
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
      target,
      currentTarget: null,
      defaultPrevented: false,
      _propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this._propagationStopped = true; },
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
  parseHTMLInto(INDEX_HTML, rootDoc);
  const htmlEl = rootDoc.querySelector('html');
  const bodyEl = rootDoc.querySelector('body');

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    documentElement: htmlEl,
    body: bodyEl,
    get activeElement() { return activeElement || bodyEl; },
    set activeElement(el) { activeElement = el; },
    createElement(tag) { return new FakeElement(tag); },
    createElementNS(_ns, tag) { return new FakeElement(tag); },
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
    querySelector(sel) { return htmlEl.querySelector(sel); },
    querySelectorAll(sel) { return htmlEl.querySelectorAll(sel); },
    contains(el) { return el === htmlEl || htmlEl.contains(el); },
    addEventListener(type, fn, capture = false) { docListeners.push({ type, fn, capture: Boolean(capture) }); },
    removeEventListener(type, fn, capture = false) {
      const cap = Boolean(capture);
      for (let i = docListeners.length - 1; i >= 0; i--) {
        if (docListeners[i].type === type && docListeners[i].fn === fn && docListeners[i].capture === cap) {
          docListeners.splice(i, 1);
        }
      }
    },
    dispatchEvent(evt) { return dispatchDOMEvent(doc, evt); }
  };

  if (options.withStartViewTransition) {
    doc.startViewTransition = (cb) => {
      cb();
      return { finished: Promise.resolve() };
    };
  }

  const lsWrites = [];
  const lsStore = new Map();
  const localStorageMock = {
    getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => {
      lsWrites.push({ key: String(k), value: String(v) });
      lsStore.set(String(k), String(v));
    },
    removeItem: (k) => { lsStore.delete(k); },
    clear: () => { lsStore.clear(); }
  };

  const today = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const futureDate = new Date(today.getTime() + 5 * 86400000);
  const futureStr = `${futureDate.getFullYear()}-${pad(futureDate.getMonth() + 1)}-${pad(futureDate.getDate())}`;

  const tasks = JSON.parse(JSON.stringify(options.tasks || [
    { id: 't-today-1', title: 'Write quarterly check-in', priority: 'high', dueDate: todayStr, status: 'todo', createdAt: '2026-11-28T08:00:00Z' },
    { id: 't-today-2', title: 'Reply to client email', priority: 'medium', dueDate: todayStr, status: 'in-progress', createdAt: '2026-11-28T08:30:00Z' },
    { id: 't-up-1', title: 'Plan December sprint', priority: 'medium', dueDate: futureStr, status: 'todo', createdAt: '2026-11-28T09:00:00Z' },
    { id: 't-done-1', title: 'Review budget sheet', priority: 'low', dueDate: todayStr, status: 'done', createdAt: '2026-11-28T07:00:00Z' },
    { id: 't-done-2', title: 'Archive old notes', priority: 'low', dueDate: '', status: 'done', createdAt: '2026-11-28T06:00:00Z' }
  ]));

  const scrollToCalls = [];
  const win = {
    innerWidth: options.innerWidth !== undefined ? options.innerWidth : 390,
    innerHeight: options.innerHeight !== undefined ? options.innerHeight : 844,
    scrollX: 0,
    scrollY: 0,
    localStorage: localStorageMock,
    navigator: { language: 'en' },
    location: { reload() {} },
    scrollTo(x, y) {
      scrollToCalls.push({ x, y });
      win.scrollX = x;
      win.scrollY = y;
    },
    escapeHTML(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    },
    getLocalDateStr() { return todayStr; },
    lucide: { createIcons() {} },
    matchMedia(q) {
      return {
        matches: q.includes('768px') ? win.innerWidth <= 768 : false,
        addEventListener() {},
        addListener() {}
      };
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
    },
    MJStorage: {
      getData(col) { return col === 'mj_tasks' ? tasks.map((t) => ({ ...t })) : []; },
      getItem(col, id) { return col === 'mj_tasks' ? (tasks.find((t) => t.id === id) || null) : null; },
      addItem(col, item) {
        if (col !== 'mj_tasks') return null;
        const created = { ...item, id: 't-new-' + (tasks.length + 1), createdAt: new Date().toISOString() };
        tasks.push(created);
        return created;
      },
      updateItem(col, id, patch) {
        if (col !== 'mj_tasks') return null;
        const t = tasks.find((x) => x.id === id);
        if (!t) return null;
        Object.assign(t, patch);
        return t;
      },
      deleteItem(col, id) {
        if (col !== 'mj_tasks') return;
        const idx = tasks.findIndex((x) => x.id === id);
        if (idx !== -1) tasks.splice(idx, 1);
      }
    },
    App: {
      showToast() {},
      confirmDelete(cb) { cb(); },
      openLayer() {},
      closeLayer() { return false; }
    }
  };
  winRef = win;
  win.window = win;
  win.document = doc;

  const sandbox = {
    window: win,
    document: doc,
    localStorage: localStorageMock,
    navigator: win.navigator,
    console: { log() {}, warn() {}, error() {} },
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Map,
    Set,
    parseInt,
    parseFloat,
    isNaN,
    setTimeout,
    clearTimeout,
    globalThis: win,
    Event: function Event(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
    },
    CustomEvent: function CustomEvent(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.detail = init.detail;
    },
    module: { exports: {} }
  };

  vm.createContext(sandbox);
  const loadModule = (rel) => vm.runInContext(readRel(rel), sandbox, { filename: path.join(ROOT, rel) });

  loadModule('js/i18n.js');
  if (options.withThemedSelect !== false) loadModule('js/themed-select.js');
  if (options.withQuickCapture !== false) {
    loadModule('js/quick-parse.js');
    loadModule('js/quick-capture.js');
  }
  if (options.withMobileNav !== false) loadModule('js/mobile-nav.js');
  loadModule('js/tasks.js');

  if (win.MobileNav && typeof win.MobileNav.init === 'function') win.MobileNav.init();
  win.Tasks.init();
  win.Tasks.render();

  function cleanup() {
    if (win.QuickCapture && typeof win.QuickCapture._resetForTesting === 'function') {
      win.QuickCapture._resetForTesting();
    }
    if (win.Tasks && typeof win.Tasks._resetGroupStateForTesting === 'function') {
      win.Tasks._resetGroupStateForTesting();
    }
    if (win.ThemedSelect && typeof win.ThemedSelect._resetForTesting === 'function') {
      win.ThemedSelect._resetForTesting();
    }
    if (win.MobileNav && typeof win.MobileNav._resetForTesting === 'function') {
      win.MobileNav._resetForTesting();
    }
  }

  return {
    window: win,
    document: doc,
    tasks,
    lsWrites,
    scrollToCalls,
    todayStr,
    cleanup
  };
}

function getGroupState(doc, groupId) {
  const header = doc.querySelector(`.mobile-group-header[data-target="${groupId}"]`);
  const items = doc.getElementById(groupId);
  return {
    header,
    items,
    headerCollapsed: Boolean(header && header.classList.contains('collapsed')),
    itemsCollapsed: Boolean(items && items.classList.contains('collapsed')),
    ariaExpanded: header ? header.getAttribute('aria-expanded') : null
  };
}

// ============================================================================
// Tests
// ============================================================================

test('Tasks mobile groups default to Today open, Upcoming open, Done collapsed without localStorage writes', () => {
  const h = createTasksEnv();
  try {
    const doc = h.document;
    const today = getGroupState(doc, 'group-tasks-today');
    const upcoming = getGroupState(doc, 'group-tasks-upcoming');
    const done = getGroupState(doc, 'group-tasks-done');

    assert.ok(today.header && today.items);
    assert.equal(today.headerCollapsed, false);
    assert.equal(today.itemsCollapsed, false);
    assert.equal(today.ariaExpanded, 'true');

    assert.ok(upcoming.header && upcoming.items);
    assert.equal(upcoming.headerCollapsed, false);
    assert.equal(upcoming.itemsCollapsed, false);
    assert.equal(upcoming.ariaExpanded, 'true');

    assert.ok(done.header && done.items);
    assert.equal(done.headerCollapsed, true);
    assert.equal(done.itemsCollapsed, true);
    assert.equal(done.ariaExpanded, 'false');

    // No group state persisted to localStorage
    const groupWrites = h.lsWrites.filter((w) => w.key.includes('group') || w.value.includes('group-tasks'));
    assert.equal(groupWrites.length, 0, 'Group expanded/collapsed state must never persist to localStorage');

    const tasksSrc = readRel('js/tasks.js');
    assert.equal(tasksSrc.includes('localStorage'), false, 'js/tasks.js must not use localStorage');
    assert.equal(EMOJI_REGEX.test(tasksSrc), false, 'js/tasks.js must contain zero emojis');
  } finally {
    h.cleanup();
  }
});

test('Checkbox change preserves expanded Done group, collapsed Upcoming group, active checkbox focus, and scroll positions across re-render', () => {
  const h = createTasksEnv({ simulateScrollResetOnInnerHTML: true });
  try {
    const doc = h.document;
    const win = h.window;
    const section = doc.getElementById('section-tasks');
    const mainContent = doc.getElementById('main-content');

    // Expand Done and collapse Upcoming via MobileNav group header clicks
    getGroupState(doc, 'group-tasks-done').header.click();
    getGroupState(doc, 'group-tasks-upcoming').header.click();

    assert.equal(getGroupState(doc, 'group-tasks-done').headerCollapsed, false);
    assert.equal(getGroupState(doc, 'group-tasks-done').itemsCollapsed, false);
    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');

    assert.equal(getGroupState(doc, 'group-tasks-upcoming').headerCollapsed, true);
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').itemsCollapsed, true);
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').ariaExpanded, 'false');

    // Set non-zero scroll positions on container, #main-content, and window
    section.scrollTop = 185;
    mainContent.scrollTop = 340;
    win.scrollX = 0;
    win.scrollY = 460;

    // Toggle a Today task checkbox to Done
    const checkboxBefore = section.querySelector('.task-item[data-id="t-today-1"] .task-checkbox');
    assert.ok(checkboxBefore);
    checkboxBefore.focus();
    checkboxBefore.checked = true;
    checkboxBefore.dispatchEvent({ type: 'change', bubbles: true });

    // Done remains expanded and Upcoming remains collapsed!
    const doneAfter = getGroupState(doc, 'group-tasks-done');
    const upcomingAfter = getGroupState(doc, 'group-tasks-upcoming');
    const todayAfter = getGroupState(doc, 'group-tasks-today');

    assert.equal(doneAfter.headerCollapsed, false, 'Done header must stay expanded after checkbox toggle');
    assert.equal(doneAfter.itemsCollapsed, false, 'Done items must stay expanded after checkbox toggle');
    assert.equal(doneAfter.ariaExpanded, 'true');
    assert.ok(doneAfter.items.querySelector('.task-item[data-id="t-today-1"]'), 'toggled task moved into Done group');

    assert.equal(upcomingAfter.headerCollapsed, true, 'Upcoming header must stay collapsed after checkbox toggle');
    assert.equal(upcomingAfter.itemsCollapsed, true, 'Upcoming items must stay collapsed after checkbox toggle');
    assert.equal(upcomingAfter.ariaExpanded, 'false');

    assert.equal(todayAfter.headerCollapsed, false, 'Today header must stay expanded');
    assert.equal(todayAfter.ariaExpanded, 'true');

    // Focus stays on the same task's .task-checkbox element (even after moving groups!)
    const checkboxAfter = section.querySelector('.task-item[data-id="t-today-1"] .task-checkbox');
    assert.ok(checkboxAfter);
    assert.notEqual(checkboxAfter, checkboxBefore, 're-render replaced DOM nodes');
    assert.equal(doc.activeElement, checkboxAfter, 'activeElement must stay on toggled task checkbox after re-render');
    assert.equal(Boolean(checkboxAfter._lastFocusOpts && checkboxAfter._lastFocusOpts.preventScroll), true, 'refocus must pass preventScroll: true');

    // Scroll positions are restored and not reset to 0
    assert.equal(section.scrollTop, 185, 'section container scrollTop must be preserved');
    assert.equal(mainContent.scrollTop, 340, '#main-content scrollTop must be preserved');
    assert.equal(win.scrollY, 460, 'window scrollY must be preserved');

    // Unchecking a task inside expanded Done keeps Done expanded and refocuses that checkbox in Today
    const doneCheckbox = section.querySelector('.task-item[data-id="t-today-1"] .task-checkbox');
    doneCheckbox.checked = false;
    doneCheckbox.dispatchEvent({ type: 'change', bubbles: true });

    assert.equal(getGroupState(doc, 'group-tasks-done').headerCollapsed, false);
    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(
      doc.activeElement,
      section.querySelector('.task-item[data-id="t-today-1"] .task-checkbox'),
      'focus must follow unchecked task checkbox back to Today group'
    );

    // Zero localStorage persistence
    assert.equal(h.lsWrites.filter((w) => w.key.includes('group') || w.value.includes('group-tasks')).length, 0);
  } finally {
    h.cleanup();
  }
});

test('Second render paths (status-badge, sort, filter, add/cancel form, startViewTransition) preserve group state; _resetGroupStateForTesting() restores defaults', () => {
  const h = createTasksEnv({ withStartViewTransition: true });
  try {
    const doc = h.document;
    const { Tasks, ThemedSelect } = h.window;
    const section = doc.getElementById('section-tasks');

    // Toggle DOM state: expand Done, collapse Today, keep Upcoming open
    getGroupState(doc, 'group-tasks-done').header.click();
    getGroupState(doc, 'group-tasks-today').header.click();

    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'false');
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').ariaExpanded, 'true');

    // 1. Clicking .status-badge cycles status and re-renders via startViewTransition
    const statusBadge = section.querySelector('.task-item[data-id="t-up-1"] .status-badge');
    assert.ok(statusBadge);
    statusBadge.click();

    assert.equal(getGroupState(doc, 'group-tasks-done').headerCollapsed, false, 'Done stays expanded on status-badge click');
    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-today').headerCollapsed, true, 'Today stays collapsed on status-badge click');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'false');

    // 2. Changing #sort-select preserves expanded/collapsed groups and stays enhanced via ThemedSelect
    const sortSel = doc.getElementById('sort-select');
    assert.ok(sortSel.parentElement.classList.contains('themed-select'));
    ThemedSelect.open(sortSel);
    doc.querySelector('.themed-select-option[data-value="priority"]').click();

    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'false');
    assert.ok(doc.getElementById('sort-select').parentElement.classList.contains('themed-select'));

    // 3. Switching filter away from 'all' and back to 'all' preserves state
    section.querySelector('.filter-btn[data-filter="todo"]').click();
    assert.equal(section.querySelectorAll('.mobile-group-header').length, 0);
    section.querySelector('.filter-btn[data-filter="all"]').click();

    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'false');
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').ariaExpanded, 'true');

    // 4. Opening task edit form (.edit-btn -> #task-priority) and cancelling (#cancel-task), plus QuickCapture save via #add-task-btn, preserve group state
    section.querySelector('.task-item[data-id="t-up-1"] .edit-btn').click();
    assert.ok(doc.getElementById('task-priority').parentElement.classList.contains('themed-select'));
    doc.getElementById('cancel-task').click();

    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'false');

    doc.getElementById('add-task-btn').click();
    const qcSheet = doc.getElementById('quick-capture-sheet');
    assert.ok(qcSheet && qcSheet.classList.contains('active'), '#add-task-btn on mobile must open QuickCapture sheet');
    const qcTitle = doc.getElementById('qc-sheet-title');
    qcTitle.value = 'Quick captured task';
    doc.getElementById('qc-sheet-add').disabled = false;
    doc.getElementById('qc-sheet-add').click();
    h.window.QuickCapture.close();

    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true', 'Done stays expanded across QuickCapture save');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'false', 'Today stays collapsed across QuickCapture save');
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').ariaExpanded, 'true');

    // 5. _resetGroupStateForTesting() resets back to defaults even when stale DOM had Done open and Today closed
    Tasks._resetGroupStateForTesting();
    Tasks.render();

    assert.equal(getGroupState(doc, 'group-tasks-today').headerCollapsed, false, 'Today resets to expanded');
    assert.equal(getGroupState(doc, 'group-tasks-today').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').headerCollapsed, false, 'Upcoming resets to expanded');
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-done').headerCollapsed, true, 'Done resets to collapsed');
    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'false');
  } finally {
    h.cleanup();
  }
});

test('Tasks syncGroupStateFromDom works even when DOM classes/aria are toggled directly without MobileNav', () => {
  const h = createTasksEnv({ withMobileNav: false, withThemedSelect: false });
  try {
    const doc = h.document;
    const section = doc.getElementById('section-tasks');

    // Manually toggle Done open and Upcoming closed directly in DOM
    const doneState = getGroupState(doc, 'group-tasks-done');
    doneState.header.classList.remove('collapsed');
    doneState.header.setAttribute('aria-expanded', 'true');
    doneState.items.classList.remove('collapsed');

    const upState = getGroupState(doc, 'group-tasks-upcoming');
    upState.header.classList.add('collapsed');
    upState.header.setAttribute('aria-expanded', 'false');
    upState.items.classList.add('collapsed');

    const cb = section.querySelector('.task-item[data-id="t-today-1"] .task-checkbox');
    cb.checked = true;
    cb.dispatchEvent({ type: 'change', bubbles: true });

    assert.equal(getGroupState(doc, 'group-tasks-done').headerCollapsed, false);
    assert.equal(getGroupState(doc, 'group-tasks-done').ariaExpanded, 'true');
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').headerCollapsed, true);
    assert.equal(getGroupState(doc, 'group-tasks-upcoming').ariaExpanded, 'false');
  } finally {
    h.cleanup();
  }
});
