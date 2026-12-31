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
// Lightweight Fake DOM + History + Storage + Harness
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

function createFakeDOM(htmlSource) {
  let activeElement = null;
  const docListeners = [];
  let htmlEl = null;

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
      this._selected = false;
      this.inert = false;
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
    get type() { return this._attrs.get('type') || ''; }
    set type(val) { this._attrs.set('type', String(val)); }
    get value() {
      if (this._value !== undefined) return this._value;
      if (this.tagName === 'SELECT') {
        const opts = this.querySelectorAll('option');
        const sel = opts.find((o) => o._selected || o.hasAttribute('selected')) || opts[0];
        return sel ? sel.value : '';
      }
      return this._attrs.get('value') || '';
    }
    set value(val) {
      const next = val == null ? '' : String(val);
      this._value = next;
      if (this.tagName === 'SELECT') {
        const opts = this.querySelectorAll('option');
        opts.forEach((o) => { o._selected = (o.value === next); });
      }
    }
    get selected() { return this._selected || this._attrs.has('selected'); }
    set selected(val) {
      this._selected = Boolean(val);
      if (this._selected) this._attrs.set('selected', '');
      else this._attrs.delete('selected');
    }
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
    get tabIndex() {
      if (this._attrs.has('tabindex')) {
        const n = parseInt(this._attrs.get('tabindex'), 10);
        return Number.isNaN(n) ? -1 : n;
      }
      if (['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName)) return 0;
      return -1;
    }
    set tabIndex(val) { this._attrs.set('tabindex', String(val)); }
    get isConnected() { return Boolean(htmlEl && htmlEl.contains(this)); }
    get offsetWidth() { return 100; }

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
      else if (key === 'selected') this._selected = true;
      else if (key === 'inert') this.inert = true;
      else if (key === 'value' && this._value === undefined) this._value = valStr;
    }
    removeAttribute(name) {
      const key = String(name).toLowerCase();
      this._attrs.delete(key);
      if (key === 'class') this._classes.clear();
      else if (key === 'checked') this._checked = false;
      else if (key === 'disabled') this._disabled = false;
      else if (key === 'selected') this._selected = false;
      else if (key === 'inert') this.inert = false;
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
    get textContent() { return this.childNodes.map((n) => n.textContent || '').join(''); }
    set textContent(val) {
      this.childNodes = [];
      if (val !== null && val !== undefined && val !== '') {
        const tn = new FakeTextNode(String(val));
        tn.parentNode = this;
        this.childNodes.push(tn);
      }
    }
    get innerText() {
      const collect = (node) => {
        if (node.nodeType === 3) return node.textContent;
        if (node.tagName === 'BR') return '\n';
        const inner = node.childNodes.map(collect).join('');
        if (['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4'].includes(node.tagName)) {
          return inner + '\n';
        }
        return inner;
      };
      return collect(this).trim();
    }
    set innerText(val) { this.textContent = val; }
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
      // Replacing a focused descendant returns document focus to the body.
      if (activeElement && activeElement !== this && this.contains(activeElement)) activeElement = null;
      this.childNodes.forEach((n) => { n.parentNode = null; });
      this.childNodes = [];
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
      if (this.tagName === 'INPUT' || this.tagName === 'TEXTAREA') {
        dispatchDOMEvent(this, { type: 'focusin', bubbles: true });
      }
    }
    blur() {
      if (activeElement === this) {
        activeElement = bodyEl;
        dispatchDOMEvent(this, { type: 'focusout', bubbles: true });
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
    scrollIntoView(opts) { this._lastScrollIntoViewOpts = opts; }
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
      detail: rawEvt.detail,
      bubbles: rawEvt.bubbles !== false,
      key: rawEvt.key,
      keyCode: rawEvt.keyCode || 0,
      isComposing: Boolean(rawEvt.isComposing),
      repeat: Boolean(rawEvt.repeat),
      ctrlKey: Boolean(rawEvt.ctrlKey),
      metaKey: Boolean(rawEvt.metaKey),
      altKey: Boolean(rawEvt.altKey),
      shiftKey: Boolean(rawEvt.shiftKey),
      target,
      currentTarget: null,
      defaultPrevented: Boolean(rawEvt.defaultPrevented),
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
  const calls = { add: [], update: [], delete: [] };
  return {
    calls,
    generateId() { return 'id_' + idSeq++; },
    getData(col) { return collections[col] ? collections[col].map((i) => JSON.parse(JSON.stringify(i))) : []; },
    setData(col, items) { collections[col] = JSON.parse(JSON.stringify(items || [])); },
    getItem(col, id) {
      const found = (collections[col] || []).find((i) => i.id === id);
      return found ? JSON.parse(JSON.stringify(found)) : null;
    },
    addItem(col, item, options) {
      // Mirrors real storage: the id comes from the options, never from the item.
      const forcedId = options && typeof options.id === 'string' ? options.id : '';
      const created = {
        ...JSON.parse(JSON.stringify(item)),
        id: forcedId || ('id_' + idSeq++),
        createdAt: item.createdAt || '2026-11-27T10:00:00.000Z'
      };
      if (!collections[col]) collections[col] = [];
      collections[col].push(created);
      calls.add.push({ col, item: JSON.parse(JSON.stringify(created)) });
      return JSON.parse(JSON.stringify(created));
    },
    updateItem(col, id, updates) {
      const list = collections[col] || [];
      const idx = list.findIndex((i) => i.id === id);
      if (idx === -1) return null;
      list[idx] = { ...list[idx], ...JSON.parse(JSON.stringify(updates)), updatedAt: '2026-11-27T11:00:00.000Z' };
      calls.update.push({ col, id });
      return JSON.parse(JSON.stringify(list[idx]));
    },
    deleteItem(col, id) {
      collections[col] = (collections[col] || []).filter((i) => i.id !== id);
      calls.delete.push({ col, id });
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

function getLocalTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftLocalDateStr(days) {
  const now = new Date();
  const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createQuickCaptureHarness(options = {}) {
  const { document: doc } = createFakeDOM(INDEX_HTML);
  const winListeners = {};
  const timers = [];
  let timerSeq = 1;
  const localStore = options.localStore || new Map();
  const localStorageMock = {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => { localStore.set(String(k), String(v)); },
    removeItem: (k) => { localStore.delete(k); },
    clear: () => { localStore.clear(); }
  };

  const todayStr = options.todayStr || getLocalTodayStr();
  const pad = (n) => String(n).padStart(2, '0');
  const formatLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const toasts = [];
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
    matchMedia(q) {
      return { matches: q.includes('768px') ? win.innerWidth <= 768 : false, addEventListener() {}, addListener() {} };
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

  win.history = createFakeHistory(win);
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
      this.simulateUserInput = (html, plainText) => {
        this.root.innerHTML = html;
        if (plainText !== undefined) this.root.textContent = plainText;
        (this._handlers['text-change'] || []).forEach((fn) => fn(null, null, 'user'));
      };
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

  const defaultModules = [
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
    'js/themed-select.js',
    'js/quick-parse.js',
    'js/quick-capture.js',
    'js/app.js',
    'js/mobile-nav.js'
  ];
  (options.modules || defaultModules).forEach(loadModule);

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

  function cleanup() {
    timers.length = 0;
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
    history: win.history,
    storage: win.MJStorage,
    toasts,
    timers,
    todayStr,
    localStore,
    flushTimers,
    cleanup
  };
}

// ============================================================================
// 1. QuickCapture Mobile Sheet, Batch Enter, IME, Undo, Layering, Smart Today, Drafts
// ============================================================================

test('QuickCapture: title-only Task & Goal exact field sets, batch Enter with persisted category, IME, empty guard, and Undo', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const doc = h.document;
    const { QuickCapture } = h.window;

    // 1. Title-only Task save -> exact 7-key field set
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    const titleInput = doc.getElementById('qc-sheet-title');
    const addBtn = doc.getElementById('qc-sheet-add');
    assert.equal(addBtn.disabled, true, 'Add button must start disabled when title is empty');

    // Empty Enter and whitespace-only input do not save
    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
    assert.equal(h.storage.getData('mj_tasks').length, 0);

    titleInput.value = '   ';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    assert.equal(addBtn.disabled, true);
    addBtn.click();
    assert.equal(h.storage.getData('mj_tasks').length, 0);

    // IME composition Enter is ignored
    titleInput.value = 'Write specs';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    assert.equal(addBtn.disabled, false);

    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: true, bubbles: true });
    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', keyCode: 229, bubbles: true });
    assert.equal(h.storage.getData('mj_tasks').length, 0, 'IME composition Enter must not submit');

    // Real Enter saves Task and keeps sheet open & clears input
    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
    const tasksAfterFirst = h.storage.getData('mj_tasks');
    assert.equal(tasksAfterFirst.length, 1);
    const firstTask = tasksAfterFirst[0];
    assert.deepEqual(
      {
        title: firstTask.title,
        description: firstTask.description,
        category: firstTask.category,
        dueDate: firstTask.dueDate,
        priority: firstTask.priority,
        status: firstTask.status,
        tags: firstTask.tags
      },
      {
        title: 'Write specs',
        description: '',
        category: '',
        dueDate: '',
        priority: 'medium',
        status: 'todo',
        tags: []
      }
    );
    assert.equal(QuickCapture.isOpen(), true, 'Batch Enter must keep sheet open');
    assert.equal(doc.getElementById('qc-sheet-title').value, '', 'Input must clear after batch save');

    // 2. Category persists across batch Enter saves on sheet
    const sheet = doc.getElementById('quick-capture-sheet');
    sheet.querySelector('.qc-chip-category').click();
    const catInp = sheet.querySelector('.qc-category-input');
    catInp.value = 'Work';
    catInp.dispatchEvent({ type: 'input', bubbles: true });
    catInp.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });

    titleInput.value = 'First work item';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });

    titleInput.value = 'Second work item';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });

    const allTasks = h.storage.getData('mj_tasks');
    assert.equal(allTasks.length, 3);
    assert.equal(allTasks[1].category, 'Work');
    assert.equal(allTasks[2].category, 'Work', 'Category must persist across batch Enter submissions');

    // Undo toast deletes the newly created task and triggers re-render + Undone toast
    let tasksRenderCount = 0;
    const origTasksRender = h.window.Tasks.render;
    h.window.Tasks.render = () => { tasksRenderCount++; origTasksRender(); };
    const undoBtns = doc.querySelectorAll('#toast-container .toast-action');
    assert.ok(undoBtns.length > 0, 'Undo toast action button must be rendered');
    undoBtns[undoBtns.length - 1].click();

    assert.equal(h.storage.calls.delete.some((d) => d.col === 'mj_tasks' && d.id === allTasks[2].id), true);
    assert.equal(h.storage.getItem('mj_tasks', allTasks[2].id), null);
    assert.equal(tasksRenderCount, 1, 'Undo must trigger Tasks.render()');
    assert.equal(h.toasts[h.toasts.length - 1].message, 'Undone');
    QuickCapture.close();

    // 3. Title-only Goal save -> status: 'active', milestones: [], pitfalls: ''
    QuickCapture.open({ kind: 'goal', source: 'dashboard' });
    const goalTitle = doc.getElementById('qc-sheet-title');
    goalTitle.value = 'Learn Piano';
    goalTitle.dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('qc-sheet-add').click();

    const goals = h.storage.getData('mj_goals');
    assert.equal(goals.length, 1);
    assert.deepEqual(
      {
        title: goals[0].title,
        description: goals[0].description,
        pitfalls: goals[0].pitfalls,
        category: goals[0].category,
        deadline: goals[0].deadline,
        status: goals[0].status,
        milestones: goals[0].milestones,
        tags: goals[0].tags
      },
      {
        title: 'Learn Piano',
        description: '',
        pitfalls: '',
        category: '',
        deadline: '',
        status: 'active',
        milestones: [],
        tags: []
      }
    );
  } finally {
    h.cleanup();
  }
});

