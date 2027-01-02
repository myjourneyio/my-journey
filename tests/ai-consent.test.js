const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// Helper to set up a clean DOM/window sandbox for testing
function createEnvironment(initialStore = {}) {
  const store = { ...initialStore };
  const listeners = {};
  const docListeners = {};

  const documentMock = {
    _elements: {},
    getElementById(id) {
      if (!this._elements[id]) {
        const el = {
          id,
          tagName: 'DIV',
          textContent: '',
          innerHTML: '',
          value: '',
          checked: false,
          style: {},
          classList: {
            _set: new Set(),
            add(c) { this._set.add(c); },
            remove(c) { this._set.delete(c); },
            contains(c) { return this._set.has(c); }
          },
          setAttribute(k, v) { this[k] = String(v); },
          getAttribute(k) { return this[k] || null; },
          addEventListener(type, fn) {
            if (!listeners[id]) listeners[id] = {};
            if (!listeners[id][type]) listeners[id][type] = [];
            listeners[id][type].push(fn);
          },
          removeEventListener(type, fn) {
            if (listeners[id] && listeners[id][type]) {
              listeners[id][type] = listeners[id][type].filter(f => f !== fn);
            }
          },
          click() {
            if (listeners[id] && listeners[id].click) {
              listeners[id].click.forEach(fn => fn({ target: el, preventDefault() {} }));
            }
          },
          dispatchEvent(event) {
            const evType = (event && event.type) ? event.type : event;
            if (listeners[id] && listeners[id][evType]) {
              const evt = Object.assign({ target: el, preventDefault() {} }, event);
              listeners[id][evType].forEach(fn => fn(evt));
            }
          },
          focus() {
            documentMock.activeElement = el;
          },
          querySelector() {
            return null;
          },
          querySelectorAll() {
            return [];
          }
        };
        this._elements[id] = el;
      }
      return this._elements[id];
    },
    createElement(tag) {
      const el = this.getElementById('mock-' + Math.random().toString(36).slice(2));
      el.tagName = tag.toUpperCase();
      return el;
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (docListeners[type]) {
        docListeners[type] = docListeners[type].filter(f => f !== fn);
      }
    },
    dispatchEvent(event) {
      if (docListeners[event.type]) {
        docListeners[event.type].forEach(fn => fn(event));
      }
    },
    activeElement: null,
    body: {
      appendChild() {}
    }
  };

  const windowMock = {
    addEventListener: () => {},
    dispatchEvent: () => {},
    confirm: () => true,
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem(k, v) { store[k] = String(v); },
      removeItem(k) { delete store[k]; },
      clear() { Object.keys(store).forEach(k => delete store[k]); }
    },
    navigator: { onLine: true },
    Auth: {
      getUser: () => ({ id: 'test-user-id', email: 'tester@example.com' })
    },
    App: {
      showToast: () => {},
      openModal: () => {},
      closeModal: () => {}
    },
    SupabaseClient: {
      client: {
        auth: {
          getSession: async () => ({
            data: {
              session: {
                access_token: 'test-user-jwt',
                user: { id: 'test-user-id' }
              }
            }
          })
        },
        from(table) {
          return {
            upsert: async (data, opts) => {
              windowMock.lastUpsert = { table, data, opts };
              return { error: null };
            },
            select: () => ({
              eq: () => ({
                single: async () => ({ data: windowMock.supabaseConsentData || null, error: null }),
                maybeSingle: async () => ({ data: windowMock.supabaseConsentData || null, error: null })
              })
            })
          };
        }
      }
    }
  };

  return { windowMock, documentMock, store };
}

