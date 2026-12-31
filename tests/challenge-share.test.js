const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const shareSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'share.js'), 'utf8');

function share(title, type = 'habit', locale = null) {
  const requests = [];
  const sandbox = {
    window: {
      location: { origin: 'https://example.test', pathname: '/' },
      App: { showToast(message) { assert.fail(message); } }
    },
    btoa, console,
    navigator: { share(data) { requests.push(data); return Promise.resolve(); } }
  };
  if (locale) {
    const dictionary = require(`../locales/${locale}.json`);
    sandbox.window.I18n = { t: (key, params) => (dictionary[key] || key).replace(/\{(\w+)\}/g, (_, name) => params[name]) };
  }
  vm.runInNewContext(shareSource, sandbox);
  sandbox.window.Share.shareChallenge({ type, title, color: '#10B981', days: 30 });
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.ok(request.title.includes(title));
  assert.ok(request.text.includes(title));
  const token = new URL(request.url).searchParams.get('challenge');
  return { token, payload: JSON.parse(atob(decodeURIComponent(token))), request };
}

test('Challenge invitations preserve Arabic, emoji, and literal text escapes for the legacy reader', () => {
  for (const [type, title] of [
    ['habit', 'مشي الصباح ☀️'],
    ['goal', 'Read 📚 / العربية — "quoted" \\u1234']
  ]) {
    assert.deepEqual(share(title, type).payload, { t: type, n: title, c: '#10B981', d: 30 });
  }
});

test('Challenge invitations keep existing ASCII and Latin-1 link tokens identical', () => {
  for (const title of ['Morning walk', 'Café & Peñón']) {
    const oldPayload = { t: 'habit', n: title, c: '#10B981', d: 30 };
    const { token, payload } = share(title);
    assert.equal(token, btoa(JSON.stringify(oldPayload)));
    assert.deepEqual(payload, oldPayload);
  }
});

test('Challenge invite modal copy is in both locale sources, with a parameterized badge', () => {
  const i18n = require('../js/i18n.js');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const modal = html.slice(html.indexOf('<!-- Accept Challenge Invite Modal -->'), html.indexOf("<!-- Today's Reminders & Alerts Modal -->"));
  const keys = ['title', 'intro', 'helper', 'duration'].map(x => 'challenge.invitation_' + x);
  for (const lang of ['en', 'ar']) {
    const persisted = require(`../locales/${lang}.json`);
    for (const key of keys) {
      assert.ok(persisted[key]);
      assert.equal(i18n.locales[lang][key], persisted[key]);
    }
    assert.ok(persisted[keys[3]].includes('{days}'));
  }
  for (const key of keys.slice(0, 3)) assert.ok(modal.includes(`data-i18n="${key}">${i18n.locales.en[key]}<`));
  assert.ok(modal.includes('aria-labelledby="challenge-modal-title"'));
  assert.match(shareSource, /shareT\('challenge\.invitation_duration', '\{days\}-Day Challenge', \{ days: decoded\.d \|\| 30 \}\)/);
});

function receiveChallenge(useLayer = true, type = 'habit', locale = null, name = 'Morning walk') {
  const token = btoa(JSON.stringify({ t: type, n: name, c: '#10B981', d: 30 }));
  const invite = `https://example.test/?fixture=keep%20as%20typed&challenge=${encodeURIComponent(token)}#dashboard`;
  const baseState = { mj: 'section', section: 'dashboard', mjIdx: 1 };
  const callbacks = {};
  const calls = [];
  const toasts = [];
  const sandbox = {
    URL, URLSearchParams, atob, console, setTimeout(callback) { callback(); },
    document: {
      title: 'My Journey', querySelectorAll: () => [],
      getElementById(id) {
        if (id !== 'accept-challenge-btn' && id !== 'decline-challenge-btn') return null;
        return { addEventListener(_, callback) { callbacks[id] = callback; } };
      }
    },
    window: {
      location: new URL(invite),
      history: {
        state: baseState,
        replaceState(state, _, url) {
          calls.push(['replace', state, url]);
          sandbox.window.location = new URL(url);
        }
      },
      MJStorage: {
        addItem(key, item, options) {
          calls.push(['add', key, (item.name || item.title)]);
          if (options && options.id) calls.push(['add-id', options.id]);
        }
      },
      addEventListener(event, callback, options) {
        assert.equal(event, 'popstate');
        assert.equal(options.once, true);
        callbacks.popstate = callback;
      },
      App: {
        openModal(id) {
          if (useLayer) sandbox.window.history.state = { mj: 'layer', id };
        },
        closeModal(id) { calls.push(['close', id]); },
        navigate(section) { calls.push(['navigate', section]); },
        showToast(message, severity) { toasts.push([message, severity]); }
      }
    }
  };
  if (locale) {
    const dictionary = require(`../locales/${locale}.json`);
    sandbox.window.I18n = { t: (key, params) => (dictionary[key] || key).replace(/\{(\w+)\}/g, (_, name) => params[name]) };
  }
  vm.runInNewContext(shareSource, sandbox);
  sandbox.window.Share.init();
  assert.equal(sandbox.window.location.href, invite);
  return { sandbox, callbacks, calls, baseState, name, toasts, token };
}