test('QuickCapture: layer lifecycle, Create Menu no App.navigate, handleFabClick, isInlineFormOpen, Smart Today, ignore chip x, and draft memory', () => {
  const h = createQuickCaptureHarness({
    innerWidth: 390,
    storageSeed: {
      mj_tasks: [{ id: 't1', title: 'Existing today', dueDate: getLocalTodayStr(), status: 'todo', priority: 'medium' }]
    }
  });
  try {
    const doc = h.document;
    const { App, MobileNav, QuickCapture } = h.window;
    const main = doc.getElementById('main-content');

    // 1. Direct openLayer('quick-capture'), closeLayer / Back & no stuck inert, syncFormOpen (isInlineFormOpen) tracking
    assert.equal(MobileNav.syncFormOpen(), false);
    QuickCapture.open({ kind: 'task', source: 'today' });
    assert.equal(App.getLayers().map((l) => l.id).join(','), 'quick-capture');
    assert.equal(main.inert, true);
    assert.equal(MobileNav.syncFormOpen(), true, 'isInlineFormOpen via syncFormOpen must track #quick-capture-sheet.active');
    assert.equal(doc.body.classList.contains('form-open'), true);

    // Smart Today default when source === 'today'
    const sheet = doc.getElementById('quick-capture-sheet');
    const dueChip = sheet.querySelector('.qc-chip-due');
    const dueRemove = sheet.querySelector('.qc-due-remove');
    assert.equal(dueChip.classList.contains('is-active'), true);
    assert.equal(dueRemove.hidden, false, 'Smart Today chip must show clear x button');
    assert.equal(dueRemove.getAttribute('aria-label'), 'Clear due date');

    // Keyboard Clear removes smart Today and moves focus to the date chip.
    dueRemove.focus();
    dueRemove.dispatchEvent({ type: 'click', detail: 0, bubbles: true });
    assert.ok(doc.activeElement === dueChip);
    assert.equal(dueChip.classList.contains('is-active'), false);
    assert.equal(dueRemove.hidden, true);

    // Back closes layer & clears inert & isInlineFormOpen
    h.history.back();
    assert.equal(QuickCapture.isOpen(), false);
    assert.equal(main.inert, false);
    assert.equal(main.hasAttribute('inert'), false);
    assert.equal(MobileNav.syncFormOpen(), false);
    assert.equal(doc.body.classList.contains('form-open'), false);

    // 2. Smart Today when Tasks Today group is expanded vs collapsed
    App.navigate('tasks');
    assert.equal(doc.querySelector('#group-tasks-today') && !doc.querySelector('#group-tasks-today').classList.contains('collapsed'), true);
    MobileNav.handleFabClick(); // opens task quick capture on 'tasks'
    assert.equal(QuickCapture.isOpen(), true);
    assert.equal(doc.getElementById('quick-capture-sheet').getAttribute('data-qc-kind'), 'task');
    assert.equal(doc.querySelector('#quick-capture-sheet .qc-chip-due').classList.contains('is-active'), true, 'Expanded #group-tasks-today must default dueDate to Today');
    QuickCapture.close();

    // Collapse Today group -> should NOT default Today
    doc.querySelector('.mobile-group-header[data-target="group-tasks-today"]').click();
    MobileNav.handleFabClick();
    assert.equal(doc.querySelector('#quick-capture-sheet .qc-chip-due').classList.contains('is-active'), false, 'Collapsed #group-tasks-today must NOT default Today');
    QuickCapture.close();

    // 3. handleFabClick on 'goals' opens QuickCapture goal sheet
    App.navigate('goals');
    MobileNav.handleFabClick();
    assert.equal(QuickCapture.isOpen(), true);
    assert.equal(doc.getElementById('quick-capture-sheet').getAttribute('data-qc-kind'), 'goal');
    QuickCapture.close();

    // 4. Create Menu Task & Goal open QuickCapture without App.navigate
    App.navigate('dashboard');
    let navigateCalls = 0;
    const origNav = App.navigate;
    App.navigate = (...args) => { navigateCalls++; return origNav(...args); };

    doc.getElementById('mobile-fab').click();
    doc.querySelector('#mobile-create-menu [data-action="task"]').click();
    assert.equal(navigateCalls, 0, 'Create Menu task must NOT call App.navigate');
    assert.equal(App.getLayers().map((l) => l.id).join(','), 'quick-capture');
    assert.equal(App.getActiveSection(), 'dashboard');
    h.history.back();
    assert.equal(main.inert, false);

    doc.getElementById('mobile-fab').click();
    doc.querySelector('#mobile-create-menu [data-action="goal"]').click();
    assert.equal(navigateCalls, 0, 'Create Menu goal must NOT call App.navigate');
    assert.equal(doc.getElementById('quick-capture-sheet').getAttribute('data-qc-kind'), 'goal');
    h.history.back();
    assert.equal(main.inert, false);

    // 5. Draft preserved across close/reopen + ignore chip 'x' preserves token in saved title
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    const titleInput = doc.getElementById('qc-sheet-title');
    titleInput.value = 'Buy milk tomorrow';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    QuickCapture.close();

    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    assert.equal(doc.getElementById('qc-sheet-title').value, 'Buy milk tomorrow', 'Draft title must be preserved across close/reopen');
    h.flushTimers(); // run 120ms debounce live parse
    assert.equal(doc.querySelector('#quick-capture-sheet .qc-chip-due').classList.contains('is-parsed'), true);

    const keepDateAsText = doc.querySelector('#quick-capture-sheet .qc-due-remove');
    assert.equal(keepDateAsText.getAttribute('aria-label'), 'Keep date phrase as text');
    keepDateAsText.focus();
    keepDateAsText.dispatchEvent({ type: 'click', detail: 0, bubbles: true });
    const currentDueChip = doc.querySelector('#quick-capture-sheet .qc-chip-due');
    assert.ok(doc.activeElement === currentDueChip);
    assert.equal(currentDueChip.classList.contains('is-active'), false);
    doc.getElementById('qc-sheet-add').click();

    const savedIgnored = h.storage.getData('mj_tasks').find((t) => t.title === 'Buy milk tomorrow');
    assert.ok(savedIgnored, 'Clicking x on parsed chip must ignore token and keep "tomorrow" in title');
    assert.equal(savedIgnored.dueDate, '');
  } finally {
    h.cleanup();
  }
});

test('Quick Capture picker Clear preserves all current phrases through pending parse, reopen and Save', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    const open = (kind, source = 'dashboard') => QuickCapture.open({ kind, source });
    const input = text => { const title = q('.qc-title-input'); title.value = text;
      title.dispatchEvent({ type: 'input', bubbles: true }); };
    const clear = () => { q('.qc-chip-due').click(); q('[data-due-preset="clear"]').click(); };
    open('task', 'today');
    input('Review today and tomorrow !high');
    clear(); // The scheduled parser has not yet run.
    h.flushTimers();
    assert.equal(q('.qc-chip-due').classList.contains('is-active'), false);
    QuickCapture.close();
    open('task', 'today');
    assert.equal(q('.qc-chip-due').classList.contains('is-active'), false);
    assert.equal(q('.qc-title-input').value, 'Review today and tomorrow !high');
    q('.qc-add-btn').click();
    const task = h.storage.getData('mj_tasks').find(x => x.title === 'Review today and tomorrow');
    assert.ok(task);
    assert.equal(task.dueDate, '');
    assert.equal(task.priority, 'high');
    QuickCapture.close();

    open('goal');
    input('Plan today with a draft tomorrow');
    clear();
    q('.qc-chip-due').click();
    q('[data-due-preset="next_week"]').click();
    q('.qc-add-btn').click();
    const manual = h.storage.getData('mj_goals').find(x => x.title === 'Plan today with a draft tomorrow');
    assert.ok(manual);
    assert.equal(manual.deadline, shiftLocalDateStr(7));
    if (QuickCapture.isOpen()) QuickCapture.close();

    open('task');
    input('Write tomorrow');
    clear();
    input('Write tomorrow, deliver today');
    h.flushTimers();
    assert.equal(q('.qc-chip-due').classList.contains('is-parsed'), true);
    q('.qc-add-btn').click();
    const newPhrase = h.storage.getData('mj_tasks').find(x => x.title === 'Write tomorrow, deliver');
    assert.ok(newPhrase);
    assert.equal(newPhrase.dueDate, shiftLocalDateStr(0));
  } finally {
    h.cleanup();
  }
});

test('Quick Capture keeps date phrases literal when the date input itself is cleared', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = selector => h.document.querySelector('#quick-capture-sheet ' + selector);
    const setTitle = value => { const title = q('.qc-title-input'); title.value = value;
      title.dispatchEvent({ type: 'input', bubbles: true }); };
    const date = value => {
      q('.qc-chip-due').click();
      const field = q('.qc-date-input');
      field.value = value;
      field.dispatchEvent({ type: 'change', bubbles: true });
      assert.equal(q('.qc-popover').hidden, true);
      assert.equal(h.document.activeElement, q('.qc-chip-due'));
    };
    QuickCapture.open({ kind: 'task', source: 'today' });
    setTitle('Review tomorrow');
    date('2027-03-18');
    setTitle('Review today and tomorrow !high');
    date(''); // Before the scheduled parser processes the second title edit.
    h.flushTimers();
    assert.equal(q('.qc-chip-due').classList.contains('is-active'), false);
    q('.qc-add-btn').click();
    const task = h.storage.getData('mj_tasks').find(x => x.title === 'Review today and tomorrow');
    assert.ok(task);
    assert.equal(task.dueDate, '');
    assert.equal(task.priority, 'high');
    QuickCapture.close();

    QuickCapture.open({ kind: 'goal' });
    setTitle('Plan tomorrow');
    date('2027-03-18');
    date('');
    date('2027-03-21');
    q('.qc-add-btn').click();
    const goal = h.storage.getData('mj_goals').find(x => x.title === 'Plan tomorrow');
    assert.ok(goal);
    assert.equal(goal.deadline, '2027-03-21');
  } finally {
    h.cleanup();
  }
});

test('Mobile Quick Capture retains description-only drafts and ignores blank details', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = selector => h.document.querySelector('#quick-capture-sheet ' + selector);
    for (const kind of ['task', 'goal']) {
      const toggle = kind === 'task' ? '.qc-chip-note' : '.qc-details-toggle';
      const desc = kind === 'task' ? '.qc-desc-textarea' : '.qc-goal-desc';
      const open = () => QuickCapture.open({ kind, source: 'dashboard' });
      open();
      q(toggle).click();
      q(desc).value = '  وصف  ';
      QuickCapture.close();
      open();
      assert.equal(q(desc).value, '  وصف  ');
      assert.equal(q('.qc-title-input').value, '');
      assert.equal(h.document.activeElement, q('.qc-title-input'));
      q(desc).value = '   ';
      QuickCapture.close();
      open();
      assert.equal(q(desc).value, '');
      assert.equal(h.storage.getData('mj_' + kind + 's').length, 0);
      QuickCapture.close();
    }
  } finally {
    h.cleanup();
  }
});

test('Mobile Task draft restores optional fields across dismissal and sheet replacement, then clears on save', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = (selector) => h.document.querySelector('#quick-capture-sheet ' + selector);
    const input = (selector, value) => {
      const el = q(selector);
      el.value = value;
      el.dispatchEvent({ type: 'input', bubbles: true });
    };
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    const notePanelId = q('.qc-chip-note').getAttribute('aria-controls');
    assert.equal(notePanelId, 'qc-sheet-desc-panel');
    assert.ok(h.document.getElementById(notePanelId) === q('.qc-desc-wrap'));
    assert.equal(q('.qc-desc-wrap').hidden, true);
    input('.qc-title-input', 'Task draft');
    q('.qc-chip-note').click();
    input('.qc-desc-textarea', 'Note draft');
    q('.qc-chip-category').click();
    input('.qc-category-input', 'Task category');
    q('.qc-category-input').dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
    q('.qc-chip-due').click();
    q('[data-due-preset="tomorrow"]').click();
    q('.qc-priority-select').value = 'high';
    q('.qc-priority-select').dispatchEvent({ type: 'change', bubbles: true });
    QuickCapture.close();
    QuickCapture.open({ kind: 'task', source: 'today' });
    assert.equal(q('.qc-title-input').value, 'Task draft');
    assert.equal(h.document.activeElement, q('.qc-title-input'));
    assert.equal(q('.qc-chip-note').getAttribute('aria-expanded'), 'true');
    assert.equal(q('.qc-desc-textarea').value, 'Note draft');
    assert.ok(h.document.getElementById(q('.qc-chip-note').getAttribute('aria-controls')) === q('.qc-desc-wrap'));
    assert.equal(q('.qc-desc-wrap').hidden, false);
    assert.equal(q('.qc-priority-select').value, 'high');
    QuickCapture.open({ kind: 'goal', source: 'dashboard' });
    assert.equal(q('.qc-title-input').value, '');
    QuickCapture.open({ kind: 'task', source: 'today' });
    q('.qc-add-btn').click();
    const rows = h.storage.getData('mj_tasks');
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].title, rows[0].description, rows[0].category, rows[0].dueDate, rows[0].priority],
      ['Task draft', 'Note draft', 'Task category', shiftLocalDateStr(1), 'high']);
    QuickCapture.close();
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    assert.equal(q('.qc-title-input').value, '');
    assert.equal(q('.qc-desc-textarea').value, '');
  } finally {
    h.cleanup();
  }
});

test('Mobile Task draft preserves ignored tokens and clears on account change while open or closed', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = (selector) => h.document.querySelector('#quick-capture-sheet ' + selector);
    let id = 'first';
    h.window.Auth = { getUser: () => ({ id }) };
    const switchAccount = (next) => {
      id = next;
      h.window.dispatchEvent({ type: 'myjourney:auth-changed' });
    };
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    q('.qc-title-input').value = 'Buy milk tomorrow';
    q('.qc-title-input').dispatchEvent({ type: 'input', bubbles: true });
    h.flushTimers();
    q('.qc-due-remove').click();
    QuickCapture.close();
    QuickCapture.open({ kind: 'task', source: 'today' });
    assert.equal(q('.qc-chip-due').classList.contains('is-active'), false);
    q('.qc-add-btn').click();
    assert.equal(h.storage.getData('mj_tasks')[0].title, 'Buy milk tomorrow');
    assert.equal(h.storage.getData('mj_tasks')[0].dueDate, '');
    q('.qc-title-input').value = 'First private draft';
    q('.qc-desc-textarea').value = 'First private note';
    switchAccount('second');
    assert.equal(QuickCapture.isOpen(), false);
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    assert.equal(q('.qc-title-input').value, '');
    assert.equal(q('.qc-desc-textarea').value, '');
    q('.qc-title-input').value = 'Second private draft';
    QuickCapture.close();
    switchAccount('first');
    switchAccount('second');
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    assert.equal(q('.qc-title-input').value, '');
  } finally {
    h.cleanup();
  }
});

