/* ============================================
 * ThemedSelect Module - My Journey
 * Progressive enhancement for native <select>
 * ============================================ */

(function(root) {
  'use strict';

  const SKIP_ANCESTOR_SELECTOR = '.ql-toolbar, .ql-snow, .ql-container, [data-no-themed-select]';
  const COMPACT_CLASS_RE = /\b(ai-task-priority-select|ai-org-priority-select|ai-org-category-select)\b/;
  const QUILL_CLASS_RE = /\bql-/;
  const MOBILE_BREAKPOINT = 768;
  const TYPEAHEAD_TIMEOUT_MS = 600;
  const VIEWPORT_MARGIN = 8;
  const POPOVER_GAP = 4;

  let initialized = false;
  let idCounter = 0;
  let instances = new Map();
  let docObserver = null;
  let activeInstance = null;
  let scrimEl = null;
  let popoverEl = null;
  let listboxEl = null;
  let sheetTitleEl = null;
  let sheetCloseBtn = null;
  let activeOptionBtn = null;
  let skipRestoreFocus = false;
  let inertElements = [];
  let typeaheadBuffer = '';
  let typeaheadTimer = null;

  let docKeydownHandler = null;
  let docClickHandler = null;
  let winResizeHandler = null;
  let stopPriorityViewportTracking = null;
  let winLocaleHandler = null;
  let domReadyHandler = null;

  function t(key, fallback) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key);
      if (val && val !== key) return val;
    }
    return fallback || key || '';
  }

  function getClassString(el) {
    if (!el) return '';
    if (typeof el.className === 'string') return el.className;
    if (typeof el.getAttribute === 'function') return el.getAttribute('class') || '';
    return '';
  }

  function createSvgElement(tag, attrs) {
    const el = (typeof document.createElementNS === 'function')
      ? document.createElementNS('http://www.w3.org/2000/svg', tag)
      : document.createElement(tag);
    if (attrs && typeof el.setAttribute === 'function') {
      Object.keys(attrs).forEach((k) => {
        el.setAttribute(k, String(attrs[k]));
      });
    }
    return el;
  }

  function buildChevronSvg() {
    const svg = createSvgElement('svg', {
      class: 'themed-select-chevron',
      'aria-hidden': 'true',
      viewBox: '0 0 24 24',
      width: '16',
      height: '16'
    });
    svg.appendChild(createSvgElement('polyline', {
      points: '6 9 12 15 18 9',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));
    return svg;
  }

  function buildCheckSvg() {
    const svg = createSvgElement('svg', {
      class: 'themed-select-check',
      'aria-hidden': 'true',
      viewBox: '0 0 24 24',
      width: '16',
      height: '16'
    });
    svg.appendChild(createSvgElement('polyline', {
      points: '20 6 9 17 4 12',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.25',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));
    return svg;
  }

  function buildCloseSvg() {
    const svg = createSvgElement('svg', {
      'aria-hidden': 'true',
      viewBox: '0 0 24 24',
      width: '18',
      height: '18'
    });
    svg.appendChild(createSvgElement('line', {
      x1: '18',
      y1: '6',
      x2: '6',
      y2: '18',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));
    svg.appendChild(createSvgElement('line', {
      x1: '6',
      y1: '6',
      x2: '18',
      y2: '18',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));
    return svg;
  }

  function isElementConnected(el) {
    if (!el) return false;
    if (typeof el.isConnected === 'boolean') return el.isConnected;
    if (typeof document !== 'undefined' && document.documentElement && typeof document.documentElement.contains === 'function') {
      return document.documentElement.contains(el);
    }
    return Boolean(el.parentNode);
  }

  function isNativeSelectElement(el) {
    return typeof HTMLSelectElement !== 'undefined' && el instanceof HTMLSelectElement;
  }

  function shouldSkipSelect(el) {
    if (!el || String(el.tagName || '').toUpperCase() !== 'SELECT') return true;
    if (instances.has(el)) return true;
    if (el.classList && el.classList.contains('themed-select-native')) return true;
    if (el.parentElement && el.parentElement.classList && el.parentElement.classList.contains('themed-select')) {
      return true;
    }
    if (typeof el.closest === 'function' && el.closest(SKIP_ANCESTOR_SELECTOR)) return true;
    if (QUILL_CLASS_RE.test(getClassString(el))) return true;
    return false;
  }

  function getOptionValue(opt) {
    if (!opt) return '';
    if (typeof opt.hasAttribute === 'function' && opt.hasAttribute('value')) {
      return opt.value !== undefined ? String(opt.value) : String(opt.getAttribute('value') || '');
    }
    if (opt.value !== undefined && opt.value !== '') return String(opt.value);
    return String(opt.textContent !== undefined ? opt.textContent : (opt.text || '')).trim();
  }

  function getOptionLabel(opt) {
    if (!opt) return '';
    const labelAttr = typeof opt.getAttribute === 'function' ? opt.getAttribute('label') : null;
    if (labelAttr !== null && labelAttr !== '') return String(labelAttr);
    return String(opt.textContent !== undefined ? opt.textContent : (opt.text || '')).trim();
  }

  function collectOptionsModel(select) {
    const items = [];
    let optIndex = 0;

    function visit(parent, groupDisabled) {
      const kids = parent && parent.children ? parent.children : [];
      for (let i = 0; i < kids.length; i++) {
        const child = kids[i];
        const tag = String(child.tagName || '').toUpperCase();
        if (tag === 'OPTGROUP') {
          const grpLabel = (typeof child.getAttribute === 'function' ? child.getAttribute('label') : null) || child.label || '';
          const grpDisabled = Boolean(groupDisabled || child.disabled || (typeof child.hasAttribute === 'function' && child.hasAttribute('disabled')));
          if (grpLabel) {
            items.push({ kind: 'group', label: String(grpLabel) });
          }
          visit(child, grpDisabled);
        } else if (tag === 'OPTION') {
          const disabled = Boolean(groupDisabled || child.disabled || (typeof child.hasAttribute === 'function' && child.hasAttribute('disabled')));
          items.push({
            kind: 'option',
            el: child,
            index: optIndex++,
            value: getOptionValue(child),
            label: getOptionLabel(child),
            disabled
          });
        }
      }
    }

    visit(select, false);

    if (items.length === 0 && select && select.options && typeof select.options.length === 'number') {
      for (let i = 0; i < select.options.length; i++) {
        const opt = select.options[i];
        const disabled = Boolean(opt.disabled || (typeof opt.hasAttribute === 'function' && opt.hasAttribute('disabled')));
        items.push({
          kind: 'option',
          el: opt,
          index: optIndex++,
          value: getOptionValue(opt),
          label: getOptionLabel(opt),
          disabled
        });
      }
    }

    return items;
  }

  function getFlatOptions(select) {
    return collectOptionsModel(select).filter((item) => item.kind === 'option');
  }

  function getRawPropValue(inst, prop) {
    if (!inst) return undefined;
    const saved = inst.origDescriptors && inst.origDescriptors[prop];
    if (saved && saved.found && saved.found.desc && saved.found.desc.get) {
      return saved.found.desc.get.call(inst.select);
    }
    return inst.mockState ? inst.mockState[prop] : inst.select[prop];
  }

  function getSelectedOptionItem(inst) {
    const select = inst.select;
    const options = getFlatOptions(select);
    if (options.length === 0) return null;

    if (isNativeSelectElement(select)) {
      const idx = select.selectedIndex;
      if (typeof idx === 'number' && idx >= 0 && options[idx]) {
        return options[idx];
      }
      return null;
    }

    // Mock / FakeElement resolution
    if (inst.mockState && typeof inst.mockState.selectedIndex === 'number') {
      if (inst.mockState.selectedIndex === -1) return null;
      if (options[inst.mockState.selectedIndex]) return options[inst.mockState.selectedIndex];
    }

    const rawVal = getRawPropValue(inst, 'value');
    const hasExplicitVal = inst.mockState && inst.mockState.valueAssigned;
    if (hasExplicitVal || (rawVal !== undefined && rawVal !== '')) {
      const targetStr = String(rawVal == null ? '' : rawVal);
      const byVal = options.find((o) => o.value === targetStr);
      if (byVal) return byVal;
      if (hasExplicitVal) return null;
    }

    const bySelectedAttr = options.find((o) => o.el && (o.el.selected || (typeof o.el.hasAttribute === 'function' && o.el.hasAttribute('selected'))));
    if (bySelectedAttr) return bySelectedAttr;

    const firstEnabled = options.find((o) => !o.disabled);
    return firstEnabled || options[0];
  }

  function findLabelForSelect(select) {
    if (!select || !select.id || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
      return null;
    }
    const labels = document.querySelectorAll('label');
    for (let i = 0; i < labels.length; i++) {
      const lbl = labels[i];
      if (lbl && typeof lbl.getAttribute === 'function' && lbl.getAttribute('for') === select.id) {
        return lbl;
      }
    }
    return null;
  }

  function syncAccessibleLabel(inst) {
    const { select, trigger, num } = inst;
    const selectLabelledBy = typeof select.getAttribute === 'function' ? select.getAttribute('aria-labelledby') : null;
    const selectAriaLabel = typeof select.getAttribute === 'function' ? select.getAttribute('aria-label') : null;
    const assocLabel = findLabelForSelect(select);
    inst.labelEl = assocLabel;

    if (selectLabelledBy && selectLabelledBy.trim()) {
      trigger.setAttribute('aria-labelledby', selectLabelledBy.trim());
      if (typeof trigger.removeAttribute === 'function') trigger.removeAttribute('aria-label');
      return;
    }

    if (assocLabel) {
      if (!assocLabel.id) {
        assocLabel.id = 'ts-label-' + num;
      }
      trigger.setAttribute('aria-labelledby', assocLabel.id);
      if (typeof trigger.removeAttribute === 'function') trigger.removeAttribute('aria-label');
      return;
    }

    if (selectAriaLabel && selectAriaLabel.trim()) {
      trigger.setAttribute('aria-label', selectAriaLabel.trim());
      if (typeof trigger.removeAttribute === 'function') trigger.removeAttribute('aria-labelledby');
      return;
    }

    trigger.setAttribute('aria-label', t('themed_select.choose', 'Choose an option'));
    if (typeof trigger.removeAttribute === 'function') trigger.removeAttribute('aria-labelledby');
  }

  function getSheetTitleText(inst) {
    const { select, labelEl } = inst;
    const labelledBy = typeof select.getAttribute === 'function' ? select.getAttribute('aria-labelledby') : null;
    if (labelledBy && typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const parts = labelledBy.trim().split(/\s+/).map((id) => {
        const el = document.getElementById(id);
        return el && el.textContent ? el.textContent.trim() : '';
      }).filter(Boolean);
      if (parts.length > 0) return parts.join(' ');
    }
    if (labelEl && labelEl.textContent && labelEl.textContent.trim()) {
      return labelEl.textContent.trim();
    }
    const ariaLabel = typeof select.getAttribute === 'function' ? select.getAttribute('aria-label') : null;
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
    return t('themed_select.choose', 'Choose an option');
  }

  function syncWrapperFlags(inst) {
    const { select, wrapper, trigger } = inst;
    const isDisabled = Boolean(select.disabled || (typeof select.hasAttribute === 'function' && select.hasAttribute('disabled')));
    trigger.disabled = isDisabled;
    if (wrapper.classList) {
      wrapper.classList.toggle('themed-select--disabled', isDisabled);
      wrapper.classList.toggle('themed-select--inline', Boolean(select.style && select.style.width === 'auto'));
      wrapper.classList.toggle('themed-select--compact', COMPACT_CLASS_RE.test(getClassString(select)));
    }
    if (select.style && wrapper.style) {
      if (select.style.flex) wrapper.style.flex = select.style.flex;
      if (select.style.marginBottom) wrapper.style.marginBottom = select.style.marginBottom;
    }
  }

  function syncInstance(inst) {
    if (!inst || inst.disposed) return;
    syncWrapperFlags(inst);
    syncAccessibleLabel(inst);

    const options = getFlatOptions(inst.select);
    const selected = getSelectedOptionItem(inst);

    if (options.length === 0) {
      inst.valueSpan.textContent = t('themed_select.no_options', 'No options available');
    } else if (selected) {
      inst.valueSpan.textContent = selected.label;
    } else {
      inst.valueSpan.textContent = t('themed_select.choose', 'Choose an option');
    }

    if (activeInstance === inst && popoverEl) {
      renderListboxOptions(inst);
      if (sheetTitleEl) sheetTitleEl.textContent = getSheetTitleText(inst);
      if (sheetCloseBtn) sheetCloseBtn.setAttribute('aria-label', t('themed_select.close', 'Close options'));
      syncListboxAria(inst);
      positionPopover(inst);
    }
  }

  function findPropertyDescriptor(obj, prop) {
    let cur = obj;
    while (cur && cur !== Object.prototype) {
      const desc = Object.getOwnPropertyDescriptor(cur, prop);
      if (desc) return { desc, isOwn: cur === obj };
      cur = Object.getPrototypeOf(cur);
    }
    if (typeof HTMLSelectElement !== 'undefined' && HTMLSelectElement.prototype) {
      const protoDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
      if (protoDesc) return { desc: protoDesc, isOwn: false };
    }
    return null;
  }

  function patchSelectProperties(inst) {
    const { select } = inst;
    inst.origDescriptors = {};
    inst.mockState = {
      valueAssigned: false,
      selectedIndex: null,
      value: undefined,
      disabled: undefined
    };

    ['value', 'selectedIndex', 'disabled'].forEach((prop) => {
      const found = findPropertyDescriptor(select, prop);
      if (found && found.isOwn && found.desc && !found.desc.configurable) {
        return;
      }
      inst.origDescriptors[prop] = { found };

      const enumerable = found && found.desc ? found.desc.enumerable !== false : true;
      const isNative = isNativeSelectElement(select);

      try {
        if (found && found.desc && (found.desc.get || found.desc.set)) {
          const origGet = found.desc.get;
          const origSet = found.desc.set;
          Object.defineProperty(select, prop, {
            configurable: true,
            enumerable,
            get() {
              if (!isNative && prop === 'selectedIndex') {
                const selected = getSelectedOptionItem(inst);
                return selected ? selected.index : -1;
              }
              if (!isNative && prop === 'value' && !inst.mockState.valueAssigned) {
                const selected = getSelectedOptionItem(inst);
                return selected ? selected.value : '';
              }
              return origGet ? origGet.call(this) : undefined;
            },
            set(nextVal) {
              if (origSet) {
                origSet.call(this, nextVal);
              }
              if (!isNative) {
                if (prop === 'value') {
                  inst.mockState.valueAssigned = true;
                  const nextStr = nextVal == null ? '' : String(nextVal);
                  const opts = getFlatOptions(this);
                  const match = opts.find((o) => o.value === nextStr);
                  inst.mockState.selectedIndex = match ? match.index : -1;
                } else if (prop === 'selectedIndex') {
                  const idx = Number(nextVal);
                  const opts = getFlatOptions(this);
                  inst.mockState.selectedIndex = Number.isNaN(idx) ? -1 : idx;
                  const match = opts[inst.mockState.selectedIndex] || null;
                  inst.mockState.valueAssigned = true;
                  const valDesc = inst.origDescriptors.value && inst.origDescriptors.value.found;
                  if (valDesc && valDesc.desc && valDesc.desc.set) {
                    valDesc.desc.set.call(this, match ? match.value : '');
                  }
                }
              }
              syncInstance(inst);
            }
          });
        } else if (found && found.desc && 'value' in found.desc) {
          let storedVal = found.desc.value;
          Object.defineProperty(select, prop, {
            configurable: true,
            enumerable,
            get() {
              if (!isNative && prop === 'selectedIndex') {
                const selected = getSelectedOptionItem(inst);
                return selected ? selected.index : -1;
              }
              return storedVal;
            },
            set(nextVal) {
              storedVal = prop === 'selectedIndex' ? Number(nextVal) : (prop === 'disabled' ? Boolean(nextVal) : (nextVal == null ? '' : String(nextVal)));
              if (!isNative) {
                if (prop === 'value') {
                  inst.mockState.valueAssigned = true;
                  const opts = getFlatOptions(this);
                  const match = opts.find((o) => o.value === storedVal);
                  inst.mockState.selectedIndex = match ? match.index : -1;
                } else if (prop === 'selectedIndex') {
                  const opts = getFlatOptions(this);
                  inst.mockState.selectedIndex = Number.isNaN(storedVal) ? -1 : storedVal;
                  const match = opts[inst.mockState.selectedIndex] || null;
                  inst.mockState.valueAssigned = true;
                  inst.mockState.value = match ? match.value : '';
                }
              }
              syncInstance(inst);
            }
          });
        } else if (!found) {
          if (prop === 'selectedIndex') {
            Object.defineProperty(select, prop, {
              configurable: true,
              enumerable: true,
              get() {
                const selected = getSelectedOptionItem(inst);
                return selected ? selected.index : -1;
              },
              set(nextVal) {
                const idx = Number(nextVal);
                const opts = getFlatOptions(this);
                inst.mockState.selectedIndex = Number.isNaN(idx) ? -1 : idx;
                const match = opts[inst.mockState.selectedIndex] || null;
                inst.mockState.valueAssigned = true;
                const valDesc = inst.origDescriptors.value && inst.origDescriptors.value.found;
                if (valDesc && valDesc.desc && valDesc.desc.set) {
                  valDesc.desc.set.call(this, match ? match.value : '');
                } else {
                  inst.mockState.value = match ? match.value : '';
                }
                syncInstance(inst);
              }
            });
          } else {
            inst.mockState[prop] = prop === 'disabled' ? false : '';
            Object.defineProperty(select, prop, {
              configurable: true,
              enumerable: true,
              get() {
                return inst.mockState[prop];
              },
              set(nextVal) {
                inst.mockState[prop] = prop === 'disabled' ? Boolean(nextVal) : (nextVal == null ? '' : String(nextVal));
                if (prop === 'value') {
                  inst.mockState.valueAssigned = true;
                  const opts = getFlatOptions(this);
                  const match = opts.find((o) => o.value === inst.mockState.value);
                  inst.mockState.selectedIndex = match ? match.index : -1;
                }
                syncInstance(inst);
              }
            });
          }
        }
      } catch (e) {}
    });
  }

  function restoreSelectProperties(inst) {
    if (!inst || !inst.origDescriptors) return;
    const { select } = inst;
    ['value', 'selectedIndex', 'disabled'].forEach((prop) => {
      const entry = inst.origDescriptors[prop];
      try {
        if (entry && entry.found && entry.found.isOwn && entry.found.desc) {
          Object.defineProperty(select, prop, entry.found.desc);
        } else {
          delete select[prop];
        }
      } catch (e) {}
    });
    inst.origDescriptors = null;
  }

  function setSelectValueAndSync(inst, nextValue, nextIndex) {
    const { select } = inst;
    const isNative = isNativeSelectElement(select);
    if (isNative && typeof nextIndex === 'number' && nextIndex >= 0 && select.options && select.options[nextIndex]) {
      select.selectedIndex = nextIndex;
    } else {
      select.value = nextValue;
      if (!isNative && typeof nextIndex === 'number' && inst.mockState) {
        inst.mockState.selectedIndex = nextIndex;
        inst.mockState.valueAssigned = true;
      }
    }
    if (!isNative) {
      const opts = getFlatOptions(select);
      opts.forEach((o) => {
        if (o.el) o.el.selected = o.index === nextIndex;
      });
    }
    syncInstance(inst);
  }

  function dispatchSelectEvents(select) {
    if (!select || typeof select.dispatchEvent !== 'function') return;
    ['input', 'change'].forEach((type) => {
      let evt;
      if (typeof Event === 'function') {
        try {
          evt = new Event(type, { bubbles: true, cancelable: false });
        } catch (e) {
          evt = { type, bubbles: true };
        }
      } else {
        evt = { type, bubbles: true };
      }
      select.dispatchEvent(evt);
    });
  }

  function clearInertBehindSheet() {
    if (inertElements.length === 0) return;
    inertElements.forEach((el) => {
      if (!el) return;
      el.inert = false;
      if (typeof el.removeAttribute === 'function') {
        el.removeAttribute('inert');
      }
    });
    inertElements = [];
  }

  function applyInertBehindSheet() {
    clearInertBehindSheet();
    if (typeof document === 'undefined' || !document.body) return;
    if (typeof document.querySelector === 'function' && document.querySelector('.modal-overlay.active')) {
      return;
    }
    const children = document.body.children || [];
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (!el || el === scrimEl || el === popoverEl) continue;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || el.id === 'toast-container') continue;
      if (el.inert === true || (typeof el.hasAttribute === 'function' && el.hasAttribute('inert'))) {
        continue;
      }
      el.inert = true;
      if (typeof el.setAttribute === 'function') el.setAttribute('inert', '');
      inertElements.push(el);
    }
  }

  function clearTypeahead() {
    typeaheadBuffer = '';
    if (typeaheadTimer !== null) {
      clearTimeout(typeaheadTimer);
      typeaheadTimer = null;
    }
  }

  function removeOpenListeners() {
    if (stopPriorityViewportTracking) {
      stopPriorityViewportTracking();
      stopPriorityViewportTracking = null;
    }
    if (typeof document !== 'undefined') {
      if (docKeydownHandler) {
        document.removeEventListener('keydown', docKeydownHandler, true);
        docKeydownHandler = null;
      }
      if (docClickHandler) {
        document.removeEventListener('click', docClickHandler);
        docClickHandler = null;
      }
    }
    if (typeof window !== 'undefined' && winResizeHandler) {
      window.removeEventListener('resize', winResizeHandler);
      winResizeHandler = null;
    }
  }

  function closePopupDOM() {
    const prev = activeInstance;
    const shouldRestoreFocus = !skipRestoreFocus;

    clearTypeahead();
    removeOpenListeners();
    clearInertBehindSheet();

    if (scrimEl) {
      if (scrimEl.classList) {
        scrimEl.classList.remove('active', 'is-sheet');
      }
      if (typeof scrimEl.remove === 'function') {
        scrimEl.remove();
      } else if (scrimEl.parentNode && typeof scrimEl.parentNode.removeChild === 'function') {
        scrimEl.parentNode.removeChild(scrimEl);
      }
      scrimEl = null;
    }

    if (popoverEl) {
      if (popoverEl.classList) {
        popoverEl.classList.remove('active', 'is-sheet', 'is-flip');
      }
      if (typeof popoverEl.remove === 'function') {
        popoverEl.remove();
      } else if (popoverEl.parentNode && typeof popoverEl.parentNode.removeChild === 'function') {
        popoverEl.parentNode.removeChild(popoverEl);
      }
      popoverEl = null;
    }

    listboxEl = null;
    sheetTitleEl = null;
    sheetCloseBtn = null;
    activeOptionBtn = null;
    activeInstance = null;

    if (prev && prev.trigger) {
      prev.trigger.setAttribute('aria-expanded', 'false');
      if (shouldRestoreFocus && !prev.trigger.disabled && isElementConnected(prev.trigger)) {
        if (typeof prev.trigger.focus === 'function') {
          prev.trigger.focus();
        }
      }
    }
  }

  function close(options) {
    if (!activeInstance && !popoverEl && !scrimEl) return false;
    if (options && options.restoreFocus === false) {
      skipRestoreFocus = true;
    }
    try {
      if (typeof window !== 'undefined' && window.App && typeof window.App.closeLayer === 'function') {
        const closed = window.App.closeLayer('themed-select', options || {});
        if (!closed) {
          closePopupDOM();
        }
      } else {
        closePopupDOM();
      }
    } finally {
      skipRestoreFocus = false;
    }
    return true;
  }

  function syncListboxAria(inst) {
    if (!listboxEl || !inst) return;
    listboxEl.id = inst.listboxId;
    const triggerLabelledBy = inst.trigger.getAttribute('aria-labelledby');
    const triggerAriaLabel = inst.trigger.getAttribute('aria-label');
    if (triggerLabelledBy) {
      listboxEl.setAttribute('aria-labelledby', triggerLabelledBy);
      if (typeof listboxEl.removeAttribute === 'function') listboxEl.removeAttribute('aria-label');
    } else if (triggerAriaLabel) {
      listboxEl.setAttribute('aria-label', triggerAriaLabel);
      if (typeof listboxEl.removeAttribute === 'function') listboxEl.removeAttribute('aria-labelledby');
    } else {
      listboxEl.setAttribute('aria-label', t('themed_select.choose', 'Choose an option'));
      if (typeof listboxEl.removeAttribute === 'function') listboxEl.removeAttribute('aria-labelledby');
    }
  }

  function getEnabledOptionButtons() {
    if (!listboxEl || typeof listboxEl.querySelectorAll !== 'function') return [];
    const btns = Array.from(listboxEl.querySelectorAll('.themed-select-option'));
    return btns.filter((btn) => btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true');
  }

  function setActiveOption(btn, moveDomFocus) {
    if (!listboxEl) return;
    const allBtns = typeof listboxEl.querySelectorAll === 'function'
      ? Array.from(listboxEl.querySelectorAll('.themed-select-option'))
      : [];
    allBtns.forEach((b) => {
      if (b.classList) b.classList.remove('is-focused');
    });
    activeOptionBtn = btn || null;
    if (btn) {
      if (btn.classList) btn.classList.add('is-focused');
      if (moveDomFocus && typeof btn.focus === 'function') {
        btn.focus();
      }
      if (typeof btn.scrollIntoView === 'function') {
        try {
          btn.scrollIntoView({ block: 'nearest' });
        } catch (e) {}
      }
    }
  }

  function commitOptionButton(btn) {
    if (!activeInstance || !btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
    const inst = activeInstance;
    const nextValue = btn.dataset ? String(btn.dataset.value || '') : String(btn.getAttribute('data-value') || '');
    const nextIndexStr = btn.dataset ? btn.dataset.index : btn.getAttribute('data-index');
    const nextIndex = nextIndexStr !== undefined && nextIndexStr !== null ? parseInt(nextIndexStr, 10) : -1;

    const selected = getSelectedOptionItem(inst);
    const prevValue = selected ? selected.value : '';
    const prevIndex = selected ? selected.index : -1;
    const changed = (nextValue !== prevValue) || (nextIndex >= 0 && nextIndex !== prevIndex);

    if (changed) {
      setSelectValueAndSync(inst, nextValue, nextIndex);
      dispatchSelectEvents(inst.select);
    }
    close({ restoreFocus: true });
  }

  function renderListboxOptions(inst) {
    if (!listboxEl) return;
    listboxEl.innerHTML = '';

    const model = collectOptionsModel(inst.select);
    const selected = getSelectedOptionItem(inst);
    const selectedIndex = selected ? selected.index : -1;

    if (model.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'themed-select-group-label themed-select-empty';
      emptyEl.setAttribute('role', 'presentation');
      emptyEl.textContent = t('themed_select.no_options', 'No options available');
      listboxEl.appendChild(emptyEl);
      activeOptionBtn = null;
      return;
    }

    model.forEach((entry) => {
      if (entry.kind === 'group') {
        const grp = document.createElement('div');
        grp.className = 'themed-select-group-label';
        grp.setAttribute('role', 'presentation');
        grp.textContent = entry.label;
        listboxEl.appendChild(grp);
        return;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'themed-select-option';
      btn.setAttribute('role', 'option');
      btn.setAttribute('data-value', entry.value);
      btn.setAttribute('data-index', String(entry.index));

      const isSelected = entry.index === selectedIndex;
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (btn.classList) btn.classList.toggle('is-selected', isSelected);

      if (entry.disabled) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      }

      const labelSpan = document.createElement('span');
      labelSpan.className = 'themed-select-option-label';
      labelSpan.textContent = entry.label;
      btn.appendChild(labelSpan);
      btn.appendChild(buildCheckSvg());

      btn.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        commitOptionButton(btn);
      });

      listboxEl.appendChild(btn);
    });
  }

  function capturePrioritySheet(trigger) {
    return typeof trigger.closest === 'function' &&
      trigger.closest('.qc-priority-group') && trigger.closest('#quick-capture-sheet');
  }

  function trackCapturePriorityViewport(inst) {
    const root = document.documentElement;
    const sheet = capturePrioritySheet(inst.trigger);
    if (!root || !sheet) return;
    const vv = window.visualViewport;
    const options = sheet.querySelector('.qc-sheet-options');
    let trackedKeyboard = root.classList.contains('kb-open');
    let frame = 0;
    const reposition = () => {
      if (activeInstance !== inst || inst.disposed || window.innerWidth > MOBILE_BREAKPOINT) return;
      trackedKeyboard = trackedKeyboard || root.classList.contains('kb-open');
      if (!trackedKeyboard || frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (activeInstance === inst && !inst.disposed) positionPopover(inst);
      });
    };
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(reposition) : null;
    if (observer) observer.observe(root, { attributes: true, attributeFilter: ['class', 'style'] });
    const sizeObserver = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(reposition) : null;
    if (sizeObserver) {
      sizeObserver.observe(sheet);
      if (options) sizeObserver.observe(options);
    }
    if (options) options.addEventListener('scroll', reposition);
    sheet.addEventListener('animationend', reposition);
    sheet.addEventListener('transitionend', reposition);
    if (vv && typeof vv.addEventListener === 'function') {
      vv.addEventListener('resize', reposition);
      vv.addEventListener('scroll', reposition);
    }
    stopPriorityViewportTracking = () => {
      if (observer) observer.disconnect();
      if (sizeObserver) sizeObserver.disconnect();
      if (options) options.removeEventListener('scroll', reposition);
      sheet.removeEventListener('animationend', reposition);
      sheet.removeEventListener('transitionend', reposition);
      if (frame) window.cancelAnimationFrame(frame);
      if (vv && typeof vv.removeEventListener === 'function') {
        vv.removeEventListener('resize', reposition);
        vv.removeEventListener('scroll', reposition);
      }
    };
  }

  function positionPopover(inst) {
    if (!popoverEl || !inst || !inst.trigger) return;
    const { trigger } = inst;

    const vw = (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0)
      ? window.innerWidth
      : 1024;
    const vh = (typeof window !== 'undefined' && typeof window.innerHeight === 'number' && window.innerHeight > 0)
      ? window.innerHeight
      : 768;

    const rect = typeof trigger.getBoundingClientRect === 'function'
      ? trigger.getBoundingClientRect()
      : { top: 40, bottom: 84, left: 16, right: 216, width: 200, height: 44 };

    const isMobile = vw <= MOBILE_BREAKPOINT;
    const root = document.documentElement;
    const captureSheet = isMobile && capturePrioritySheet(trigger);
    const keyboardSheet = captureSheet && root && root.classList.contains('kb-open') ? captureSheet : null;
    let usableTop = VIEWPORT_MARGIN;
    let usableBottom = vh - VIEWPORT_MARGIN;
    if (keyboardSheet) {
      const vv = window.visualViewport;
      const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
      const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
      const inset = parseFloat(root.style.getPropertyValue('--kb-inset'));
      usableTop = offset + VIEWPORT_MARGIN;
      usableBottom = Math.min(vh, vv && vv.height > 0 ? offset + vv.height : vh,
        vvh > 0 ? offset + vvh : vh, inset > 0 && inset < vh ? vh - inset : vh) - VIEWPORT_MARGIN;
      // Keep the popup out of the writing row whenever the options area has room to scroll it.
      const row = keyboardSheet.querySelector('.qc-input-row');
      const rowBottom = row ? Math.ceil(row.getBoundingClientRect().bottom) + POPOVER_GAP : 0;
      if (usableBottom - rowBottom >= 60) usableTop = Math.max(usableTop, rowBottom);
    }
    const isRtl = typeof document !== 'undefined' &&
      document.documentElement &&
      typeof document.documentElement.getAttribute === 'function' &&
      document.documentElement.getAttribute('dir') === 'rtl';

    // Reset sheet state first so natural popover size can be measured cleanly
    if (popoverEl.classList) popoverEl.classList.remove('is-sheet', 'is-flip');
    if (scrimEl && scrimEl.classList) scrimEl.classList.remove('is-sheet');

    if (popoverEl.style) {
      popoverEl.style.top = '';
      popoverEl.style.left = '';
      popoverEl.style.right = '';
      popoverEl.style.bottom = '';
      popoverEl.style.minWidth = Math.min(Math.max(rect.width || 0, 140), Math.max(140, vw - VIEWPORT_MARGIN * 2)) + 'px';
      popoverEl.style.maxWidth = Math.max(160, vw - VIEWPORT_MARGIN * 2) + 'px';
    }
    if (listboxEl && listboxEl.style) {
      listboxEl.style.maxHeight = '';
    }

    const model = collectOptionsModel(inst.select);
    const optionCount = model.filter((m) => m.kind === 'option').length;
    const groupCount = model.filter((m) => m.kind === 'group').length;

    const popRect = typeof popoverEl.getBoundingClientRect === 'function'
      ? popoverEl.getBoundingClientRect()
      : { width: 0, height: 0 };

    const estimatedHeight = Math.min(280, Math.max(1, optionCount) * 44 + groupCount * 28 + 14);
    const neededHeight = (popRect && popRect.height > 0) ? popRect.height : estimatedHeight;

    const spaceBelow = Math.max(0, usableBottom - rect.bottom - POPOVER_GAP);
    const spaceAbove = Math.max(0, rect.top - POPOVER_GAP - usableTop);

    if (isMobile && !keyboardSheet && Math.max(spaceBelow, spaceAbove) < neededHeight) {
      if (popoverEl.classList) popoverEl.classList.add('is-sheet');
      if (scrimEl && scrimEl.classList) scrimEl.classList.add('is-sheet');
      if (popoverEl.style) {
        popoverEl.style.top = '';
        popoverEl.style.left = '';
        popoverEl.style.right = '';
        popoverEl.style.bottom = '';
        popoverEl.style.minWidth = '';
        popoverEl.style.maxWidth = '';
      }
      applyInertBehindSheet();
      return;
    }

    clearInertBehindSheet();

    const openBelow = spaceBelow >= neededHeight || spaceBelow >= spaceAbove;
    const sideH = openBelow ? spaceBelow : spaceAbove;
    // If neither side fits, let this non-modal popup overlap optional controls instead of the title.
    const canOverlap = keyboardSheet && sideH < neededHeight;
    const availH = canOverlap ? Math.max(1, usableBottom - usableTop) : sideH;
    const flip = !openBelow;
    const usedH = Math.min(neededHeight, availH > 0 ? availH : neededHeight);

    let top = openBelow
      ? rect.bottom + POPOVER_GAP
      : Math.max(usableTop, rect.top - POPOVER_GAP - usedH);

    if (keyboardSheet) top = Math.max(usableTop, top);
    if (top + usedH > usableBottom) {
      top = Math.max(usableTop, usableBottom - usedH);
    }

    if (listboxEl && listboxEl.style && availH > 0 && neededHeight > availH) {
      const chromeH = keyboardSheet ? Math.max(0, popoverEl.offsetHeight - listboxEl.offsetHeight) : 14;
      listboxEl.style.maxHeight = Math.max(keyboardSheet ? 1 : 96, Math.floor(availH - chromeH)) + 'px';
    }

    const popWidth = (popRect && popRect.width > 0)
      ? popRect.width
      : Math.min(Math.max(rect.width || 180, 180), Math.max(180, vw - VIEWPORT_MARGIN * 2));

    let left = isRtl ? (rect.right - popWidth) : rect.left;
    if (left + popWidth > vw - VIEWPORT_MARGIN) {
      left = vw - VIEWPORT_MARGIN - popWidth;
    }
    if (left < VIEWPORT_MARGIN) {
      left = VIEWPORT_MARGIN;
    }

    if (popoverEl.classList) popoverEl.classList.toggle('is-flip', flip);
    if (popoverEl.style) {
      popoverEl.style.position = 'fixed';
      popoverEl.style.top = Math.round(top) + 'px';
      popoverEl.style.left = Math.round(left) + 'px';
      popoverEl.style.right = 'auto';
      popoverEl.style.bottom = 'auto';
    }
  }

  function handleOpenKeydown(e) {
    if (!activeInstance || !popoverEl || !e) return;
    if (e._tsHandled) return;
    e._tsHandled = true;

    const key = e.key;
    const enabledOpts = getEnabledOptionButtons();
    const focused = (typeof document !== 'undefined' && enabledOpts.includes(document.activeElement))
      ? document.activeElement
      : activeOptionBtn;
    const currentIdx = focused ? enabledOpts.indexOf(focused) : -1;

    if (key === 'Escape') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      close({ restoreFocus: true });
      return;
    }

    if (key === 'Tab') {
      // Do NOT call preventDefault so browser moves focus naturally from trigger
      close({ restoreFocus: true });
      return;
    }

    if (key === 'ArrowDown') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (enabledOpts.length > 0) {
        const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % enabledOpts.length : 0;
        setActiveOption(enabledOpts[nextIdx], true);
      }
      return;
    }

    if (key === 'ArrowUp') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (enabledOpts.length > 0) {
        const prevIdx = currentIdx >= 0
          ? (currentIdx - 1 + enabledOpts.length) % enabledOpts.length
          : enabledOpts.length - 1;
        setActiveOption(enabledOpts[prevIdx], true);
      }
      return;
    }

    if (key === 'Home') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (enabledOpts.length > 0) setActiveOption(enabledOpts[0], true);
      return;
    }

    if (key === 'End') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (enabledOpts.length > 0) setActiveOption(enabledOpts[enabledOpts.length - 1], true);
      return;
    }

    if (key === 'Enter' || key === ' ') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (sheetCloseBtn && e.target === sheetCloseBtn) {
        close({ restoreFocus: true });
        return;
      }
      const targetOpt = (focused && enabledOpts.includes(focused)) ? focused : null;
      if (targetOpt) {
        commitOptionButton(targetOpt);
      } else {
        close({ restoreFocus: true });
      }
      return;
    }

    if (key && key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && key !== ' ') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      typeaheadBuffer += key.toLowerCase();
      if (typeaheadTimer !== null) {
        clearTimeout(typeaheadTimer);
      }
      typeaheadTimer = setTimeout(() => {
        typeaheadBuffer = '';
        typeaheadTimer = null;
      }, TYPEAHEAD_TIMEOUT_MS);

      if (enabledOpts.length === 0) return;
      const q = typeaheadBuffer;
      const getLabel = (btn) => {
        const lbl = typeof btn.querySelector === 'function' ? btn.querySelector('.themed-select-option-label') : null;
        return String((lbl ? lbl.textContent : btn.textContent) || '').trim().toLowerCase();
      };

      let match = null;
      if (q.length > 1 && currentIdx >= 0 && getLabel(enabledOpts[currentIdx]).startsWith(q)) {
        match = enabledOpts[currentIdx];
      } else {
        const start = currentIdx >= 0 ? (currentIdx + 1) % enabledOpts.length : 0;
        for (let offset = 0; offset < enabledOpts.length; offset++) {
          const candidate = enabledOpts[(start + offset) % enabledOpts.length];
          if (getLabel(candidate).startsWith(q)) {
            match = candidate;
            break;
          }
        }
        if (!match && q.length > 1 && q.split('').every((ch) => ch === q[0])) {
          const single = q[0];
          for (let offset = 0; offset < enabledOpts.length; offset++) {
            const candidate = enabledOpts[(start + offset) % enabledOpts.length];
            if (getLabel(candidate).startsWith(single)) {
              match = candidate;
              break;
            }
          }
        }
      }

      if (match) {
        setActiveOption(match, true);
      }
    }
  }

  function resolveInstanceFromTarget(target) {
    if (!target) return null;
    if (instances.has(target)) return instances.get(target);
    if (target.tagName === 'SELECT') {
      enhanceOne(target);
      return instances.get(target) || null;
    }
    if (target.classList && target.classList.contains('themed-select-trigger')) {
      for (const inst of instances.values()) {
        if (inst.trigger === target) return inst;
      }
    }
    if (target.classList && target.classList.contains('themed-select') && typeof target.querySelector === 'function') {
      const sel = target.querySelector('select');
      if (sel) return instances.get(sel) || null;
    }
    return null;
  }

  function open(target, openOpts) {
    if (typeof document === 'undefined' || !document.body) return false;
    const inst = resolveInstanceFromTarget(target);
    if (!inst || inst.disposed) return false;
    syncInstance(inst);
    if (inst.trigger.disabled) return false;

    if (activeInstance && activeInstance !== inst) {
      skipRestoreFocus = true;
      try {
        closePopupDOM();
      } finally {
        skipRestoreFocus = false;
      }
    } else if (activeInstance === inst && popoverEl) {
      positionPopover(inst);
      return true;
    }

    activeInstance = inst;
    inst.trigger.setAttribute('aria-expanded', 'true');

    scrimEl = document.createElement('div');
    scrimEl.className = 'themed-select-scrim';
    scrimEl.setAttribute('aria-hidden', 'true');
    scrimEl.addEventListener('click', (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      close({ restoreFocus: true });
    });

    popoverEl = document.createElement('div');
    popoverEl.className = 'themed-select-popover';
    popoverEl.tabIndex = -1;

    const handleEl = document.createElement('div');
    handleEl.className = 'themed-select-sheet-handle';
    handleEl.setAttribute('aria-hidden', 'true');
    popoverEl.appendChild(handleEl);

    const headerEl = document.createElement('div');
    headerEl.className = 'themed-select-sheet-header';

    sheetTitleEl = document.createElement('span');
    sheetTitleEl.className = 'themed-select-sheet-title';
    sheetTitleEl.textContent = getSheetTitleText(inst);
    headerEl.appendChild(sheetTitleEl);

    sheetCloseBtn = document.createElement('button');
    sheetCloseBtn.type = 'button';
    sheetCloseBtn.className = 'themed-select-sheet-close';
    sheetCloseBtn.setAttribute('aria-label', t('themed_select.close', 'Close options'));
    sheetCloseBtn.appendChild(buildCloseSvg());
    sheetCloseBtn.addEventListener('click', (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      close({ restoreFocus: true });
    });
    headerEl.appendChild(sheetCloseBtn);
    popoverEl.appendChild(headerEl);

    listboxEl = document.createElement('div');
    listboxEl.className = 'themed-select-listbox';
    listboxEl.setAttribute('role', 'listbox');
    syncListboxAria(inst);
    popoverEl.appendChild(listboxEl);

    popoverEl.addEventListener('keydown', handleOpenKeydown);

    document.body.appendChild(scrimEl);
    document.body.appendChild(popoverEl);

    renderListboxOptions(inst);
    positionPopover(inst);

    // Flush initial pre-active styles so CSS open transition plays cleanly
    void popoverEl.offsetHeight;
    if (scrimEl.classList) scrimEl.classList.add('active');
    if (popoverEl.classList) popoverEl.classList.add('active');

    if (typeof window !== 'undefined' && window.App && typeof window.App.openLayer === 'function') {
      window.App.openLayer('themed-select', closePopupDOM);
    }

    docKeydownHandler = handleOpenKeydown;
    document.addEventListener('keydown', docKeydownHandler, true);

    docClickHandler = (e) => {
      if (!activeInstance) return;
      const tNode = e && e.target;
      if (!tNode) return;
      if (popoverEl && typeof popoverEl.contains === 'function' && popoverEl.contains(tNode)) return;
      if (activeInstance.trigger && (tNode === activeInstance.trigger || (typeof activeInstance.trigger.contains === 'function' && activeInstance.trigger.contains(tNode)))) {
        return;
      }
      const hitScrim = scrimEl && (tNode === scrimEl || (typeof scrimEl.contains === 'function' && scrimEl.contains(tNode)));
      close({ restoreFocus: Boolean(hitScrim) });
    };
    document.addEventListener('click', docClickHandler);

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      winResizeHandler = () => {
        if (activeInstance) positionPopover(activeInstance);
      };
      window.addEventListener('resize', winResizeHandler);
      trackCapturePriorityViewport(inst);
    }

    const enabledOpts = getEnabledOptionButtons();
    if (enabledOpts.length > 0) {
      const selectedOpt = enabledOpts.find((b) => b.getAttribute('aria-selected') === 'true');
      let initialBtn = selectedOpt;
      if (!initialBtn) {
        initialBtn = (openOpts && openOpts.initialFocus === 'last')
          ? enabledOpts[enabledOpts.length - 1]
          : enabledOpts[0];
      }
      setActiveOption(initialBtn, true);
    } else if (typeof popoverEl.focus === 'function') {
      popoverEl.focus();
    }

    return true;
  }

  function isOpen(selectOpt) {
    if (selectOpt !== undefined) {
      return Boolean(activeInstance && activeInstance.select === selectOpt);
    }
    return Boolean(activeInstance);
  }

  function enhanceOne(select) {
    if (typeof document === 'undefined') return null;
    if (shouldSkipSelect(select)) return null;

    const num = ++idCounter;
    const listboxId = 'ts-listbox-' + num;

    const wrapper = document.createElement('div');
    wrapper.className = 'themed-select';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'themed-select-trigger select';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', listboxId);

    const valueSpan = document.createElement('span');
    valueSpan.className = 'themed-select-value';
    trigger.appendChild(valueSpan);
    trigger.appendChild(buildChevronSvg());

    const inst = {
      num,
      listboxId,
      select,
      wrapper,
      trigger,
      valueSpan,
      labelEl: null,
      observer: null,
      origDescriptors: null,
      mockState: null,
      disposed: false,
      handlers: {}
    };

    // Register before DOM wrap so document MutationObserver ignores re-insertion
    instances.set(select, inst);
    if (select.classList) select.classList.add('themed-select-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    if (select.parentNode && typeof select.parentNode.replaceChild === 'function') {
      select.parentNode.replaceChild(wrapper, select);
    }
    wrapper.appendChild(select);
    wrapper.appendChild(trigger);

    patchSelectProperties(inst);

    inst.handlers.onNativeFocus = () => {
      if (!trigger.disabled && typeof trigger.focus === 'function') {
        trigger.focus();
      }
    };
    select.addEventListener('focus', inst.handlers.onNativeFocus);

    inst.handlers.onNativeChange = () => {
      syncInstance(inst);
    };
    select.addEventListener('change', inst.handlers.onNativeChange);
    select.addEventListener('input', inst.handlers.onNativeChange);

    inst.handlers.onTriggerClick = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (trigger.disabled) return;
      if (activeInstance === inst) {
        close({ restoreFocus: true });
      } else {
        open(select);
      }
    };
    trigger.addEventListener('click', inst.handlers.onTriggerClick);

    inst.handlers.onTriggerKeydown = (e) => {
      if (!e || trigger.disabled) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        open(select, { initialFocus: e.key === 'ArrowUp' ? 'last' : 'first' });
      }
    };
    trigger.addEventListener('keydown', inst.handlers.onTriggerKeydown);

    if (typeof MutationObserver === 'function') {
      inst.observer = new MutationObserver(() => {
        if (!inst.disposed) syncInstance(inst);
      });
      inst.observer.observe(select, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true
      });
    }

    syncInstance(inst);
    return wrapper;
  }

  function enhance(rootNode) {
    if (typeof document === 'undefined') return [];
    const target = rootNode || document;
    if (String(target.tagName || '').toUpperCase() === 'SELECT') {
      return enhanceOne(target);
    }
    if (typeof target.querySelectorAll !== 'function') return [];
    const selects = Array.from(target.querySelectorAll('select'));
    const results = [];
    selects.forEach((sel) => {
      const wrapped = enhanceOne(sel);
      if (wrapped) results.push(wrapped);
    });
    return results;
  }

  function enhanceAll(rootNode) {
    return enhance(rootNode || (typeof document !== 'undefined' ? document : null));
  }

  function sync(target) {
    if (!target) {
      instances.forEach((inst) => syncInstance(inst));
      return;
    }
    if (String(target.tagName || '').toUpperCase() === 'SELECT') {
      const inst = instances.get(target);
      if (inst) syncInstance(inst);
      return;
    }
    if (typeof target.querySelectorAll === 'function') {
      const selects = target.querySelectorAll('select');
      for (let i = 0; i < selects.length; i++) {
        const inst = instances.get(selects[i]);
        if (inst) syncInstance(inst);
      }
    }
  }

  function cleanupDisconnected() {
    instances.forEach((inst, sel) => {
      if (typeof sel.isConnected === 'boolean' && !sel.isConnected) {
        disposeInstance(sel, inst);
      }
    });
  }

  function disposeInstance(sel, inst) {
    if (!inst || inst.disposed) return;
    if (activeInstance === inst) {
      skipRestoreFocus = true;
      try {
        closePopupDOM();
      } finally {
        skipRestoreFocus = false;
      }
    }
    inst.disposed = true;
    if (inst.observer) {
      inst.observer.disconnect();
      inst.observer = null;
    }
    if (sel && typeof sel.removeEventListener === 'function') {
      if (inst.handlers.onNativeFocus) sel.removeEventListener('focus', inst.handlers.onNativeFocus);
      if (inst.handlers.onNativeChange) {
        sel.removeEventListener('change', inst.handlers.onNativeChange);
        sel.removeEventListener('input', inst.handlers.onNativeChange);
      }
    }
    if (inst.trigger && typeof inst.trigger.removeEventListener === 'function') {
      if (inst.handlers.onTriggerClick) inst.trigger.removeEventListener('click', inst.handlers.onTriggerClick);
      if (inst.handlers.onTriggerKeydown) inst.trigger.removeEventListener('keydown', inst.handlers.onTriggerKeydown);
    }
    restoreSelectProperties(inst);
    instances.delete(sel);
  }

  function startDocumentObserver() {
    if (docObserver || typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
    const observeRoot = document.body || document.documentElement || document;
    if (!observeRoot || typeof observeRoot.nodeType !== 'number') return;

    docObserver = new MutationObserver((mutations) => {
      let sawRemoval = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.removedNodes && m.removedNodes.length > 0) {
          sawRemoval = true;
        }
        if (!m.addedNodes || m.addedNodes.length === 0) continue;
        for (let j = 0; j < m.addedNodes.length; j++) {
          const node = m.addedNodes[j];
          if (!node || node.nodeType !== 1) continue;
          if (node === scrimEl || node === popoverEl) continue;
          if (node.classList && (node.classList.contains('themed-select-scrim') || node.classList.contains('themed-select-popover'))) {
            continue;
          }
          if (String(node.tagName || '').toUpperCase() === 'SELECT') {
            enhanceOne(node);
          } else if (typeof node.querySelectorAll === 'function') {
            enhance(node);
          }
        }
      }
      if (sawRemoval) cleanupDisconnected();
    });

    try {
      docObserver.observe(observeRoot, { childList: true, subtree: true });
    } catch (e) {
      docObserver = null;
    }
  }

  function init() {
    if (typeof document === 'undefined') return;
    enhanceAll(document);

    if (!initialized) {
      initialized = true;
      startDocumentObserver();
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        winLocaleHandler = () => {
          enhanceAll(document);
          sync();
        };
        window.addEventListener('myjourney:locale-changed', winLocaleHandler);
      }
    }
  }

  function _resetForTesting() {
    skipRestoreFocus = true;
    try {
      closePopupDOM();
    } finally {
      skipRestoreFocus = false;
    }

    clearTypeahead();
    clearInertBehindSheet();
    removeOpenListeners();

    if (docObserver) {
      docObserver.disconnect();
      docObserver = null;
    }

    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      if (winLocaleHandler) {
        window.removeEventListener('myjourney:locale-changed', winLocaleHandler);
        winLocaleHandler = null;
      }
      if (winResizeHandler) {
        window.removeEventListener('resize', winResizeHandler);
        winResizeHandler = null;
      }
    }

    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function' && domReadyHandler) {
      document.removeEventListener('DOMContentLoaded', domReadyHandler);
      domReadyHandler = null;
    }

    Array.from(instances.entries()).forEach(([sel, inst]) => {
      disposeInstance(sel, inst);
    });
    instances.clear();
    initialized = false;
    idCounter = 0;
  }

  const ThemedSelect = {
    init,
    enhance,
    enhanceAll,
    sync,
    open,
    close,
    isOpen,
    _resetForTesting
  };

  if (typeof window !== 'undefined') {
    window.ThemedSelect = ThemedSelect;
  }
  if (typeof root !== 'undefined') {
    root.ThemedSelect = ThemedSelect;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ThemedSelect;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState !== 'loading') {
      init();
    } else if (typeof document.addEventListener === 'function') {
      domReadyHandler = () => {
        domReadyHandler = null;
        init();
      };
      document.addEventListener('DOMContentLoaded', domReadyHandler);
    }
  }

  return ThemedSelect;
})(typeof globalThis !== 'undefined' ? globalThis : this);