test('Accepting an invite waits for modal history to settle before stripping the query and navigating', () => {
  const { sandbox, callbacks, calls, baseState, name, token } = receiveChallenge();
  callbacks['accept-challenge-btn']();
  callbacks['accept-challenge-btn']();
  assert.deepEqual(calls, [['add', 'mj_habits', name], ['add-id', `challenge-${token}`], ['close', 'modal-accept-challenge']]);
  assert.equal(sandbox.window.pendingChallenge, null);
  sandbox.window.history.state = baseState;
  callbacks.popstate();
  assert.deepEqual(calls.slice(3), [
    ['replace', baseState, 'https://example.test/?fixture=keep%20as%20typed#dashboard'],
    ['navigate', 'progress']
  ]);
});

test('Declining an invite without a history layer clears just its URL without storing or registering a listener', () => {
  const { sandbox, callbacks, calls, baseState } = receiveChallenge(false);
  callbacks['decline-challenge-btn']();
  assert.equal(sandbox.window.pendingChallenge, null);
  assert.equal(callbacks.popstate, undefined);
  assert.deepEqual(calls, [
    ['close', 'modal-accept-challenge'],
    ['replace', baseState, 'https://example.test/?fixture=keep%20as%20typed#dashboard']
  ]);
});

test('Outgoing challenge copy uses locale keys with exact links and single-pass interpolation', () => {
  const i18n = require('../js/i18n.js');
  for (const lang of ['en', 'ar']) {
    const persisted = require(`../locales/${lang}.json`);
    for (const suffix of ['title', 'text', 'copied', 'prompt', 'failed']) {
      const key = `challenge.share_${suffix}`;
      assert.ok(persisted[key]);
      assert.equal(persisted[key], i18n.locales[lang][key]);
    }
  }
  const title = 'مشي {days} ☀️';
  const { request, token } = share(title, 'habit', 'ar');
  assert.equal(request.title, `انضم إلى تحدّي «${title}» على رحلتي`);
  assert.equal(request.text, `انضم إليّ في تحدّي «${title}» لمدة 30 يومًا على رحلتي!`);
  assert.equal(token, share(title).token);
});

test('Only the incoming challenge title gets emergency wrapping with the older WebView fallback', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'components.css'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(css, /#modal-accept-challenge #incoming-challenge-title\s*\{\s*overflow-wrap:\s*break-word;\s*overflow-wrap:\s*anywhere;\s*\}/);
  assert.match(html, /<h4\s+id="incoming-challenge-title"\s+dir="auto"/);
});

test('Accepting either challenge type shows its localized toast and Decline stays silent', () => {
  const i18n = require('../js/i18n.js');
  const title = 'Walk {title}';
  for (const lang of ['en', 'ar']) {
    const persisted = require(`../locales/${lang}.json`);
    for (const [type, plural, arabic] of [['habit', 'habits', 'عاداتك'], ['goal', 'goals', 'أهدافك']]) {
      const key = `challenge.accepted_${type}`;
      assert.ok(persisted[key]);
      assert.equal(persisted[key], i18n.locales[lang][key]);
      const accepted = receiveChallenge(false, type, lang, title);
      accepted.callbacks['accept-challenge-btn']();
      accepted.callbacks['accept-challenge-btn']();
      const message = lang === 'ar' ? `تم قبول التحدي. أُضيف «${title}» إلى ${arabic}.` : `Challenge accepted! Added "${title}" to your ${plural}.`;
      assert.deepEqual(accepted.toasts, [[message, 'success']]);
      const declined = receiveChallenge(false, type, lang, title);
      declined.callbacks['decline-challenge-btn']();
      assert.deepEqual(declined.toasts, []);
    }
  }
});

test('A refused write keeps the invitation and its recovery link instead of consuming them', async () => {
  const { sandbox, callbacks, calls, toasts } = receiveChallenge(false);
  sandbox.window.MJStorage.pendingWrite = () => Promise.resolve(false);
  callbacks['accept-challenge-btn']();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls, [], 'nothing is added, closed, or navigated on a refused write');
  assert.ok(sandbox.window.pendingChallenge, 'the invitation stays live so it can be accepted again');
  assert.ok(sandbox.window.location.search.includes('challenge='), 'and its link stays in the URL');
  assert.deepEqual(toasts, [], 'no acceptance is announced');
});

test('A confirmed write accepts the challenge and settles the invitation as before', async () => {
  const { sandbox, callbacks, calls, toasts, token } = receiveChallenge(false);
  sandbox.window.MJStorage.pendingWrite = () => Promise.resolve(true);
  callbacks['accept-challenge-btn']();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls, [
    ['add', 'mj_habits', 'Morning walk'],
    ['add-id', `challenge-${token}`],
    ['close', 'modal-accept-challenge'],
    ['replace', { mj: 'section', section: 'dashboard', mjIdx: 1 }, 'https://example.test/?fixture=keep%20as%20typed#dashboard'],
    ['navigate', 'progress']
  ]);
  assert.equal(sandbox.window.pendingChallenge, null);
  assert.equal(toasts.length, 1);
});
