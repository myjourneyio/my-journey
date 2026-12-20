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
// Lightweight Fake DOM + History + Storage + VM Harness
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
    const matchChain = (node, idx) => {
      if (!matchesCompound(node, chain[idx].compound)) return false;
      if (idx === 0) return true;
      const op = chain[idx].op;
      if (op === '>') return Boolean(node.parentNode && matchChain(node.parentNode, idx - 1));
      let anc = node.parentNode;
      while (anc && anc.nodeType === 1) {
        if (matchChain(anc, idx - 1)) return true;
        anc = anc.parentNode;
      }
      return false;
    };
    if (matchChain(el, chain.length - 1)) return true;
  }
  return false;
}

function createFakeDOM(htmlSource) {
  let activeElement = null;
  let htmlEl = null;
  const docListeners = [];

  class FakeClassList {
    constructor(el) { this.el = el; }
    _list() {
      const raw = this.el._attrs.class || '';
      return raw ? raw.trim().split(/\s+/).filter(Boolean) : [];
    }
    _save(arr) {
      if (arr.length === 0) delete this.el._attrs.class;
      else this.el._attrs.class = arr.join(' ');
    }
    add(...names) {
      const set = new Set(this._list());
      for (const n of names) if (n) set.add(String(n));
      this._save(Array.from(set));
    }
    remove(...names) {
      const removeSet = new Set(names.map(String));
      this._save(this._list().filter((c) => !removeSet.has(c)));
    }
    toggle(name, force) {
      const has = this.contains(name);
      const next = force !== undefined ? Boolean(force) : !has;
      if (next) this.add(name);
      else this.remove(name);
      return next;
    }
    contains(name) { return this._list().includes(String(name)); }
  }

  class FakeElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'div').toUpperCase();
      this._attrs = {};
      this.childNodes = [];
      this.parentNode = null;
      this._listeners = [];
      this._text = '';
      this._value = '';
      this._checked = false;
      this._selected = false;
      this._inert = false;
      this.style = createStyleObj('');
      this.classList = new FakeClassList(this);
      this.dataset = new Proxy({}, {
        get: (_t, prop) => {
          const attr = 'data-' + camelToKebab(String(prop));
          return this._attrs[attr];
        },
        set: (_t, prop, val) => {
          const attr = 'data-' + camelToKebab(String(prop));
          this._attrs[attr] = String(val);
          return true;
        },
        deleteProperty: (_t, prop) => {
          const attr = 'data-' + camelToKebab(String(prop));
          delete this._attrs[attr];
          return true;
        }
      });
    }

    get id() { return this._attrs.id || ''; }
    set id(v) { this._attrs.id = String(v); }
    get className() { return this._attrs.class || ''; }
    set className(v) { this._attrs.class = String(v || ''); }
    get hidden() { return Object.prototype.hasOwnProperty.call(this._attrs, 'hidden'); }
    set hidden(v) {
      if (v) this._attrs.hidden = '';
      else delete this._attrs.hidden;
    }
    get disabled() { return Object.prototype.hasOwnProperty.call(this._attrs, 'disabled'); }
    set disabled(v) {
      if (v) this._attrs.disabled = '';
      else delete this._attrs.disabled;
    }
    get inert() { return Boolean(this._inert); }
    set inert(v) {
      this._inert = Boolean(v);
      if (this._inert) this._attrs.inert = '';
      else delete this._attrs.inert;
    }
    get checked() { return Boolean(this._checked); }
    set checked(v) { this._checked = Boolean(v); }
    get selected() { return Boolean(this._selected); }
    set selected(v) { this._selected = Boolean(v); }
    get value() {
      if (this.tagName === 'SELECT') {
        const opts = this.querySelectorAll('option');
        const sel = opts.find((o) => o.selected);
        if (sel) return sel.value;
        return this._value || (opts[0] ? opts[0].value : '');
      }
      return this._value;
    }
    set value(v) {
      this._value = v == null ? '' : String(v);
      if (this.tagName === 'SELECT') {
        const opts = this.querySelectorAll('option');
        for (const o of opts) o.selected = (o.value === this._value);
      }
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === htmlEl) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const idx = sibs.indexOf(this);
      return idx !== -1 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
    }
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const idx = sibs.indexOf(this);
      return idx > 0 ? sibs[idx - 1] : null;
    }
    get innerHTML() { return this._rawHtml || ''; }
    set innerHTML(html) {
      this._rawHtml = String(html || '');
      this.childNodes = [];
      this._text = '';
      if (this._rawHtml) parseHTMLInto(this._rawHtml, this);
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._text || '';
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      this._rawHtml = '';
      this._text = v == null ? '' : String(v);
    }
    get innerText() { return this.textContent; }
    set innerText(v) { this.textContent = v; }
    get attributes() {
      return Object.entries(this._attrs).map(([name, value]) => ({ name, value }));
    }

    setAttribute(name, value) {
      const k = String(name).toLowerCase();
      if (k === 'style') {
        this.style.cssText = String(value);
        this._attrs.style = String(value);
        return;
      }
      if (k === 'value') this._value = String(value);
      if (k === 'checked') this._checked = true;
      if (k === 'selected') this._selected = true;
      if (k === 'inert') this._inert = true;
      this._attrs[k] = value === undefined ? '' : String(value);
    }
    getAttribute(name) {
      const k = String(name).toLowerCase();
      if (k === 'inert' && this._inert && !Object.prototype.hasOwnProperty.call(this._attrs, 'inert')) return '';
      return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
    }
    hasAttribute(name) {
      const k = String(name).toLowerCase();
      if (k === 'inert' && this._inert) return true;
      return Object.prototype.hasOwnProperty.call(this._attrs, k);
    }
    removeAttribute(name) {
      const k = String(name).toLowerCase();
      if (k === 'checked') this._checked = false;
      if (k === 'selected') this._selected = false;
      if (k === 'inert') this._inert = false;
      delete this._attrs[k];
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
    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode && typeof newNode.parentNode.removeChild === 'function') {
        newNode.parentNode.removeChild(newNode);
      }
      const idx = this.childNodes.indexOf(refNode);
      if (idx === -1) return this.appendChild(newNode);
      newNode.parentNode = this;
      this.childNodes.splice(idx, 0, newNode);
      return newNode;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      for (const child of this.childNodes) {
        if (child === node) return true;
        if (child.nodeType === 1 && child.contains(node)) return true;
      }
      return false;
    }
    matches(sel) { return matchesSimpleOrComplex(this, sel); }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSimpleOrComplex(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const results = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (matchesSimpleOrComplex(child, sel)) results.push(child);
            walk(child);
          }
        }
      };
      walk(this);
      return results;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn) { this._listeners.push({ type, fn }); }
    removeEventListener(type, fn) {
      this._listeners = this._listeners.filter((l) => !(l.type === type && l.fn === fn));
    }
    dispatchEvent(evt) { return dispatchDOMEvent(this, evt); }
    click() {
      if (this.tagName === 'INPUT' && this._attrs.type === 'checkbox') {
        this._checked = !this._checked;
      }
      dispatchDOMEvent(this, { type: 'click', bubbles: true, cancelable: true });
    }
    focus() { activeElement = this; }
    blur() { if (activeElement === this) activeElement = bodyEl; }
    scrollIntoView() {}
    getBoundingClientRect() {
      return { top: 0, left: 0, bottom: 44, right: 200, width: 200, height: 44 };
    }
  }

  class FakeTextNode {
    constructor(text) {
      this.nodeType = 3;
      this._text = String(text || '');
      this.parentNode = null;
    }
    get textContent() { return this._text; }
    set textContent(v) { this._text = String(v || ''); }
  }

  function parseHTMLInto(html, rootParent) {
    const stack = [rootParent];
    let i = 0;
    const len = html.length;
    while (i < len) {
      const lt = html.indexOf('<', i);
      if (lt === -1) {
        const txt = decodeEntities(html.slice(i));
        if (txt) stack[stack.length - 1].appendChild(new FakeTextNode(txt));
        break;
      }
      if (lt > i) {
        const txt = decodeEntities(html.slice(i, lt));
        if (txt) stack[stack.length - 1].appendChild(new FakeTextNode(txt));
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
        const end = html.indexOf('>', lt + 2);
        if (end === -1) break;
        const closeTag = html.slice(lt + 2, end).trim().toLowerCase();
        for (let s = stack.length - 1; s >= 1; s--) {
          if (stack[s].tagName.toLowerCase() === closeTag) {
            stack.length = s;
            break;
          }
        }
        i = end + 1;
        continue;
      }

      let j = lt + 1;
      let q = null;
      while (j < len) {
        const c = html[j];
        if (q) { if (c === q) q = null; }
        else if (c === '"' || c === "'") { q = c; }
        else if (c === '>') { break; }
        j++;
      }
      if (j >= len) break;

      const rawTag = html.slice(lt + 1, j).trim();
      const selfClosing = rawTag.endsWith('/');
      const bodyStr = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
      const spaceIdx = bodyStr.search(/\s/);
      const tagName = (spaceIdx === -1 ? bodyStr : bodyStr.slice(0, spaceIdx)).toLowerCase();
      const attrStr = spaceIdx === -1 ? '' : bodyStr.slice(spaceIdx + 1);
      const el = new FakeElement(tagName);

      if (attrStr) {
        const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
        let m;
        while ((m = attrRegex.exec(attrStr)) !== null) {
          const name = m[1].toLowerCase();
          const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
          el.setAttribute(name, decodeEntities(val));
        }
      }

      stack[stack.length - 1].appendChild(el);
      i = j + 1;

      if (!selfClosing && (tagName === 'script' || tagName === 'style')) {
        const closeMarker = '</' + tagName + '>';
        const closeIdx = html.toLowerCase().indexOf(closeMarker, i);
        if (closeIdx !== -1) {
          i = closeIdx + closeMarker.length;
          continue;
        }
      }
      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        stack.push(el);
      }
    }
  }

  function dispatchDOMEvent(target, rawEvt) {
    const evt = typeof rawEvt === 'object' && rawEvt !== null ? rawEvt : { type: String(rawEvt) };
    if (evt.bubbles === undefined) evt.bubbles = true;
    evt.target = target;
    evt.defaultPrevented = false;
    evt._propagationStopped = false;
    evt._immediateStopped = false;
    evt.preventDefault = () => { evt.defaultPrevented = true; };
    evt.stopPropagation = () => { evt._propagationStopped = true; };
    evt.stopImmediatePropagation = () => { evt._immediateStopped = true; evt._propagationStopped = true; };

    const pathNodes = [];
    let cur = target;
    while (cur && cur.nodeType === 1) {
      pathNodes.push(cur);
      cur = cur.parentNode;
    }

    for (const l of docListeners.slice()) {
      if (l.type === evt.type && l.capture) {
        evt.currentTarget = doc;
        l.fn(evt);
        if (evt._immediateStopped) return !evt.defaultPrevented;
      }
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
  parseHTMLInto(htmlSource, rootDoc);
  htmlEl = rootDoc.querySelector('html') || new FakeElement('html');
  const headEl = rootDoc.querySelector('head') || new FakeElement('head');
  const bodyEl = rootDoc.querySelector('body') || new FakeElement('body');

  const doc = {
    nodeType: 9,
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    visibilityState: 'visible',
    hidden: false,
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
    addEventListener(type, fn, capture = false) {
      docListeners.push({ type, fn, capture: Boolean(capture) });
    },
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

  return { document: doc };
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
      stack.push({ state: clone(state), url: url !== undefined ? String(url) : '' });
      cursor = stack.length - 1;
    },
    replaceState(state, _title, url) {
      const prevUrl = stack[cursor] ? stack[cursor].url : '';
      stack[cursor] = { state: clone(state), url: url !== undefined ? String(url) : prevUrl };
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
    ...JSON.parse(JSON.stringify(seed))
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
        createdAt: item.createdAt || '2026-11-29T10:00:00.000Z'
      };
      if (!collections[col]) collections[col] = [];
      collections[col].push(created);
      return JSON.parse(JSON.stringify(created));
    },
    updateItem(col, id, updates) {
      const list = collections[col] || [];
      const idx = list.findIndex((i) => i.id === id);
      if (idx === -1) return null;
      list[idx] = { ...list[idx], ...JSON.parse(JSON.stringify(updates)), updatedAt: '2026-11-29T11:00:00.000Z' };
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

function createBatchEHarness(options = {}) {
  const { document: doc } = createFakeDOM(INDEX_HTML);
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

  let reducedMotionMatch = Boolean(options.reducedMotionMatch);
  const toasts = [];
  const pad = (n) => String(n).padStart(2, '0');
  const formatLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const win = {
    innerWidth: options.innerWidth !== undefined ? options.innerWidth : 390,
    innerHeight: options.innerHeight !== undefined ? options.innerHeight : 844,
    scrollX: 0,
    scrollY: 0,
    localStorage: localStorageMock,
    navigator: { language: options.locale || 'en' },
    location: { reload() {} },
    scrollTo(x, y) { win.scrollX = x; win.scrollY = y; },
    escapeHTML(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    },
    sanitizeHTML(s) { return String(s || ''); },
    getLocalDateStr: formatLocal,
    formatLocalDate: formatLocal,
    lucide: { createIcons() {} },
    setReducedMotionMatch(val) { reducedMotionMatch = Boolean(val); },
    matchMedia(q) {
      if (q.includes('prefers-reduced-motion')) {
        return { matches: reducedMotionMatch, addEventListener() {}, addListener() {} };
      }
      return { matches: q.includes('768px') ? win.innerWidth <= 768 : false, addEventListener() {}, addListener() {} };
    },
    getComputedStyle(el) {
      if (!el) return { display: 'none', visibility: 'hidden', zIndex: '0' };
      if (el.id === 'mobile-fab' && win.innerWidth <= 768) {
        return {
          display: el.classList && el.classList.contains('hidden') ? 'none' : 'flex',
          visibility: 'visible',
          zIndex: (el.style && el.style.zIndex) || '92'
        };
      }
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

  win.history = createFakeHistory(win);
  win.MJStorage = createFakeStorage(options.storageSeed || {});

  win.Quill = function FakeQuill(selector) {
    const el = typeof selector === 'string' ? doc.querySelector(selector) : selector;
    this.root = el || doc.createElement('div');
    this._handlers = {};
    this.on = (evt, fn) => {
      if (!this._handlers[evt]) this._handlers[evt] = [];
      this._handlers[evt].push(fn);
    };
    this.setText = (txt, source = 'api') => {
      this.root.textContent = txt || '';
      (this._handlers['text-change'] || []).forEach((fn) => fn(null, null, source));
    };
    this.getText = () => this.root.textContent || '';
    this.update = () => {};
    this.clipboard = { convert: (h) => h };
    this.setContents = (d, source = 'api') => {
      this.root.innerHTML = typeof d === 'string' ? d : '';
      (this._handlers['text-change'] || []).forEach((fn) => fn(null, null, source));
    };
    this.history = { clear() {} };
    this.focus = () => { if (this.root && this.root.focus) this.root.focus(); };
  };

  const fakeSetTimeout = (fn, delay = 0) => {
    const id = timerSeq++;
    timers.push({ id, fn, delay, cleared: false });
    return id;
  };
  const fakeClearTimeout = (id) => {
    const t = timers.find((item) => item.id === id);
    if (t) t.cleared = true;
  };

  win.window = win;
  win.document = doc;
  win.localStorage = localStorageMock;

  const sandbox = {
    window: win,
    document: doc,
    localStorage: localStorageMock,
    navigator: win.navigator,
    Quill: win.Quill,
    CustomEvent: function CustomEvent(type, init) {
      return { type, detail: init ? init.detail : undefined };
    },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: () => timerSeq++,
    clearInterval: () => {},
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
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
  const loadModule = (rel) => vm.runInContext(readRel(rel), sandbox, { filename: path.join(ROOT, rel) });

  const modules = options.modules || [
    'js/i18n.js',
    'js/folders.js',
    'js/search.js',
    'js/ai-provider.js',
    'js/ai-notes.js',
    'js/ai-assistant.js',
    'js/reminders.js',
    'js/settings.js',
    'js/braindump.js',
    'js/goals.js',
    'js/tasks.js',
    'js/progress.js',
    'js/journal.js',
    'js/calendar.js',
    'js/dashboard.js',
    'js/themed-select.js',
    'js/quick-parse.js',
    'js/quick-capture.js',
    'js/app.js',
    'js/mobile-nav.js'
  ];
  modules.forEach(loadModule);

  const origShowToast = win.App.showToast;
  win.App.showToast = (message, type = 'info', toastOpts) => {
    toasts.push({ message, type, options: toastOpts });
    return origShowToast(message, type, toastOpts);
  };

  if (options.initApp !== false) {
    win.Settings.init();
    win.AINotes.init();
    win.App.init();
  }

  return {
    win,
    doc,
    toasts,
    timers,
    flushTimers() {
      const pending = timers.splice(0, timers.length);
      for (const t of pending) {
        if (!t.cleared && typeof t.fn === 'function') t.fn();
      }
    }
  };
}

// ============================================================================
// 1. Service Worker, Self-Hosted Arabic Font, and CSS Invariants
// ============================================================================

test('Batch E SW & Fonts: sw.js v89 precaches Noto Naskh Arabic woff2 files with valid wOF2 bytes and expected size', () => {
  const swSrc = readRel('sw.js');
  const cacheMatch = swSrc.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(cacheMatch && cacheMatch[1] === 'my-journey-v595', 'sw.js CACHE_NAME must be my-journey-v595');

  const fontFiles = [
    './fonts/noto-naskh-arabic-400.woff2',
    './fonts/noto-naskh-arabic-700.woff2'
  ];

  for (const rel of fontFiles) {
    assert.ok(swSrc.includes(`'${rel}'`), `sw.js ASSETS must precache ${rel}`);
    const fullPath = path.join(ROOT, rel.replace('./', ''));
    assert.ok(fs.existsSync(fullPath), `${rel} must exist on disk`);
    const buf = fs.readFileSync(fullPath);
    assert.equal(buf.slice(0, 4).toString('ascii'), 'wOF2', `${rel} must start with wOF2 magic bytes`);
    assert.ok(buf.length >= 40 * 1024 && buf.length <= 65 * 1024, `${rel} size (${buf.length}) must be within 40-65KB`);
  }
});

test('Batch E Fonts & Variables CSS: Noto Naskh Arabic @font-face, :lang(ar), motion tokens, and --backdrop-scrim', () => {
  const fontsCss = readRel('css/fonts.css');
  assert.match(fontsCss, /font-family:\s*'Noto Naskh Arabic'[\s\S]*?font-weight:\s*400[\s\S]*?noto-naskh-arabic-400\.woff2/);
  assert.match(fontsCss, /font-family:\s*'Noto Naskh Arabic'[\s\S]*?font-weight:\s*700[\s\S]*?noto-naskh-arabic-700\.woff2/);

  const varsCss = readRel('css/variables.css');
  assert.match(varsCss, /:lang\(ar\)\s*\{[^}]*--font-body:[^}]*'Noto Naskh Arabic'[^}]*--font-heading:[^}]*'Noto Naskh Arabic'/s);

  const requiredTokens = [
    '--motion-fast:',
    '--motion-in:',
    '--motion-out:',
    '--ease-out:',
    '--ease-in-out:',
    '--backdrop-scrim:'
  ];
  for (const token of requiredTokens) {
    assert.ok(varsCss.includes(token), `css/variables.css must define ${token}`);
  }
  assert.ok((varsCss.match(/--backdrop-scrim:/g) || []).length >= 4, 'css/variables.css must define light, dark, and high-contrast --backdrop-scrim values');
});

test('Batch E CSS invariants: reduced-motion blocks, transition-delay reset, mobile.css single media block, zero 26px, scrim & toast lift', () => {
  const compCss = readRel('css/components.css');
  const mobileCss = readRel('css/mobile.css');

  const compReducedMatches = compCss.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g) || [];
  assert.equal(compReducedMatches.length, 3, 'css/components.css must have exactly 3 prefers-reduced-motion blocks');

  const mobileReducedMatches = mobileCss.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g) || [];
  assert.equal(mobileReducedMatches.length, 0, 'css/mobile.css must have 0 prefers-reduced-motion blocks');

  const mediaReducedSection = compCss.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{\s*\*[\s\S]*?\n\}/);
  assert.ok(mediaReducedSection && mediaReducedSection[0].includes('transition-delay: 0s !important;'), 'media reduced-motion block must reset transition-delay: 0s !important');

  const attrReducedSection = compCss.match(/\[data-reduced-motion="true"\]\s*\*[\s\S]*?\}/);
  assert.ok(attrReducedSection && attrReducedSection[0].includes('transition-delay: 0s !important;'), 'data-reduced-motion block must reset transition-delay: 0s !important');

  assert.match(compCss, /\.quick-capture-scrim\s*\{[^}]*background:\s*var\(--backdrop-scrim/s);

  const mobileMedia768 = mobileCss.match(/@media\s*\(\s*max-width:\s*768px\s*\)/g) || [];
  assert.equal(mobileMedia768.length, 1, 'css/mobile.css must have a single @media (max-width: 768px) block');
  assert.equal(/\b26px\b/.test(mobileCss), false, 'css/mobile.css must contain zero 26px occurrences');

  let depth = 0;
  let topLevelBlocks = 0;
  for (let i = 0; i < mobileCss.length; i++) {
    if (mobileCss[i] === '{') {
      if (depth === 0) topLevelBlocks++;
      depth++;
    } else if (mobileCss[i] === '}') {
      depth--;
      assert.ok(depth >= 0, 'css/mobile.css braces must never go negative');
    }
  }
  assert.equal(depth, 0, 'css/mobile.css braces must be balanced');
  assert.equal(topLevelBlocks, 1, 'css/mobile.css must have a single top-level media block');

  assert.ok(
    mobileCss.includes('body:has(#quick-capture-sheet.active) .toast-container') &&
    mobileCss.includes('body.qc-sheet-open .toast-container'),
    'css/mobile.css must lift .toast-container above #quick-capture-sheet.active and body.qc-sheet-open'
  );
});