test('Task Quick Capture reveals Category on resize and Due only once while each mobile pane is open', () => {
  const h = createQuickCaptureHarness({ innerWidth: 320 });
  try {
    const { document: doc, window: win } = h;
    const observers = [];
    win.ResizeObserver = class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; }
    };
    win.QuickCapture.open({ kind: 'task' });
    const sheet = doc.getElementById('quick-capture-sheet');
    const category = sheet.querySelector('.qc-chip-category');
    const popover = sheet.querySelector('.qc-popover');
    assert.equal(category.getAttribute('aria-controls'), 'qc-sheet-picker');
    assert.equal(sheet.querySelector('.qc-chip-due').getAttribute('aria-controls'), 'qc-sheet-picker');
    assert.ok(doc.getElementById('qc-sheet-picker') === popover);
    category.click();
    const options = sheet.querySelector('.qc-sheet-options');
    const field = sheet.querySelector('.qc-category-input');
    assert.equal(popover.classList.contains('qc-sheet-options-popover-open'), true);
    assert.equal(observers.length, 1);
    assert.equal(observers[0].target === options, true);
    assert.equal(doc.activeElement === field, true);
    Object.assign(options, { clientTop: 0, clientHeight: 100, scrollHeight: 240,
      getBoundingClientRect: () => ({ top: 100 }) });
    field.getBoundingClientRect = () => ({ top: 185, bottom: 224, height: 39 });
    const initialStyle = win.getComputedStyle;
    win.getComputedStyle = el => ({ ...initialStyle(el), overflowY: el === options ? 'auto' : 'visible' });
    observers[0].callback();
    assert.equal(options.scrollTop, 0, 'keyboard-closed view is unchanged');
    doc.documentElement.classList.add('kb-open');
    observers[0].callback();
    assert.equal(options.scrollTop, 24, 'focused field is revealed in options, not the page');
    assert.equal(doc.activeElement === field, true);
    sheet.querySelector('.qc-chip-due').click();
    assert.equal(observers[0].target, null, 'switching panes stops the observer');
    assert.equal(popover.classList.contains('qc-sheet-options-popover-open'), true);
    const today = sheet.querySelector('[data-due-preset="today"]');
    today.getClientRects = () => [{}];
    today.getBoundingClientRect = () => ({ top: 195, bottom: 245, height: 50 });
    options.scrollTop = 0;
    observers[1].callback();
    assert.equal(options.scrollTop, 45, 'Today appears initially without shifting focus');
    options.scrollTop = 94;
    observers[1].callback();
    assert.equal(options.scrollTop, 94, 'later updates do not pull the scroller away from the selected date options');
    category.click();
    assert.equal(observers[1].target, null);
    assert.equal(observers.length, 3);
    win.QuickCapture.open({ kind: 'goal' });
    assert.equal(observers[2].target, null, 'replacing the sheet stops the old observer');
    win.QuickCapture.open({ kind: 'task' });
    sheet.querySelector('.qc-chip-category').click();
    assert.equal(observers.length, 4);
    win.QuickCapture.close();
    assert.equal(observers[3].target, null, 'closing the sheet stops the observer');
    win.QuickCapture.open({ kind: 'goal' });
    sheet.querySelector('.qc-details-toggle').click();
    const goalDetails = sheet.querySelector('.qc-goal-desc');
    goalDetails.value = 'Existing details';
    sheet.querySelector('.qc-chip-due').click();
    const goalPopover = sheet.querySelector('.qc-popover');
    assert.ok(doc.getElementById(sheet.querySelector('.qc-chip-due').getAttribute('aria-controls')) === goalPopover);
    assert.equal(goalPopover.classList.contains('qc-sheet-options-popover-open'), true);
    assert.equal(observers[4].target === sheet.querySelector('.qc-sheet-options'), true);
    sheet.querySelector('.qc-chip-due').click();
    assert.equal(observers[4].target, null, 'Goal deadline closes its own observer');
    assert.equal(goalPopover.classList.contains('qc-sheet-options-popover-open'), false);
    assert.equal(goalDetails.value, 'Existing details');

  } finally {
    h.cleanup();
  }
});

test('Inline Goal Quick Capture only scrolls when a newly focused milestone exceeds the viewport', () => {
  const h = createQuickCaptureHarness({ innerWidth: 1280 });
  try {
    const doc = h.document;
    h.window.App.navigate('goals');
    const root = doc.querySelector('.quick-capture-inline[data-qc-kind="goal"]');
    root.querySelector('.qc-details-toggle').click();
    const add = root.querySelector('.qc-add-milestone-btn');
    const create = doc.createElement.bind(doc);
    let bottom = 890;
    doc.createElement = tag => {
      const el = create(tag);
      if (tag === 'input') el.getBoundingClientRect = () => ({ top: bottom - 50, bottom });
      return el;
    };
    doc.documentElement.clientHeight = 900;
    doc.scrollingElement = doc.documentElement;
    add.click();
    assert.equal(doc.scrollingElement.scrollTop, 0, 'fully visible fields do not move the page');
    bottom = 928.4;
    add.click();
    const inputs = root.querySelectorAll('.milestone-input');
    assert.equal(inputs.length, 2);
    assert.equal(doc.activeElement === inputs[1], true);
    assert.equal(doc.scrollingElement.scrollTop, 32, 'only the clipped amount plus space for the focus ring');
  } finally {
    h.cleanup();
  }
});

test('Goal Quick Capture reveals a new focused milestone inside its active mobile scroller', () => {
  for (const shared of [false, true]) {
    const h = createQuickCaptureHarness({ innerWidth: 320 });
    try {
      const { document: doc, window: win } = h;
      win.QuickCapture.open({ kind: 'goal' });
      const sheet = doc.getElementById('quick-capture-sheet');
      sheet.querySelector('.qc-details-toggle').click();
      const scroller = sheet.querySelector(shared ? '.qc-sheet-options' : '.qc-details-panel');
      Object.assign(scroller, { clientTop: 2, clientHeight: 100, scrollHeight: 300,
        getBoundingClientRect: () => ({ top: 20 }) });
      const create = doc.createElement.bind(doc);
      doc.createElement = tag => {
        const el = create(tag);
        if (tag === 'input') el.getBoundingClientRect = () => ({ top: 90, bottom: 137.3, height: 47.3 });
        return el;
      };
      const style = win.getComputedStyle;
      win.getComputedStyle = el => ({ ...style(el), overflowY: el === scroller ? 'auto' : 'visible' });
      if (shared) doc.documentElement.classList.add('kb-open');
      sheet.querySelector('.qc-add-milestone-btn').click();
      const input = sheet.querySelector('.milestone-input');
      assert.equal(doc.activeElement, input);
      assert.equal(scroller.scrollTop, 16, 'scrolls only the clipped bottom amount, rounded up');
      assert.equal(sheet.scrollTop, 0);
      assert.equal(doc.body.scrollTop, 0);
    } finally {
      h.cleanup();
    }
  }
});

test('Goal Quick Capture preserves keyboard focus when a milestone row is removed', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { document: doc } = h;
    h.window.QuickCapture.open({ kind: 'goal' });
    const sheet = doc.getElementById('quick-capture-sheet');
    const add = sheet.querySelector('.qc-add-milestone-btn');
    const show = el => { el.getClientRects = () => [{}]; return el; };
    const items = () => Array.from(sheet.querySelectorAll('.milestone-input'));
    const remove = (index, detail) => {
      const row = sheet.querySelectorAll('.qc-milestone-row')[index];
      const button = row.querySelector('.remove-ms-btn');
      assert.equal(button.getAttribute('aria-label'), `Remove milestone ${index + 1}`);
      const nativeRemove = row.remove.bind(row);
      row.remove = () => { nativeRemove(); if (doc.activeElement === button) button.blur(); };
      button.focus();
      button.dispatchEvent({ type: 'click', detail, bubbles: true });
    };
    show(add);
    sheet.querySelector('.qc-details-toggle').click();
    for (const text of ['Start', 'Middle', 'End']) {
      add.click();
      const input = show(items().slice(-1)[0]);
      input.value = text;
    }
    const names = () => Array.from(sheet.querySelectorAll('.remove-ms-btn'), button => button.getAttribute('aria-label'));
    assert.deepEqual(names(), ['Remove milestone 1', 'Remove milestone 2', 'Remove milestone 3']);
    const [first, , last] = items();
    remove(1, 0);
    assert.equal(doc.activeElement === last, true, "next milestone receives focus");
    assert.deepEqual(items().map(input => input.value), ['Start', 'End']);
    assert.deepEqual(names(), ['Remove milestone 1', 'Remove milestone 2']);
    remove(1, 1);
    assert.equal(doc.activeElement, doc.body, 'pointer removal does not focus a text field');
    assert.equal(items()[0], first);
    remove(0, 0);
    assert.equal(doc.activeElement === add, true, "Add milestone receives focus");
    assert.equal(items().length, 0);
  } finally {
    h.cleanup();
  }
});

test('Open Goal Quick Capture refreshes numbered milestone action names on locale change without touching focus or values', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { document: doc, window: win } = h;
    win.QuickCapture.open({ kind: 'goal' });
    const sheet = doc.getElementById('quick-capture-sheet');
    sheet.querySelector('.qc-details-toggle').click();
    const add = sheet.querySelector('.qc-add-milestone-btn');
    add.click();
    add.click();
    const rows = sheet.querySelectorAll('.milestone-input');
    rows[0].value = 'Same';
    rows[1].value = 'Same';
    const buttons = sheet.querySelectorAll('.remove-ms-btn');
    buttons[1].focus();
    win.I18n = {
      t: (key, params) => key === 'quick_capture.remove_milestone_numbered'
        ? `إزالة المحطة ${params.number}` : key,
      formatNumber: value => new Intl.NumberFormat('ar-EG').format(value)
    };
    win.dispatchEvent({ type: 'myjourney:locale-changed' });
    assert.deepEqual(Array.from(buttons, button => button.getAttribute('aria-label')),
      ['إزالة المحطة ١', 'إزالة المحطة ٢']);
    assert.equal(doc.activeElement, buttons[1]);
    assert.deepEqual(Array.from(rows, row => row.value), ['Same', 'Same']);
  } finally {
    h.cleanup();
  }
});

test('Existing Goal editor numbers saved, appended and planner-replaced remove actions without writing draft changes', async () => {
  const original = { id: 'saved-goal', title: 'Existing', status: 'active', milestones: [
    { id: 'same-1', text: 'Same', completed: true }, { id: 'same-2', text: 'Same', completed: false }
  ] };
  const h = createQuickCaptureHarness({ innerWidth: 390, storageSeed: { mj_goals: [original] } });
  try {
    const { document: doc, window: win } = h;
    win.App.navigate('goals');
    doc.querySelector('.goal-title-btn').click();
    const list = doc.querySelector('#milestones-container');
    const labels = () => Array.from(list.querySelectorAll('.remove-ms-btn'), x => x.getAttribute('aria-label'));
    const texts = () => Array.from(list.querySelectorAll('.milestone-input'), x => x.value);
    assert.deepEqual(labels(), ['Remove milestone 1', 'Remove milestone 2']);
    doc.querySelector('#add-milestone-btn').click();
    assert.deepEqual(labels(), ['Remove milestone 1', 'Remove milestone 2', 'Remove milestone 3']);
    const plan = { goalTitle: 'Existing', milestones: [{ title: 'First', tasks: [] }, { title: 'Second', tasks: [] }] };
    win.AIProvider.planGoal = async () => JSON.stringify(plan);
    let review = null;
    win.AIAssistant.reviewTextChange = options => { review = options; return true; };
    doc.querySelector('#btn-ai-goal-plan').click();
    await Promise.resolve();
    await Promise.resolve();
    doc.querySelector('#btn-apply-goal-plan').click();
    assert.ok(review, 'local fixture reaches the normal plan review');
    assert.deepEqual(texts(), ['Same', 'Same', '']);
    review.onApply();
    assert.deepEqual(texts(), ['First', 'Second']);
    assert.deepEqual(labels(), ['Remove milestone 1', 'Remove milestone 2']);
    assert.deepEqual(win.MJStorage.getItem('mj_goals', original.id).milestones, original.milestones);
  } finally {
    h.cleanup();
  }
});

