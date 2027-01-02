(function (globalScope) {
  'use strict';

  var MIN_WEBVIEW_VERSION = 66;

  function parseChromeMajor(ua) {
    if (!ua || typeof ua !== 'string') return null;
    var match = /(?:Chrome|Chromium)\/(\d+)/i.exec(ua);
    if (!match || !match[1]) return null;
    var major = parseInt(match[1], 10);
    return isNaN(major) ? null : major;
  }

  function hasRequiredRuntimePrimitives() {
    if (typeof Promise !== 'function') return false;
    try {
      if (typeof window !== 'undefined' && !window.localStorage) return false;
    } catch (e) {
      return false;
    }
    return true;
  }

  function evaluateSupport(ua) {
    var major = parseChromeMajor(ua);
    if (major !== null && major < MIN_WEBVIEW_VERSION) {
      return {
        supported: false,
        major: major,
        reason: 'webview_below_floor'
      };
    }
    if (!hasRequiredRuntimePrimitives()) {
      return {
        supported: false,
        major: major,
        reason: 'missing_runtime_primitives'
      };
    }
    return {
      supported: true,
      major: major,
      reason: null
    };
  }

  function buildUnsupportedUrl(major) {
    var base = 'webview-unsupported.html';
    if (typeof major === 'number' && !isNaN(major) && major > 0) {
      return base + '?wv=' + String(major);
    }
    return base;
  }

  function run(options) {
    var opts = options || {};
    var nav = opts.navigator || (typeof navigator !== 'undefined' ? navigator : null);
    var loc = opts.location || (typeof window !== 'undefined' && window.location ? window.location : null);
    var ua = opts.userAgent !== undefined ? opts.userAgent : (nav && nav.userAgent ? nav.userAgent : '');
    var result = evaluateSupport(ua);

    if (!result.supported && loc) {
      var href = String(loc.href || '');
      if (href.indexOf('webview-unsupported.html') === -1 && typeof loc.replace === 'function') {
        loc.replace(buildUnsupportedUrl(result.major));
      }
    }
    return result;
  }

  var api = {
    MIN_WEBVIEW_VERSION: MIN_WEBVIEW_VERSION,
    parseChromeMajor: parseChromeMajor,
    evaluateSupport: evaluateSupport,
    buildUnsupportedUrl: buildUnsupportedUrl,
    run: run
  };

  if (globalScope) {
    globalScope.MJWebViewGate = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    run();
  }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