describe('AI Cloud Consent and Safe Defaults', () => {

  test('Fresh defaults are local mode, allowRemote false, and autoMetadata false', () => {
    const { windowMock, documentMock } = createEnvironment();
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    const settings = windowMock.AIProvider.getSettings();
    assert.strictEqual(settings.mode, 'local', 'Default mode must be local');
    assert.strictEqual(settings.allowRemote, false, 'Default allowRemote must be false');
    assert.strictEqual(settings.autoMetadata, false, 'Default autoMetadata must be false');
    assert.strictEqual(settings.confirmApply, true, 'confirmApply must be mandatory true');
  });

  test('Existing user missing explicit choices gets safe defaults without losing saved keys', () => {
    const legacySettings = JSON.stringify({
      provider: 'groq',
      apiKey: 'gsk-saved-key',
      wordingMode: 'grammar_only'
    });

    const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: legacySettings });
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    const settings = windowMock.AIProvider.getSettings();
    assert.strictEqual(settings.mode, 'local', 'Legacy user without mode gets local default');
    assert.strictEqual(settings.allowRemote, false, 'Legacy user gets allowRemote false');
    assert.strictEqual(settings.autoMetadata, false, 'Legacy user gets autoMetadata false');
    assert.strictEqual(settings.provider, 'groq', 'Saved provider must be preserved');
    assert.strictEqual(settings.apiKey, 'gsk-saved-key', 'Saved apiKey must be preserved');
    assert.strictEqual(settings.wordingMode, 'grammar_only', 'Saved wordingMode must be preserved');
  });

  test('User with intentionally saved cloud and remote settings preserves them', () => {
    const customSettings = JSON.stringify({
      mode: 'cloud',
      allowRemote: true,
      autoMetadata: true,
      provider: 'openai'
    });

    const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: customSettings });
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    const settings = windowMock.AIProvider.getSettings();
    assert.strictEqual(settings.mode, 'cloud');
    assert.strictEqual(settings.allowRemote, true);
    assert.strictEqual(settings.autoMetadata, true);
  });

  test('index.html reflects safe defaults for AI controls', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

    // Check ai-mode-select has local selected by default
    assert.match(
      html,
      /<option\s+value="local"\s+selected/,
      'index.html ai-mode-select must default to local'
    );

    // Verify ai-allow-remote and ai-auto-metadata do not have checked attribute
    const allowRemoteMatch = html.match(/id="ai-allow-remote"[^>]*>/);
    assert.ok(allowRemoteMatch, 'ai-allow-remote checkbox must exist');
    assert.ok(!allowRemoteMatch[0].includes('checked'), 'ai-allow-remote must not be checked by default');

    const autoMetadataMatch = html.match(/id="ai-auto-metadata"[^>]*>/);
    assert.ok(autoMetadataMatch, 'ai-auto-metadata checkbox must exist');
    assert.ok(!autoMetadataMatch[0].includes('checked'), 'ai-auto-metadata must not be checked by default');
  });

  test('ensureCloudConsent never writes consent without an explicit Allow', async () => {
    const cloudSettings = JSON.stringify({
      mode: 'cloud',
      allowRemote: true,
      autoMetadata: false
    });

    const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: cloudSettings });
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    // 1. Consent declined: handler resolves false
    windowMock.AIProvider.setConsentHandler(() => Promise.resolve(false));
    const declinedResult = await windowMock.AIProvider.ensureCloudConsent();

    assert.strictEqual(declinedResult, false, 'ensureCloudConsent must return false when declined');
    assert.strictEqual(windowMock.lastUpsert, undefined, 'No upsert to database on decline');
    assert.strictEqual(windowMock.localStorage.getItem('mj_ai_remote_consent'), null, 'No consent stored locally on decline');
    assert.strictEqual(windowMock.AIProvider.getSettings().mode, 'local', 'Mode falls back to local on decline');

    // Reconfigure for allow test
    windowMock.localStorage.setItem('mj_ai_settings', cloudSettings);
    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    // 2. Consent accepted: handler resolves true
    windowMock.AIProvider.setConsentHandler(() => Promise.resolve(true));
    const allowedResult = await windowMock.AIProvider.ensureCloudConsent();

    assert.strictEqual(allowedResult, true, 'ensureCloudConsent must return true when allowed');
    assert.ok(windowMock.lastUpsert, 'Upsert must be called after explicit allow');
    assert.strictEqual(windowMock.lastUpsert.table, 'user_ai_settings');
    assert.strictEqual(windowMock.lastUpsert.data.cloud_consent_granted, true);
    assert.strictEqual(windowMock.lastUpsert.data.consent_version, '2.0');
  });

  test('callGateway is not called when consent is missing, allowRemote is false, or mode is local', async () => {
    const { windowMock, documentMock } = createEnvironment();
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    let gatewayFetchCount = 0;
    global.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('ai-gateway')) {
        gatewayFetchCount++;
        return {
          ok: true,
          json: async () => ({ text: 'mock gateway response', choices: [{ message: { content: 'mock' } }] })
        };
      }
      return { ok: true, json: async () => ({}) };
    };

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    // Case A: Mode is local
    // dispatchRequest routes to local heuristic without calling gateway
    const localResult = await windowMock.AIProvider.dispatchRequest('grammar', 'Hello wrld');
    assert.strictEqual(gatewayFetchCount, 0, 'No gateway fetch in local mode');
    assert.ok(localResult, 'Local heuristic produced result');

    // Case B: Mode is cloud, but allowRemote is false
    windowMock.localStorage.setItem('mj_ai_settings', JSON.stringify({
      mode: 'cloud',
      allowRemote: false,
      autoMetadata: false
    }));
    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    // Directly calling callGateway must reject
    await assert.rejects(
      async () => {
        await windowMock.AIProvider.callGateway('grammar', 'Hello wrld');
      },
      /requires mode cloud and allowRemote enabled/
    );
    assert.strictEqual(gatewayFetchCount, 0, 'No gateway fetch when allowRemote is false');

    // Case C: Mode is cloud, allowRemote is true, but consent is declined
    windowMock.localStorage.setItem('mj_ai_settings', JSON.stringify({
      mode: 'cloud',
      allowRemote: true,
      autoMetadata: false
    }));
    windowMock.localStorage.removeItem('mj_ai_remote_consent');
    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    windowMock.AIProvider.setConsentHandler(() => Promise.resolve(false));

    await assert.rejects(
      async () => {
        await windowMock.AIProvider.callGateway('grammar', 'Hello wrld');
      },
      /explicit consent/
    );
    assert.strictEqual(gatewayFetchCount, 0, 'No gateway fetch when consent declined');
  });

  test('Journal and Braindump do not send note text when autoMetadata is off', () => {
    const journalSource = fs.readFileSync(path.join(root, 'js', 'journal.js'), 'utf8');
    const braindumpSource = fs.readFileSync(path.join(root, 'js', 'braindump.js'), 'utf8');

    // Verify journal.js guards auto-tagging with aiSettings.autoMetadata === true
    assert.match(
      journalSource,
      /aiSettings\s*&&\s*aiSettings\.autoMetadata\s*===\s*true/,
      'journal.js must require autoMetadata === true before auto-tagging'
    );

    // Verify braindump.js guards auto-tagging/titling with aiSettings.autoMetadata === true
    assert.match(
      braindumpSource,
      /aiSettings\s*&&\s*aiSettings\.autoMetadata\s*===\s*true/,
      'braindump.js must require autoMetadata === true before auto-tagging or auto-titling'
    );
  });

  test('Auto tags and titles are never applied silently: preview modal requires explicit Apply', async () => {
    const { windowMock, documentMock } = createEnvironment();
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    // Mock storage
    const testEntry = { id: 'entry-123', title: 'Old Title', tags: ['original'] };
    windowMock.MJStorage = {
      getItem: (coll, id) => ({ ...testEntry }),
      updateItem: (coll, id, updates) => {
        Object.assign(testEntry, updates);
        return testEntry;
      }
    };

    delete require.cache[require.resolve('../js/ai-notes.js')];
    require('../js/ai-notes.js');

    assert.ok(windowMock.AINotes.previewMetadata, 'AINotes must export previewMetadata');

    // 1. Dismiss case: preview is dismissed, entry in storage must remain unchanged
    windowMock.AINotes.setPreviewHandler((options) => Promise.resolve(false));

    let applyCalled = false;
    const dismissPromise = windowMock.AINotes.previewMetadata({
      collection: 'mj_journal',
      id: 'entry-123',
      title: 'Suggested New Title',
      tags: ['new-tag-1', 'new-tag-2'],
      onApply: () => { applyCalled = true; }
    });

    const dismissed = await dismissPromise;
    assert.strictEqual(dismissed, false);
    assert.strictEqual(applyCalled, false);
    assert.strictEqual(testEntry.title, 'Old Title', 'Title must not change on dismiss');
    assert.deepEqual(testEntry.tags, ['original'], 'Tags must not change on dismiss');

    // 2. Apply case: user explicitly taps Apply
    windowMock.AINotes.setPreviewHandler((options) => Promise.resolve(true));

    const applyPromise = windowMock.AINotes.previewMetadata({
      collection: 'mj_journal',
      id: 'entry-123',
      title: 'Suggested New Title',
      tags: ['new-tag-1', 'new-tag-2'],
      onApply: () => {
        applyCalled = true;
        testEntry.title = 'Suggested New Title';
        testEntry.tags = ['original', 'new-tag-1', 'new-tag-2'];
      }
    });

    const applied = await applyPromise;
    assert.strictEqual(applied, true);
    assert.strictEqual(applyCalled, true);
    assert.strictEqual(testEntry.title, 'Suggested New Title', 'Title changes only after Apply');
    assert.deepEqual(testEntry.tags, ['original', 'new-tag-1', 'new-tag-2']);
  });

  test('metadata suggestions are not announced when the entry is gone', async () => {
    const { windowMock, documentMock } = createEnvironment();
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    const toasts = [];
    windowMock.App.showToast = (m, kind) => toasts.push({ m, kind });
    if (typeof documentMock.createTextNode !== 'function') {
      documentMock.createTextNode = (text) => ({ textContent: String(text) });
    }
    if (typeof documentMock.getElementById === 'function') {
      const realGet = documentMock.getElementById.bind(documentMock);
      documentMock.getElementById = (id) => {
        const el = realGet(id);
        if (el) {
          if (typeof el.appendChild !== 'function') el.appendChild = () => {};
          if (!el.classList) el.classList = { add() {}, remove() {}, contains() { return false; } };
          if (typeof el.setAttribute !== 'function') el.setAttribute = () => {};
        }
        return el;
      };
    }
    if (typeof documentMock.createElement === 'function') {
      const realCreate = documentMock.createElement.bind(documentMock);
      documentMock.createElement = (tag) => {
        const el = realCreate(tag);
        if (typeof el.appendChild !== 'function') el.appendChild = () => {};
        if (!el.classList) el.classList = { add() {}, remove() {}, contains() { return false; } };
        if (typeof el.setAttribute !== 'function') el.setAttribute = () => {};
        return el;
      };
    }
    windowMock.MJStorage = {
      getItem: () => null,
      updateItem: () => null
    };

    delete require.cache[require.resolve('../js/ai-notes.js')];
    require('../js/ai-notes.js');

    let applyCalled = false;
    const promise = windowMock.AINotes.previewMetadata({
      collection: 'mj_journal',
      id: 'deleted-entry',
      title: 'Suggested Title',
      tags: ['new-tag'],
      onApply: () => { applyCalled = true; }
    });

    documentMock.getElementById('btn-ai-metadata-apply').click();
    const result = await promise;

    assert.strictEqual(result, false, 'the preview resolves as not applied');
    assert.strictEqual(applyCalled, false, 'the refresh callback does not run');
    assert.ok(!toasts.some(t => t.kind === 'success'), 'nothing claims the suggestions were applied');
  });

  test('Consent dialog and preview modal exist in index.html with modal-overlay and ARIA attributes', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

    // Cloud consent modal
    assert.ok(html.includes('id="modal-ai-cloud-consent"'), 'Must have modal-ai-cloud-consent');
    assert.ok(html.includes('id="ai-cloud-consent-title"'));
    assert.ok(html.includes('id="ai-cloud-consent-desc"'));
    assert.ok(html.includes('id="ai-cloud-consent-allow-btn"'));
    assert.ok(html.includes('id="ai-cloud-consent-decline-btn"'));

    // Metadata preview modal
    assert.ok(html.includes('id="modal-ai-metadata-preview"'), 'Must have modal-ai-metadata-preview');
    assert.ok(html.includes('id="ai-metadata-preview-title"'));
    assert.ok(html.includes('id="btn-ai-metadata-apply"'));
    assert.ok(html.includes('id="btn-ai-metadata-dismiss"'));

    // Check modal overlay class for focus trap integration
    assert.ok(
      html.includes('class="modal-overlay" id="modal-ai-cloud-consent"'),
      'modal-ai-cloud-consent must have modal-overlay class'
    );
    assert.ok(
      html.includes('class="modal-overlay" id="modal-ai-metadata-preview"'),
      'modal-ai-metadata-preview must have modal-overlay class'
    );
  });

  test('CSS uses logical properties for RTL support on AI consent and preview modals', () => {
    const css = fs.readFileSync(path.join(root, 'css', 'components.css'), 'utf8');

    assert.ok(css.includes('#modal-ai-cloud-consent'), 'CSS must include #modal-ai-cloud-consent');
    assert.ok(css.includes('#modal-ai-metadata-preview'), 'CSS must include #modal-ai-metadata-preview');
    assert.ok(css.includes('.ai-metadata-title-value'), 'CSS must style .ai-metadata-title-value');
    assert.ok(css.includes('border-inline-start'), 'CSS must use border-inline-start');
  });

  test('All new translation keys exist in all 4 places with zero emojis', () => {
    const enJson = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'en.json'), 'utf8'));
    const arJson = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'ar.json'), 'utf8'));
    const i18nSource = fs.readFileSync(path.join(root, 'js', 'i18n.js'), 'utf8');

    const expectedKeys = [
      'ai.cloud_consent_title',
      'ai.cloud_consent_body',
      'ai.cloud_consent_allow',
      'ai.cloud_consent_decline',
      'ai.metadata_preview_title',
      'ai.metadata_preview_subtitle',
      'ai.metadata_preview_title_label',
      'ai.metadata_preview_tags_label',
      'ai.metadata_preview_apply',
      'ai.metadata_preview_dismiss',
      'ai.metadata_applied_toast'
    ];

    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

    for (const key of expectedKeys) {
      assert.ok(enJson[key], `en.json must contain ${key}`);
      assert.ok(arJson[key], `ar.json must contain ${key}`);
      assert.ok(i18nSource.includes(`"${key}":`), `js/i18n.js must contain ${key}`);

      assert.ok(!emojiRegex.test(enJson[key]), `en.json key ${key} must not contain emoji`);
      assert.ok(!emojiRegex.test(arJson[key]), `ar.json key ${key} must not contain emoji`);
    }
  });

  test('Never log note or journal content in AI provider, notes, braindump, or journal modules', () => {
    const filesToCheck = [
      'js/ai-provider.js',
      'js/ai-notes.js',
      'js/braindump.js',
      'js/journal.js'
    ];

    for (const relPath of filesToCheck) {
      const content = fs.readFileSync(path.join(root, relPath), 'utf8');
      assert.doesNotMatch(content, /console\.log\([^)]*(text|content|plainText|rawText|journal)/i,
        `${relPath} must never log user text or content`);
    }
  });

  test('Step 2: ensureCloudConsent returns false when there is no signed-in user or Supabase client is missing', async () => {
    const cloudSettings = JSON.stringify({
      mode: 'cloud',
      allowRemote: true,
      autoMetadata: false
    });

    // Case A: No signed-in user (Auth.getUser returns null and no session user)
    {
      const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: cloudSettings });
      windowMock.Auth.getUser = () => null;
      windowMock.SupabaseClient.client.auth.getSession = async () => ({ data: { session: null } });

      global.window = windowMock;
      global.document = documentMock;
      global.localStorage = windowMock.localStorage;
      global.navigator = windowMock.navigator;

      delete require.cache[require.resolve('../js/ai-provider.js')];
      require('../js/ai-provider.js');

      let consentPromptShown = false;
      windowMock.AIProvider.setConsentHandler(() => {
        consentPromptShown = true;
        return Promise.resolve(true);
      });

      const res = await windowMock.AIProvider.ensureCloudConsent();
      assert.strictEqual(res, false, 'ensureCloudConsent must return false when user is not signed in');
      assert.strictEqual(consentPromptShown, false, 'Must not prompt consent when user is not signed in');
      assert.strictEqual(windowMock.lastUpsert, undefined, 'Must not write to database when not signed in');
    }

    // Case B: SupabaseClient is missing
    {
      const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: cloudSettings });
      delete windowMock.SupabaseClient;

      global.window = windowMock;
      global.document = documentMock;
      global.localStorage = windowMock.localStorage;
      global.navigator = windowMock.navigator;

      delete require.cache[require.resolve('../js/ai-provider.js')];
      require('../js/ai-provider.js');

      const res = await windowMock.AIProvider.ensureCloudConsent();
      assert.strictEqual(res, false, 'ensureCloudConsent must return false when SupabaseClient is missing');
    }

    // Case C: SupabaseClient.client is missing
    {
      const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: cloudSettings });
      windowMock.SupabaseClient = {};

      global.window = windowMock;
      global.document = documentMock;
      global.localStorage = windowMock.localStorage;
      global.navigator = windowMock.navigator;

      delete require.cache[require.resolve('../js/ai-provider.js')];
      require('../js/ai-provider.js');

      const res = await windowMock.AIProvider.ensureCloudConsent();
      assert.strictEqual(res, false, 'ensureCloudConsent must return false when SupabaseClient.client is missing');
    }

    // Case D: SupabaseClient.client.from is missing
    {
      const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: cloudSettings });
      delete windowMock.SupabaseClient.client.from;

      global.window = windowMock;
      global.document = documentMock;
      global.localStorage = windowMock.localStorage;
      global.navigator = windowMock.navigator;

      delete require.cache[require.resolve('../js/ai-provider.js')];
      require('../js/ai-provider.js');

      const res = await windowMock.AIProvider.ensureCloudConsent();
      assert.strictEqual(res, false, 'ensureCloudConsent must return false when client.from is missing');
    }
  });

  test('Step 3: Consent versioning requires fresh Allow for legacy version 1.0 rows and validates against CURRENT_CONSENT_VERSION', async () => {
    const cloudSettings = JSON.stringify({
      mode: 'cloud',
      allowRemote: true,
      autoMetadata: false
    });

    const { windowMock, documentMock } = createEnvironment({ mj_ai_settings: cloudSettings });
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    const expectedCurrentVersion = '2.0';
    assert.strictEqual(windowMock.AIProvider.CURRENT_CONSENT_VERSION, expectedCurrentVersion,
      'CURRENT_CONSENT_VERSION must be incremented to 2.0');

    // Case A: Old consent row written by previous bug (cloud_consent_granted: true, consent_version: "1.0")
    windowMock.supabaseConsentData = {
      cloud_consent_granted: true,
      consent_version: '1.0'
    };

    let promptCalled = false;
    windowMock.AIProvider.setConsentHandler(() => {
      promptCalled = true;
      return Promise.resolve(false); // User declines fresh consent
    });

    const declinedRes = await windowMock.AIProvider.ensureCloudConsent();
    assert.strictEqual(declinedRes, false, 'Old consent row (version 1.0) must not be treated as valid');
    assert.strictEqual(promptCalled, true, 'Must require a fresh consent prompt for version 1.0 rows');
    assert.strictEqual(windowMock.AIProvider.getSettings().mode, 'local', 'Mode falls back to local when declined');

    // Case B: User accepts fresh consent on prompt
    // Reset to cloud mode
    windowMock.localStorage.setItem('mj_ai_settings', cloudSettings);
    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    promptCalled = false;
    windowMock.AIProvider.setConsentHandler(() => {
      promptCalled = true;
      return Promise.resolve(true); // User allows
    });

    const allowedRes = await windowMock.AIProvider.ensureCloudConsent();
    assert.strictEqual(allowedRes, true, 'Returns true after user allows');
    assert.ok(windowMock.lastUpsert, 'Must write consent to Supabase user_ai_settings');
    assert.strictEqual(windowMock.lastUpsert.data.cloud_consent_granted, true);
    assert.strictEqual(windowMock.lastUpsert.data.consent_version, expectedCurrentVersion,
      'Must write CURRENT_CONSENT_VERSION on allow');

    // Verify only existing columns in user_ai_settings schema are used
    const allowedColumns = ['user_id', 'cloud_consent_granted', 'consent_version', 'consent_timestamp', 'writing_style_prefs'];
    for (const key of Object.keys(windowMock.lastUpsert.data)) {
      assert.ok(allowedColumns.includes(key), `Unexpected column in upsert payload: ${key}`);
    }

    // Case C: Valid current version consent row (cloud_consent_granted: true, consent_version: "2.0")
    windowMock.supabaseConsentData = {
      cloud_consent_granted: true,
      consent_version: expectedCurrentVersion
    };
    promptCalled = false;
    const validRes = await windowMock.AIProvider.ensureCloudConsent();
    assert.strictEqual(validRes, true, 'Valid version 2.0 consent must be accepted without prompt');
    assert.strictEqual(promptCalled, false, 'Prompt must not be shown when valid version 2.0 consent exists');
  });

  test('Step 4: Settings: picking Cloud mode prompts immediately; on Allow turns on allowRemote; on decline switches back to local', async () => {
    const { windowMock, documentMock } = createEnvironment();
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    windowMock.AIProvider.initUI();

    const modeSelect = documentMock.getElementById('ai-mode-select');
    const allowRemoteCheckbox = documentMock.getElementById('ai-allow-remote');

    // Case 1: User picks Cloud mode and accepts consent dialog
    let promptTriggered = false;
    windowMock.AIProvider.setConsentHandler(() => {
      promptTriggered = true;
      return Promise.resolve(true); // User taps Allow
    });

    modeSelect.value = 'cloud';
    modeSelect.dispatchEvent({ type: 'change', target: { value: 'cloud' } });

    // Allow microtasks to settle
    await new Promise(r => setTimeout(r, 20));

    assert.strictEqual(promptTriggered, true, 'Consent dialog must be shown immediately on picking Cloud mode');
    assert.strictEqual(windowMock.AIProvider.getSettings().mode, 'cloud', 'Mode must become cloud on Allow');
    assert.strictEqual(windowMock.AIProvider.getSettings().allowRemote, true, 'allowRemote must be turned on on Allow');
    assert.strictEqual(allowRemoteCheckbox.checked, true, 'Allow Remote checkbox must be checked on Allow');
    assert.strictEqual(modeSelect.value, 'cloud', 'Mode select must stay cloud on Allow');
    assert.ok(windowMock.lastUpsert, 'Must write consent to Supabase on Allow');
    assert.strictEqual(windowMock.lastUpsert.data.consent_version, '2.0');
    assert.strictEqual(windowMock.lastUpsert.data.cloud_consent_granted, true);

    // Case 2: User picks Cloud mode but declines consent dialog
    promptTriggered = false;
    windowMock.lastUpsert = undefined;
    windowMock.AIProvider.setConsentHandler(() => {
      promptTriggered = true;
      return Promise.resolve(false); // User taps Decline
    });

    modeSelect.value = 'cloud';
    modeSelect.dispatchEvent({ type: 'change', target: { value: 'cloud' } });

    await new Promise(r => setTimeout(r, 20));

    assert.strictEqual(promptTriggered, true, 'Consent dialog must be shown immediately on picking Cloud mode');
    assert.strictEqual(windowMock.AIProvider.getSettings().mode, 'local', 'Mode must switch back to local on decline');
    assert.strictEqual(modeSelect.value, 'local', 'Mode select element must reset to local on decline');
    assert.strictEqual(windowMock.lastUpsert, undefined, 'Must not write consent to Supabase on decline');
  });
  test('clearing AI keys withdraws the account consent record before saying so', async () => {
    const { windowMock, documentMock } = createEnvironment();
    global.window = windowMock;
    global.document = documentMock;
    global.localStorage = windowMock.localStorage;
    global.navigator = windowMock.navigator;

    const toasts = [];
    windowMock.App.showToast = (m, kind) => toasts.push({ m, kind });
    windowMock.Auth = { getUser: () => ({ id: 'user-1' }) };
    const updates = [];
    windowMock.SupabaseClient = {
      client: {
        from: (table) => ({
          update: (payload) => ({
            eq: (col, val) => {
              updates.push({ table, payload, col, val });
              return Promise.resolve({ error: null });
            }
          })
        })
      }
    };

    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');
    windowMock.AIProvider.initUI();
    documentMock.getElementById('btn-clear-ai-keys').click();
    await new Promise(r => setTimeout(r, 10));

    assert.equal(updates.length, 1, 'the consent row is updated');
    assert.equal(updates[0].table, 'user_ai_settings');
    assert.equal(updates[0].payload.cloud_consent_granted, false);
    assert.equal(updates[0].val, 'user-1');
    assert.ok(toasts.some(t => t.kind === 'success'), 'the cleared message is shown once it is true');
  });

});