test('Mobile Goal draft restores optional details, milestone identity and title focus without reviving an old planner', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    let owner = 'first';
    h.window.Auth = { getUser: () => ({ id: owner }) };
    const plans = [];
    h.window.Goals.launchGoalPlanner = (ctx) => { plans.push(ctx); };
    const q = (selector) => h.document.querySelector('#quick-capture-sheet ' + selector);
    const openGoal = () => QuickCapture.open({ kind: 'goal', source: 'dashboard' });
    const milestone = () => q('.qc-details-panel').querySelectorAll('.milestone-input');
    openGoal();
    q('.qc-title-input').value = 'Goal draft';
    q('.qc-details-toggle').click();
    q('.qc-goal-desc').value = 'Draft description';
    q('.qc-goal-pitfalls').value = 'Draft pitfalls';
    q('.qc-goal-cat').value = 'Draft category';
    q('.qc-chip-due').click();
    q('[data-due-preset="tomorrow"]').click();
    q('.qc-add-milestone-btn').click();
    milestone()[0].value = 'First milestone';
    q('.qc-add-milestone-btn').click();
    const ids = Array.from(milestone(), (el) => el.dataset.id);
    q('.qc-ai-goal-plan-btn').click();
    assert.equal(plans[0].isCurrentGoalForm(), true);
    q('.qc-ai-goal-plan-btn').focus();
    plans[0].focusTitle();
    assert.equal(h.document.activeElement, q('.qc-title-input'));
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    assert.equal(q('.qc-title-input').value, '');
    openGoal();
    assert.equal(plans[0].isCurrentGoalForm(), false);
    const currentPlanner = q('.qc-ai-goal-plan-btn');
    currentPlanner.focus();
    plans[0].focusTitle();
    assert.equal(h.document.activeElement, currentPlanner);
    q('.qc-title-input').focus();
    plans[0].applyPlan({ title: 'Stale plan', milestones: ['Stale row'] });
    assert.equal(q('.qc-title-input').value, 'Goal draft');
    assert.equal(h.document.activeElement, q('.qc-title-input'));
    assert.equal(q('.qc-details-toggle').getAttribute('aria-expanded'), 'true');
    assert.deepEqual(Array.from(milestone(), (el) => [el.dataset.id, el.value]),
      [[ids[0], 'First milestone'], [ids[1], '']]);
    assert.deepEqual(Array.from(q('.qc-milestones-container').querySelectorAll('.remove-ms-btn'), button => button.getAttribute('aria-label')),
      ['Remove milestone 1', 'Remove milestone 2']);
    q('.qc-add-btn').click();
    const rows = h.storage.getData('mj_goals');
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].title, rows[0].description, rows[0].pitfalls, rows[0].category, rows[0].deadline],
      ['Goal draft', 'Draft description', 'Draft pitfalls', 'Draft category', shiftLocalDateStr(1)]);
    assert.deepEqual(rows[0].milestones, [{ id: ids[0], text: 'First milestone', completed: false }]);
    QuickCapture.close();
    openGoal();
    assert.equal(q('.qc-title-input').value, '');
    assert.equal(milestone().length, 0);
    q('.qc-title-input').value = 'Old owner goal';
    q('.qc-ai-goal-plan-btn').click();
    owner = 'second';
    h.window.dispatchEvent({ type: 'myjourney:auth-changed' });
    assert.equal(plans[1].isCurrentGoalForm(), false);
    assert.equal(QuickCapture.isOpen(), false);
    openGoal();
    plans[1].applyPlan({ title: 'Old owner planner' });
    assert.equal(q('.qc-title-input').value, '');
  } finally {
    h.cleanup();
  }
});

test('Quick Capture title leaves modified, composing, or already-handled Enter alone', () => {
  for (const mobile of [false, true]) {
    for (const kind of ['task', 'goal']) {
      const h = createQuickCaptureHarness({ innerWidth: mobile ? 390 : 1280 });
      try {
        const { App, QuickCapture } = h.window;
        const collection = kind === 'task' ? 'mj_tasks' : 'mj_goals';
        if (mobile) QuickCapture.open({ kind });
        else App.navigate(kind === 'task' ? 'tasks' : 'goals');
        const title = h.document.getElementById(mobile ? 'qc-sheet-title' : 'qc-inline-' + kind + '-title');
        assert.equal(title.hasAttribute('required'), true);
        title.focus();
        title.value = 'Keep this draft';
        title.dispatchEvent({ type: 'input', bubbles: true });
        const start = h.storage.getData(collection).length;
        const press = (key, flags) => title.dispatchEvent({ type: 'keydown', key, bubbles: true, ...flags });
        for (const flags of [{ defaultPrevented: true }, { isComposing: true }, { keyCode: 229 },
          { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
          assert.equal(press('Enter', flags), !flags.defaultPrevented);
          assert.equal(h.storage.getData(collection).length, start, 'Ignored Enter cannot submit a draft');
          assert.equal(title.value, 'Keep this draft');
          assert.equal(h.document.activeElement, title);
        }
        if (!mobile) {
          assert.equal(press('Escape', { defaultPrevented: true }), false);
          assert.equal(title.value, 'Keep this draft', 'Prior cancellation prevents inline Escape from clearing the draft');
          assert.equal(title.closest('.quick-capture-inline').classList.contains('is-expanded'), true);
        }
        assert.equal(press('Enter'), false);
        const items = h.storage.getData(collection);
        assert.equal(items.length, start + 1);
        assert.equal(items.filter(item => item.title === 'Keep this draft').length, 1);
        if (mobile) {
          assert.equal(QuickCapture.isOpen(), true);
          assert.equal(title.value, '');
        }
      } finally {
        h.cleanup();
      }
    }
  }
});

test('Holding Enter in either checklist writer adds only one row', () => {
  for (const width of [390, 1280]) {
    const h = createQuickCaptureHarness({ innerWidth: width });
    try {
      const doc = h.document;
      const { App, BrainDump } = h.window;
      App.navigate('braindump');
      const isMobile = width < 768;
      if (isMobile) BrainDump.openNewThoughtModal('checklist');
      else doc.getElementById('keep-bar-checklist-btn').click();
      const section = doc.getElementById(isMobile ? 'modal-view-braindump' : 'section-braindump');
      const rows = () => section.querySelectorAll(isMobile ? '.checklist-item-input' : '.composer-item-input');
      const press = (row, repeat = false) => row.dispatchEvent({ type: 'keydown', key: 'Enter', repeat, bubbles: true, cancelable: true });
      const savedBefore = JSON.stringify(h.storage.getData('mj_braindump'));
      const first = rows()[0];
      first.value = 'Draft row';
      first.dispatchEvent({ type: 'input', bubbles: true });
      first.focus();
      assert.equal(press(first), false);
      if (isMobile) h.flushTimers();
      const [kept, second] = rows();
      assert.equal(rows().length, 2);
      assert.equal(kept.dataset.itemId, first.dataset.itemId);
      const contents = rows().map(row => row.value);
      assert.equal(doc.activeElement === second, true, `focus stays on the new row at ${width}px: ${doc.activeElement.dataset.itemId || doc.activeElement.id || doc.activeElement.tagName}`);
      for (let i = 0; i < 2; i++) {
        assert.equal(press(second, true), false);
        if (isMobile) h.flushTimers();
        assert.equal(rows().length, 2);
        assert.equal(doc.activeElement === second, true, `focus stays on the new row at ${width}px: ${doc.activeElement.dataset.itemId || doc.activeElement.id || doc.activeElement.tagName}`);
        assert.equal(rows()[0].dataset.itemId, kept.dataset.itemId);
        assert.deepEqual(rows().map(row => row.value), contents);
      }
      assert.equal(press(second), false);
      if (isMobile) h.flushTimers();
      assert.equal(rows().length, 3);
      assert.equal(doc.activeElement === rows()[2], true);
      assert.equal(JSON.stringify(h.storage.getData('mj_braindump')), savedBefore);
    } finally {
      h.cleanup();
    }
  }
});

test('Desktop and mobile checklist rows leave modified, composing, or already-handled Enter out of the add shortcut', () => {
  for (const mobile of [false, true]) {
    const h = createQuickCaptureHarness({ innerWidth: mobile ? 390 : 1280 });
    try {
      const doc = h.document;
      if (mobile) h.window.BrainDump.openNewThoughtModal('checklist');
      else {
        h.window.App.navigate('braindump');
        doc.getElementById('keep-bar-checklist-btn').click();
      }
      const root = doc.getElementById(mobile ? 'modal-view-braindump' : 'section-braindump');
      const selector = mobile ? '.checklist-item-input' : '.composer-item-input';
      const first = root.querySelector(selector);
      first.value = 'Local checklist draft';
      first.dispatchEvent({ type: 'input', bubbles: true });
      first.focus();
      const enter = flags => first.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true, ...flags });
      for (const flags of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true },
        { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
        assert.equal(enter(flags), !flags.defaultPrevented);
        assert.equal(root.querySelectorAll(selector).length, 1);
        assert.equal(doc.activeElement, first);
        assert.equal(first.value, 'Local checklist draft');
      }
      assert.equal(enter({}), false);
      if (mobile) h.flushTimers();
      const items = root.querySelectorAll(selector);
      assert.equal(items.length, 2);
      assert.equal(items[0].dataset.itemId, first.dataset.itemId);
      assert.ok(doc.activeElement === items[1], 'the new row receives focus');
      assert.equal(h.storage.getData('mj_braindump').length, 0);
    } finally {
      h.cleanup();
    }
  }
});

test('Task Category suggestions isolate written labels without overriding the picker direction for neutral labels', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const named = ['Field work: (Q2)!', 'الحديقة: (المرحلة ٢)!'];
    const neutral = ['2026 - 04', '٢٠٢٦ - ٠٤', '\u{1F331} + \u{1F33F}'];
    for (const category of named.concat(neutral)) h.storage.addItem('mj_tasks', { category });
    h.window.QuickCapture.open({ kind: 'task' });
    const sheet = h.document.getElementById('quick-capture-sheet');
    sheet.querySelector('.qc-chip-category').click();
    const pills = Array.from(sheet.querySelectorAll('.qc-category-pill'));
    for (const category of named.concat(neutral)) {
      const pill = pills.find(item => item.getAttribute('data-category') === category);
      assert.ok(pill, `Suggestion exists: ${category}`);
      assert.equal(pill.textContent, category);
      assert.equal(pill.getAttribute('dir') || null, named.includes(category) ? 'auto' : null);
    }
  } finally {
    h.cleanup();
  }
});

test('Quick Capture task category keeps the field open for modified Enter and previously handled or composing keys', () => {
  for (const mobile of [false, true]) {
    const h = createQuickCaptureHarness({ innerWidth: mobile ? 390 : 1280 });
    try {
      if (mobile) h.window.QuickCapture.open({ kind: 'task' });
      else h.window.App.navigate('tasks');
      const root = h.document.querySelector(mobile ? '#quick-capture-sheet' : '#section-tasks .quick-capture-inline');
      const title = root.querySelector('.qc-title-input');
      const chip = root.querySelector('.qc-chip-category');
      const category = root.querySelector('.qc-category-input');
      title.focus();
      title.value = 'Draft task';
      title.dispatchEvent({ type: 'input', bubbles: true });
      chip.click();
      category.focus();
      category.value = 'Garden (Phase 2)';
      category.dispatchEvent({ type: 'input', bubbles: true });
      const press = (key, flags) => category.dispatchEvent({ type: 'keydown', key, bubbles: true, ...flags });
      for (const key of ['Enter', 'Escape']) {
        const cases = [{ defaultPrevented: true }, { isComposing: true }, { keyCode: 229 }];
        if (key === 'Enter') cases.push({ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true });
        for (const flags of cases) {
          assert.equal(press(key, flags), !flags.defaultPrevented);
          assert.equal(chip.getAttribute('aria-expanded'), 'true');
          assert.equal(h.document.activeElement, category);
          assert.equal(category.value, 'Garden (Phase 2)');
          assert.equal(title.value, 'Draft task');
          assert.equal(h.storage.getData('mj_tasks').length, 0);
        }
      }
      assert.equal(press('Escape'), false);
      assert.equal(chip.getAttribute('aria-expanded'), 'false');
      assert.equal(h.document.activeElement, chip);
      chip.click();
      assert.equal(category.value, 'Garden (Phase 2)');
      assert.equal(press('Enter'), false);
      assert.equal(chip.getAttribute('aria-expanded'), 'false');
      assert.equal(h.document.activeElement, chip);
      assert.equal(h.storage.getData('mj_tasks').length, 0);
      root.querySelector('.qc-add-btn').click();
      const saved = h.storage.getData('mj_tasks');
      assert.equal(saved.length, 1);
      assert.equal(saved[0].title, 'Draft task');
      assert.equal(saved[0].category, 'Garden (Phase 2)');
    } finally {
      h.cleanup();
    }
  }
});

test('Keyboard clearing a task category keeps Quick Capture focus in the draft', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    const q = selector => h.document.querySelector('#quick-capture-sheet ' + selector);
    const title = q('.qc-title-input');
    const cat = q('.qc-chip-category');
    const remove = q('.qc-category-remove');
    const input = q('.qc-category-input');
    title.value = 'Draft task';
    const assignCategory = () => {
      cat.click();
      input.value = 'Draft category';
      input.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
      assert.equal(remove.hidden, false);
      assert.equal(remove.getAttribute('aria-label'), 'Clear category');
    };
    assignCategory();
    remove.focus();
    remove.dispatchEvent({ type: 'click', detail: 0, bubbles: true });
    assert.equal(remove.hidden, true);
    assert.ok(h.document.activeElement === cat);
    assert.equal(cat.getAttribute('aria-expanded'), 'false');
    assignCategory();
    title.focus();
    remove.dispatchEvent({ type: 'click', detail: 0, bubbles: true });
    assert.ok(h.document.activeElement === title);
    assert.equal(title.value, 'Draft task');
    assert.equal(h.storage.getData('mj_tasks').length, 0);
  } finally {
    h.cleanup();
  }
});

