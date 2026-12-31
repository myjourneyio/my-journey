/* ============================================
 * Share Module - My Journey
 * Features:
 * 1. Cinematic Aesthetic Banner Card Generator
 *    - Curated Anime/Lofi/Ghibli Scenery Banners
 *    - Personality Archetype Matching
 *    - Custom Header Banner Upload
 *    - Crisp HTML5 Canvas Export & Copy
 * 2. Shareable Habit & Goal Challenges ("Do this with me")
 * ============================================ */

window.Share = (function() {
  const BANNERS = {
    sakura: {
      name: 'Sakura Reverie',
      archetype: 'The Gentle Dreamer',
      url: 'assets/banners/sakura.jpg',
      gradient: ['#f472b6', '#db2777'],
      accent: '#FDE047'
    },
    paperplanes: {
      name: 'Skyward Horizons',
      archetype: 'The Free Spirit',
      url: 'assets/banners/paperplanes.jpg',
      gradient: ['#38bdf8', '#0284c7'],
      accent: '#BAE6FD'
    },
    sunflower: {
      name: 'Sunflower Hills',
      archetype: 'The Warm Optimist',
      url: 'assets/banners/sunflower.jpg',
      gradient: ['#fbbf24', '#d97706'],
      accent: '#FEF08A'
    },
    twilight: {
      name: 'Twilight Flight',
      archetype: 'The Creative Night Owl',
      url: 'assets/banners/twilight.jpg',
      gradient: ['#c084fc', '#4338ca'],
      accent: '#F5D0FE'
    },
    cozycats: {
      name: 'Cozy Window',
      archetype: 'The Mindful Soul',
      url: 'assets/banners/cozycats.jpg',
      gradient: ['#fb923c', '#ea580c'],
      accent: '#FED7AA'
    },
    monomoon: {
      name: 'Celestial Moon',
      archetype: 'The Deep Philosopher',
      url: 'assets/banners/monomoon.jpg',
      gradient: ['#334155', '#0f172a'],
      accent: '#E2E8F0'
    }
  };

  const BANNER_ARCHETYPE_KEYS = {
    sakura: 'braindump.share_card_gentle_dreamer',
    paperplanes: 'braindump.share_card_free_spirit',
    sunflower: 'braindump.share_card_warm_optimist',
    twilight: 'braindump.share_card_creative_night_owl',
    cozycats: 'braindump.share_card_mindful_soul',
    monomoon: 'braindump.share_card_deep_philosopher'
  };

  function getShareCardArchetype(data, banner) {
    if (data.customBannerUrl) {
      return {
        key: 'braindump.share_card_custom_artwork',
        fallback: 'Custom Artwork'
      };
    }

    const bannerKey = Object.keys(BANNERS).find(function (key) {
      return BANNERS[key] === banner;
    });

    return {
      key: BANNER_ARCHETYPE_KEYS[bannerKey],
      fallback: banner.archetype
    };
  }

  const THEMES = {
    yellow: {
      name: 'Warm Butter',
      bg: '#FFF9C4',
      text: '#1E293B',
      title: '#1E293B',
      meta: 'rgba(30, 41, 59, 0.65)',
      border: '#FDE047',
      divider: 'rgba(30, 41, 59, 0.12)'
    },
    blue: {
      name: 'Sky Serene',
      bg: '#E0F2FE',
      text: '#0F172A',
      title: '#0F172A',
      meta: 'rgba(15, 23, 42, 0.65)',
      border: '#BAE6FD',
      divider: 'rgba(15, 23, 42, 0.12)'
    },
    green: {
      name: 'Mint Crisp',
      bg: '#DCFCE7',
      text: '#064E3B',
      title: '#064E3B',
      meta: 'rgba(6, 78, 59, 0.65)',
      border: '#BBF7D0',
      divider: 'rgba(6, 78, 59, 0.12)'
    },
    pink: {
      name: 'Soft Rose',
      bg: '#FCE7F3',
      text: '#831843',
      title: '#831843',
      meta: 'rgba(131, 24, 67, 0.65)',
      border: '#FBCFE8',
      divider: 'rgba(131, 24, 67, 0.12)'
    },
    dark: {
      name: 'Midnight Black',
      bg: '#1E293B',
      text: '#F8FAFC',
      title: '#FFFFFF', // High-contrast crisp white title on the black card!
      meta: 'rgba(248, 250, 252, 0.65)',
      border: '#334155',
      divider: 'rgba(255, 255, 255, 0.15)'
    }
  };

  let uploadGeneration = 0;
  let exportOwnerGeneration = 0;
  let currentCardData = {
    title: '',
    text: '',
    date: '',
    theme: 'yellow', // 'yellow' | 'blue' | 'green' | 'pink' | 'dark' | 'banner'
    bannerKey: 'sakura',
    customBannerUrl: null,
    archetype: 'The Gentle Dreamer',
    userName: 'My'
  };

  function getUserSignature() {
    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    let seed = '';
    let userName = 'My';

    if (user) {
      seed = user.id || user.email || 'user';
      userName = (user.user_metadata && user.user_metadata.full_name) || (user.email ? user.email.split('@')[0] : 'My');
      userName = userName.charAt(0).toUpperCase() + userName.slice(1);
    } else {
      let savedSeed = localStorage.getItem('mj_soul_seed');
      if (!savedSeed) {
        savedSeed = 'soul_' + Math.random().toString(36).substring(2, 9);
        localStorage.setItem('mj_soul_seed', savedSeed);
      }
      seed = savedSeed;
      userName = 'My';
      try {
        const localName = (localStorage.getItem('mj_display_name') || '').trim();
        if (localName) userName = localName;
      } catch (err) {}
    }

    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash << 5) - hash + seed.charCodeAt(i);
      hash |= 0;
    }
    const keys = ['sakura', 'paperplanes', 'sunflower', 'twilight', 'cozycats', 'monomoon'];
    const selectedKey = keys[Math.abs(hash) % keys.length];

    return {
      key: selectedKey,
      banner: BANNERS[selectedKey],
      userName: userName
    };
  }

  function init() {
    setupModalEvents();
    checkIncomingChallenge();
  }

  function restoreShareCardExportButton(button, icon, key, fallback) {
    if (!button || !button.disabled) return;
    button.disabled = false;
    button.innerHTML = shareCardActionMarkup(icon, key, fallback);
    if (window.lucide) window.lucide.createIcons();
  }

  function clearCustomArtForOwnerChange() {
    uploadGeneration++;
    // An owner change also invalidates pending export work, not OS writes already started.
    exportOwnerGeneration++;
    restoreShareCardExportButton(document.getElementById('share-card-copy-btn'), 'copy', 'braindump.share_card_copy_image', 'Copy Image');
    restoreShareCardExportButton(document.getElementById('share-card-download-btn'), 'download', 'braindump.share_card_download_card', 'Download Card');
    const hadCustomArt = !!currentCardData.customBannerUrl;
    currentCardData.customBannerUrl = null;

    const input = document.getElementById('share-card-upload-input');
    if (input) input.value = '';

    const modal = document.getElementById('modal-share-card');
    if (hadCustomArt && modal && modal.classList.contains('active')) updatePreview();
  }

  function setupModalEvents() {
    // Theme and Banner selection
    const themeButtons = document.querySelectorAll('.share-theme-dot');
    themeButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        themeButtons.forEach(b => {
          if (typeof b.setAttribute === 'function') b.setAttribute('aria-pressed', String(b === btn));
          b.classList.remove('selected');
          if (b.dataset.theme !== 'banner') {
            b.style.border = '1px solid var(--border)';
            b.style.transform = 'scale(1)';
          } else {
            b.classList.remove('btn-primary');
            b.classList.add('btn-secondary');
          }
        });
        btn.classList.add('selected');
        if (btn.dataset.theme !== 'banner') {
          btn.style.border = '2px solid var(--text-primary)';
          btn.style.transform = 'scale(1.1)';
        } else {
          btn.classList.remove('btn-secondary');
          btn.classList.add('btn-primary');
        }

        currentCardData.theme = btn.dataset.theme;
        updatePreview();
      });
    });

    // Custom Banner Upload
    const uploadInput = document.getElementById('share-card-upload-input');
    if (uploadInput) {
      const uploadBtn = document.getElementById('share-card-upload-label');
      if (uploadBtn && typeof uploadBtn.addEventListener === 'function') {
        uploadBtn.addEventListener('click', () => {
          if (typeof uploadInput.click === 'function') uploadInput.click();
        });
      }
      uploadInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const generation = ++uploadGeneration;
        const reader = new FileReader();
        let failed = false;
        function failUpload() {
          if (generation !== uploadGeneration || failed) return;
          failed = true;
          uploadInput.value = '';
          window.App.showToast(shareT('braindump.share_card_custom_unreadable', 'Could not open this image. Choose another image.'), 'error');
        }
        reader.onerror = failUpload;
        reader.onabort = failUpload;
        reader.onload = async (event) => {
          if (generation !== uploadGeneration || failed) return;
          const dataUrl = event.target.result;
          if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:') !== 0) {
            failUpload();
            return;
          }
          let image;
          try {
            image = await loadImage(dataUrl);
          } catch (err) {
            failUpload();
            return;
          }
          if (generation !== uploadGeneration || failed) return;
          if (!image) {
            failUpload();
            return;
          }

          currentCardData.customBannerUrl = dataUrl;
          currentCardData.theme = 'banner';

          const resetBtn = document.getElementById('share-card-reset-signature-btn');
          if (resetBtn) resetBtn.style.display = 'inline-flex';

          const bannerBtn = document.getElementById('share-theme-banner-btn');
          if (bannerBtn) {
            themeButtons.forEach(b => {
              if (typeof b.setAttribute === 'function') b.setAttribute('aria-pressed', String(b === bannerBtn));
              b.classList.remove('selected');
              if (b.dataset.theme !== 'banner') {
                b.style.border = '1px solid var(--border)';
                b.style.transform = 'scale(1)';
              }
            });
            bannerBtn.classList.add('selected', 'btn-primary');
            bannerBtn.classList.remove('btn-secondary');
          }

          updatePreview();
          window.App.showToast(shareT('braindump.share_card_custom_applied', 'Custom artwork applied to your card!'), 'success');
        };
        try {
          reader.readAsDataURL(file);
        } catch (err) {
          failUpload();
        }
      });
    }

    // Reset back to Signature Banner
    const resetBtn = document.getElementById('share-card-reset-signature-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        const wasFocused = document.activeElement === resetBtn;
        ++uploadGeneration;
        currentCardData.customBannerUrl = null;
        if (uploadInput) uploadInput.value = '';
        resetBtn.style.display = 'none';
        if (wasFocused) {
            const uploadLabel = document.getElementById('share-card-upload-label');
            if (uploadLabel) uploadLabel.focus();
        }
        updatePreview();
        window.App.showToast(shareT('braindump.share_card_signature_restored', 'Restored your signature card!'), 'info');
      });
    }

    // Copy Image button
    const copyBtn = document.getElementById('share-card-copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const ownerGeneration = exportOwnerGeneration;
        try {
          copyBtn.disabled = true;
          copyBtn.innerHTML = shareCardActionMarkup('loader', 'braindump.share_card_copying', 'Copying...');
          const card = snapshotShareCard();
          const canvas = await generateCardCanvas(card);
          if (ownerGeneration !== exportOwnerGeneration) return;

          if (navigator.clipboard && window.ClipboardItem) {
            try {
              const blob = await new Promise((resolve) => {
                canvas.toBlob(resolve, 'image/png');
              });
              if (ownerGeneration !== exportOwnerGeneration) return;
              if (!blob) throw new Error('Could not render image blob');
              await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
              ]);
              if (ownerGeneration !== exportOwnerGeneration) return;
              window.App.showToast(shareT('braindump.share_card_copied', 'Card copied to clipboard! Paste it anywhere.'), 'success');
              return;
            } catch (err) {
              if (ownerGeneration !== exportOwnerGeneration) return;
              console.warn('Direct clipboard copy failed, downloading instead:', err);
            }
          }

          if (ownerGeneration !== exportOwnerGeneration) return;
          downloadCanvas(canvas, card);
          window.App.showToast(shareT('braindump.share_card_downloaded', 'Card downloaded!'), 'success');
        } catch (err) {
          if (ownerGeneration !== exportOwnerGeneration) return;
          console.warn('Could not generate or download card:', err);
          window.App.showToast(shareT('braindump.share_card_export_failed', 'Could not generate or download card.'), 'error');
        } finally {
          if (ownerGeneration === exportOwnerGeneration) {
            restoreShareCardExportButton(copyBtn, 'copy', 'braindump.share_card_copy_image', 'Copy Image');
          }
        }
      });
    }

    // Download Image button
    const downloadBtn = document.getElementById('share-card-download-btn');
    if (downloadBtn) {
      downloadBtn.addEventListener('click', async () => {
        const ownerGeneration = exportOwnerGeneration;
        try {
          downloadBtn.disabled = true;
          downloadBtn.innerHTML = shareCardActionMarkup('loader', 'braindump.share_card_rendering', 'Rendering...');
          const card = snapshotShareCard();
          const canvas = await generateCardCanvas(card);
          if (ownerGeneration !== exportOwnerGeneration) return;
          downloadCanvas(canvas, card);
          window.App.showToast(shareT('braindump.share_card_download_success', 'Card downloaded successfully!'), 'success');
        } catch (err) {
          if (ownerGeneration !== exportOwnerGeneration) return;
          console.warn('Could not download card:', err);
          window.App.showToast(shareT('braindump.share_card_export_failed', 'Could not generate or download card.'), 'error');
        } finally {
          if (ownerGeneration === exportOwnerGeneration) {
            restoreShareCardExportButton(downloadBtn, 'download', 'braindump.share_card_download_card', 'Download Card');
          }
        }
      });
    }

    // Accept Challenge button
    const acceptBtn = document.getElementById('accept-challenge-btn');
    if (acceptBtn) {
      acceptBtn.addEventListener('click', () => {
        const challenge = window.pendingChallenge;
        if (!challenge) return;
        if (challenge.t !== 'habit' && challenge.t !== 'goal') return;
        if (acceptBtn.disabled) return;
        acceptBtn.disabled = true;
        let destination;

        // The invitation and its ?challenge= link are the only way back to this decision,
        // so neither is consumed until the write is confirmed.
        const acceptChallenge = () => {
          // One invitation, one record: a retry after a refused write reuses this id
          // instead of adding the goal or habit twice.
          const attemptId = pendingChallengeToken ? `challenge-${pendingChallengeToken}` : '';
          const addChallenge = (collection, item) => (attemptId
            ? window.MJStorage.addItem(collection, item, { id: attemptId })
            : window.MJStorage.addItem(collection, item));
          if (challenge.t === 'habit') {
            addChallenge('mj_habits', {
              name: challenge.n,
              color: challenge.c || '#3B82F6',
              entries: {},
              isChallenge: true,
              partner: 'Friend',
              challengeDays: challenge.d || 30
            });
            window.App.showToast(shareT('challenge.accepted_habit', 'Challenge accepted! Added "{title}" to your habits.', { title: challenge.n }), 'success');
            destination = 'progress';
          } else {
            addChallenge('mj_goals', {
              title: challenge.n,
              description: `Partner accountability challenge (${challenge.d || 30} days).`,
              category: 'Challenge',
              deadline: getFutureDateString(challenge.d || 30),
              status: 'active',
              milestones: [
                { id: 'm1', text: 'Day 1-7: Momentum build', completed: false },
                { id: 'm2', text: 'Day 8-15: Halfway checkpoint', completed: false },
                { id: 'm3', text: 'Day 16-30: Finish strong', completed: false }
              ]
            });
            window.App.showToast(shareT('challenge.accepted_goal', 'Challenge accepted! Added "{title}" to your goals.', { title: challenge.n }), 'success');
            destination = 'goals';
          }

          window.pendingChallenge = null;
          finishChallengeDecision(destination);
        };

        // A refused write leaves the invitation on screen with the button live again.
        const keepInvitation = () => {
          acceptBtn.disabled = false;
        };

        const storage = window.MJStorage;
        if (storage && typeof storage.pendingWrite === 'function') {
          const pending = storage.pendingWrite();
          if (pending && typeof pending.then === 'function') {
            pending.then((ok) => { if (ok) acceptChallenge(); else keepInvitation(); }, keepInvitation);
            return;
          }
        }

        acceptChallenge();
      });
    }

    // Decline Challenge button
    const declineBtn = document.getElementById('decline-challenge-btn');
    if (declineBtn) {
      declineBtn.addEventListener('click', () => {
        window.pendingChallenge = null;
        finishChallengeDecision();
      });
    }
  }

  let pendingChallengeToken = null;

  function finishChallengeDecision(destination) {
    const token = pendingChallengeToken;
    pendingChallengeToken = null;
    const modalId = 'modal-accept-challenge';
    const state = window.history.state;
    const ownsLayer = state && state.mj === 'layer' && state.id === modalId;

    function finish() {
      const url = new URL(window.location.href);
      const currentToken = url.searchParams.get('challenge');
      // Do not change a different invitation if the user has navigated since deciding.
      if (currentToken !== null && currentToken !== token) return;
      if (token !== null && currentToken === token) {
        // Keep the original spelling and ordering of unrelated query fields.
        url.search = url.search.slice(1).split('&')
          .filter(field => !new URLSearchParams(field).has('challenge')).join('&');
        window.history.replaceState(window.history.state, document.title, url.href);
      }
      if (destination) window.App.navigate(destination);
    }

    // Closing the modal traverses back asynchronously. Clean the entry it returns to.
    if (ownsLayer) window.addEventListener('popstate', finish, { once: true });
    window.App.closeModal(modalId);
    if (!ownsLayer) finish();
  }

  function getLocalDateStr(d = new Date()) {
    if (typeof window !== 'undefined' && typeof window.getLocalDateStr === 'function') {
      return window.getLocalDateStr(d);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.getLocalDateStr === 'function') {
      return window.MJStorage.getLocalDateStr(d);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.getLocalDateStr === 'function') {
      return globalThis.getLocalDateStr(d);
    }
    const date = (d instanceof Date) ? d : (d ? new Date(d) : new Date());
    if (isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getFutureDateString(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return getLocalDateStr(d);
  }

  function updatePreview() {
    const preview = document.getElementById('share-card-preview');
    const scrim = document.getElementById('share-card-scrim');
    const titleEl = cardTitleElement();
    const textEl = document.getElementById('share-card-text');
    const dateEl = document.getElementById('share-card-date');
    const footerEl = document.getElementById('share-card-footer');
    const brandEl = document.getElementById('share-card-brand');
    const dotEl = document.getElementById('share-card-dot');
    const archetypeEl = document.getElementById('share-card-archetype');
    const urlEl = document.getElementById('share-card-url');
    const uploadLabel = document.getElementById('share-card-upload-label');
    const resetBtn = document.getElementById('share-card-reset-signature-btn');

    if (!preview) return;

    if (currentCardData.theme === 'banner') {
      const sig = getUserSignature();
      const b = BANNERS[currentCardData.bannerKey] || sig.banner;
      const imageUrl = currentCardData.customBannerUrl || b.url;

      preview.style.backgroundColor = 'transparent';
      preview.style.backgroundImage = `url(${imageUrl})`;
      preview.style.color = '#FFFFFF';

      if (scrim) {
        scrim.style.background = 'linear-gradient(180deg, rgba(15, 23, 42, 0.45) 0%, rgba(15, 23, 42, 0.78) 100%)';
        scrim.style.backdropFilter = 'blur(2px)';
        scrim.style.color = '#FFFFFF';
      }

      if (dateEl) {
        dateEl.style.color = 'rgba(255, 255, 255, 0.7)';
        dateEl.style.textShadow = '0 1px 4px rgba(0,0,0,0.5)';
      }
      if (titleEl) {
        titleEl.style.color = '#FFFFFF';
        titleEl.style.textShadow = '0 2px 8px rgba(0,0,0,0.6)';
      }
      if (textEl) {
        textEl.style.color = '#F8FAFC';
        textEl.style.textShadow = '0 1px 6px rgba(0,0,0,0.5)';
      }
      if (footerEl) {
        footerEl.style.borderTopColor = 'rgba(255, 255, 255, 0.18)';
      }
      if (brandEl) {
        brandEl.style.color = '#FFFFFF';
      }
      if (dotEl) dotEl.style.display = 'inline';
      if (archetypeEl) {
        archetypeEl.style.display = 'inline';
        const archetype = getShareCardArchetype(currentCardData, b);
        if (archetype.key) {
          archetypeEl.setAttribute('data-i18n', archetype.key);
          archetypeEl.textContent = shareT(archetype.key, archetype.fallback);
        } else {
          archetypeEl.removeAttribute('data-i18n');
          archetypeEl.textContent = archetype.fallback;
        }
        archetypeEl.style.color = currentCardData.customBannerUrl ? '#FDE047' : b.accent;
      }
      if (urlEl) {
        urlEl.style.color = 'rgba(255, 255, 255, 0.6)';
      }
      if (uploadLabel) uploadLabel.style.display = 'inline-flex';
      if (resetBtn) resetBtn.style.display = currentCardData.customBannerUrl ? 'inline-flex' : 'none';
    } else {
      const t = THEMES[currentCardData.theme] || THEMES.yellow;

      preview.style.backgroundImage = 'none';
      preview.style.backgroundColor = t.bg;
      preview.style.color = t.text;

      if (scrim) {
        scrim.style.background = 'transparent';
        scrim.style.backdropFilter = 'none';
        scrim.style.color = t.text;
      }

      if (dateEl) {
        dateEl.style.color = t.meta;
        dateEl.style.textShadow = 'none';
      }
      if (titleEl) {
        // High-contrast title - explicitly pure white on dark theme!
        titleEl.style.color = t.title;
        titleEl.style.textShadow = currentCardData.theme === 'dark' ? '0 1px 4px rgba(0,0,0,0.4)' : 'none';
      }
      if (textEl) {
        textEl.style.color = t.text;
        textEl.style.textShadow = 'none';
      }
      if (footerEl) {
        footerEl.style.borderTopColor = t.divider;
      }
      if (brandEl) {
        brandEl.style.color = t.text;
      }
      if (dotEl) dotEl.style.display = 'none';
      if (archetypeEl) archetypeEl.style.display = 'none';
      if (urlEl) {
        urlEl.style.color = t.meta;
      }
      if (uploadLabel) uploadLabel.style.display = 'none';
      if (resetBtn) resetBtn.style.display = 'none';
    }
  }

  function cardTitleElement() {
    const preview = document.getElementById('share-card-preview');
    if (preview && typeof preview.querySelector === 'function') {
      const cardTitle = preview.querySelector('h4');
      if (cardTitle) return cardTitle;
    }
    return document.getElementById('share-card-title');
  }

  function shareT(key, fallback, params) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key, params);
      if (val && val !== key) return val;
    }
    let text = fallback || key;
    if (params && typeof params === 'object') {
      text = String(text).replace(/\{(\w+)\}/g, function(match, paramKey) {
        return paramKey in params ? String(params[paramKey]) : match;
      });
    }
    return text;
  }

  function escapeShareText(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function(ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function shareCardActionMarkup(icon, key, fallback) {
    return '<i data-lucide="' + escapeShareText(icon) + '"' +
      (icon === 'loader' ? ' class="spin"' : '') +
      '></i> <span data-i18n="' + escapeShareText(key) + '">' +
      escapeShareText(shareT(key, fallback)) +
      '</span>';
  }

  function normalizeCardItems(items) {
    if (!Array.isArray(items)) return [];
    const usable = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const text = String(item.text || '').trim();
      if (!text) continue;
      usable.push({ text: text, completed: !!item.completed });
    }
    return usable;
  }

  function renderShareChecklistHtml(items, moreCount) {
    const rows = items.map(function(item) {
      const ticked = item.completed ? ' is-ticked' : '';
      const key = item.completed ? 'braindump.share_checklist_completed' : 'braindump.share_checklist_incomplete';
      const status = shareT(key, item.completed ? 'Completed' : 'Not completed');
      return '<div class="share-card-check-row' + ticked + '">' +
        '<span class="share-card-check-box" aria-hidden="true"></span>' +
        '<span class="share-card-check-text" dir="auto">' + escapeShareText(item.text) + '</span>' +
        '<span class="sr-only" dir="auto" data-i18n="' + escapeShareText(key) + '">' + escapeShareText(status) + '</span></div>';
    }).join('');
    const more = moreCount > 0
      ? '<div class="share-card-check-more">' + escapeShareText(shareT('braindump.share_more_items', '+ {count} more', { count: moreCount })) + '</div>'
      : '';
    return rows + more;
  }

  function buildCardBlocks(ctx, maxWidth, card) {
    const items = card.cardItems;
    if (items && items.length) {
      const textWidth = Math.max(40, maxWidth - 28);
      const blocks = items.map(function(item) {
        const lines = wrapTextLines(ctx, item.text, textWidth);
        return { type: 'item', completed: !!item.completed, lines: lines.length ? lines : [''] };
      });
      if (card.moreCount > 0) {
        blocks.push({
          type: 'more',
          lines: [shareT('braindump.share_more_items', '+ {count} more', { count: card.moreCount })]
        });
      }
      return blocks;
    }
    return [{ type: 'text', lines: wrapTextLines(ctx, card.text || '', maxWidth) }];
  }

  function cardBlockLineCount(blocks) {
    let count = 0;
    (blocks || []).forEach(function(block) {
      count += block.lines ? block.lines.length : 0;
    });
    return count;
  }

  /**
   * Arabic and Hebrew text reads right to left, so an exported checklist puts its
   * checkbox on the right and its text against the right edge. The card is drawn on
   * a canvas, which has no direction of its own, so the side is decided here.
   */
  function textLooksRtl(text) {
    return /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(String(text == null ? '' : text));
  }

  function drawCardBlocks(ctx, blocks, x, y, lineHeight, color, options) {
    const box = 16;
    const gap = 12;
    const rtl = Boolean(options && options.rtl);
    const width = options && typeof options.width === 'number' ? options.width : 0;
    const previousAlign = ctx.textAlign;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    (blocks || []).forEach(function(block) {
      if (block.type === 'item') {
        const boxY = y - 13;
        const boxX = rtl ? x + Math.max(box, width) - box : x;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(boxX, boxY, box, box);
        if (block.completed) {
          ctx.beginPath();
          ctx.moveTo(boxX + 3, boxY + 8);
          ctx.lineTo(boxX + 7, boxY + 13);
          ctx.lineTo(boxX + 13, boxY + 4);
          ctx.stroke();
        }
        block.lines.forEach(function(line, index) {
          const lineY = y + (index * lineHeight);
          const textX = rtl ? boxX - gap : x + box + gap;
          ctx.textAlign = rtl ? 'right' : 'left';
          ctx.fillText(line, textX, lineY);
          if (block.completed) {
            const lineWidth = ctx.measureText(line).width;
            const strikeY = lineY - 6;
            ctx.beginPath();
            if (rtl) {
              ctx.moveTo(textX - lineWidth, strikeY);
              ctx.lineTo(textX, strikeY);
            } else {
              ctx.moveTo(textX, strikeY);
              ctx.lineTo(textX + lineWidth, strikeY);
            }
            ctx.stroke();
          }
        });
        y += Math.max(1, block.lines.length) * lineHeight;
        return;
      }
      block.lines.forEach(function(line) {
        ctx.textAlign = 'left';
        ctx.fillText(line, x, y);
        y += lineHeight;
      });
    });
    ctx.textAlign = previousAlign;
    return y;
  }

  /**
   * Open the Share Card modal for any note
   * @param {Object} options - { title, text, date, theme, items }
   */
  function getShareCardDate(opts) {
    if (opts.date) return opts.date;

    const raw = opts.dateValue;
    if (opts.dateOnly && (raw == null || raw === '')) return '';
    const date = raw == null ? new Date() : new Date(raw);
    if (isNaN(date.getTime())) return String(raw);

    const options = { month: 'long', day: 'numeric', year: 'numeric' };
    if (opts.dateOnly && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      // A stored journal day is a calendar date, not an instant in the device's timezone.
      options.timeZone = 'UTC';
    }
    if (window.I18n && typeof window.I18n.formatDate === 'function') {
      return window.I18n.formatDate(date, options);
    }
    return date.toLocaleDateString(undefined, options);
  }

  function openCardModal(options) {
    const opts = options || {};
    const cleanText = (opts.text || '').replace(/<[^>]*>?/gm, '').trim();
    const usableItems = normalizeCardItems(opts.items);
    const cardItems = usableItems.slice(0, 12);
    const moreCount = Math.max(0, usableItems.length - cardItems.length);
    const sig = getUserSignature();

    let initTheme = 'yellow';
    if (opts.theme && (THEMES[opts.theme] || opts.theme === 'banner')) {
      initTheme = opts.theme;
    }

    currentCardData = {
      title: (opts.title || '').trim(),
      text: cleanText,
      cardItems: cardItems,
      moreCount: moreCount,
      date: getShareCardDate(opts),
      theme: initTheme,
      bannerKey: sig.key,
      customBannerUrl: currentCardData.customBannerUrl || null,
      archetype: sig.banner.archetype,
      userName: sig.userName
    };

    const titleEl = cardTitleElement();
    const textEl = document.getElementById('share-card-text');
    const dateEl = document.getElementById('share-card-date');

    if (titleEl) {
      titleEl.textContent = currentCardData.title;
      titleEl.style.display = currentCardData.title ? 'block' : 'none';
    }
    if (textEl) {
      if (cardItems.length) {
        textEl.innerHTML = renderShareChecklistHtml(cardItems, moreCount);
      } else {
        textEl.textContent = currentCardData.text;
      }
    }
    if (dateEl) dateEl.textContent = currentCardData.date;

    // Reset theme selection UI
    const themeButtons = document.querySelectorAll('.share-theme-dot');
    themeButtons.forEach(b => {
      const isSel = b.dataset.theme === currentCardData.theme;
      if (typeof b.setAttribute === 'function') b.setAttribute('aria-pressed', String(isSel));
      b.classList.toggle('selected', isSel);
      if (b.dataset.theme !== 'banner') {
        b.style.border = isSel ? '2px solid var(--text-primary)' : '1px solid var(--border)';
        b.style.transform = isSel ? 'scale(1.1)' : 'scale(1)';
      } else {
        b.classList.toggle('btn-primary', isSel);
        b.classList.toggle('btn-secondary', !isSel);
      }
    });

    updatePreview();
    window.App.openModal('modal-share-card');
  }

  /**
   * Load an image safely with CORS handling
   */
  function loadImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null); // Return null on network or CORS failure
      img.src = src;
    });
  }

  /**
   * Render high-resolution 2D Canvas with scenery banner or solid palette card
   */
  function snapshotShareCard() {
    const banner = BANNERS[currentCardData.bannerKey] || BANNERS.sakura;
    const archetype = getShareCardArchetype(currentCardData, banner);
    const dateEl = document.getElementById('share-card-date');
    const dateRtl = !!(dateEl && typeof window.getComputedStyle === 'function' &&
      window.getComputedStyle(dateEl).direction === 'rtl');
    return {
      ...currentCardData,
      dateRtl,
      brandTitle: shareT('onboarding.app_title', 'My Journey'),
      archetypeText: archetype.key ? shareT(archetype.key, archetype.fallback) : archetype.fallback
    };
  }

  function shareCardDateLabel(card) {
    const label = card.date.toUpperCase();
    // Use the preview's date paragraph direction without changing the canvas alignment.
    return card.dateRtl ? '\u202B' + label + '\u202C' : label;
  }

  async function generateCardCanvas(card) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const scale = 2; // Retina sharpness

    const width = 720;
    const padding = 54;
    const contentWidth = width - (padding * 2);

    // Font definitions
    const fontHeading = 'bold 30px "Playfair Display", Georgia, serif';
    const fontBody = '20px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    const fontMeta = '600 13px "Inter", -apple-system, sans-serif';

    // Measure text
    ctx.font = fontBody;
    const bodyBlocks = buildCardBlocks(ctx, contentWidth, card);
    const bodyLineCount = cardBlockLineCount(bodyBlocks);
    // The exported card mirrors for right-to-left content, the way the preview does.
    const bodyRtl = textLooksRtl([
      card.title || '',
      card.text || '',
      (card.cardItems || []).map(function(item) { return item && item.text ? item.text : ''; }).join(' ')
    ].join(' '));

    ctx.font = fontHeading;
    const titleLines = card.title ? wrapTextLines(ctx, card.title, contentWidth) : [];

    const lineHeightBody = 32;
    const lineHeightTitle = 40;
    
    let contentHeight = padding;
    contentHeight += 24; // date meta
    if (titleLines.length > 0) contentHeight += (titleLines.length * lineHeightTitle) + 12;
    contentHeight += (bodyLineCount * lineHeightBody) + 40; // body text
    contentHeight += 64; // footer divider + watermark
    contentHeight += padding;

    const height = Math.max(420, contentHeight);

    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.scale(scale, scale);

    if (card.theme === 'banner') {
      const bannerInfo = BANNERS[card.bannerKey] || BANNERS.sakura;
      const imageUrl = card.customBannerUrl || bannerInfo.url;

      // 1. Draw Background Image (or smooth gradient fallback)
      const img = await loadImage(imageUrl);
      if (img) {
        drawImageCover(ctx, img, 0, 0, width, height, 24);
      } else {
        const grad = ctx.createLinearGradient(0, 0, width, height);
        grad.addColorStop(0, bannerInfo.gradient[0]);
        grad.addColorStop(1, bannerInfo.gradient[1]);
        ctx.fillStyle = grad;
        drawRoundedRect(ctx, 0, 0, width, height, 24);
        ctx.fill();
      }

      // 2. Draw Dark Cinematic Overlay Scrim (Frosted Look)
      const scrim = ctx.createLinearGradient(0, 0, 0, height);
      scrim.addColorStop(0, 'rgba(15, 23, 42, 0.45)');
      scrim.addColorStop(0.5, 'rgba(15, 23, 42, 0.65)');
      scrim.addColorStop(1, 'rgba(15, 23, 42, 0.85)');
      ctx.fillStyle = scrim;
      drawRoundedRect(ctx, 0, 0, width, height, 24);
      ctx.fill();

      // Subtle border
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      let curY = padding + 10;

      // 3. Draw Date (Subtitle style)
      ctx.font = fontMeta;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2;
      ctx.fillText(shareCardDateLabel(card), padding, curY);
      curY += 32;

      // 4. Draw Title
      if (titleLines.length > 0) {
        ctx.font = fontHeading;
        ctx.fillStyle = '#FFFFFF';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
        ctx.shadowBlur = 10;
        titleLines.forEach(line => {
          ctx.fillText(line, padding, curY);
          curY += lineHeightTitle;
        });
        curY += 12;
      }

      // 5. Draw Body Text
      ctx.font = fontBody;
      ctx.fillStyle = '#F8FAFC';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 1;
      curY = drawCardBlocks(ctx, bodyBlocks, padding, curY, lineHeightBody, '#F8FAFC', { rtl: bodyRtl, width: contentWidth });

      // Reset shadow for footer
      ctx.shadowColor = 'transparent';

      // 6. Draw Footer Divider
      const footerY = height - padding - 20;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padding, footerY);
      ctx.lineTo(width - padding, footerY);
      ctx.stroke();

      // 7. Draw Footer Watermark & Archetype
      const archetypeText = card.archetypeText;

      const brandTitle = card.brandTitle;

      ctx.font = fontMeta;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(brandTitle, padding, footerY + 24);

      const baseWidth = ctx.measureText(brandTitle + ' · ').width;
      ctx.fillStyle = card.customBannerUrl ? '#FDE047' : (bannerInfo.accent || '#FDE047');
      ctx.fillText(`· ${archetypeText}`, padding + baseWidth - 6, footerY + 24);

      ctx.font = '12px "Inter", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      const urlText = 'mjourny.com';
      const urlWidth = ctx.measureText(urlText).width;
      ctx.fillText(urlText, width - padding - urlWidth, footerY + 24);

    } else {
      // Solid Color Palette Mode
      const theme = THEMES[card.theme] || THEMES.yellow;

      // Draw background with rounded corners
      ctx.fillStyle = theme.bg;
      drawRoundedRect(ctx, 0, 0, width, height, 24);
      ctx.fill();

      // Subtle outer border
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      let curY = padding + 10;

      // 3. Draw Date (Subtitle style)
      ctx.font = fontMeta;
      ctx.fillStyle = theme.meta;
      ctx.shadowColor = 'transparent';
      ctx.fillText(shareCardDateLabel(card), padding, curY);
      curY += 32;

      // 4. Draw Title - specifically theme.title (#FFFFFF on dark!)
      if (titleLines.length > 0) {
        ctx.font = fontHeading;
        ctx.fillStyle = theme.title;
        if (card.theme === 'dark') {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
          ctx.shadowBlur = 6;
          ctx.shadowOffsetY = 1;
        } else {
          ctx.shadowColor = 'transparent';
        }
        titleLines.forEach(line => {
          ctx.fillText(line, padding, curY);
          curY += lineHeightTitle;
        });
        curY += 12;
      }

      // 5. Draw Body Text
      ctx.font = fontBody;
      ctx.fillStyle = theme.text;
      ctx.shadowColor = 'transparent';
      curY = drawCardBlocks(ctx, bodyBlocks, padding, curY, lineHeightBody, theme.text, { rtl: bodyRtl, width: contentWidth });

      // Reset shadow for footer
      ctx.shadowColor = 'transparent';

      // 6. Draw Footer Divider
      const footerY = height - padding - 20;
      ctx.strokeStyle = theme.divider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padding, footerY);
      ctx.lineTo(width - padding, footerY);
      ctx.stroke();

      // 7. Draw Footer Watermark
      const brandTitle = card.brandTitle;
      ctx.font = fontMeta;
      ctx.fillStyle = theme.text;
      ctx.fillText(brandTitle, padding, footerY + 24);

      ctx.font = '12px "Inter", sans-serif';
      ctx.fillStyle = theme.meta;
      const urlText = 'mjourny.com';
      const urlWidth = ctx.measureText(urlText).width;
      ctx.fillText(urlText, width - padding - urlWidth, footerY + 24);
    }

    return canvas;
  }

  function downloadCanvas(canvas, card) {
    const link = document.createElement('a');
    link.download = `my-journey-${card.bannerKey}-card.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  /**
   * Draw image scaled to cover the rounded rectangle area cleanly
   */
  function drawImageCover(ctx, img, x, y, w, h, r) {
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, r);
    ctx.clip();

    const imgRatio = img.width / img.height;
    const targetRatio = w / h;
    let sWidth, sHeight, sx, sy;

    if (imgRatio > targetRatio) {
      sHeight = img.height;
      sWidth = img.height * targetRatio;
      sx = (img.width - sWidth) / 2;
      sy = 0;
    } else {
      sWidth = img.width;
      sHeight = img.width / targetRatio;
      sx = 0;
      sy = (img.height - sHeight) / 2;
    }

    ctx.drawImage(img, sx, sy, sWidth, sHeight, x, y, w, h);
    ctx.restore();
  }

  function drawRoundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function wrapTextLines(ctx, text, maxWidth) {
    const source = text == null ? '' : String(text);
    if (!source) return [];
    const paragraphs = source.split('\n');
    const lines = [];
    paragraphs.forEach(function(para, index) {
      const words = para.split(/\s+/).filter(function(word) { return word.length > 0; });
      if (!words.length) {
        if (index < paragraphs.length - 1 || para.length === 0 && paragraphs.length > 1) {
          lines.push('');
        }
        return;
      }
      let currentLine = '';
      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const testLine = currentLine ? currentLine + ' ' + word : word;
        const metrics = ctx.measureText(testLine);
        if (metrics.width > maxWidth) {
          if (currentLine) lines.push(currentLine);
          currentLine = word;

          if (ctx.measureText(word).width > maxWidth) {
            let units;
            if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
              const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
              units = Array.from(segmenter.segment(word), function(part) {
                return part.segment;
              });
            } else {
              units = [];
              Array.from(word).forEach(function(ch) {
                const last = units.length - 1;
                const cp = ch.codePointAt(0);
                if (last >= 0 && (
                  /[\u0300-\u036f\u0483-\u0489\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7-\u06e8\u06ea-\u06ed\u08d3-\u08e1\u08e3-\u08ff\u1ab0-\u1aff\u1dc0-\u1dff\u200c\u200d\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f]/.test(ch) ||
                  (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
                  (cp >= 0xe0100 && cp <= 0xe01ef) ||
                  units[last].slice(-1) === '\u200d'
                )) {
                  units[last] += ch;
                } else {
                  units.push(ch);
                }
              });
            }

            currentLine = '';
            units.forEach(function(unit) {
              const fragment = currentLine + unit;
              if (ctx.measureText(fragment).width > maxWidth && currentLine) {
                lines.push(currentLine);
                currentLine = unit;
              } else {
                currentLine = fragment;
              }
            });
          }
        } else {
          currentLine = testLine;
        }
      }
      if (currentLine) lines.push(currentLine);
    });
    return lines;
  }

  /**
   * Create and share a Challenge link for a habit or goal
   * @param {Object} challenge - { type: 'habit'|'goal', title, color, days }
   */
  function shareChallenge(challenge) {
    const payload = {
      t: challenge.type,
      n: challenge.title,
      c: challenge.color || '#3B82F6',
      d: challenge.days || 30
    };

    try {
      // Escape each non-Latin-1 code unit so btoa can encode it and old links/readers stay compatible.
      const json = JSON.stringify(payload).replace(/[\u0100-\uFFFF]/g,
        ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
      const encoded = encodeURIComponent(btoa(json));
      const shareUrl = `${window.location.origin}${window.location.pathname}?challenge=${encoded}`;

      if (navigator.share) {
        navigator.share({
          title: shareT('challenge.share_title', 'Join my "{title}" challenge on My Journey', { title: payload.n }),
          text: shareT('challenge.share_text', 'Accept my {days}-day "{title}" challenge on My Journey!', { title: payload.n, days: payload.d }),
          url: shareUrl
        }).catch(() => {});
      } else {
        navigator.clipboard.writeText(shareUrl).then(() => {
          window.App.showToast(shareT('challenge.share_copied', 'Challenge link copied! Send it to your friend.'), 'success');
        }).catch(() => {
          window.prompt(shareT('challenge.share_prompt', 'Copy this challenge link:'), shareUrl);
        });
      }
    } catch (e) {
      console.error('Error generating challenge link', e);
      window.App.showToast(shareT('challenge.share_failed', 'Could not generate link'), 'error');
    }
  }

  /**
   * Check if user opened the app with an incoming challenge URL
   */
  function checkIncomingChallenge() {
    const params = new URLSearchParams(window.location.search);
    const challengeRaw = params.get('challenge');
    if (!challengeRaw) return;

    try {
      const decoded = JSON.parse(atob(decodeURIComponent(challengeRaw)));
      if (decoded && decoded.n) {
        window.pendingChallenge = decoded;
        pendingChallengeToken = challengeRaw;
        
        setTimeout(() => {
          const titleEl = document.getElementById('incoming-challenge-title');
          const badgeEl = document.getElementById('incoming-challenge-badge');
          if (titleEl) titleEl.textContent = decoded.n;
          if (badgeEl) badgeEl.textContent = shareT('challenge.invitation_duration', '{days}-Day Challenge', { days: decoded.d || 30 });
          window.App.openModal('modal-accept-challenge');
        }, 500);
      }
    } catch (e) {
      console.warn('Invalid challenge link in URL:', e);
    }
  }

  return {
    init,
    openCardModal,
    clearCustomArtForOwnerChange,
    shareChallenge,
    wrapTextLines,
    drawCardBlocks,
    textLooksRtl
  };
})();
