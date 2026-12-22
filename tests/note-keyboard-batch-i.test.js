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
// Lightweight Fake DOM + HTML Parser + Fake History + Fake VisualViewport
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

function kebabToCamel(str) {
  return String(str).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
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
    set(target, prop, value) {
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
      } else {
        if (!hasAttr || String(el.getAttribute(tok.name)) !== tok.value) return false;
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

function createFakeDOM(htmlSource) {
  let activeElement = null;
  const docListeners = [];

  class FakeTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.textContent = text;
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
          }
          return true;
        },
        deleteProperty: (_t, prop) => {
          if (typeof prop === 'string') {
            this._attrs.delete('data-' + camelToKebab(prop));
          }
          return true;
        }
      });
    }

    _syncClassAttr() {
      const val = Array.from(this._classes).join(' ');
      if (val) this._attrs.set('class', val);
      else this._attrs.delete('class');
    }

    get id() {
      return this._attrs.get('id') || '';
    }
    set id(val) {
      if (val) this._attrs.set('id', String(val));
      else this._attrs.delete('id');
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
      return this._attrs.get('type') || '';
    }
    set type(val) {
      this._attrs.set('type', String(val));
    }

    get value() {
      if (this._value !== undefined) return this._value;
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

    get isContentEditable() {
      return this._attrs.get('contenteditable') === 'true';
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
      } else if (key === 'value' && this._value === undefined) {
        this._value = valStr;
      }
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
    set innerText(val) {
      this.textContent = val;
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
      this.childNodes = [];
      parseHTMLInto(String(html || ''), this);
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
      this._lastFocusOpts = opts;
      activeElement = this;
      if (this.tagName === 'INPUT' || this.tagName === 'TEXTAREA' || this.isContentEditable) {
        dispatchDOMEvent(this, { type: 'focusin', bubbles: true });
      }
    }

    blur() {
      if (activeElement === this) {
        activeElement = doc.body;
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

    scrollIntoView(opts) {
      this._lastScrollIntoViewOpts = opts;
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
      // Find end of opening tag respecting quotes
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

  const rootDoc = new FakeElement('document');
  parseHTMLInto(htmlSource, rootDoc);
  const htmlEl = rootDoc.querySelector('html') || new FakeElement('html');
  const headEl = rootDoc.querySelector('head') || new FakeElement('head');
  const bodyEl = rootDoc.querySelector('body') || new FakeElement('body');

  function makeEventObj(rawEvt, target) {
    const evt = {
      type: rawEvt.type,
      bubbles: rawEvt.bubbles !== false,
      key: rawEvt.key,
      ctrlKey: Boolean(rawEvt.ctrlKey),
      metaKey: Boolean(rawEvt.metaKey),
      altKey: Boolean(rawEvt.altKey),
      shiftKey: Boolean(rawEvt.shiftKey),
      target: target,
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
    return evt;
  }

  function dispatchDOMEvent(target, rawEvt) {
    const evt = makeEventObj(rawEvt, target);
    const pathNodes = [];
    let cur = target;
    while (cur && cur.nodeType === 1) {
      pathNodes.push(cur);
      cur = cur.parentElement;
    }

    // Capture phase: document -> ... -> parent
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

    // Target phase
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

    // Bubble phase: parents -> document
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

  const doc = {
    nodeType: 9,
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
      return new FakeElement(tag);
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

  return { document: doc, FakeElement };
}

function createFakeHistory(win) {
  const stack = [{ state: null, url: '' }];
  let cursor = 0;
  let backCalls = 0;
  let forwardCalls = 0;
  const clone = (val) => (val == null ? null : JSON.parse(JSON.stringify(val)));

  return {
    get stack() {
      return stack;
    },
    get cursor() {
      return cursor;
    },
    get length() {
      return stack.length;
    },
    get state() {
      return stack[cursor] ? stack[cursor].state : null;
    },
    get backCalls() {
      return backCalls;
    },
    get forwardCalls() {
      return forwardCalls;
    },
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
      backCalls++;
      if (cursor <= 0) return;
      cursor--;
      win.dispatchEvent({ type: 'popstate', state: clone(stack[cursor].state) });
    },
    forward() {
      forwardCalls++;
      if (cursor >= stack.length - 1) return;
      cursor++;
      win.dispatchEvent({ type: 'popstate', state: clone(stack[cursor].state) });
    }
  };
}

function createFakeVisualViewport(initialHeight = 844) {
  const listeners = { resize: [], scroll: [] };
  return {
    height: initialHeight,
    offsetTop: 0,
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatch(type) {
      (listeners[type] || []).slice().forEach((fn) => fn({ type }));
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
  const writes = { add: [], update: [], delete: [] };

  return {
    writes,
    generateId() {
      return 'id_' + idSeq++;
    },
    getData(col) {
      return collections[col] ? collections[col].map((item) => JSON.parse(JSON.stringify(item))) : [];
    },
    setData(col, items) {
      collections[col] = JSON.parse(JSON.stringify(items || []));
    },
    getItem(col, id) {
      const found = (collections[col] || []).find((item) => item.id === id);
      return found ? JSON.parse(JSON.stringify(found)) : null;
    },
    addItem(col, item) {
      const created = {
        ...JSON.parse(JSON.stringify(item)),
        id: item.id || ('id_' + idSeq++),
        createdAt: item.createdAt || '2026-11-26T10:00:00.000Z'
      };
      if (!collections[col]) collections[col] = [];
      collections[col].push(created);
      writes.add.push({ col, id: created.id });
      return JSON.parse(JSON.stringify(created));
    },
    updateItem(col, id, updates) {
      const list = collections[col] || [];
      const idx = list.findIndex((item) => item.id === id);
      if (idx === -1) return null;
      list[idx] = {
        ...list[idx],
        ...JSON.parse(JSON.stringify(updates)),
        updatedAt: '2026-11-26T12:00:00.000Z'
      };
      writes.update.push({ col, id });
      return JSON.parse(JSON.stringify(list[idx]));
    },
    deleteItem(col, id) {
      const list = collections[col] || [];
      collections[col] = list.filter((item) => item.id !== id);
      writes.delete.push({ col, id });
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

// Builds an isolated browser-like VM environment loaded from the real index.html
// and real js/*.js modules.
function createAppHarness(options = {}) {
  const { document: doc } = createFakeDOM(INDEX_HTML);
  const winListeners = {};
  const timers = [];
  let timerSeq = 1;
  const intervals = new Set();

  const localStore = new Map();
  const localStorageMock = {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => { localStore.set(String(k), String(v)); },
    removeItem: (k) => { localStore.delete(k); },
    clear: () => { localStore.clear(); }
  };

  const toasts = [];
  const capBackListeners = [];
  let capExitCalls = 0;
  const actionClicks = { taskAdd: 0, goalAdd: 0 };

  const vv = createFakeVisualViewport(options.viewportHeight || 844);

  const win = {
    innerWidth: options.innerWidth !== undefined ? options.innerWidth : 390,
    innerHeight: options.innerHeight !== undefined ? options.innerHeight : 844,
    localStorage: localStorageMock,
    navigator: { language: options.locale || 'en' },
    visualViewport: vv,
    location: { reload() {} },
    escapeHTML(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    },
    sanitizeHTML(s) {
      return String(s || '');
    },
    lucide: { createIcons() {} },
    matchMedia(query) {
      let matches = false;
      if (query.includes('768px')) {
        matches = win.innerWidth <= 768;
      } else if (query.includes('hover: none')) {
        matches = Boolean(options.hoverNone);
      }
      return {
        matches,
        addEventListener() {},
        addListener() {}
      };
    },
    getComputedStyle(el) {
      if (!el) return { display: 'none', visibility: 'hidden', zIndex: '0' };
      const inlineDisplay = el.style && el.style.display;
      let display = inlineDisplay;
      if (!display) {
        if (el.classList && el.classList.contains('modal-overlay')) {
          display = el.classList.contains('active') ? 'flex' : 'none';
        } else {
          display = 'block';
        }
      }
      const zIndex = (el.style && el.style.zIndex) || (el.id === 'modal-settings-unsaved' ? '1100' : '0');
      return { display, visibility: 'visible', zIndex };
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
      const list = winListeners[evt.type] || [];
      list.slice().forEach((fn) => fn(evt));
    }
  };

  if (options.withCapacitor !== false) {
    win.Capacitor = {
      Plugins: {
        App: {
          addListener(eventName, cb) {
            if (eventName === 'backButton') capBackListeners.push(cb);
          },
          exitApp() {
            capExitCalls++;
          }
        }
      }
    };
  }

  const fakeHistory = createFakeHistory(win);
  win.history = fakeHistory;
  win.MJStorage = createFakeStorage(options.storageSeed || {});

  // Stub Quill constructor unless disabled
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
      this.clipboard = { convert: (html) => html };
      this.setContents = (delta, source = 'api') => {
        this.root.innerHTML = typeof delta === 'string' ? delta : '';
        (this._handlers['text-change'] || []).forEach((fn) => fn(null, null, source));
      };
      this.history = { clear() {} };
      this.focus = () => {
        if (this.root && typeof this.root.focus === 'function') this.root.focus();
      };
      this.simulateUserInput = (html, plainText) => {
        this.root.innerHTML = html;
        if (plainText !== undefined) this.root.textContent = plainText;
        (this._handlers['text-change'] || []).forEach((fn) => fn(null, null, 'user'));
      };
    };
  }

  // Provide lightweight task/goal add buttons in DOM so create menu can click them
  const tasksSection = doc.getElementById('section-tasks');
  if (tasksSection && !doc.getElementById('add-task-btn')) {
    const addTaskBtn = doc.createElement('button');
    addTaskBtn.id = 'add-task-btn';
    addTaskBtn.addEventListener('click', () => { actionClicks.taskAdd++; });
    tasksSection.appendChild(addTaskBtn);
  }
  const goalsSection = doc.getElementById('section-goals');
  if (goalsSection && !doc.getElementById('add-goal-btn')) {
    const addGoalBtn = doc.createElement('button');
    addGoalBtn.id = 'add-goal-btn';
    addGoalBtn.addEventListener('click', () => { actionClicks.goalAdd++; });
    goalsSection.appendChild(addGoalBtn);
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
  const fakeSetInterval = () => {
    const id = timerSeq++;
    intervals.add(id);
    return id;
  };
  const fakeClearInterval = (id) => {
    intervals.delete(id);
  };

  const consoleLogs = [];
  const recordConsole = (level) => (...args) => {
    consoleLogs.push({
      level,
      args: args.map((a) => {
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      })
    });
  };

  const rafQueue = [];
  if (options.withRAF === true) {
    win.requestAnimationFrame = (fn) => {
      rafQueue.push(fn);
      return rafQueue.length;
    };
  }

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
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    ...(options.withRAF === true ? { requestAnimationFrame: win.requestAnimationFrame } : {}),
    console: {
      log: recordConsole('log'),
      warn: recordConsole('warn'),
      error: recordConsole('error'),
      info: recordConsole('info'),
      debug: recordConsole('debug')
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
    globalThis: win
  };

  vm.createContext(sandbox);

  const loadModule = (relPath) => {
    const code = readRel(relPath);
    vm.runInContext(code, sandbox, { filename: path.join(ROOT, relPath) });
  };

  loadModule('js/i18n.js');
  loadModule('js/folders.js');
  loadModule('js/search.js');
  loadModule('js/ai-notes.js');
  loadModule('js/reminders.js');
  loadModule('js/settings.js');
  loadModule('js/braindump.js');
  if (options.withQuickCapture !== false) {
    loadModule('js/quick-parse.js');
    loadModule('js/quick-capture.js');
  }
  loadModule('js/mobile-nav.js');
  if (Array.isArray(options.extraModules)) {
    options.extraModules.forEach((relPath) => loadModule(relPath));
  }
  loadModule('js/app.js');

  // Wrap App.showToast so tests can observe all toast calls cleanly without hiding real behavior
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

  function flushTimers() {
    let guard = 0;
    while (timers.some((t) => !t.cleared) && guard++ < 50) {
      const pending = timers.splice(0, timers.length);
      pending.forEach((t) => {
        if (!t.cleared && typeof t.fn === 'function') {
          t.fn();
        }
      });
    }
  }

  function flushRAF() {
    let guard = 0;
    while (rafQueue.length > 0 && guard++ < 20) {
      const pending = rafQueue.splice(0, rafQueue.length);
      pending.forEach((fn) => {
        if (typeof fn === 'function') fn();
      });
    }
  }

  function dispatchKey(key, extra = {}) {
    return doc.dispatchEvent({ type: 'keydown', key, bubbles: true, ...extra });
  }

  function triggerCapBack() {
    assert.ok(capBackListeners.length > 0, 'Capacitor backButton listener must be registered');
    capBackListeners[capBackListeners.length - 1]();
  }

  function cleanup() {
    timers.length = 0;
    rafQueue.length = 0;
    intervals.clear();
    if (win.QuickCapture && typeof win.QuickCapture._resetForTesting === 'function') {
      win.QuickCapture._resetForTesting();
    }
    if (win.Reminders && typeof win.Reminders._resetForTest === 'function') {
      win.Reminders._resetForTest();
    }
  }

  return {
    window: win,
    document: doc,
    history: fakeHistory,
    visualViewport: vv,
    storage: win.MJStorage,
    toasts,
    consoleLogs,
    actionClicks,
    get capExitCalls() {
      return capExitCalls;
    },
    timers,
    flushTimers,
    flushRAF,
    dispatchKey,
    triggerCapBack,
    cleanup
  };
}


// ============================================================================
// Batch I: note editor keyboard opens once, focus move does not flash chrome
// ============================================================================

function runTimersUpTo(h, maxDelay) {
  let guard = 0;
  while (guard++ < 50) {
    const due = h.timers.filter((t) => !t.cleared && (t.delay || 0) <= maxDelay);
    if (!due.length) break;
    due.forEach((t) => {
      t.cleared = true;
      if (typeof t.fn === 'function') t.fn();
    });
  }
}

function addEditorStandIn(h) {
  const doc = h.document;
  const body = doc.getElementById('modal-view-braindump').querySelector('.modal-body');
  const editor = doc.createElement('textarea');
  editor.id = 'test-note-editor';
  body.appendChild(editor);
  return editor;
}

function openNote(h, isNew, type) {
  const modal = h.document.getElementById('modal-view-braindump');
  modal.dataset.isNew = isNew ? 'true' : 'false';
  modal.dataset.type = type || 'note';
  h.window.App.openModal('modal-view-braindump');
  return modal;
}

function spyFocus(el) {
  const orig = el.focus.bind(el);
  el.calls = 0;
  el.focus = function (opts) {
    el.calls += 1;
    return orig(opts);
  };
  return el;
}

test('Batch I: existing note does not focus the title, the editor, or any text field', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const doc = h.document;
    const editor = spyFocus(addEditorStandIn(h));
    const title = spyFocus(doc.getElementById('view-braindump-title'));
    const modal = openNote(h, false);
    runTimersUpTo(h, 1000);
    assert.equal(title.calls, 0, 'title focus must not be called');
    assert.equal(editor.calls, 0, 'editor focus must not be called');
    assert.notEqual(doc.activeElement, title);
    assert.notEqual(doc.activeElement, editor);
    assert.equal(doc.activeElement, modal, 'dialog root takes focus');
    assert.equal(modal.getAttribute('tabindex'), '-1');
  } finally {
    h.cleanup();
  }
});

test('Batch I: new note focuses the title exactly once and not the editor', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const doc = h.document;
    const editor = spyFocus(addEditorStandIn(h));
    const title = spyFocus(doc.getElementById('view-braindump-title'));
    openNote(h, true, 'note');
    runTimersUpTo(h, 1000);
    assert.equal(title.calls, 1);
    assert.equal(editor.calls, 0);
    assert.equal(doc.activeElement, title);
  } finally {
    h.cleanup();
  }
});

test('Batch I: new note focus waits for the open transition', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const title = spyFocus(h.document.getElementById('view-braindump-title'));
    openNote(h, true, 'note');
    runTimersUpTo(h, 100);
    assert.equal(title.calls, 0, 'no focus while the sheet is still sliding in');
    runTimersUpTo(h, 1000);
    assert.equal(title.calls, 1);
  } finally {
    h.cleanup();
  }
});

test('Batch I: new checklist focuses the first item input once, not the title', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const doc = h.document;
    const body = doc.getElementById('modal-view-braindump').querySelector('.modal-body');
    const item = doc.createElement('textarea');
    item.className = 'input checklist-item-input';
    body.appendChild(item);
    spyFocus(item);
    const title = spyFocus(doc.getElementById('view-braindump-title'));
    openNote(h, true, 'checklist');
    runTimersUpTo(h, 1000);
    assert.equal(item.tagName.toLowerCase(), 'textarea');
    assert.equal(item.calls, 1);
    assert.equal(title.calls, 0);
  } finally {
    h.cleanup();
  }
});

test('Batch I: the delayed focus does not steal a user tap on the editor', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const doc = h.document;
    const editor = addEditorStandIn(h);
    const title = spyFocus(doc.getElementById('view-braindump-title'));
    openNote(h, true, 'note');
    editor.focus();
    runTimersUpTo(h, 1000);
    assert.equal(title.calls, 0);
    assert.equal(doc.activeElement, editor);
  } finally {
    h.cleanup();
  }
});