test('A held Escape cannot dismiss the Quick Capture writer after closing its date chooser', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const doc = h.document;
    const q = selector => doc.querySelector('#quick-capture-sheet ' + selector);
    const escape = (target, repeat = false) => target.dispatchEvent({ type: 'keydown', key: 'Escape', repeat, bubbles: true, cancelable: true });
    for (const kind of ['task', 'goal']) {
      QuickCapture.open({ kind, source: 'dashboard' });
      const title = q('.qc-title-input');
      const due = q('.qc-chip-due');
      title.value = 'Keep this draft';
      due.click();
      const today = q('[data-due-preset="today"]');
      today.focus();
      assert.equal(escape(today), false);
      assert.equal(due.getAttribute('aria-expanded'), 'false');
      assert.equal(doc.activeElement, due);
      for (let i = 0; i < 2; i++) {
        assert.equal(escape(due, true), false);
        assert.equal(QuickCapture.isOpen(), true);
        assert.equal(doc.activeElement, due);
        assert.equal(title.value, 'Keep this draft');
      }
      assert.equal(escape(due), false);
      assert.equal(QuickCapture.isOpen(), false);
    }
    assert.equal(h.storage.getData('mj_tasks').length, 0);
    assert.equal(h.storage.getData('mj_goals').length, 0);
  } finally {
    h.cleanup();
  }
});

test('Quick Capture leaves composing Escape to the input method, including the legacy IME code', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = (selector) => h.document.querySelector('#quick-capture-sheet ' + selector);
    const escape = (target, flags) => target.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, ...flags });
    for (const kind of ['task', 'goal']) {
      QuickCapture.open({ kind, source: 'dashboard' });
      const title = q('.qc-title-input');
      title.value = 'Local draft';
      for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
        assert.equal(escape(title, flags), true);
        assert.equal(QuickCapture.isOpen(), true);
        assert.equal(title.value, 'Local draft');
      }
      if (kind === 'task') {
        q('.qc-chip-category').click();
        const input = q('.qc-category-input');
        assert.equal(h.document.activeElement, input);
        assert.equal(escape(input, { isComposing: true }), true);
        assert.equal(h.document.activeElement, input);
        assert.equal(QuickCapture.isOpen(), true);
        assert.equal(escape(input, {}), false);
        assert.equal(h.document.activeElement, q('.qc-chip-category'));
        assert.equal(QuickCapture.isOpen(), true);
      }
      assert.equal(escape(title, {}), false);
      assert.equal(QuickCapture.isOpen(), false);
    }
    assert.equal(h.storage.getData('mj_tasks').length, 0);
    assert.equal(h.storage.getData('mj_goals').length, 0);
  } finally {
    h.cleanup();
  }
});

test('Mobile Quick Capture wraps Tab in both directions and leaves a higher modal in control', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { App, QuickCapture } = h.window;
    const q = (selector) => h.document.querySelector('#quick-capture-sheet ' + selector);
    const tab = (shiftKey = false) => h.document.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey, bubbles: true });
    for (const [kind, last] of [['task', '.qc-chip-note'], ['goal', '.qc-details-toggle']]) {
      QuickCapture.open({ kind, source: 'dashboard' });
      q(last).focus();
      tab();
      assert.equal(h.document.activeElement, q('.qc-sheet-close'));
      tab(true);
      assert.equal(h.document.activeElement, q(last));
      App.openModal('modal-settings');
      tab();
      assert.ok(h.document.getElementById('modal-settings').contains(h.document.activeElement));
      App.closeModal('modal-settings');
      QuickCapture.close();
    }
  } finally {
    h.cleanup();
  }
});

test('QuickCapture Desktop inline row & Tasks persistent group preservation across QuickCapture save', () => {
  const h = createQuickCaptureHarness({
    innerWidth: 1280,
    storageSeed: {
      mj_tasks: [
        { id: 't-done', title: 'Done task', status: 'done', priority: 'low', dueDate: getLocalTodayStr() },
        { id: 't-today', title: 'Today task', status: 'todo', priority: 'medium', dueDate: getLocalTodayStr() }
      ]
    }
  });
  try {
    const doc = h.document;
    const { App, Tasks, QuickCapture } = h.window;

    App.navigate('tasks');
    const inlineHost = doc.querySelector('#section-tasks .quick-capture-inline');
    assert.ok(inlineHost, 'Desktop inline Quick Capture row must render in Tasks');
    const inlineTitle = doc.getElementById('qc-inline-task-title');
    const inlineAdd = doc.getElementById('qc-inline-task-add');
    assert.equal(inlineAdd.disabled, true);

    inlineTitle.focus();
    assert.equal(inlineHost.classList.contains('is-expanded'), true);
    inlineTitle.value = 'Draft inline spec p1 tomorrow';
    inlineTitle.dispatchEvent({ type: 'input', bubbles: true });
    assert.equal(inlineAdd.disabled, false);

    inlineTitle.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
    const added = h.storage.getData('mj_tasks').find((t) => t.title === 'Draft inline spec');
    assert.ok(added, 'Desktop inline Enter must save parsed task');
    assert.equal(added.priority, 'high');
    assert.ok(added.dueDate);

    // Switch to mobile viewport and verify persistent group states (Done open, Today closed) survive QuickCapture save
    h.window.innerWidth = 390;
    Tasks.render();
    doc.querySelector('.mobile-group-header[data-target="group-tasks-done"]').click();
    doc.querySelector('.mobile-group-header[data-target="group-tasks-today"]').click();
    assert.equal(doc.querySelector('.mobile-group-header[data-target="group-tasks-done"]').getAttribute('aria-expanded'), 'true');
    assert.equal(doc.querySelector('.mobile-group-header[data-target="group-tasks-today"]').getAttribute('aria-expanded'), 'false');

    QuickCapture.open({ kind: 'task', source: 'tasks' });
    doc.getElementById('qc-sheet-title').value = 'Mobile batch task';
    doc.getElementById('qc-sheet-title').dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('qc-sheet-add').click();
    QuickCapture.close();

    assert.equal(doc.querySelector('.mobile-group-header[data-target="group-tasks-done"]').getAttribute('aria-expanded'), 'true');
    assert.equal(doc.querySelector('.mobile-group-header[data-target="group-tasks-today"]').getAttribute('aria-expanded'), 'false');
  } finally {
    h.cleanup();
  }
});

test('QuickCapture save strips parsed date and priority, keeps clock times, and Undo removes the item', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const doc = h.document;
    const { QuickCapture } = h.window;

    QuickCapture.open({ kind: 'task', source: 'dashboard' });
    const titleInput = doc.getElementById('qc-sheet-title');
    titleInput.value = 'Call dentist tomorrow at 5pm !high';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    titleInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });

    const saved = h.storage.getData('mj_tasks').find((task) => task.title === 'Call dentist at 5pm');
    assert.ok(saved, 'Save must strip tomorrow and !high while keeping the clock time in the title');
    assert.equal(saved.dueDate, shiftLocalDateStr(1));
    assert.equal(saved.priority, 'high');
    assert.equal(saved.status, 'todo');
    assert.equal(QuickCapture.isOpen(), true);

    const undoBtn = doc.querySelector('#toast-container .toast-action');
    assert.ok(undoBtn, 'Undo action must be offered after save');
    undoBtn.click();
    assert.equal(h.storage.getItem('mj_tasks', saved.id), null, 'Undo must remove the saved task');
    assert.equal(h.toasts[h.toasts.length - 1].message, 'Undone');

    titleInput.value = 'اشتري حليب اليوم';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('qc-sheet-add').click();
    const arSaved = h.storage.getData('mj_tasks').find((task) => task.title === 'اشتري حليب');
    assert.ok(arSaved, 'Arabic اليوم must be stripped from the saved title');
    assert.equal(arSaved.dueDate, shiftLocalDateStr(0));
    assert.equal(arSaved.priority, 'medium');

    titleInput.value = 'not a real date xyzzy';
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('qc-sheet-add').click();
    const plain = h.storage.getData('mj_tasks').find((task) => task.title === 'not a real date xyzzy');
    assert.ok(plain, 'Unparseable text must be saved with the title intact');
    assert.equal(plain.dueDate, '');
    assert.equal(plain.priority, 'medium');

    const priorityText = 'Call dentist !high';
    titleInput.value = priorityText;
    titleInput.dispatchEvent({ type: 'input', bubbles: true });
    h.flushTimers();
    const priorityRemove = doc.querySelector('#quick-capture-sheet .qc-priority-remove');
    assert.equal(priorityRemove.hidden, false);
    assert.equal(priorityRemove.getAttribute('aria-label'), 'Keep priority marker as text');
    const priorityTrigger = doc.querySelector('#quick-capture-sheet .themed-select-trigger');
    const priorityValue = doc.getElementById(priorityTrigger.getAttribute('aria-describedby'));
    assert.equal(priorityValue && priorityValue.textContent, 'High Priority');
    priorityRemove.focus();
    priorityRemove.dispatchEvent({ type: 'click', detail: 0, bubbles: true });
    assert.equal(priorityRemove.hidden, true);
    assert.ok(doc.activeElement === doc.querySelector('#quick-capture-sheet .themed-select-trigger'));
    assert.equal(titleInput.value, priorityText);
    assert.equal(priorityTrigger.getAttribute('aria-describedby'), null);
    doc.getElementById('qc-sheet-add').click();
    const savedPriorityText = h.storage.getData('mj_tasks').find(task => task.title === priorityText);
    assert.ok(savedPriorityText);
    assert.equal(savedPriorityText.priority, 'medium');

    QuickCapture.close();
    QuickCapture.open({ kind: 'goal', source: 'dashboard' });
    const goalTitle = doc.getElementById('qc-sheet-title');
    goalTitle.value = 'Run a 5K next week';
    goalTitle.dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('qc-sheet-add').click();
    const goal = h.storage.getData('mj_goals').find((item) => item.title === 'Run a 5K');
    assert.ok(goal, 'Goal create must succeed when pitfalls are empty');
    assert.equal(goal.pitfalls, '');
    assert.equal(goal.deadline, shiftLocalDateStr(7));
    assert.equal(goal.status, 'active');
    assert.deepEqual(goal.milestones, []);
  } finally {
    h.cleanup();
  }
});