// ============================================================================
// 2. Reduced-motion JS Gating
// ============================================================================

test('Batch E Reduced-motion JS gating: App.getScrollBehavior respects dataset and matchMedia, and scrollIntoView calls are gated', () => {
  const { win, doc } = createBatchEHarness({ reducedMotionMatch: false });

  assert.equal(win.App.getScrollBehavior(), 'smooth');

  doc.body.dataset.reducedMotion = 'true';
  assert.equal(win.App.getScrollBehavior(), 'auto');
  delete doc.body.dataset.reducedMotion;

  doc.documentElement.dataset.reducedMotion = 'true';
  assert.equal(win.App.getScrollBehavior(), 'auto');
  delete doc.documentElement.dataset.reducedMotion;

  assert.equal(win.App.getScrollBehavior(), 'smooth');
  win.setReducedMotionMatch(true);
  assert.equal(win.App.getScrollBehavior(), 'auto');

  for (const rel of ['js/dashboard.js', 'js/search.js', 'js/mobile-nav.js']) {
    const src = readRel(rel);
    assert.equal(/behavior\s*:\s*['"]smooth['"]/.test(src), false, `${rel} must not contain ungated behavior: 'smooth'`);
  }
});

// ============================================================================
// 3. P1-14: RTL Stripes, Category Translation vs Custom Categories, AI Settings Toast
// ============================================================================

test('Batch E P1-14: tasks and braindump use logical border-inline-start, default categories translate in AR, custom categories stay literal with dir=auto, and AI settings toast is localized', () => {
  const tasksSrc = readRel('js/tasks.js');
  const braindumpSrc = readRel('js/braindump.js');
  assert.equal(/border-left\s*:/.test(tasksSrc), false, 'js/tasks.js must not use inline border-left');
  assert.equal(/border-left\s*:/.test(braindumpSrc), false, 'js/braindump.js must not use inline border-left');

  const { win, doc, toasts } = createBatchEHarness({
    innerWidth: 1200,
    storageSeed: {
      mj_tasks: [
        { id: 't1', title: 'Work Task', category: 'Work', status: 'todo', priority: 'high' },
        { id: 't2', title: 'Custom Task', category: 'Client Alpha', status: 'todo', priority: 'low' }
      ],
      mj_braindump: [
        { id: 'b1', title: 'List Note', text: 'Note content', color: '#FFF9C4', createdAt: '2026-11-29T10:00:00.000Z' }
      ]
    }
  });

  win.I18n.setLocale('ar');
  win.Tasks.render();

  const tasksHtml = doc.getElementById('section-tasks').innerHTML;
  assert.ok(tasksHtml.includes('border-inline-start: 4px solid'), 'rendered task cards must use logical border-inline-start');
  assert.equal(tasksHtml.includes('border-left:'), false, 'rendered task cards must not include border-left');

  const workAr = win.I18n.t('categories.work');
  assert.ok(tasksHtml.includes(workAr), `AR tasks must translate default Work category to ${workAr}`);
  assert.ok(tasksHtml.includes('dir="auto">Client Alpha<'), 'custom category must keep literal text inside dir="auto"');

  // Verify BrainDump list-view card uses border-inline-start-color
  const braindumpSection = doc.getElementById('section-braindump');
  win.BrainDump.render();
  const listBtn = braindumpSection.querySelector('[data-view="list"]') || braindumpSection.querySelector('.view-toggle-btn[data-mode="list"]');
  if (listBtn) {
    listBtn.click();
  }
  const bdHtml = braindumpSection.innerHTML;
  assert.equal(bdHtml.includes('border-left:'), false, 'rendered braindump HTML must not include border-left');
  if (bdHtml.includes('braindump-list-item')) {
    assert.ok(bdHtml.includes('border-inline-start-color:'), 'braindump list item must use border-inline-start-color');
  }

  // Verify AIProvider uses toast.ai_settings_saved when saving settings
  win.AIProvider.initUI();
  const saveAiBtn = doc.getElementById('save-settings-btn');
  assert.ok(saveAiBtn, '#save-settings-btn must exist');
  const beforeToasts = toasts.length;
  saveAiBtn.click();
  const savedToast = toasts.slice(beforeToasts).find((t) => t.message === win.I18n.t('toast.ai_settings_saved'));
  assert.ok(savedToast, 'AIProvider save must emit localized toast.ai_settings_saved');
});

// ============================================================================
// 4. P2-05: Empty States & CTAs Across All 6 Sections
// ============================================================================

test('Batch E P2-05: Empty states across Tasks, BrainDump, Goals, Progress, Journal, and Calendar render .empty-state-block and trigger create flows', () => {
  // Desktop harness for inline / form flows across all 6 sections
  const desktop = createBatchEHarness({ innerWidth: 1200 });
  const { win, doc } = desktop;

  // 1. Tasks
  win.Tasks.render();
  const tasksCta = doc.querySelector('#section-tasks .empty-state-block .empty-state-cta');
  assert.ok(tasksCta, 'Tasks must render .empty-state-block .empty-state-cta');
  tasksCta.click();
  assert.ok(
    doc.querySelector('#section-tasks .quick-capture-inline.is-expanded') || doc.getElementById('task-title'),
    'Tasks empty CTA must open inline QuickCapture or task form'
  );

  // 2. BrainDump
  win.BrainDump.render();
  const bdCta = doc.querySelector('#section-braindump .empty-state-block .empty-state-cta');
  assert.ok(bdCta, 'BrainDump must render .empty-state-block .empty-state-cta');
  bdCta.click();
  assert.ok(doc.querySelector('#section-braindump #thought-title'), 'BrainDump empty CTA must expand desktop composer');

  // 3. Goals
  win.Goals.render();
  const goalsCta = doc.querySelector('#section-goals .empty-state-block .empty-state-cta');
  assert.ok(goalsCta, 'Goals must render .empty-state-block .empty-state-cta');
  goalsCta.click();
  assert.ok(
    doc.querySelector('#section-goals .quick-capture-inline.is-expanded') || doc.getElementById('goal-title'),
    'Goals empty CTA must open inline QuickCapture or goal form'
  );

  // 4. Progress (both habits empty and goals empty)
  win.Progress.render();
  const habitCta = doc.querySelector('#section-progress .empty-state-block .empty-state-cta[data-empty-action="add-habit"]');
  const progressGoalCta = doc.querySelector('#section-progress .empty-state-block .empty-state-cta[data-empty-action="add-goal"]');
  assert.ok(habitCta, 'Progress must render habit .empty-state-block .empty-state-cta');
  assert.ok(progressGoalCta, 'Progress must render goal .empty-state-block .empty-state-cta');
  habitCta.click();
  const habitPanel = doc.getElementById('habit-form-panel');
  assert.equal(habitPanel && habitPanel.style.display, 'block', 'Progress habit CTA must open #habit-form-panel');
  progressGoalCta.click();
  assert.ok(doc.getElementById('section-goals').classList.contains('active'), 'Progress goal CTA on desktop must navigate to Goals');

  // 5. Journal
  win.Journal.render();
  const journalCta = doc.querySelector('#section-journal .empty-state-block .empty-state-cta');
  assert.ok(journalCta, 'Journal must render .empty-state-block .empty-state-cta');
  journalCta.click();
  assert.ok(doc.getElementById('journal-title'), 'Journal empty CTA must render journal form');

  // 6. Calendar
  win.Calendar.render();
  const calCta = doc.querySelector('#section-calendar .empty-state-block .empty-state-cta');
  assert.ok(calCta, 'Calendar must render .empty-state-block .empty-state-cta');
  calCta.click();
  const evPanel = doc.getElementById('event-form-panel');
  assert.equal(evPanel && evPanel.style.display, 'block', 'Calendar empty CTA must open #event-form-panel');

  // Mobile check: Tasks CTA opens QuickCapture sheet
  const mobile = createBatchEHarness({ innerWidth: 390 });
  mobile.win.Tasks.render();
  const mobileTaskCta = mobile.doc.querySelector('#section-tasks .empty-state-block .empty-state-cta');
  assert.ok(mobileTaskCta);
  mobileTaskCta.click();
  assert.ok(mobile.doc.getElementById('quick-capture-sheet').classList.contains('active'), 'Mobile Tasks empty CTA must open QuickCapture sheet');
});

// ============================================================================
// 5. P2-09: Mobile "Notes" vs Desktop "Brain Dump" Hooks
// ============================================================================

test('Batch E P2-09: index.html and js/braindump.js expose .desktop-only-braindump-title and .mobile-only-notes-title while preserving #section-braindump', () => {
  assert.ok(INDEX_HTML.includes('id="section-braindump"'), 'index.html must preserve #section-braindump id');
  assert.ok(INDEX_HTML.includes('class="desktop-only-braindump-title"'), 'index.html nav must include .desktop-only-braindump-title');
  assert.ok(INDEX_HTML.includes('class="mobile-only-notes-title"'), 'index.html nav must include .mobile-only-notes-title');

  const { win, doc } = createBatchEHarness({ innerWidth: 390 });
  win.BrainDump.render();
  const section = doc.getElementById('section-braindump');
  assert.ok(section.querySelector('.desktop-only-braindump-title'), 'BrainDump section header must include .desktop-only-braindump-title');
  assert.ok(section.querySelector('.mobile-only-notes-title'), 'BrainDump section header must include .mobile-only-notes-title');

  const mobileCss = readRel('css/mobile.css');
  assert.ok(mobileCss.includes('.desktop-only-braindump-title') && mobileCss.includes('.mobile-only-notes-title'), 'css/mobile.css must style mobile Notes vs desktop Brain Dump');
});

// ============================================================================
// 6. Quick Capture Leftovers (#1-#6)
// ============================================================================

test('Batch E QC Leftovers: initInline preserves draft across Tasks.render(), Create Menu -> QuickCapture restores focus to #mobile-fab, and desktop checklist calls runPostSaveNoteIntelligence', () => {
  // Leftover A: inline QuickCapture preserves typed title across Tasks.render()
  const desktop = createBatchEHarness({ innerWidth: 1200 });
  desktop.win.Tasks.render();
  const inlineTitle = desktop.doc.querySelector('#section-tasks .qc-title-input');
  assert.ok(inlineTitle, 'Tasks section must render inline quick capture title input');
  inlineTitle.value = 'Draft surviving rerender';
  inlineTitle.dispatchEvent({ type: 'input', bubbles: true });

  desktop.win.Tasks.render();
  const rerenderedTitle = desktop.doc.querySelector('#section-tasks .qc-title-input');
  const rerenderedRoot = desktop.doc.querySelector('#section-tasks .quick-capture-inline');
  assert.equal(rerenderedTitle.value, 'Draft surviving rerender', 'Tasks.render() must preserve typed QuickCapture title');
  assert.ok(rerenderedRoot.classList.contains('is-expanded'), 'Tasks.render() must keep QuickCapture expanded when draft title is non-empty');

  // Leftover B: Create Menu -> QuickCapture returns focus to #mobile-fab on close
  const mobile = createBatchEHarness({ innerWidth: 390 });
  mobile.win.MobileNav.init();
  const fab = mobile.doc.getElementById('mobile-fab');
  fab.click();
  assert.ok(mobile.doc.getElementById('mobile-create-menu').classList.contains('active'), 'Create menu must open');

  const taskItem = mobile.doc.querySelector('#mobile-create-menu .create-menu-item[data-action="task"]');
  assert.ok(taskItem);
  taskItem.focus();
  taskItem.click();

  const sheet = mobile.doc.getElementById('quick-capture-sheet');
  assert.ok(sheet && sheet.classList.contains('active'), 'QuickCapture sheet must open from Create menu');
  assert.ok(mobile.doc.body.classList.contains('qc-sheet-open'), 'body.qc-sheet-open must be set when sheet is open');

  mobile.win.QuickCapture.close();
  assert.equal(sheet.classList.contains('active'), false, 'QuickCapture sheet must close');
  assert.equal(mobile.doc.body.classList.contains('qc-sheet-open'), false, 'body.qc-sheet-open must be removed on close');
  assert.ok(mobile.doc.activeElement === fab, 'Closing QuickCapture opened from Create menu must restore focus to #mobile-fab');

  // Leftover C: desktop checklist save calls runPostSaveNoteIntelligence (checkDuplicate + updateEmbeddings)
  let dupeTextArg = null;
  let embeddingsUpdated = false;
  desktop.win.AINotes.checkDuplicate = (txt) => {
    dupeTextArg = txt;
    return Promise.resolve(false);
  };
  desktop.win.AISearch = {
    isReady: true,
    updateEmbeddings() { embeddingsUpdated = true; }
  };

  desktop.win.BrainDump.render();
  const checklistBtn = desktop.doc.getElementById('keep-bar-checklist-btn');
  assert.ok(checklistBtn, '#keep-bar-checklist-btn must exist');
  checklistBtn.click();

  const titleInput = desktop.doc.getElementById('thought-title');
  const itemInput = desktop.doc.querySelector('#section-braindump .composer-item-input');
  assert.ok(titleInput && itemInput, 'Desktop checklist composer inputs must render');
  titleInput.value = 'Groceries';
  itemInput.value = 'Buy oat milk';

  const closeBtn = desktop.doc.getElementById('keep-close-btn');
  assert.ok(closeBtn, '#keep-close-btn must exist');
  closeBtn.click();

  assert.ok(dupeTextArg && dupeTextArg.includes('Buy oat milk'), 'Desktop checklist commit must invoke AINotes.checkDuplicate via runPostSaveNoteIntelligence');
  assert.equal(embeddingsUpdated, true, 'Desktop checklist commit must invoke AISearch.updateEmbeddings via runPostSaveNoteIntelligence');
});

// ============================================================================
// 7. Addendum #1: Ask My Notes Cloud Disclosure & Consent Version
// ============================================================================

test('Batch E Addendum #1: Ask Notes disclosure in all 4 catalogs and privacy pages mentions up to 5 matching notes and consent version remains 2.0', () => {
  const enJson = JSON.parse(readRel('locales/en.json'));
  const arJson = JSON.parse(readRel('locales/ar.json'));

  const i18nSandbox = { window: {}, document: undefined, localStorage: undefined, navigator: undefined };
  i18nSandbox.window = i18nSandbox;
  vm.createContext(i18nSandbox);
  vm.runInContext(readRel('js/i18n.js'), i18nSandbox);
  const { I18n } = i18nSandbox;

  assert.match(enJson['ai.cloud_consent_body'], /Ask My Notes[\s\S]*up to 5 of your notes that match your question/i);
  assert.match(arJson['ai.cloud_consent_body'], /اسأل ملاحظاتي[\s\S]*5 من ملاحظاتك المطابقة لسؤالك/);
  assert.equal(I18n.locales.en['ai.cloud_consent_body'], enJson['ai.cloud_consent_body']);
  assert.equal(I18n.locales.ar['ai.cloud_consent_body'], arJson['ai.cloud_consent_body']);

  const privacyEn = readRel('privacy.html');
  const privacyAr = readRel('privacy-ar.html');
  assert.match(privacyEn, /Ask My Notes:<\/strong>\s*your question plus the text of up to 5 of your notes that match your question/i);
  assert.match(privacyAr, /اسأل ملاحظاتي \(Ask My Notes\):<\/strong>\s*سؤالك بالإضافة إلى نص ما يصل إلى 5 من ملاحظاتك المطابقة لسؤالك/);

  const gatewaySrc = readRel('supabase/functions/ai-gateway/index.ts');
  assert.match(gatewaySrc, /const\s+REQUIRED_CONSENT_VERSION\s*=\s*['"]2\.0['"]/);
  const providerSrc = readRel('js/ai-provider.js');
  assert.match(providerSrc, /const\s+CURRENT_CONSENT_VERSION\s*=\s*['"]2\.0['"]/);
});

// ============================================================================
// 8. 4-Catalog i18n Parity & Zero Emojis
// ============================================================================

test('Batch E i18n: 4-catalog parity with genuine Arabic across all Batch E keys and zero emojis in touched files', () => {
  const enJson = JSON.parse(readRel('locales/en.json'));
  const arJson = JSON.parse(readRel('locales/ar.json'));

  const i18nSandbox = { window: {}, document: undefined, localStorage: undefined, navigator: undefined };
  i18nSandbox.window = i18nSandbox;
  vm.createContext(i18nSandbox);
  vm.runInContext(readRel('js/i18n.js'), i18nSandbox);
  const { I18n } = i18nSandbox;

  const batchEKeys = [
    'tasks.status_todo',
    'toast.ai_settings_saved',
    'braindump.expand_idea',
    'braindump.organize_note',
    'braindump.select_folder',
    'braindump.review_selection_subtitle',
    'braindump.empty_title',
    'braindump.empty_subtitle',
    'braindump.empty_filtered_subtitle',
    'tasks.empty_title',
    'tasks.empty_subtitle',
    'tasks.empty_filtered_subtitle',
    'tasks.priority_aria',
    'tasks.sort_by_aria',
    'goals.empty_title',
    'goals.empty_subtitle',
    'goals.empty_filtered_subtitle',
    'goals.status_aria',
    'goals.enter_title_first',
    'goals.generating_plan',
    'goals.plan_fallback',
    'goals.completed_toast',
    'goals.plan_day',
    'goals.plan_applied',
    'goals.review_open_failed',
    'goals.review_subtitle',
    'progress.insights_placeholder',
    'progress.empty_habits_title',
    'progress.empty_habits_subtitle',
    'progress.empty_goals_title',
    'progress.empty_goals_subtitle',
    'progress.goals_progress',
    'progress.analyzing_trends',
    'progress.generating_insights',
    'progress.insights_generated',
    'progress.insights_fallback',
    'progress.challenge_badge',
    'progress.completed_label',
    'journal.empty_title',
    'journal.empty_subtitle',
    'journal.searching_vault',
    'journal.match_pct',
    'journal.summarizing',
    'journal.ai_summary',
    'journal.summary_failed',
    'calendar.empty_title',
    'calendar.empty_subtitle',
    'categories.work',
    'categories.personal',
    'categories.health',
    'categories.learning',
    'categories.career',
    'categories.general',
    'categories.ideas',
    'categories.projects',
    'categories.finance',
    'folders.name_required',
    'folders.renamed',
    'folders.created',
    'backup.import_success',
    'backup.import_failed',
    'ai.cloud_consent_body'
  ];

  for (const key of batchEKeys) {
    assert.ok(enJson[key] && enJson[key].trim().length > 0, `locales/en.json missing ${key}`);
    assert.ok(arJson[key] && arJson[key].trim().length > 0, `locales/ar.json missing ${key}`);
    assert.ok(/[\u0600-\u06FF]/.test(arJson[key]), `locales/ar.json ${key} must contain Arabic script`);
    assert.notEqual(arJson[key], enJson[key], `locales/ar.json ${key} must not fall back to identical English`);
    assert.equal(I18n.locales.en[key], enJson[key], `js/i18n.js EN mismatch for ${key}`);
    assert.equal(I18n.locales.ar[key], arJson[key], `js/i18n.js AR mismatch for ${key}`);
  }

  const touchedFiles = [
    'css/components.css',
    'css/fonts.css',
    'css/mobile.css',
    'css/sections.css',
    'css/variables.css',
    'js/ai-provider.js',
    'js/app.js',
    'js/braindump.js',
    'js/calendar.js',
    'js/dashboard.js',
    'js/goals.js',
    'js/i18n.js',
    'js/journal.js',
    'js/mobile-nav.js',
    'js/progress.js',
    'js/quick-capture.js',
    'js/search.js',
    'js/settings.js',
    'js/tasks.js',
    'locales/en.json',
    'locales/ar.json',
    'index.html',
    'privacy.html',
    'privacy-ar.html',
    'sw.js',
    'tests/mobile-batch-e.test.js'
  ];

  for (const rel of touchedFiles) {
    assert.equal(EMOJI_REGEX.test(readRel(rel)), false, `${rel} must contain zero emojis`);
  }
});