test('Batch I: closing the modal cancels the pending initial focus', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const title = spyFocus(h.document.getElementById('view-braindump-title'));
    openNote(h, true, 'note');
    h.window.App.closeModal('modal-view-braindump');
    runTimersUpTo(h, 1000);
    assert.equal(title.calls, 0);
  } finally {
    h.cleanup();
  }
});

test('Batch I: other modals still honor data-initial-focus', () => {
  const src = readRel('js/app.js');
  assert.ok(src.includes("[data-initial-focus]"));
  assert.ok(/modal\.contains\(current\)/.test(src), 'already-focused-inside guard present');
});

test('Batch I: keyboard chrome stays open when focus moves between two text fields', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const doc = h.document;
    const editor = addEditorStandIn(h);
    const title = doc.getElementById('view-braindump-title');
    const tabBar = doc.getElementById('mobile-tab-bar');
    h.window.MobileNav.init();
    title.focus();
    assert.equal(tabBar.classList.contains('keyboard-open'), true);
    title.blur();
    assert.equal(tabBar.classList.contains('keyboard-open'), true, 'still open right after focusout');
    editor.focus();
    runTimersUpTo(h, 500);
    assert.equal(tabBar.classList.contains('keyboard-open'), true);
  } finally {
    h.cleanup();
    h.window.MobileNav._resetForTesting();
  }
});

test('Batch I: a real blur to a non-input closes the keyboard chrome after the debounce', () => {
  const h = createAppHarness({ innerWidth: 412 });
  try {
    const doc = h.document;
    const title = doc.getElementById('view-braindump-title');
    const tabBar = doc.getElementById('mobile-tab-bar');
    h.window.MobileNav.init();
    title.focus();
    assert.equal(tabBar.classList.contains('keyboard-open'), true);
    title.blur();
    runTimersUpTo(h, 500);
    assert.equal(tabBar.classList.contains('keyboard-open'), false);
  } finally {
    h.cleanup();
    h.window.MobileNav._resetForTesting();
  }
});

test('Batch I: sw.js CACHE_NAME is bumped', () => {
  const sw = readRel('sw.js');
  assert.match(sw, /const CACHE_NAME = 'my-journey-v597';/);
});

test('Batch I: no emojis in changed sources', () => {
  ['js/app.js', 'js/mobile-nav.js', 'css/components.css', 'index.html'].forEach((f) => {
    assert.equal(EMOJI_REGEX.test(readRel(f)), false, f);
  });
});