test('Existing Task and Goal edit title Enter honors prior cancellation before any save', () => {
  const h = createQuickCaptureHarness({ innerWidth: 1280, storageSeed: {
    mj_tasks: [{ id: 'edit-task', title: 'Original task', description: 'Stored text', priority: 'medium', status: 'todo' }],
    mj_goals: [{ id: 'edit-goal', title: 'Original goal', description: 'Stored text', status: 'active', milestones: [] }]
  } });
  try {
    for (const kind of ['task', 'goal']) {
      const collection = 'mj_' + kind + 's';
      const id = 'edit-' + kind;
      const original = 'Original ' + kind;
      h.window.App.navigate(kind + 's');
      h.document.querySelector('[data-id="' + id + '"] .edit-btn').click();
      const title = h.document.getElementById(kind + '-title');
      const description = h.document.getElementById(kind + '-desc');
      title.focus();
      title.value = 'Unsaved ' + kind;
      description.value = 'New description';
      const press = flags => title.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true, ...flags });
      const read = () => { const item = h.storage.getItem(collection, id); return [item.title, item.description]; };
      for (const flags of [{ defaultPrevented: true }, { isComposing: true }, { keyCode: 229 }]) {
        assert.equal(press(flags), !flags.defaultPrevented);
        assert.deepEqual(read(), [original, 'Stored text']);
        assert.equal(h.document.getElementById(kind + '-title'), title);
        assert.equal(h.document.activeElement, title);
        assert.equal(title.value, 'Unsaved ' + kind);
        assert.equal(description.value, 'New description');
      }
      assert.equal(press({}), false);
      assert.deepEqual(read(), ['Unsaved ' + kind, 'New description']);
      assert.equal(h.storage.getData(collection).length, 1);
    }
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 2. Goals: Empty Pitfalls (Create + Edit), Enter-to-Save, AI Goal Planner
// ============================================================================

test('Goals: empty pitfalls succeeds on create (QuickCapture & inline) and edit, #goal-title Enter saves, and AI Goal Planner works with empty pitfalls', async () => {
  const h = createQuickCaptureHarness({
    innerWidth: 1280,
    storageSeed: {
      mj_goals: [
        { id: 'g1', title: 'Existing Goal', description: '', pitfalls: 'Old obstacle', category: 'Health', deadline: '', status: 'active', milestones: [] }
      ]
    }
  });
  try {
    const doc = h.document;
    const { App, Goals, QuickCapture, AIProvider } = h.window;

    // 1. Desktop inline QuickCapture goal create with empty pitfalls
    App.navigate('goals');
    const qcGoalTitle = doc.getElementById('qc-inline-goal-title');
    qcGoalTitle.focus();
    qcGoalTitle.value = 'Run 5K';
    qcGoalTitle.dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('qc-inline-goal-add').click();

    const createdInline = h.storage.getData('mj_goals').find((g) => g.title === 'Run 5K');
    assert.ok(createdInline, 'Creating goal via QuickCapture inline with empty pitfalls must succeed');
    assert.equal(createdInline.pitfalls, '');

    // 2. Goals edit form: clearing pitfalls succeeds + #goal-title Enter triggers save
    doc.querySelector('#section-goals .goal-card[data-id="g1"] .edit-btn').click();
    const editTitle = doc.getElementById('goal-title');
    const editPitfalls = doc.getElementById('goal-pitfalls');
    assert.ok(editTitle && editPitfalls);
    editTitle.value = 'Updated Goal No Pitfalls';
    editPitfalls.value = '';
    editTitle.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });

    const updatedGoal = h.storage.getItem('mj_goals', 'g1');
    assert.equal(updatedGoal.title, 'Updated Goal No Pitfalls');
    assert.equal(updatedGoal.pitfalls, '', 'Editing goal with empty pitfalls must succeed');

    // 3. AI Goal Planner works with empty pitfalls in both QuickCapture details & Goals edit form
    const planCalls = [];
    AIProvider.planGoal = async (title, opts) => {
      planCalls.push({ title, opts });
      return JSON.stringify({
        goalTitle: title,
        timeframe: '30 Days',
        pitfalls: ['Skipping practice'],
        milestones: [{ title: 'Week 1 habit', targetDay: 7, tasks: ['Prepare checklist'] }]
      });
    };

    // 3a. From QuickCapture details expander
    QuickCapture.open({ kind: 'goal', source: 'goals' });
    doc.getElementById('qc-sheet-title').value = 'Ship v2';
    doc.getElementById('qc-sheet-title').dispatchEvent({ type: 'input', bubbles: true });
    doc.querySelector('#quick-capture-sheet .qc-details-toggle').click();
    assert.equal(doc.getElementById('qc-sheet-goal-pitfalls').value, '');
    assert.equal(doc.querySelector('#quick-capture-sheet .qc-add-milestone-btn').getAttribute('id'), null);
    const capturePlanner = doc.querySelector('#quick-capture-sheet .qc-ai-goal-plan-btn');
    assert.equal(capturePlanner.getAttribute('id'), null);
    capturePlanner.click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(planCalls.length, 1);
    assert.equal(doc.getElementById('modal-ai-goal-planner').classList.contains('active'), true);
    App.closeModal('modal-ai-goal-planner');
    QuickCapture.close();

    // 3b. From Goals edit form
    doc.querySelector('#section-goals .goal-card[data-id="g1"] .edit-btn').click();
    assert.equal(doc.getElementById('goal-pitfalls').value, '');
    doc.querySelector('#section-goals #btn-ai-goal-plan').click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(planCalls.length, 2);
    assert.equal(doc.getElementById('modal-ai-goal-planner').classList.contains('active'), true);
    App.closeModal('modal-ai-goal-planner');
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 3. Toast Backward Compatibility & Action Button Contract
// ============================================================================

test('Toast: backward-compatible 2-arg showToast and 3-arg { actionLabel, onAction, duration } with single-fire dismiss & CSS >= 44px', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const doc = h.document;
    const { App } = h.window;
    const container = doc.getElementById('toast-container');

    // 1. 2-arg call defaults to 3000ms and plain textContent
    App.showToast('Plain info', 'info');
    assert.equal(container.querySelectorAll('.toast').length, 1);
    assert.equal(container.querySelector('.toast-action'), null);
    assert.equal(h.timers[h.timers.length - 1].delay, 3000);
    h.flushTimers();
    assert.equal(container.querySelectorAll('.toast').length, 0);

    // 2. 3-arg action toast defaults to 6000ms, renders .toast-action, calls onAction once, and dismisses immediately
    let actionCalls = 0;
    App.showToast('Task added', 'success', {
      actionLabel: 'Undo',
      onAction: () => { actionCalls++; }
    });
    assert.equal(h.timers[h.timers.length - 1].delay, 6000, 'Action toast default duration must be 6000ms');

    const actionBtn = container.querySelector('.toast .toast-action');
    assert.ok(actionBtn);
    assert.equal(actionBtn.textContent, 'Undo');

    actionBtn.click();
    assert.equal(actionCalls, 1, 'onAction must run on click');
    assert.equal(actionBtn.disabled, true);
    assert.equal(container.querySelectorAll('.toast').length, 0, 'Toast must dismiss immediately on action click');

    // Second click cannot fire onAction again
    actionBtn.dispatchEvent({ type: 'click', bubbles: true });
    assert.equal(actionCalls, 1, 'onAction must fire at most once');

    // 3. Custom duration respected
    App.showToast('Quick custom', 'info', {
      actionLabel: 'Retry',
      onAction: () => {},
      duration: 4200
    });
    assert.equal(h.timers[h.timers.length - 1].delay, 4200);

    // 4. CSS >= 44px touch target on .toast-action
    const compCss = readRel('css/components.css');
    assert.match(compCss, /\.toast-action\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/ms);
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 4. Notes (Keep-style Composer, Autosave, Undo, Duplicate Warning, Lifecycle)
// ============================================================================

test('Task capture from an empty Done view reveals the saved task and consumes the origin', () => {
  const h = createQuickCaptureHarness({ innerWidth: 1280 });
  try {
    const doc = h.document;
    const { App, Tasks } = h.window;
    const section = doc.getElementById('section-tasks');
    const filter = name => section.querySelector(`.filter-btn[data-filter="${name}"]`).click();
    const selected = () => section.querySelector('.filter-btn[aria-selected="true"]').dataset.filter;
    const open = () => section.querySelector('.empty-state-cta').click();
    const title = () => doc.getElementById('qc-inline-task-title');
    const key = value => title().dispatchEvent({ type: 'keydown', key: value, bubbles: true });
    App.navigate('tasks');
    filter('done');
    open();
    assert.equal(selected(), 'done');
    key('Escape');
    assert.equal(selected(), 'done');
    open();
    title().value = 'Task from an empty Done view';
    title().dispatchEvent({ type: 'input', bubbles: true });
    Tasks.render();
    const add = h.storage.addItem;
    h.storage.addItem = () => null;
    key('Enter');
    assert.equal(selected(), 'done');
    assert.equal(title().value, 'Task from an empty Done view');
    assert.equal(h.storage.calls.add.length, 0);
    h.storage.addItem = add;
    key('Enter');
    h.flushTimers();
    assert.equal(selected(), 'todo');
    assert.deepEqual(h.storage.calls.add.map(x => x.item.status), ['todo']);
    filter('done');
    title().value = 'Another normal task';
    key('Enter');
    h.flushTimers();
    assert.equal(selected(), 'done');
    open();
    title().value = 'Draft after leaving Tasks';
    title().dispatchEvent({ type: 'input', bubbles: true });
    App.navigate('dashboard');
    App.navigate('tasks');
    key('Enter');
    h.flushTimers();
    assert.equal(selected(), 'done');
    assert.equal(h.storage.calls.add.length, 3);
  } finally {
    h.cleanup();
  }
});

test('Goal capture from an empty Completed view reveals the saved goal and consumes the origin', () => {
  const h = createQuickCaptureHarness({ innerWidth: 1280 });
  try {
    const doc = h.document;
    const { App, Goals } = h.window;
    const section = doc.getElementById('section-goals');
    const filter = name => section.querySelector(`.filter-btn[data-filter="${name}"]`).click();
    const selected = () => section.querySelector('.filter-btn[aria-selected="true"]').dataset.filter;
    const open = () => section.querySelector('.empty-state-cta').click();
    const title = () => doc.getElementById('qc-inline-goal-title');
    const key = value => title().dispatchEvent({ type: 'keydown', key: value, bubbles: true });
    App.navigate('goals');
    filter('completed');
    open();
    assert.equal(selected(), 'completed');
    key('Escape');
    assert.equal(selected(), 'completed');
    open();
    title().value = 'Goal from an empty Completed view';
    title().dispatchEvent({ type: 'input', bubbles: true });
    Goals.render();
    const add = h.storage.addItem;
    h.storage.addItem = () => null;
    key('Enter');
    assert.equal(selected(), 'completed');
    assert.equal(title().value, 'Goal from an empty Completed view');
    assert.equal(h.storage.calls.add.length, 0);
    h.storage.addItem = add;
    key('Enter');
    h.flushTimers();
    assert.equal(selected(), 'active');
    assert.deepEqual(h.storage.calls.add.map(x => x.item.status), ['active']);
    filter('completed');
    title().value = 'Another normal goal';
    key('Enter');
    h.flushTimers();
    assert.equal(selected(), 'completed');
    open();
    title().value = 'Draft after leaving Goals';
    title().dispatchEvent({ type: 'input', bubbles: true });
    App.navigate('dashboard');
    App.navigate('goals');
    key('Enter');
    h.flushTimers();
    assert.equal(selected(), 'completed');
    assert.equal(h.storage.calls.add.length, 3);
  } finally {
    h.cleanup();
  }
});

test('Empty Pinned and Archived creation reveals a normal note only after saving', () => {
  const h = createQuickCaptureHarness({ innerWidth: 1280 });
  try {
    const doc = h.document;
    const { App, BrainDump } = h.window;
    const section = doc.getElementById('section-braindump');
    const create = () => section.querySelector('.empty-state-cta').click();
    App.navigate('braindump');
    for (const filter of ['pinned', 'archived']) {
      BrainDump.setFilter(filter);
      create();
      assert.equal(BrainDump.getFilter(), filter);
      assert.equal(BrainDump.commitDesktopComposerIfNonEmpty().saved, false);
      assert.equal(BrainDump.getFilter(), filter, 'a blank draft preserves the filter');
      create();
      doc.getElementById('thought-title').value = 'Note started in ' + filter;
      assert.equal(BrainDump.commitDesktopComposerIfNonEmpty().saved, true);
      assert.equal(BrainDump.getFilter(), 'all');
      const latest = h.storage.calls.add[h.storage.calls.add.length - 1];
      assert.equal(latest.item.pinned, false);
      assert.equal(latest.item.archived, false);
    }
    BrainDump.setFilter('pinned');
    doc.getElementById('keep-bar-trigger').click();
    doc.getElementById('thought-title').value = 'Note from independent entry point';
    assert.equal(BrainDump.commitDesktopComposerIfNonEmpty().saved, true);
    assert.equal(BrainDump.getFilter(), 'pinned');
    create();
    doc.getElementById('thought-title').value = 'Draft after changing the view and back';
    BrainDump.setFilter('archived');
    BrainDump.setFilter('pinned');
    assert.equal(BrainDump.commitDesktopComposerIfNonEmpty().saved, true);
    assert.equal(BrainDump.getFilter(), 'pinned', 'a draft does not override a later filter choice');
  } finally {
    h.cleanup();
  }
});

test('Folder dialog delegates initial name focus to the modal scheduler', () => {
  const html = readRel('index.html');
  assert.match(html, /<input\b[^>]*\bid="folder-name-input"[^>]*\bdata-initial-focus\b/);
  assert.doesNotMatch(readRel('js/braindump.js'), /getElementById\('folder-name-input'\)\.focus\(/);
});

test('Folder name Enter uses the existing save only for the active top Folder dialog', () => {
  const h = createQuickCaptureHarness();
  try {
    const doc = h.document;
    const { App, Folders } = h.window;
    const form = doc.getElementById('modal-folder-form');
    const name = doc.getElementById('folder-name-input');
    const save = doc.getElementById('save-folder-btn');
    const enter = flags => name.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true, ...flags });
    const count = () => Folders.getFolders().filter(f => f === 'New writing folder').length;
    name.value = ' New writing folder ';
    assert.equal(enter({}), true);
    App.openModal(form.id);
    name.focus();
    for (const flags of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { shiftKey: true },
      { metaKey: true }, { ctrlKey: true }, { altKey: true }, { defaultPrevented: true }]) {
      assert.equal(enter(flags), !flags.defaultPrevented);
      assert.equal(count(), 0);
      assert.equal(form.classList.contains('active'), true);
    }
    save.disabled = true;
    assert.equal(enter({}), true);
    assert.equal(count(), 0);
    save.disabled = false;
    App.openModal('modal-note-discard');
    assert.equal(enter({}), true);
    assert.equal(count(), 0);
    App.closeModal('modal-note-discard');
    assert.equal(enter({}), false);
    h.flushTimers();
    assert.equal(form.classList.contains('active'), false);
    assert.equal(count(), 1);
    assert.equal(enter({}), true);
    assert.equal(count(), 1);
  } finally {
    h.cleanup();
  }
});

test('Notes (Keep-style): desktop composing Escape stays in the draft; ordinary Escape saves once', () => {
  const h = createQuickCaptureHarness({ innerWidth: 1280 });
  try {
    const doc = h.document;
    const { App, BrainDump } = h.window;
    App.navigate('braindump');
    doc.getElementById('keep-bar-trigger').click();
    const title = doc.getElementById('thought-title');
    title.value = 'Local composed note';
    title.focus();
    BrainDump.getQuillInstance().simulateUserInput('<p>Body fixture</p>', 'Body fixture');
    const escape = flags => title.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, ...flags });
    for (const flags of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
      assert.equal(escape(flags), !flags.defaultPrevented);
      assert.equal(h.storage.calls.add.length, 0);
      assert.equal(doc.getElementById('thought-title'), title);
      assert.equal(doc.activeElement, title);
      assert.equal(title.value, 'Local composed note');
    }
    assert.equal(escape({}), false);
    assert.ok(doc.querySelector('#toast-container .toast-action'));
    h.flushTimers();
    const notes = h.storage.getData('mj_braindump');
    assert.equal(notes.length, 1);
    assert.equal(notes[0].title, 'Local composed note');
    assert.equal(notes[0].text, 'Body fixture');
    assert.equal(doc.getElementById('thought-title'), null);
    assert.equal(doc.activeElement, doc.getElementById('keep-bar-trigger'));
  } finally {
    h.cleanup();
  }
});

