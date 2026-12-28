/* ============================================
 * Settings Module - About & Support
 * ============================================ */

window.SettingsAbout = (function() {
  function getDiagnosticsInfo() {
    const ua = navigator.userAgent || 'Unknown';
    const screenRes = `${window.screen.width}x${window.screen.height}`;
    const theme = document.body.dataset.theme || 'light';
    const lang = navigator.language || 'en';
    const density = document.body.dataset.density || 'comfortable';
    const contrast = document.body.dataset.contrast || 'normal';
    const dir = document.documentElement.getAttribute('dir') || 'ltr';
    let storageKeys = 0;
    try { storageKeys = localStorage.length; } catch (e) {}

    return [
      `My Journey v2.4.0 (Build 2026.10)`,
      `Screen: ${screenRes}`,
      `Theme: ${theme} | Density: ${density} | Contrast: ${contrast} | Direction: ${dir}`,
      `Language: ${lang} | Storage Keys: ${storageKeys}`,
      `User Agent: ${ua}`
    ].join('\n');
  }

  async function checkForUpdates() {
    const icon = document.getElementById('check-updates-icon');
    const text = document.getElementById('check-updates-text');
    const btn = document.getElementById('btn-check-updates');

    if (btn) btn.disabled = true;
    if (icon) icon.classList.add('rotating');
    if (text) text.textContent = 'Checking...';

    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            if (window.App && window.App.showToast) {
              window.App.showToast('New update is available. Reloading...', 'info');
            }
            setTimeout(() => window.location.reload(), 1500);
            return;
          }
        }
      }
      await new Promise(r => setTimeout(r, 600));
      if (window.App && window.App.showToast) {
        window.App.showToast('You are running the latest version of My Journey', 'success');
      }
    } catch (err) {
      console.error('Update check error:', err);
      if (window.App && window.App.showToast) {
        window.App.showToast('Could not check for updates', 'info');
      }
    } finally {
      if (btn) btn.disabled = false;
      if (icon) icon.classList.remove('rotating');
      if (text) text.textContent = 'Check for Updates';
    }
  }

  function setupFeedbackHandlers() {
    const openFeedbackBtn = document.getElementById('btn-open-feedback-modal');
    const feedbackModal = document.getElementById('modal-feedback');
    const diagnosticsEl = document.getElementById('feedback-diagnostics-text');
    const copyDiagBtn = document.getElementById('btn-copy-diagnostics');
    const submitFeedbackBtn = document.getElementById('btn-submit-feedback');
    const feedbackMsg = document.getElementById('feedback-message');
    const feedbackType = document.getElementById('feedback-type');

    if (openFeedbackBtn && feedbackModal) {
      openFeedbackBtn.addEventListener('click', () => {
        if (diagnosticsEl) {
          diagnosticsEl.textContent = getDiagnosticsInfo();
        }
        if (window.App && window.App.openModal) {
          window.App.openModal(feedbackModal);
        }
      });
    }

    if (copyDiagBtn && diagnosticsEl) {
      copyDiagBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(diagnosticsEl.textContent);
          if (window.App && window.App.showToast) {
            window.App.showToast('System diagnostics copied to clipboard', 'success');
          }
        } catch (e) {
          if (window.App && window.App.showToast) {
            window.App.showToast('Failed to copy info', 'error');
          }
        }
      });
    }

    if (submitFeedbackBtn && feedbackModal) {
      submitFeedbackBtn.addEventListener('click', () => {
        const msg = feedbackMsg ? feedbackMsg.value.trim() : '';
        const cat = feedbackType ? feedbackType.value : 'General Feedback';
        if (!msg) {
          if (window.App && window.App.showToast) {
            window.App.showToast('Please enter a feedback message', 'info');
          }
          return;
        }

        const diagnostics = getDiagnosticsInfo();
        const subject = encodeURIComponent(`[My Journey ${cat}] User Feedback`);
        const body = encodeURIComponent(`${msg}\n\n--- System Diagnostics ---\n${diagnostics}`);
        const mailtoUrl = `mailto:info@mjourny.com?subject=${subject}&body=${body}`;

        window.open(mailtoUrl, '_blank');

        if (window.App && window.App.showToast) {
          window.App.showToast('Thank you for your feedback', 'success');
          window.App.closeModal(feedbackModal);
        }
        if (feedbackMsg) feedbackMsg.value = '';
      });
    }
  }

  function setupEventListeners() {
    const checkUpdatesBtn = document.getElementById('btn-check-updates');
    if (checkUpdatesBtn) {
      checkUpdatesBtn.addEventListener('click', checkForUpdates);
    }

    const privacyLink = document.getElementById('btn-privacy-policy');
    if (privacyLink) {
      privacyLink.addEventListener('click', function() {
        const lang = document.documentElement.getAttribute('lang') || '';
        if (lang.toLowerCase().startsWith('ar')) {
          this.href = 'privacy-ar.html';
        } else {
          this.href = 'privacy.html';
        }
      });
    }

    setupFeedbackHandlers();
  }

  const module = {
    getDiagnosticsInfo,
    checkForUpdates,
    setupFeedbackHandlers,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.about = module;
  }

  return module;
})();
