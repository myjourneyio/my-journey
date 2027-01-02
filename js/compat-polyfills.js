(function (globalScope) {
  'use strict';

  function installCompatPolyfills(root) {
    if (!root || typeof root !== 'object') return;

    if (typeof root.globalThis === 'undefined') {
      try {
        Object.defineProperty(root, 'globalThis', {
          value: root,
          writable: true,
          configurable: true
        });
      } catch (e) {
        root.globalThis = root;
      }
    }

    if (typeof Object.fromEntries !== 'function') {
      Object.fromEntries = function (iterable) {
        var obj = {};
        if (!iterable) return obj;
        if (Array.isArray(iterable)) {
          for (var i = 0; i < iterable.length; i++) {
            var pair = iterable[i];
            if (pair && pair.length >= 1) obj[pair[0]] = pair[1];
          }
          return obj;
        }
        var iteratorFn = typeof Symbol === 'function' && Symbol.iterator && iterable[Symbol.iterator];
        if (typeof iteratorFn === 'function') {
          var iter = iteratorFn.call(iterable);
          var step = iter.next();
          while (!step.done) {
            var entry = step.value;
            if (entry && entry.length >= 1) obj[entry[0]] = entry[1];
            step = iter.next();
          }
        }
        return obj;
      };
    }

    if (typeof Object.hasOwn !== 'function') {
      Object.hasOwn = function (obj, prop) {
        if (obj == null) {
          throw new TypeError('Cannot convert undefined or null to object');
        }
        return Object.prototype.hasOwnProperty.call(Object(obj), prop);
      };
    }

    if (typeof Promise === 'function' && typeof Promise.allSettled !== 'function') {
      Promise.allSettled = function (promises) {
        var list = Array.prototype.slice.call(promises || []);
        var wrapped = [];
        for (var i = 0; i < list.length; i++) {
          wrapped.push(
            Promise.resolve(list[i]).then(
              function (value) { return { status: 'fulfilled', value: value }; },
              function (reason) { return { status: 'rejected', reason: reason }; }
            )
          );
        }
        return Promise.all(wrapped);
      };
    }

    if (typeof Array.prototype.flat !== 'function') {
      Array.prototype.flat = function (depth) {
        var maxDepth = depth === undefined ? 1 : Number(depth);
        if (isNaN(maxDepth) || maxDepth < 0) maxDepth = 0;
        var out = [];
        function flatten(arr, currentDepth) {
          for (var i = 0; i < arr.length; i++) {
            if (!(i in arr)) continue;
            var item = arr[i];
            if (Array.isArray(item) && currentDepth > 0) {
              flatten(item, currentDepth - 1);
            } else {
              out.push(item);
            }
          }
        }
        flatten(this, maxDepth);
        return out;
      };
    }

    if (typeof Array.prototype.flatMap !== 'function') {
      Array.prototype.flatMap = function (callback, thisArg) {
        if (typeof callback !== 'function') {
          throw new TypeError('Callback must be a function');
        }
        var out = [];
        for (var i = 0; i < this.length; i++) {
          if (!(i in this)) continue;
          var mapped = callback.call(thisArg, this[i], i, this);
          if (Array.isArray(mapped)) {
            for (var j = 0; j < mapped.length; j++) {
              out.push(mapped[j]);
            }
          } else {
            out.push(mapped);
          }
        }
        return out;
      };
    }

    if (typeof Array.prototype.at !== 'function') {
      Array.prototype.at = function (index) {
        var len = this.length >>> 0;
        var n = Math.trunc ? Math.trunc(Number(index)) : parseInt(index, 10);
        if (isNaN(n)) n = 0;
        var k = n >= 0 ? n : len + n;
        if (k < 0 || k >= len) return undefined;
        return this[k];
      };
    }

    if (typeof String.prototype.at !== 'function') {
      String.prototype.at = function (index) {
        var str = String(this);
        var len = str.length;
        var n = Math.trunc ? Math.trunc(Number(index)) : parseInt(index, 10);
        if (isNaN(n)) n = 0;
        var k = n >= 0 ? n : len + n;
        if (k < 0 || k >= len) return undefined;
        return str.charAt(k);
      };
    }

    if (typeof String.prototype.replaceAll !== 'function') {
      String.prototype.replaceAll = function (search, replacement) {
        var str = String(this);
        if (search instanceof RegExp) {
          if (!search.global) {
            throw new TypeError('replaceAll must be called with a global RegExp');
          }
          return str.replace(search, replacement);
        }
        var needle = String(search);
        if (needle === '') {
          if (typeof replacement === 'function') {
            return str.replace(/(?:)/g, replacement);
          }
          var chars = str.split('');
          return replacement + chars.join(String(replacement)) + replacement;
        }
        if (typeof replacement === 'function') {
          var escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return str.replace(new RegExp(escaped, 'g'), replacement);
        }
        return str.split(needle).join(String(replacement));
      };
    }

    if (typeof String.prototype.trimStart !== 'function') {
      String.prototype.trimStart = String.prototype.trimLeft || function () {
        return String(this).replace(/^[\s\uFEFF\xA0]+/, '');
      };
    }

    if (typeof String.prototype.trimEnd !== 'function') {
      String.prototype.trimEnd = String.prototype.trimRight || function () {
        return String(this).replace(/[\s\uFEFF\xA0]+$/, '');
      };
    }

    if (typeof root.queueMicrotask !== 'function') {
      root.queueMicrotask = function (cb) {
        Promise.resolve().then(cb).catch(function (err) {
          setTimeout(function () { throw err; }, 0);
        });
      };
    }

    var cryptoObj = root.crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID !== 'function' && typeof cryptoObj.getRandomValues === 'function') {
      cryptoObj.randomUUID = function () {
        var bytes = new Uint8Array(16);
        cryptoObj.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        var hex = [];
        for (var i = 0; i < 16; i++) {
          var h = bytes[i].toString(16);
          hex.push(h.length === 1 ? '0' + h : h);
        }
        return hex.slice(0, 4).join('') + '-' +
               hex.slice(4, 6).join('') + '-' +
               hex.slice(6, 8).join('') + '-' +
               hex.slice(8, 10).join('') + '-' +
               hex.slice(10, 16).join('');
      };
    }
  }

  installCompatPolyfills(globalScope);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { installCompatPolyfills: installCompatPolyfills };
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : (typeof global !== 'undefined' ? global : this)));