test('Notes (Keep-style): desktop markup has no #save-thought, Keep bar expands, Escape/Close/outside commit, Undo, checkDuplicate, and pagehide/visibilitychange', async () => {
  const h = createQuickCaptureHarness({
    innerWidth: 1280,
    storageSeed: {
      mj_braindump: [
        { id: 'old-n1', title: 'Existing note', text: '<p>Old text</p>', color: '#FFF9C4', pinned: false, archived: false, folder: '', createdAt: '2026-11-26T09:00:00Z' }
      ]
    }
  });
  try {
    const doc = h.document;
    const { App, BrainDump, AINotes } = h.window;
    const section = doc.getElementById('section-braindump');

    let dupeQueries = [];
    AINotes.checkDuplicate = async (text) => {
      dupeQueries.push(text);
      return text.includes('Duplicate trigger') ? { id: 'old-n1', score: 0.92 } : null;
    };

    // 1. Collapsed #braindump-keep-bar renders and expanded composer has NO #save-thought
    App.navigate('braindump');
    assert.equal(doc.getElementById('save-thought'), null, 'Collapsed BrainDump must not render #save-thought');
    const keepBar = doc.getElementById('braindump-keep-bar');
    assert.ok(keepBar, '#braindump-keep-bar must render on desktop');

    doc.getElementById('keep-bar-trigger').click();
    assert.ok(section.querySelector('.braindump-keep-composer'), 'Clicking keep bar expands .braindump-keep-composer');
    assert.equal(doc.getElementById('save-thought'), null, 'Expanded Keep composer must NOT render #save-thought');

    // 2. Empty draft on Close / Escape is silently discarded (zero storage writes, zero Undo toast)
    const addsBeforeEmpty = h.storage.calls.add.length;
    const toastsBeforeEmpty = h.toasts.length;
    doc.getElementById('keep-close-btn').click();
    assert.equal(h.storage.calls.add.length, addsBeforeEmpty);
    assert.equal(h.toasts.length, toastsBeforeEmpty);
    assert.ok(doc.getElementById('braindump-keep-bar'), 'Empty close collapses back to Keep bar');

    // 3. Non-empty note via Escape saves, triggers Undo toast, and non-blocking duplicate warning toast
    doc.getElementById('keep-bar-trigger').click();
    doc.getElementById('thought-title').value = 'Duplicate Note';
    BrainDump.getQuillInstance().simulateUserInput('<p>Duplicate trigger text</p>', 'Duplicate trigger text');
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true });

    const noteSaved = h.storage.getData('mj_braindump').find((n) => n.title === 'Duplicate Note');
    assert.ok(noteSaved, 'Escape must commit non-empty desktop Keep composer');
    assert.ok(doc.getElementById('toast-container').querySelector('.toast-action'), 'Desktop note save must show Undo toast');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(dupeQueries.length, 1);
    assert.equal(h.toasts[h.toasts.length - 1].type, 'warning', 'Non-blocking checkDuplicate warning toast must appear after save');

    // Undo deletes the desktop-saved note
    const firstActionToast = doc.querySelector('#toast-container .toast-action');
    firstActionToast.click();
    assert.equal(h.storage.getItem('mj_braindump', noteSaved.id), null, 'Undo on desktop note must delete it');

    // 4. Checklist via outside click commits non-empty checklist
    doc.getElementById('keep-bar-checklist-btn').click();
    const chkInp = section.querySelector('.composer-item-input');
    assert.ok(chkInp);
    chkInp.value = 'Buy coffee';
    chkInp.dispatchEvent({ type: 'input', bubbles: true });
    doc.getElementById('section-tasks').click(); // outside click
    const chkSaved = h.storage.getData('mj_braindump').find((n) => n.type === 'checklist' && n.text.includes('Buy coffee'));
    assert.ok(chkSaved, 'Outside click must commit non-empty Keep checklist');

    // 5. pagehide commits desktop composer
    doc.getElementById('keep-bar-trigger').click();
    doc.getElementById('thought-title').value = 'Saved on pagehide';
    h.window.dispatchEvent({ type: 'pagehide' });
    assert.ok(h.storage.getData('mj_braindump').find((n) => n.title === 'Saved on pagehide'));

    // 6. Mobile modal: NEW dirty note commits on visibilitychange('hidden') WITH Undo toast; EXISTING edit does NOT emit Undo toast
    h.window.innerWidth = 390;
    BrainDump.openNewThoughtModal('note');
    doc.getElementById('view-braindump-title').value = 'Mobile draft hidden';
    doc.getElementById('view-braindump-title').dispatchEvent({ type: 'input', bubbles: true });
    doc.visibilityState = 'hidden';
    doc.dispatchEvent({ type: 'visibilitychange', bubbles: false });
    doc.visibilityState = 'visible';

    const mobNew = h.storage.getData('mj_braindump').find((n) => n.title === 'Mobile draft hidden');
    assert.ok(mobNew, 'visibilitychange hidden must commit dirty mobile modal');
    assert.equal(h.toasts[h.toasts.length - 1].options && h.toasts[h.toasts.length - 1].options.actionLabel, 'Undo');
    App.closeModal('modal-view-braindump');

    // Editing existing note -> Saved toast WITHOUT Undo option
    BrainDump.openThoughtModal('old-n1');
    doc.getElementById('view-braindump-title').value = 'Existing note edited';
    doc.getElementById('view-braindump-title').dispatchEvent({ type: 'input', bubbles: true });
    const editRes = BrainDump.commitModalIfDirty();
    assert.equal(editRes.saved, true);
    const lastToast = h.toasts[h.toasts.length - 1];
    assert.equal(lastToast.message, 'Saved');
    assert.equal(Boolean(lastToast.options && lastToast.options.actionLabel), false, 'Editing existing note must not show Undo toast');
  } finally {
    h.cleanup();
  }
});

// ============================================================================
// 5. Static & Privacy Guards (TABLE_COLUMNS, Zero Console/Emoji, i18n, SW, HTML, CSS)
// ============================================================================

test('Static & privacy guards: TABLE_COLUMNS, zero console/emoji, 29 i18n keys across 4 catalogs, sw.js v89 + ASSETS, index.html order, CSS invariants', () => {
  // 1. TABLE_COLUMNS exact sets in js/auth.js
  const authSrc = readRel('js/auth.js');
  const tcMatch = authSrc.match(/const\s+TABLE_COLUMNS\s*=\s*\{[\s\S]*?\n\s*\};/);
  assert.ok(tcMatch, 'js/auth.js must define TABLE_COLUMNS');
  const tcSandbox = {};
  vm.runInNewContext(tcMatch[0].replace('const TABLE_COLUMNS', 'this.TABLE_COLUMNS'), tcSandbox);
  const expectedCols = {
    braindump: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'text', 'color', 'pinned', 'archived', 'tags', 'type', 'items', 'folder'],
    goals: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'description', 'pitfalls', 'tags', 'status', 'category', 'deadline', 'milestones'],
    tasks: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'description', 'tags', 'due_date', 'status', 'priority', 'category'],
    events: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'notes', 'color', 'date', 'type'],
    journal: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'content', 'tags', 'date', 'mood'],
    habits: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'color', 'name', 'entries'],
    courses: ['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'name', 'code', 'term', 'year', 'color', 'archived']
  };
  assert.deepEqual(Object.keys(tcSandbox.TABLE_COLUMNS).sort(), Object.keys(expectedCols).sort());
  for (const [tbl, cols] of Object.entries(expectedCols)) {
    assert.deepEqual(Array.from(tcSandbox.TABLE_COLUMNS[tbl]).sort(), cols.slice().sort(), `TABLE_COLUMNS.${tbl} mismatch`);
  }

  // 2. Zero console.log / console.info / console.debug in js/quick-parse.js and js/quick-capture.js
  for (const rel of ['js/quick-parse.js', 'js/quick-capture.js']) {
    const src = readRel(rel);
    assert.equal(/\bconsole\.(?:log|info|debug)\s*\(/.test(src), false, `${rel} must contain zero console.log/info/debug`);
  }

  // 3. Zero emojis across all changed/added files
  const filesToCheckForEmoji = [
    'js/quick-parse.js',
    'js/quick-capture.js',
    'js/app.js',
    'js/mobile-nav.js',
    'js/tasks.js',
    'js/goals.js',
    'js/braindump.js',
    'js/i18n.js',
    'locales/en.json',
    'locales/ar.json',
    'css/components.css',
    'css/mobile.css',
    'index.html',
    'sw.js',
    'tests/quick-parse.test.js',
    'tests/quick-capture.test.js',
    'tests/mobile-polish.test.js',
    'tests/themed-select.test.js',
    'tests/tasks-groups.test.js'
  ];
  for (const rel of filesToCheckForEmoji) {
    assert.equal(EMOJI_REGEX.test(readRel(rel)), false, `${rel} must contain zero emojis`);
  }

  // 4. All 29 i18n keys identical across all 4 catalogs with real Arabic script
  const enJson = JSON.parse(readRel('locales/en.json'));
  const arJson = JSON.parse(readRel('locales/ar.json'));
  const i18nSandbox = { window: {}, document: undefined, localStorage: undefined, navigator: undefined };
  i18nSandbox.window = i18nSandbox;
  vm.runInNewContext(readRel('js/i18n.js'), i18nSandbox);
  const { I18n } = i18nSandbox;

  const expectedKeys = [
    'common.undo',
    'quick_capture.add_task_placeholder',
    'quick_capture.add_goal_placeholder',
    'quick_capture.take_note',
    'quick_capture.add',
    'quick_capture.close',
    'quick_capture.due',
    'quick_capture.today',
    'quick_capture.tomorrow',
    'quick_capture.next_week',
    'quick_capture.pick_date',
    'quick_capture.clear',
    'quick_capture.clear_category',
    'quick_capture.clear_due_date',
    'quick_capture.priority',
    'quick_capture.category',
    'quick_capture.new_category',
    'quick_capture.note',
    'quick_capture.add_details',
    'quick_capture.hide_details',
    'quick_capture.pitfalls_optional',
    'quick_capture.remove_match',
    'quick_capture.keep_date_as_text',
    'quick_capture.keep_priority_as_text',
    'quick_capture.task_added',
    'quick_capture.goal_added',
    'quick_capture.note_saved',
    'quick_capture.undone',
    'quick_capture.checklist',
    'quick_capture.color',
    'quick_capture.ai_menu',
    'quick_capture.sheet_label_task',
    'quick_capture.sheet_label_goal'
  ];
  assert.equal(expectedKeys.length, 33);
  for (const key of expectedKeys) {
    assert.ok(enJson[key] && enJson[key].trim().length > 0, `locales/en.json missing ${key}`);
    assert.ok(arJson[key] && arJson[key].trim().length > 0, `locales/ar.json missing ${key}`);
    assert.ok(/[\u0600-\u06FF]/.test(arJson[key]), `locales/ar.json ${key} must contain Arabic script`);
    assert.equal(I18n.locales.en[key], enJson[key], `js/i18n.js EN mismatch for ${key}`);
    assert.equal(I18n.locales.ar[key], arJson[key], `js/i18n.js AR mismatch for ${key}`);
  }

  // 5. sw.js CACHE_NAME === 'my-journey-v608' + ASSETS precaching & index.html script order
  const swSrc = readRel('sw.js');
  const cacheMatch = swSrc.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(cacheMatch && cacheMatch[1] === 'my-journey-v608', 'sw.js CACHE_NAME must be my-journey-v608');
  assert.ok(swSrc.includes("'./js/quick-parse.js'"));
  assert.ok(swSrc.includes("'./js/quick-capture.js'"));

  const parseIdx = INDEX_HTML.indexOf('<script src="js/quick-parse.js"></script>');
  const captureIdx = INDEX_HTML.indexOf('<script src="js/quick-capture.js"></script>');
  const appIdx = INDEX_HTML.indexOf('<script src="js/app.js"></script>');
  const navIdx = INDEX_HTML.indexOf('<script src="js/mobile-nav.js"></script>');
  assert.ok(parseIdx > -1 && captureIdx > -1 && appIdx > -1 && navIdx > -1);
  assert.ok(parseIdx < captureIdx && captureIdx < appIdx && appIdx < navIdx, 'index.html script order must load quick-parse -> quick-capture -> app -> mobile-nav');

  // 6. CSS guards: 3 prefers-reduced-motion blocks across css/, single balanced max-width: 768px & zero 26px in css/mobile.css
  const cssFiles = fs.readdirSync(path.join(ROOT, 'css')).filter((f) => f.endsWith('.css'));
  let reducedMotionCount = 0;
  for (const f of cssFiles) {
    const matches = readRel(path.join('css', f)).match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g);
    if (matches) reducedMotionCount += matches.length;
  }
  assert.equal(reducedMotionCount, 3, 'css/ must contain exact 3 prefers-reduced-motion blocks');

  const mobileCss = readRel('css/mobile.css');
  assert.equal(mobileCss.includes('26px'), false, 'css/mobile.css must contain zero 26px occurrences');
  const noComments = mobileCss.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(noComments, /^@media\s*\(\s*max-width:\s*768px\s*\)\s*\{/);
  let depth = 0;
  let closedAt = -1;
  for (let i = 0; i < noComments.length; i++) {
    if (noComments[i] === '{') depth++;
    else if (noComments[i] === '}') {
      depth--;
      if (depth === 0) {
        closedAt = i;
        break;
      }
    }
  }
  assert.equal(depth, 0);
  assert.equal(noComments.slice(closedAt + 1).trim(), '');
});

