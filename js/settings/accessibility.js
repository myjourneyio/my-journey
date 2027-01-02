/* ============================================
 * Settings Module - Accessibility
 * ============================================ */

window.SettingsAccessibility = (function() {
  function applySettings(accessibilitySettings) {
    if (!accessibilitySettings) return;

    const activeDir = (window.I18n && window.I18n.getDirection)
      ? window.I18n.getDirection()
      : (accessibilitySettings.textDirection === 'rtl' ? 'rtl' : 'ltr');
    document.documentElement.setAttribute('dir', activeDir);
    if (document.body) {
      document.body.setAttribute('dir', activeDir);
      if (document.body.classList) {
        document.body.classList.toggle('rtl-layout', activeDir === 'rtl');
      }
    }
    if (document.documentElement.classList) {
      document.documentElement.classList.toggle('rtl-layout', activeDir === 'rtl');
    }
    accessibilitySettings.textDirection = activeDir;

    // 5. Accessibility - High Contrast
    if (accessibilitySettings.highContrast) {
      document.body.setAttribute('data-contrast', 'high');
    } else {
      document.body.removeAttribute('data-contrast');
    }

    // 6. Accessibility - Reduce Motion
    if (accessibilitySettings.reduceMotion) {
      document.body.setAttribute('data-reduced-motion', 'true');
    } else {
      document.body.removeAttribute('data-reduced-motion');
    }

    // 7. Auto Direction Detection
    if (accessibilitySettings.autoDirectionDetection) {
      document.querySelectorAll('input[type="text"], input[type="search"], textarea, .ql-editor').forEach(el => {
        el.setAttribute('dir', 'auto');
      });
    }
  }

  function syncControls(accessibilitySettings) {
    if (!accessibilitySettings) return;

    const autoDirToggle = document.getElementById('access-auto-detect-dir');
    if (autoDirToggle) autoDirToggle.checked = accessibilitySettings.autoDirectionDetection !== false;

    const contrastToggle = document.getElementById('access-high-contrast');
    if (contrastToggle) contrastToggle.checked = accessibilitySettings.highContrast === true;

    const reduceMotionToggle = document.getElementById('access-reduce-motion');
    if (reduceMotionToggle) reduceMotionToggle.checked = accessibilitySettings.reduceMotion === true;

  }

  function readControls(accessibilitySettings) {
    if (!accessibilitySettings) return;

    const accessAutoDir = document.getElementById('access-auto-detect-dir');
    if (accessAutoDir) accessibilitySettings.autoDirectionDetection = accessAutoDir.checked;

    const accessContrast = document.getElementById('access-high-contrast');
    if (accessContrast) accessibilitySettings.highContrast = accessContrast.checked;

    const accessMotion = document.getElementById('access-reduce-motion');
    if (accessMotion) accessibilitySettings.reduceMotion = accessMotion.checked;
  }

  function setupEventListeners(options) {
    const opts = options || {};
    const markSettingsDirty = opts.markSettingsDirty || function() {};
    const applySettings = opts.applySettings || function() {};
    const getAccessibilitySettings = opts.getAccessibilitySettings || function() {
      return (window.Settings && window.Settings.getAccessibilitySettings) ? window.Settings.getAccessibilitySettings() : {};
    };
    const accessibilitySettings = getAccessibilitySettings();

    const accessAutoDir = document.getElementById('access-auto-detect-dir');
    if (accessAutoDir) {
      accessAutoDir.addEventListener('change', () => {
        accessibilitySettings.autoDirectionDetection = accessAutoDir.checked;
        applySettings();
        markSettingsDirty();
      });
    }

    const accessContrast = document.getElementById('access-high-contrast');
    if (accessContrast) {
      accessContrast.addEventListener('change', () => {
        accessibilitySettings.highContrast = accessContrast.checked;
        applySettings();
        markSettingsDirty();
      });
    }

    const accessMotion = document.getElementById('access-reduce-motion');
    if (accessMotion) {
      accessMotion.addEventListener('change', () => {
        accessibilitySettings.reduceMotion = accessMotion.checked;
        applySettings();
        markSettingsDirty();
      });
    }
  }

  const module = {
    applySettings,
    syncControls,
    readControls,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.accessibility = module;
  }

  return module;
})();