test('Desktop and mobile checklist rows keep composing or already-handled Enter out of the add shortcut', () => {
  for (const mobile of [false, true]) {
    const h = createQuickCaptureHarness({ innerWidth: mobile ? 390 : 1280 });
    try {
      const doc = h.document;
      if (mobile) h.window.BrainDump.openNewThoughtModal('checklist');
      else {
        h.window.App.navigate('braindump');
        doc.getElementById('keep-bar-checklist-btn').click();
      }
      const root = doc.getElementById(mobile ? 'modal-view-braindump' : 'section-braindump');
      const selector = mobile ? '.checklist-item-input' : '.composer-item-input';
      const first = root.querySelector(selector);
      first.value = 'Local checklist draft';
      first.dispatchEvent({ type: 'input', bubbles: true });
      first.focus();
      const enter = flags => first.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true, ...flags });
      for (const flags of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
        assert.equal(enter(flags), !flags.defaultPrevented);
        assert.equal(root.querySelectorAll(selector).length, 1);
        assert.equal(doc.activeElement, first);
        assert.equal(first.value, 'Local checklist draft');
      }
      assert.equal(enter({}), false);
      if (mobile) h.flushTimers();
      const items = root.querySelectorAll(selector);
      assert.equal(items.length, 2);
      assert.equal(items[0].dataset.itemId, first.dataset.itemId);
      assert.ok(doc.activeElement === items[1], 'the new row receives focus');
      assert.equal(h.storage.getData('mj_braindump').length, 0);
    } finally {
      h.cleanup();
    }
  }
});

test('Desktop Keep composer plays expand/collapse motion once per transition and respects reduced motion', () => {
  const compCss = readRel('css/components.css');
  assert.ok(compCss.includes('@keyframes keepComposerExpand'));
  assert.ok(compCss.includes('@keyframes keepBarCollapseIn'));
  assert.ok(compCss.includes('.braindump-keep-composer.is-expanding'));
  assert.ok(compCss.includes('.braindump-keep-bar.is-collapsing'));
  assert.ok(compCss.includes('.braindump-keep-closing-ghost'));

  const h = createQuickCaptureHarness({ innerWidth: 1280 });
  try {
    const doc = h.document;
    const { App, BrainDump } = h.window;
    const section = doc.getElementById('section-braindump');

    App.navigate('braindump');
    const initialBar = doc.getElementById('braindump-keep-bar');
    assert.ok(initialBar);
    assert.equal(initialBar.classList.contains('is-collapsing'), false, 'Initial render must not play collapse animation');

    doc.getElementById('keep-bar-trigger').click();
    const expanded = section.querySelector('.braindump-keep-composer');
    assert.ok(expanded);
    assert.equal(expanded.classList.contains('is-expanding'), true, 'Expanding Keep bar stamps .is-expanding');

    // Converting type while already open must not replay the expand entrance
    doc.getElementById('keep-toggle-type-btn').click();
    const switched = section.querySelector('.braindump-keep-composer');
    assert.ok(switched);
    assert.equal(switched.classList.contains('is-expanding'), false, 'Toggling Note <-> Checklist does not replay expand');

    // Closing empty composer stamps .is-collapsing on the restored bar, then a normal re-render clears it
    doc.getElementById('keep-close-btn').click();
    const collapsingBar = doc.getElementById('braindump-keep-bar');
    assert.ok(collapsingBar);
    assert.equal(collapsingBar.classList.contains('is-collapsing'), true, 'Closing composer stamps .is-collapsing');

    BrainDump.render();
    assert.equal(doc.getElementById('braindump-keep-bar').classList.contains('is-collapsing'), false, 'Subsequent render does not replay collapse');

    // Saving a non-empty note collapses cleanly with .is-collapsing
    doc.getElementById('keep-bar-trigger').click();
    doc.getElementById('thought-title').value = 'Animated close save';
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true });
    assert.equal(doc.getElementById('braindump-keep-bar').classList.contains('is-collapsing'), true);

    // Reduced motion disables both expand and collapse motion classes
    doc.documentElement.setAttribute('data-reduced-motion', 'true');
    doc.getElementById('keep-bar-trigger').click();
    assert.equal(section.querySelector('.braindump-keep-composer').classList.contains('is-expanding'), false);
    doc.getElementById('keep-close-btn').click();
    assert.equal(doc.getElementById('braindump-keep-bar').classList.contains('is-collapsing'), false);
  } finally {
    h.cleanup();
  }
});



test('a retried capture reuses the id of the attempt whose write failed', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    const input = text => {
      const title = q('.qc-title-input');
      title.value = text;
      title.dispatchEvent({ type: 'input', bubbles: true });
    };

    // Simulate the first capture's write failing after the record was created.
    let writeCount = 0;
    let failNext = true;
    const realAdd = h.storage.addItem;
    h.storage.writeState = () => ({ failing: failNext, count: writeCount });
    h.storage.addItem = (col, item, options) => {
      const created = realAdd(col, item, options);
      if (failNext) writeCount += 1;
      return created;
    };

    QuickCapture.open({ kind: 'task', source: 'today' });
    input('Buy stamps');
    q('.qc-add-btn').click();
    const firstAttempt = h.storage.calls.add[h.storage.calls.add.length - 1];
    assert.ok(firstAttempt, 'the first attempt reaches storage');
    const failedId = firstAttempt.item.id;

    // The retry: the same draft, a write that lands this time.
    failNext = false;
    QuickCapture.open({ kind: 'task', source: 'today' });
    input('Buy stamps');
    q('.qc-add-btn').click();
    const retryAttempt = h.storage.calls.add[h.storage.calls.add.length - 1];

    assert.equal(retryAttempt.item.id, failedId,
      'the retry must reuse the failed id so the cloud upserts one record instead of two');
  } finally {
    h.cleanup();
  }
});

test('a refused write leaves the typed capture in the composer instead of clearing it', async () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    h.storage.pendingWrite = () => Promise.resolve(false);

    QuickCapture.open({ kind: 'task', source: 'today' });
    const title = q('.qc-title-input');
    title.value = 'Draft that must survive';
    title.dispatchEvent({ type: 'input', bubbles: true });
    q('.qc-add-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(q('.qc-title-input').value, 'Draft that must survive',
      'the composer keeps what the user typed when the write was refused');
    assert.equal(h.toasts.filter((toast) => /Task added/.test(toast.message || '')).length, 0,
      'and the save is not announced');
  } finally {
    h.cleanup();
  }
});

test('a confirmed write still clears the composer and announces the save', async () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    h.storage.pendingWrite = () => Promise.resolve(true);

    QuickCapture.open({ kind: 'task', source: 'today' });
    const title = q('.qc-title-input');
    title.value = 'Task that saves';
    title.dispatchEvent({ type: 'input', bubbles: true });
    q('.qc-add-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(q('.qc-title-input').value, '', 'the composer clears once the write landed');
    assert.ok(h.toasts.some((toast) => /Task added/.test(toast.message || '')), 'and the save is announced');
  } finally {
    h.cleanup();
  }
});

test('a sheet draft survives the app process being killed', async () => {
  const first = createQuickCaptureHarness({ innerWidth: 390 });
  const store = first.localStore;
  try {
    const { QuickCapture } = first.window;
    QuickCapture.open({ kind: 'task', source: 'today' });
    const title = first.document.querySelector('#quick-capture-sheet .qc-title-input');
    title.value = 'Draft across a restart';
    title.dispatchEvent({ type: 'input', bubbles: true });
    QuickCapture.close();
  } finally {
    first.cleanup();
  }

  const second = createQuickCaptureHarness({ innerWidth: 390, localStore: store });
  try {
    const { QuickCapture } = second.window;
    QuickCapture.open({ kind: 'task', source: 'today' });
    assert.equal(second.document.querySelector('#quick-capture-sheet .qc-title-input').value,
      'Draft across a restart', 'the draft comes back from storage after the process is gone');
  } finally {
    second.cleanup();
  }
});

test('a refused save keeps its draft recoverable after the user moves on', async () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    h.storage.pendingWrite = () => Promise.resolve(false);

    QuickCapture.open({ kind: 'task', source: 'today' });
    const title = q('.qc-title-input');
    title.value = 'Task whose write was refused';
    title.dispatchEvent({ type: 'input', bubbles: true });
    q('.qc-add-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 10));

    // The user gives up on the failed item and clears the field.
    title.value = '';
    title.dispatchEvent({ type: 'input', bubbles: true });
    QuickCapture.close();
    QuickCapture.open({ kind: 'task', source: 'today' });

    assert.equal(q('.qc-title-input').value, 'Task whose write was refused',
      'the refused draft is offered again instead of being discarded');
  } finally {
    h.cleanup();
  }
});

test('a course picked in a sheet draft comes back with the draft', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    h.window.Courses = { getCourses: () => [{ id: 'course-bio', name: 'Biology' }] };
    const { QuickCapture } = h.window;
    QuickCapture.open({ kind: 'task', source: 'today' });
    const select = h.document.querySelector('#quick-capture-sheet .qc-course-select');
    assert.ok(select, 'the course chip renders when a course exists');
    select.value = 'course-bio';
    select.dispatchEvent({ type: 'change', bubbles: true });
    QuickCapture.close();

    QuickCapture.open({ kind: 'task', source: 'today' });
    assert.equal(h.document.querySelector('#quick-capture-sheet .qc-course-select').value, 'course-bio',
      'the reopened draft keeps the course instead of quietly unassigning the task');
  } finally {
    h.cleanup();
  }
});

test('a date removed from the text is not saved when Enter follows at once', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    QuickCapture.open({ kind: 'task', source: 'today' });
    const title = q('.qc-title-input');
    title.value = 'Buy stamps tomorrow';
    title.dispatchEvent({ type: 'input', bubbles: true });
    h.flushTimers();

    // The user deletes the date word and submits before the debounced parse runs.
    title.value = 'Buy stamps';
    q('.qc-add-btn').click();

    const saved = h.storage.calls.add[h.storage.calls.add.length - 1].item;
    assert.equal(saved.title, 'Buy stamps');
    assert.equal(saved.dueDate || '', '', 'the removed date is not saved onto the task');
  } finally {
    h.cleanup();
  }
});

test('a date picked by hand still saves when the text never held one', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const q = s => h.document.querySelector('#quick-capture-sheet ' + s);
    QuickCapture.open({ kind: 'task', source: 'today' });
    const title = q('.qc-title-input');
    title.value = 'Buy stamps';
    title.dispatchEvent({ type: 'input', bubbles: true });
    h.flushTimers();
    const due = q('.qc-date-input');
    due.value = '2026-12-31';
    due.dispatchEvent({ type: 'change', bubbles: true });

    q('.qc-add-btn').click();
    const saved = h.storage.calls.add[h.storage.calls.add.length - 1].item;
    assert.equal(saved.dueDate, '2026-12-31', 'a hand-picked date survives submit');
  } finally {
    h.cleanup();
  }
});

test('a plan requested for a saved goal cannot land on the next goal in the same sheet', () => {
  const h = createQuickCaptureHarness({ innerWidth: 390 });
  try {
    const { QuickCapture } = h.window;
    const plans = [];
    h.window.Goals.launchGoalPlanner = (ctx) => { plans.push(ctx); };
    const q = (selector) => h.document.querySelector('#quick-capture-sheet ' + selector);

    const type = (text) => {
      const title = q('.qc-title-input');
      title.value = text;
      title.dispatchEvent({ type: 'input', bubbles: true });
    };
    QuickCapture.open({ kind: 'goal', source: 'dashboard' });
    type('Goal A');
    q('.qc-ai-goal-plan-btn').click();
    assert.equal(plans.length, 1);
    assert.equal(plans[0].isCurrentGoalForm(), true, 'the plan is still about the goal on screen');

    // Save Goal A; the sheet stays open and the user starts Goal B in it.
    q('.qc-add-btn').click();
    type('Goal B');

    assert.equal(plans[0].isCurrentGoalForm(), false,
      'the late answer for Goal A must not open against Goal B');
  } finally {
    h.cleanup();
  }
});
