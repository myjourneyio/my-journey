const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

test('mobile files exist on disk and are non-empty', () => {
  const cssPath = path.join(ROOT, 'css', 'mobile.css');
  const jsPath = path.join(ROOT, 'js', 'mobile-nav.js');

  assert.ok(fs.existsSync(cssPath), 'css/mobile.css must exist');
  assert.ok(fs.existsSync(jsPath), 'js/mobile-nav.js must exist');

  const cssContent = fs.readFileSync(cssPath, 'utf8').trim();
  const jsContent = fs.readFileSync(jsPath, 'utf8').trim();

  assert.ok(cssContent.length > 500, 'css/mobile.css must not be empty');
  assert.ok(jsContent.length > 500, 'js/mobile-nav.js must not be empty');
});

test('mobile files are registered in sw.js ASSETS', () => {
  const swPath = path.join(ROOT, 'sw.js');
  const sw = fs.readFileSync(swPath, 'utf8');

  assert.ok(sw.includes("'./css/mobile.css'"), 'sw.js ASSETS must list ./css/mobile.css');
  assert.ok(sw.includes("'./js/mobile-nav.js'"), 'sw.js ASSETS must list ./js/mobile-nav.js');

  // Verify CACHE_NAME bumped
  const cacheNameMatch = sw.match(/CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(cacheNameMatch, 'sw.js must define CACHE_NAME');
  assert.equal(cacheNameMatch[1], 'my-journey-v595', 'sw.js CACHE_NAME must be bumped to my-journey-v595');
});

test('mobile assets and markup exist in index.html', () => {
  const htmlPath = path.join(ROOT, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  // Stylesheet tag
  assert.ok(
    html.includes('<link rel="stylesheet" href="css/mobile.css">'),
    'index.html must include link to css/mobile.css'
  );

  // Script tag
  assert.ok(
    html.includes('<script src="js/mobile-nav.js"></script>'),
    'index.html must include script tag for js/mobile-nav.js'
  );

  // Tab bar markup and 5 tabs
  assert.ok(html.includes('class="mobile-tab-bar"'), 'index.html must include mobile-tab-bar');
  assert.ok(html.includes('data-section="dashboard"'), 'index.html tab bar must include dashboard tab');
  assert.ok(html.includes('data-section="braindump"'), 'index.html tab bar must include notes tab');
  assert.ok(html.includes('data-section="tasks"'), 'index.html tab bar must include tasks tab');
  assert.ok(html.includes('data-section="goals"'), 'index.html tab bar must include goals tab');
  assert.ok(html.includes('id="mobile-tab-more"'), 'index.html tab bar must include more tab');

  // Floating Action Button
  assert.ok(html.includes('class="mobile-fab"'), 'index.html must include mobile-fab');
});

test('all rules in css/mobile.css are strictly inside a max-width: 768px media query', () => {
  const cssPath = path.join(ROOT, 'css', 'mobile.css');
  const rawCss = fs.readFileSync(cssPath, 'utf8');

  // Strip comments
  const noComments = rawCss.replace(/\/\*[\s\S]*?\*\//g, '').trim();

  // File must start with @media (max-width: 768px) {
  const mediaMatch = noComments.match(/^@media\s*\(\s*max-width:\s*768px\s*\)\s*\{/);
  assert.ok(mediaMatch, 'css/mobile.css must begin with @media (max-width: 768px) {');

  // Verify that the media query spans the entire stylesheet
  let depth = 0;
  let closedAt = -1;
  for (let i = 0; i < noComments.length; i++) {
    const ch = noComments[i];
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        closedAt = i;
        break;
      }
      assert.ok(depth > 0, `Brace closed unexpectedly below 0 at index ${i}`);
    }
  }

  assert.equal(depth, 0, 'Braces must balance to 0');
  // Everything after closedAt must be whitespace
  const remainder = noComments.slice(closedAt + 1).trim();
  assert.equal(remainder, '', 'No CSS rules may exist outside @media (max-width: 768px)');
});

test('tab labels and mobile action keys exist in EN and AR catalogs without emojis', () => {
  const enPath = path.join(ROOT, 'locales', 'en.json');
  const arPath = path.join(ROOT, 'locales', 'ar.json');

  const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
  const ar = JSON.parse(fs.readFileSync(arPath, 'utf8'));

  const requiredKeys = [
    'nav.dashboard',
    'nav.notes',
    'nav.tasks',
    'nav.goals',
    'nav.more',
    'mobile.add_new',
    'mobile.today_overdue',
    'mobile.upcoming',
    'mobile.done',
    'mobile.active',
    'mobile.completed'
  ];

  const emojiRegex = /\p{Extended_Pictographic}/u;

  for (const key of requiredKeys) {
    assert.ok(en[key], `EN catalog must contain key: ${key}`);
    assert.ok(ar[key], `AR catalog must contain key: ${key}`);

    assert.ok(!emojiRegex.test(en[key]), `EN key ${key} must not contain emojis: "${en[key]}"`);
    assert.ok(!emojiRegex.test(ar[key]), `AR key ${key} must not contain emojis: "${ar[key]}"`);
  }
});

test('dashboard CSS rule targets .active', () => {
  const cssPath = path.join(ROOT, 'css', 'mobile.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(
    /#section-dashboard\.active\s*\{[^}]*display:\s*flex/m.test(css),
    'css/mobile.css must target #section-dashboard.active with display: flex'
  );

  assert.ok(
    !/#section-dashboard\s*\{[^}]*display:\s*flex/m.test(css),
    'css/mobile.css must not target bare #section-dashboard with display: flex'
  );
});

test('MobileNav.init twice registers handlers once', () => {
  const registeredListeners = [];
  const mockElements = new Map();

  function createMockElement(id) {
    const el = {
      id,
      listeners: {},
      dataset: {},
      classList: {
        add: () => {},
        remove: () => {},
        contains: () => false,
        toggle: () => false
      },
      setAttribute: () => {},
      getAttribute: () => null,
      addEventListener: (type) => {
        el.listeners[type] = (el.listeners[type] || 0) + 1;
        registeredListeners.push({ target: id, type });
      },
      querySelectorAll: () => []
    };
    return el;
  }

  const tabBar = createMockElement('mobile-tab-bar');
  const fab = createMockElement('mobile-fab');
  mockElements.set('mobile-tab-bar', tabBar);
  mockElements.set('mobile-fab', fab);

  const docListeners = {};
  const mockDocument = {
    addEventListener: (type) => {
      docListeners[type] = (docListeners[type] || 0) + 1;
      registeredListeners.push({ target: 'document', type });
    },
    getElementById: (id) => mockElements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    activeElement: null
  };

  const winListeners = {};
  const mockWindow = {
    innerWidth: 390,
    addEventListener: (type) => {
      winListeners[type] = (winListeners[type] || 0) + 1;
      registeredListeners.push({ target: 'window', type });
    },
    visualViewport: {
      height: 800,
      addEventListener: (type) => {
        registeredListeners.push({ target: 'visualViewport', type });
      }
    },
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {}
    })
  };

  const originalDoc = global.document;
  const originalWin = global.window;

  try {
    global.document = mockDocument;
    global.window = mockWindow;

    delete require.cache[require.resolve('../js/mobile-nav.js')];
    const MobileNav = require('../js/mobile-nav.js');
    global.window.MobileNav = MobileNav;

    MobileNav._resetForTesting();

    MobileNav.init();
    const countAfterFirstInit = registeredListeners.length;
    assert.ok(countAfterFirstInit > 0, 'First init must register listeners');

    MobileNav.init();
    const countAfterSecondInit = registeredListeners.length;
    assert.equal(
      countAfterSecondInit,
      countAfterFirstInit,
      'Second init must not register duplicate listeners (idempotent guard)'
    );
  } finally {
    global.document = originalDoc;
    global.window = originalWin;
  }
});

test('desktop render path in dashboard.js is unchanged above 768px', () => {
  const originalDoc = global.document;
  const originalWin = global.window;

  try {
    let dashboardContainer = { innerHTML: '', addEventListener: () => {} };
    global.document = {
      getElementById: (id) => {
        if (id === 'section-dashboard') return dashboardContainer;
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => []
    };
    global.window = {
      innerWidth: 1024,
      escapeHTML: (str) => String(str || ''),
      sanitizeHTML: (str) => String(str || ''),
      MJStorage: {
        getData: (key) => {
          if (key === 'mj_tasks') {
            return [
              { id: '1', title: 'Task 1', dueDate: '2026-11-10', priority: 'high', status: 'todo' }
            ];
          }
          if (key === 'mj_goals') {
            return [
              { id: 'g1', title: 'Goal 1', status: 'active', milestones: [{ id: 'm1', completed: true }, { id: 'm2', completed: false }] }
            ];
          }
          if (key === 'mj_habits') {
            return [
              { id: 'h1', name: 'Habit 1', entries: {} }
            ];
          }
          if (key === 'mj_braindump') return [];
          if (key === 'mj_journal') return [];
          return [];
        }
      },
      Auth: {
        shouldShowGettingStarted: () => false,
        shouldShowBackupCard: () => false
      },
      I18n: {
        t: (k) => k,
        formatDate: () => 'Saturday, November 7, 2026'
      },
      lucide: { createIcons: () => {} }
    };

    delete require.cache[require.resolve('../js/dashboard.js')];
    delete require.cache[require.resolve('../js/mobile-nav.js')];
    const MobileNav = require('../js/mobile-nav.js');
    global.window.MobileNav = MobileNav;
    const Dashboard = require('../js/dashboard.js');

    // Desktop: 1024px
    global.window.innerWidth = 1024;
    Dashboard.render();
    const desktopHtml = dashboardContainer.innerHTML;

    assert.ok(
      !desktopHtml.includes('dashboard-swipe-row'),
      'Desktop rendering above 768px must not contain dashboard-swipe-row'
    );
    assert.ok(
      !desktopHtml.includes('tasks-swipe-row'),
      'Desktop rendering above 768px must not contain tasks-swipe-row'
    );
    assert.ok(
      !desktopHtml.includes('goals-swipe-row'),
      'Desktop rendering above 768px must not contain goals-swipe-row'
    );
    assert.ok(
      !desktopHtml.includes('dashboard-habits-block'),
      'Desktop rendering above 768px must not contain dashboard-habits-block'
    );
    assert.ok(
      !desktopHtml.includes('dashboard-recent-thoughts-heading'),
      'Desktop rendering above 768px must not contain mobile recent thoughts heading'
    );
    assert.ok(
      desktopHtml.includes('border-bottom: 1px solid var(--border)'),
      'Desktop rendering above 768px must preserve original upcoming tasks card styling'
    );

    // Mobile: 390px
    global.window.innerWidth = 390;
    Dashboard.render();
    const mobileHtml = dashboardContainer.innerHTML;

    assert.ok(
      mobileHtml.includes('dashboard-swipe-row tasks-swipe-row'),
      'Mobile rendering at 390px must contain tasks-swipe-row'
    );
    assert.ok(
      mobileHtml.includes('dashboard-swipe-row goals-swipe-row'),
      'Mobile rendering at 390px must contain goals-swipe-row'
    );
    assert.ok(
      mobileHtml.includes('dashboard-habits-block'),
      'Mobile rendering at 390px must contain dashboard-habits-block when habits exist'
    );
    assert.ok(
      mobileHtml.includes('dashboard-recent-thoughts-heading'),
      'Mobile rendering at 390px must contain dashboard-recent-thoughts-heading'
    );
  } finally {
    global.document = originalDoc;
    global.window = originalWin;
  }
});

test('tab bar aria-labels in index.html are localized through i18n data attributes', () => {
  const htmlPath = path.join(ROOT, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  assert.ok(
    html.includes('id="mobile-tab-bar" aria-label="Mobile navigation" data-i18n-aria-label="mobile.navigation"'),
    'index.html mobile-tab-bar must have data-i18n-aria-label="mobile.navigation"'
  );
  assert.ok(
    html.includes('data-section="dashboard" aria-label="Dashboard" data-i18n-aria-label="nav.dashboard"'),
    'dashboard tab item must have data-i18n-aria-label="nav.dashboard"'
  );
  assert.ok(
    html.includes('data-section="braindump" aria-label="Notes" data-i18n-aria-label="nav.notes"'),
    'notes tab item must have data-i18n-aria-label="nav.notes"'
  );
  assert.ok(
    html.includes('data-section="tasks" aria-label="Tasks" data-i18n-aria-label="nav.tasks"'),
    'tasks tab item must have data-i18n-aria-label="nav.tasks"'
  );
  assert.ok(
    html.includes('data-section="goals" aria-label="Goals" data-i18n-aria-label="nav.goals"'),
    'goals tab item must have data-i18n-aria-label="nav.goals"'
  );
  assert.ok(
    html.includes('id="mobile-tab-more" aria-label="More" data-action="more" data-i18n-aria-label="nav.more"'),
    'more tab item must have data-i18n-aria-label="nav.more"'
  );
});

test('task checkbox tap targets are at least 44px on mobile in css/mobile.css', () => {
  const cssPath = path.join(ROOT, 'css', 'mobile.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(
    /\.task-checkbox\s*\{[^}]*min-width:\s*44px/m.test(css),
    'css/mobile.css must enforce min-width: 44px on .task-checkbox'
  );
  assert.ok(
    /\.task-checkbox\s*\{[^}]*min-height:\s*44px/m.test(css),
    'css/mobile.css must enforce min-height: 44px on .task-checkbox'
  );
});

test('filter bar in css/mobile.css uses horizontal scrolling and does not stack vertically', () => {
  const cssPath = path.join(ROOT, 'css', 'mobile.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(
    /\.filter-bar\s*\{[^}]*flex-direction:\s*row\s*!important/m.test(css),
    'css/mobile.css must enforce flex-direction: row !important on .filter-bar'
  );
  assert.ok(
    /\.filter-bar\s*\{[^}]*overflow-x:\s*auto\s*!important/m.test(css),
    'css/mobile.css must enforce overflow-x: auto !important on .filter-bar'
  );
});

test('task checkbox has appearance none with custom visual pseudo elements', () => {
  const cssPath = path.join(ROOT, 'css', 'mobile.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(
    /\.task-checkbox\s*\{[^}]*appearance:\s*none\s*!important/m.test(css),
    'css/mobile.css must set appearance: none !important on .task-checkbox'
  );
  assert.ok(
    /\.task-checkbox::before\s*\{[^}]*width:\s*20px\s*!important/m.test(css),
    'css/mobile.css must style .task-checkbox::before'
  );
});

test('P1-09: ask-notes-fab is hidden on mobile and #mobile-ask-notes-btn sits in #mobile-header between bell and search', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  assert.ok(
    /\.ask-notes-fab\s*\{[^}]*display:\s*none\s*!important/m.test(css),
    'css/mobile.css must hide .ask-notes-fab on mobile'
  );
  assert.equal(
    /\.ask-notes-fab\s*\{[^}]*bottom:\s*calc\([^}]*80px\)/m.test(css),
    false,
    'css/mobile.css must remove obsolete .ask-notes-fab stacking rule'
  );

  const headerMatch = html.match(/<header[^>]*id="mobile-header"[\s\S]*?<\/header>/);
  assert.ok(headerMatch, 'index.html must include #mobile-header');
  const headerHtml = headerMatch[0];
  const bellIdx = headerHtml.indexOf('id="mobile-reminders-btn"');
  const askIdx = headerHtml.indexOf('id="mobile-ask-notes-btn"');
  const searchIdx = headerHtml.indexOf('id="mobile-search-btn"');
  assert.ok(bellIdx !== -1 && askIdx !== -1 && searchIdx !== -1, '#mobile-header must contain bell, ask-notes, and search buttons');
  assert.ok(bellIdx < askIdx && askIdx < searchIdx, '#mobile-ask-notes-btn must sit between #mobile-reminders-btn and #mobile-search-btn');
  assert.ok(headerHtml.includes('data-lucide="message-circle"'), '#mobile-ask-notes-btn must use message-circle icon');

  assert.ok(
    /#mobile-ask-notes-btn[\s\S]*?#mobile-reminders-btn[\s\S]*?#mobile-search-btn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/m.test(css),
    'css/mobile.css must size #mobile-ask-notes-btn, #mobile-reminders-btn, and #mobile-search-btn to at least 44px'
  );
});

test('section-braindump grid packs Keep-style masonry columns on phone and desktop', () => {
  const mobileCss = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');
  const sectionsCss = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');

  assert.ok(
    /#section-braindump\s+\.braindump-grid\.braindump-masonry\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*row/m.test(sectionsCss),
    '#section-braindump masonry lays columns out in a row so the first column is inline-start'
  );
  assert.ok(
    /#section-braindump\s+\.braindump-masonry-col\s*\{[^}]*flex-direction:\s*column/m.test(sectionsCss),
    'each masonry column stacks its own cards'
  );
  assert.ok(
    /#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s*\{[^}]*display:\s*flex\s*!important;[^}]*flex-direction:\s*row\s*!important/m.test(mobileCss),
    '#section-braindump .braindump-grid:not(.braindump-list-view) must use a row of columns on mobile'
  );
  assert.ok(
    /#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s+\.braindump-masonry-col\s*>\s*\.braindump-card\s*\{[^}]*width:\s*100%\s*!important/m.test(mobileCss),
    'cards inside a masonry column fill that column'
  );
  assert.ok(
    /#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s*>\s*\.empty-state\s*\{[^}]*width:\s*100%\s*!important/m.test(mobileCss),
    'empty state must span the full notes width'
  );
  assert.ok(
    /#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s+\.braindump-card-actions\s*\{[^}]*position:\s*absolute\s*!important;[^}]*right:\s*0;[^}]*left:\s*auto/m.test(mobileCss),
    'the compact More button is taken out of flow at the inline-end corner'
  );
  assert.equal(mobileCss.includes('columns: 2'), false, 'mobile notes must not use CSS columns');
  assert.equal(mobileCss.includes('26px'), false, 'compact note actions must not use 26px hit areas');
  assert.ok(
    /#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s+\.braindump-card-actions\s+\.card-more-btn\s*\{[^}]*width:\s*44px\s*!important;[^}]*height:\s*44px\s*!important/m.test(mobileCss),
    'compact mobile notes must expose a 44px More button'
  );
  assert.ok(
    /#section-braindump\s+\.braindump-list-view\s+\.list-item-actions\s+\.btn-icon\s*\{[^}]*min-width:\s*44px\s*!important;[^}]*min-height:\s*44px\s*!important/m.test(mobileCss),
    'list view actions stay single-column targets at 44px'
  );
  const gridRule = mobileCss.match(/#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s*\{[^}]*\}/);
  assert.ok(gridRule, 'mobile note grid rule must exist');
  assert.equal(/direction:\s*ltr/.test(gridRule[0]), false, 'note grid must follow writing direction in LTR and RTL');
});

test('settings dialog keeps consistent size across tabs and mobile theme choices sit side by side', () => {
  const cssPath = path.join(ROOT, 'css', 'components.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(
    /\.modal-settings-dialog\s*\{[^}]*height:\s*85vh;/m.test(css),
    '.modal-settings-dialog must set explicit height so shorter tabs like Sync do not resize the dialog'
  );
  assert.ok(
    /\.settings-layout\s*\{[^}]*min-height:\s*0;/m.test(css),
    '.settings-layout must allow flex shrinking inside fixed modal height'
  );
  assert.ok(
    /\.settings-content\s*\{[^}]*min-height:\s*0;/m.test(css),
    '.settings-content must allow flex shrinking inside fixed modal height'
  );
  assert.ok(
    /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.modal-settings-dialog\s*\{[^}]*height:\s*min\(88dvh,\s*calc\(var\(--vvh,\s*100dvh\)\s*-\s*1\.5rem\)\)/m.test(css),
    'mobile settings dialog must keep an explicit visual-viewport height'
  );
  assert.ok(
    /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*\.theme-choice-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/m.test(css),
    '@media (max-width: 640px) .theme-choice-grid must place Light, Dark, and System side by side'
  );
  assert.ok(
    /@media\s*\(max-width:\s*640px\)\s*\{\s*#onboard-theme-group\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/m.test(css),
    '#onboard-theme-group three-up layout is limited to the narrow breakpoint'
  );
});

test('Batch C P1-01: sticky chrome uses overflow-x clip, static section-header, and sticky filter-bar under mobile-header', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');

  assert.ok(
    /html,\s*body\s*\{[^}]*overflow-x:\s*clip\s*!important;[^}]*max-width:\s*100%\s*!important;/m.test(css),
    'html, body on mobile must use overflow-x: clip !important and max-width: 100% !important'
  );
  assert.equal(
    /html,\s*body\s*\{[^}]*overflow-x:\s*hidden/m.test(css),
    false,
    'html, body must not use overflow-x: hidden on mobile'
  );
  assert.ok(
    /@supports\s+not\s*\(\s*overflow-x:\s*clip\s*\)\s*\{\s*\.app-container\s*\{[^}]*overflow-x:\s*hidden\s*!important;/m.test(css),
    'css/mobile.css must fall back to overflow-x: hidden on .app-container only'
  );
  assert.ok(
    /\.section\.active\s*>\s*\.section-header\s*\{[^}]*position:\s*static;/m.test(css),
    '.section.active > .section-header must be position: static on mobile'
  );
  assert.ok(
    /\.filter-bar\s*\{[^}]*position:\s*sticky;[^}]*top:\s*calc\(56px\s*\+\s*env\(safe-area-inset-top,\s*0px\)\);[^}]*z-index:\s*24;/m.test(css),
    '.filter-bar must stick at top: calc(56px + env(safe-area-inset-top, 0px)) with z-index: 24'
  );
});

test('Batch C P1-05: create menu scrim, opacity/scale motion, 48px items, and 45deg FAB icon rotation', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const mobileCss = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');
  const componentsCss = fs.readFileSync(path.join(ROOT, 'css', 'components.css'), 'utf8');

  const scrimIdx = html.indexOf('<div class="mobile-create-scrim" id="mobile-create-scrim" aria-hidden="true"></div>');
  const menuMatch = html.match(/<div class="mobile-create-menu" id="mobile-create-menu"[^>]*>/);
  assert.ok(scrimIdx !== -1, 'index.html must include #mobile-create-scrim');
  assert.ok(menuMatch, 'index.html must include #mobile-create-menu');
  assert.ok(scrimIdx < html.indexOf(menuMatch[0]), '#mobile-create-scrim must precede #mobile-create-menu');
  assert.ok(menuMatch[0].includes('aria-hidden="true"'), '#mobile-create-menu must start with aria-hidden="true"');
  assert.equal(/style\s*=\s*["'][^"']*display\s*:\s*none/i.test(menuMatch[0]), false, '#mobile-create-menu must not set inline display: none');

  assert.ok(/\.mobile-create-scrim\s*\{[^}]*display:\s*none;/m.test(componentsCss), 'desktop css must hide .mobile-create-scrim');
  assert.ok(/\.mobile-create-menu\s*\{[^}]*display:\s*none;/m.test(componentsCss), 'desktop css must hide .mobile-create-menu');

  assert.ok(
    /\.mobile-create-scrim\s*\{[^}]*background:\s*rgba\(0,\s*0,\s*0,\s*0\.32\);[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/m.test(mobileCss),
    '.mobile-create-scrim must use rgba(0, 0, 0, 0.32) and start hidden via opacity: 0'
  );
  assert.ok(
    /body\.create-menu-open\s+\.mobile-create-scrim\s*\{[^}]*opacity:\s*1;[^}]*pointer-events:\s*auto;/m.test(mobileCss),
    'body.create-menu-open .mobile-create-scrim must show scrim'
  );
  assert.ok(
    /\.mobile-create-menu\s*\{[^}]*opacity:\s*0;[^}]*visibility:\s*hidden;[^}]*transform:\s*scale\(0\.92\)\s*translateY\(8px\);[^}]*transform-origin:\s*bottom right;/m.test(mobileCss),
    '.mobile-create-menu must define opacity/scale transition and bottom right transform-origin'
  );
  assert.ok(
    /\[dir="rtl"\]\s+\.mobile-create-menu\s*\{[^}]*transform-origin:\s*bottom left;/m.test(mobileCss),
    '[dir="rtl"] .mobile-create-menu must flip transform-origin to bottom left'
  );
  assert.ok(
    /\.mobile-create-menu\.active\s*\{[^}]*opacity:\s*1;[^}]*pointer-events:\s*auto;[^}]*visibility:\s*visible;[^}]*transform:\s*scale\(1\)\s*translateY\(0\);[^}]*200ms/m.test(mobileCss),
    '.mobile-create-menu.active must animate in over 200ms to scale(1) translateY(0)'
  );
  assert.ok(
    /\.create-menu-item\s*\{[^}]*min-height:\s*48px;/m.test(mobileCss),
    '.create-menu-item must be at least 48px tall'
  );
  assert.ok(
    /body\.create-menu-open\s+\.mobile-fab\s*\{[^}]*z-index:\s*98;/m.test(mobileCss),
    'body.create-menu-open .mobile-fab must sit above scrim and menu'
  );
  assert.ok(
    /body\.create-menu-open\s+\.mobile-fab\s+i,\s*body\.create-menu-open\s+\.mobile-fab\s+svg\s*\{[^}]*transform:\s*rotate\(45deg\);/m.test(mobileCss),
    'open create menu must rotate the FAB icon 45deg'
  );
});

test('Batch C P1-08, P1-10, P1-17, P2-08, and Leftover #4 mobile CSS & markup', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const mobileCss = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');
  const braindumpJs = fs.readFileSync(path.join(ROOT, 'js', 'braindump.js'), 'utf8');

  // P1-08: Toasts live region, vertical translateY in LTR/RTL, 48px min-height, and FAB offset
  assert.ok(
    /<div[^>]*id="toast-container"[^>]*role="status"[^>]*aria-live="polite"/m.test(html),
    '#toast-container must declare role="status" aria-live="polite"'
  );
  assert.ok(
    /\.toast-container,\s*\.toast-container\.toast-inline-start\s*\{[^}]*bottom:\s*calc\(56px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*12px\)\s*!important;[^}]*inset-inline-start:\s*12px\s*!important;[^}]*inset-inline-end:\s*12px\s*!important;/m.test(mobileCss),
    '.toast-container must sit above the tab bar with 12px inline gutters'
  );
  assert.ok(
    /\.toast\s*\{[^}]*min-height:\s*48px;[^}]*transform:\s*translateY\(16px\);/m.test(mobileCss),
    '.toast on mobile must have min-height: 48px and animate via translateY(16px)'
  );
  assert.ok(
    /\[dir="rtl"\]\s+\.toast,\s*\.toast\.toast-rtl\s*\{[^}]*transform:\s*translateY\(16px\);/m.test(mobileCss),
    'RTL mobile .toast must use translateY instead of horizontal translateX'
  );
  assert.ok(
    /body\.toast-visible\s+\.mobile-fab\s*\{[^}]*bottom:\s*calc\(56px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*16px\s*\+\s*var\(--toast-stack-h,\s*0px\)\);/m.test(mobileCss),
    'body.toast-visible .mobile-fab must shift upward by --toast-stack-h'
  );

  // P1-10: Sidebar safe areas, create menu bottom offset, and main-content bottom clearance
  assert.ok(
    /#sidebar\s*\{[^}]*padding-top:\s*env\(safe-area-inset-top,\s*0px\);[^}]*padding-bottom:\s*calc\(8px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\);/m.test(mobileCss),
    '#sidebar must include top and bottom safe-area padding on mobile'
  );
  assert.ok(
    /\.mobile-create-menu\s*\{[^}]*bottom:\s*calc\(56px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*16px\s*\+\s*56px\s*\+\s*8px\);/m.test(mobileCss),
    '.mobile-create-menu bottom must clear tab bar, safe area, and FAB'
  );
  assert.ok(
    /\.main-content\s*\{[^}]*padding:\s*0\.75rem\s+1rem\s+calc\(56px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*56px\s*\+\s*24px\)\s+1rem\s*!important;/m.test(mobileCss),
    '.main-content bottom padding must clear tab bar and FAB'
  );

  // P1-17: Section header Add buttons, dashboard Add buttons, and body.form-open FAB hiding
  const hiddenRuleMatch = mobileCss.match(
    /#new-entry-btn[\s\S]*?button\[data-navigate="progress"\]:not\(\.dashboard-habit-preview\)\s*\{[^}]*display:\s*none\s*!important;[^}]*\}/m
  );
  assert.ok(hiddenRuleMatch, 'css/mobile.css must hide section and dashboard add buttons on mobile');
  for (const selector of [
    '#new-entry-btn',
    '#add-habit-btn',
    '#add-event-btn',
    '#add-checklist-btn',
    '#toggle-form-btn',
    '#add-task-btn',
    '#add-goal-btn',
    '.braindump-quick-add-card',
    'button[data-navigate="tasks"]',
    'button[data-navigate="goals"]',
    'button[data-navigate="progress"]:not(.dashboard-habit-preview)'
  ]) {
    assert.ok(hiddenRuleMatch[0].includes(selector), `mobile hidden add-button rule must include ${selector}`);
  }
  assert.ok(
    /\.mobile-fab\.hidden,\s*body\.form-open\s+\.mobile-fab\s*\{[^}]*opacity:\s*0\s*!important;[^}]*pointer-events:\s*none\s*!important;/m.test(mobileCss),
    'body.form-open .mobile-fab must hide the FAB'
  );

  // P2-08: FAB fill uses --accent-solid fallback --accent-primary
  assert.ok(
    /\.mobile-fab\s*\{[^}]*background:\s*var\(--accent-solid,\s*var\(--accent-primary\)\);/m.test(mobileCss),
    '.mobile-fab must use var(--accent-solid, var(--accent-primary))'
  );

  // Preserve the 48px physical-right clearance around the Grid action. On
  // active notes it is now limited to the header above the content and meta.
  assert.ok(
    /#section-braindump\s+\.braindump-grid:not\(\.braindump-list-view\)\s+\.braindump-card:not\(\.braindump-bin-card\)\s*>\s*\.braindump-card-top\s*\{[^}]*min-height:\s*calc\(44px\s*-\s*0\.75rem\);[^}]*padding-right:\s*48px;/m.test(mobileCss),
    'active compact note cards clear the physical-right action in the header'
  );
  assert.ok(
    /\.braindump-bin-card\s+\.braindump-card-meta,[^{}]*\{[^}]*padding-right:\s*48px;/m.test(mobileCss),
    'Bin cards retain their existing metadata gutter'
  );
  assert.equal(mobileCss.includes('padding-inline-end: 40px'), false, 'stale padding-inline-end: 40px must be replaced with 48px');
  assert.ok(braindumpJs.includes('class="braindump-card-meta"'), 'js/braindump.js must render .braindump-card-meta on cards');
});

function createTestElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    parentElement: null,
    children: [],
    dataset: {},
    style: {},
    _attrs: {},
    _text: '',
    _html: '',
    _listeners: [],
    _classSet: new Set()
  };
  el.classList = {
    add(...names) { names.forEach((name) => name && el._classSet.add(name)); el._attrs.class = [...el._classSet].join(' '); },
    remove(...names) { names.forEach((name) => el._classSet.delete(name)); el._attrs.class = [...el._classSet].join(' '); },
    contains(name) { return el._classSet.has(name); },
    toggle(name, force) {
      const has = el._classSet.has(name);
      const next = force === undefined ? !has : !!force;
      if (next) el._classSet.add(name); else el._classSet.delete(name);
      el._attrs.class = [...el._classSet].join(' ');
      return next;
    }
  };
  el.setAttribute = (name, value) => {
    const key = String(name).toLowerCase();
    el._attrs[key] = String(value);
    if (key === 'id') el.id = String(value);
    if (key === 'class') {
      el._classSet.clear();
      String(value).split(/\s+/).filter(Boolean).forEach((cls) => el._classSet.add(cls));
    }
    if (key.startsWith('data-')) {
      const dataKey = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[dataKey] = String(value);
    }
  };
  el.getAttribute = (name) => {
    const key = String(name).toLowerCase();
    return Object.prototype.hasOwnProperty.call(el._attrs, key) ? el._attrs[key] : null;
  };
  el.hasAttribute = (name) => Object.prototype.hasOwnProperty.call(el._attrs, String(name).toLowerCase());
  el.removeAttribute = (name) => {
    const key = String(name).toLowerCase();
    delete el._attrs[key];
    if (key === 'class') el._classSet.clear();
    if (key === 'id') el.id = '';
    if (key.startsWith('data-')) {
      const dataKey = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete el.dataset[dataKey];
    }
  };
  Object.defineProperty(el, 'hidden', {
    get() { return el.hasAttribute('hidden'); },
    set(value) { if (value) el.setAttribute('hidden', ''); else el.removeAttribute('hidden'); }
  });
  el.appendChild = (child) => {
    child.parentElement = el;
    el.children.push(child);
    return child;
  };
  el.addEventListener = (type, fn, capture) => {
    el._listeners.push({ type, fn, capture: capture === true });
  };
  el.removeEventListener = (type, fn, capture) => {
    const cap = capture === true;
    el._listeners = el._listeners.filter((rec) => !(rec.type === type && rec.fn === fn && rec.capture === cap));
  };
  el.focus = () => { if (el.ownerDocument) el.ownerDocument.activeElement = el; };
  el.closest = (selector) => {
    let current = el;
    while (current && current.classList) {
      if (matchesCompound(current, selector)) return current;
      current = current.parentElement;
    }
    return null;
  };
  el.contains = (node) => {
    let current = node;
    while (current) {
      if (current === el) return true;
      current = current.parentElement;
    }
    return false;
  };
  el.getBoundingClientRect = () => {
    if (el.classList.contains('card-more-btn')) {
      return { top: 80, bottom: 124, left: 20, right: 64, width: 44, height: 44 };
    }
    if (el.classList.contains('card-actions-menu')) {
      return { top: 0, bottom: 200, left: 0, right: 220, width: 220, height: 200 };
    }
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  };
  return el;
}

function matchesCompound(el, selector) {
  const re = /:not\(([^)]+)\)|\[([^\]]+)\]|\.([A-Za-z0-9_-]+)|#([A-Za-z0-9_-]+)|([A-Za-z0-9]+)/g;
  let saw = false;
  let match;
  while ((match = re.exec(selector))) {
    saw = true;
    if (match[1]) {
      if (matchesCompound(el, match[1])) return false;
    } else if (match[2]) {
      const eq = match[2].indexOf('=');
      if (eq === -1) {
        if (!el.hasAttribute(match[2])) return false;
      } else {
        const name = match[2].slice(0, eq).trim();
        const value = match[2].slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (el.getAttribute(name) !== value) return false;
      }
    } else if (match[3]) {
      if (!el.classList.contains(match[3])) return false;
    } else if (match[4]) {
      if (el.id !== match[4]) return false;
    } else if (match[5] && el.tagName !== match[5].toUpperCase()) {
      return false;
    }
  }
  return saw;
}

function queryAll(root, selector) {
  const out = [];
  const parts = selector.trim().split(/\s+/);
  function walk(el, startAt) {
    for (const child of el.children) {
      let idx = startAt;
      if (matchesCompound(child, parts[idx])) idx += 1;
      if (idx === parts.length) out.push(child);
      if (idx < parts.length) walk(child, matchesCompound(child, parts[startAt]) ? startAt + 1 : startAt);
    }
  }
  walk(root, 0);
  return out;
}

function parseHTML(parent, html) {
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const re = /<!--[\s\S]*?-->|<\/([A-Za-z0-9]+)\s*>|<([A-Za-z0-9]+)([^>]*?)(\/?)>/g;
  const attrRe = /([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;
  const stack = [parent];
  let last = 0;
  let match;
  while ((match = re.exec(html))) {
    const top = stack[stack.length - 1];
    const text = html.slice(last, match.index);
    if (text) top._text += text;
    last = re.lastIndex;
    if (match[0].startsWith('<!--')) continue;
    if (match[1]) {
      const name = match[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = createTestElement(match[2]);
    el.ownerDocument = parent.ownerDocument;
    const rawAttrs = match[3] || '';
    attrRe.lastIndex = 0;
    let attr;
    while ((attr = attrRe.exec(rawAttrs))) {
      el.setAttribute(attr[1], attr[2] ?? attr[3] ?? attr[4] ?? '');
    }
    top.appendChild(el);
    const selfClosing = match[4] === '/' || VOID.has(match[2].toLowerCase());
    if (!selfClosing) stack.push(el);
  }
  if (stack.length !== 1) {
    throw new Error('Unbalanced markup while rendering notes (' + stack.map((node) => node.tagName).join('>') + ')');
  }
}

function dispatchOn(target, type, extra) {
  const event = {
    type,
    target,
    key: extra && extra.key,
    defaultPrevented: false,
    stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; }
  };
  const path = [];
  let node = target;
  while (node) {
    path.push(node);
    node = node.parentElement;
  }
  const doc = target.ownerDocument || target;
  if (path[path.length - 1] !== doc) path.push(doc);
  const fire = (nodeToFire, capture) => {
    const list = (nodeToFire._listeners || []).slice();
    for (const rec of list) {
      if (rec.type === type && rec.capture === capture) rec.fn.call(nodeToFire, event);
      if (event.stopped) return;
    }
  };
  for (let i = path.length - 1; i >= 0 && !event.stopped; i--) fire(path[i], true);
  for (let i = 0; i < path.length && !event.stopped; i++) fire(path[i], false);
  return event;
}

test('compact note card More menu reuses actions and follows row order in both directions', async () => {
  const doc = {
    _listeners: [],
    activeElement: null,
    addEventListener(type, fn, capture) { this._listeners.push({ type, fn, capture: capture === true }); },
    removeEventListener(type, fn, capture) {
      const cap = capture === true;
      this._listeners = this._listeners.filter((rec) => !(rec.type === type && rec.fn === fn && rec.capture === cap));
    }
  };
  const root = createTestElement('html');
  const body = createTestElement('body');
  const section = createTestElement('section');
  root.ownerDocument = doc;
  body.ownerDocument = doc;
  section.ownerDocument = doc;
  section.id = 'section-braindump';
  section.setAttribute('id', 'section-braindump');
  root.appendChild(body);
  body.appendChild(section);
  Object.defineProperty(section, 'innerHTML', {
    get() { return section._html; },
    set(value) {
      section._html = String(value);
      section.children.forEach((child) => { child.parentElement = null; });
      section.children = [];
      parseHTML(section, section._html);
    }
  });
  doc.documentElement = root;
  doc.body = body;
  doc.activeElement = body;
  const walkAll = (el, out = []) => {
    out.push(el);
    el.children.forEach((child) => walkAll(child, out));
    return out;
  };
  doc.getElementById = (id) => walkAll(root).find((el) => el.id === id) || null;
  doc.querySelector = (selector) => queryAll(root, selector)[0] || null;
  doc.querySelectorAll = (selector) => queryAll(root, selector);
  section.querySelector = (selector) => queryAll(section, selector)[0] || null;
  section.querySelectorAll = (selector) => queryAll(section, selector);
  const wireQuery = (el) => {
    el.querySelector = (selector) => queryAll(el, selector)[0] || null;
    el.querySelectorAll = (selector) => queryAll(el, selector);
  };
  const origAppend = section.appendChild;
  section.appendChild = (child) => {
    wireQuery(child);
    return origAppend(child);
  };
  // Newly parsed elements also need querySelector. Patch create path via parseHTML append.
  const origCreateAppend = createTestElement('div').appendChild;
  // Rebind appendChild on the prototype-like factory by wrapping parseHTML's append through element method.
  const patchAppend = (el) => {
    if (el._patched) return el;
    const append = el.appendChild;
    el.appendChild = (child) => {
      patchAppend(child);
      child.querySelector = (selector) => queryAll(child, selector)[0] || null;
      child.querySelectorAll = (selector) => queryAll(child, selector);
      return append(child);
    };
    el.querySelector = (selector) => queryAll(el, selector)[0] || null;
    el.querySelectorAll = (selector) => queryAll(el, selector);
    el._patched = true;
    return el;
  };
  patchAppend(root);
  patchAppend(body);
  patchAppend(section);
  void origCreateAppend;
  void wireQuery;

  const storage = {};
  const localStorage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null; },
    setItem(key, value) { storage[key] = String(value); },
    removeItem(key) { delete storage[key]; }
  };
  const sandbox = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    document: doc,
    localStorage,
    navigator: { language: 'en-US', languages: ['en-US'] },
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Promise,
    Error
  });
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.innerWidth = 400;
  sandbox.innerHeight = 700;
  sandbox.escapeHTML = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  sandbox.sanitizeHTML = (value) => String(value ?? '');
  sandbox.lucide = { createIcons() {} };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'i18n.js'), 'utf8'), sandbox, { filename: 'js/i18n.js' });
  const notes = [
    { id: 'a', title: 'Alpha', text: 'one', color: '#FFF9C4', pinned: false, archived: false, createdAt: '2026-02-02T00:00:00.000Z', folder: '' },
    { id: 'b', title: 'Beta', text: 'two', color: '#B3E5FC', pinned: false, archived: false, createdAt: '2026-01-01T00:00:00.000Z', folder: '' }
  ];
  sandbox.MJStorage = {
    getData() { return notes.filter((note) => !note._deleted); },
    getItem(_col, id) { return notes.find((note) => note.id === id && !note._deleted) || null; },
    updateItem(_col, id, patch) {
      const note = notes.find((item) => item.id === id);
      Object.assign(note, patch);
      return note;
    },
    deleteItem(_col, id) {
      const note = notes.find((item) => item.id === id);
      if (note) note._deleted = true;
    }
  };
  let viewMode = 'grid';
  sandbox.Settings = {
    getNoteSetting(key) {
      if (key === 'defaultView') return viewMode;
      if (key === 'showTimestamps') return false;
      if (key === 'showPreview') return true;
      if (key === 'confirmDelete') return true;
      return undefined;
    }
  };
  const layers = [];
  sandbox.App = {
    openLayer(id, close) {
      const existing = layers.find((layer) => layer.id === id);
      if (existing) { existing.close = close; return; }
      layers.push({ id, close });
    },
    closeLayer(id) {
      const idx = layers.findIndex((layer) => layer.id === id);
      if (idx < 0) return false;
      const [layer] = layers.splice(idx, 1);
      if (typeof layer.close === 'function') layer.close();
      return true;
    },
    hasLayer(id) { return layers.some((layer) => layer.id === id); },
    replaceLayer(oldId, newId, close) {
      const idx = layers.findIndex((layer) => layer.id === oldId);
      if (idx >= 0) {
        const [old] = layers.splice(idx, 1);
        if (typeof old.close === 'function') old.close();
      }
      this.openLayer(newId, close);
    },
    openModal(id) { this.openLayer(id, () => {}); },
    showToast() {}
  };
  const shareCalls = [];
  sandbox.Share = {
    openCardModal(opts) {
      shareCalls.push(opts.title || '');
      sandbox.App.openModal('modal-share-card');
    }
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'braindump.js'), 'utf8'), sandbox, { filename: 'js/braindump.js' });
  const { BrainDump, I18n } = sandbox;

  BrainDump.init();
  BrainDump.render();

  const cardIds = () => section.querySelectorAll('.braindump-card').map((card) => card.dataset.id);
  assert.deepEqual(cardIds(), ['a', 'b'], 'notes stay in DOM row order');
  root.setAttribute('dir', 'rtl');
  BrainDump.render();
  assert.deepEqual(cardIds(), ['a', 'b'], 'RTL keeps the same DOM row order');
  root.setAttribute('dir', 'ltr');
  BrainDump.render();

  const more = section.querySelector('.card-more-btn');
  const menu = section.querySelector('.card-actions-menu');
  assert.ok(more, 'grid cards render a More button');
  assert.equal(more.getAttribute('aria-haspopup'), 'menu');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.hidden, true);
  assert.equal(menu.querySelectorAll('[role="menuitem"]').length, 4);
  assert.equal(section.querySelectorAll('.card-action-icon').length, 8, 'desktop icon buttons stay in the card');

  dispatchOn(more, 'click');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.equal(menu.hidden, false);
  assert.equal(layers[0] && layers[0].id, 'note-card-menu');
  assert.equal(menu.style.position, 'fixed');
  assert.equal(menu.style.left, '8px', 'LTR menu is kept inside the viewport');

  await new Promise((resolve) => setTimeout(resolve, 0));
  const items = menu.querySelectorAll('[role="menuitem"]');
  assert.equal(doc.activeElement, items[0], 'opening the menu focuses the first action');
  dispatchOn(items[0], 'keydown', { key: 'ArrowDown' });
  assert.equal(doc.activeElement, items[1]);
  dispatchOn(items[1], 'keydown', { key: 'Escape' });
  assert.equal(menu.hidden, true);
  assert.equal(layers.length, 0);
  assert.equal(doc.activeElement, more, 'Escape restores focus to More');

  dispatchOn(more, 'click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const outside = createTestElement('button');
  outside.ownerDocument = doc;
  body.appendChild(outside);
  dispatchOn(outside, 'click');
  assert.equal(menu.hidden, true, 'outside tap closes the menu');
  assert.equal(layers.length, 0);

  root.setAttribute('dir', 'rtl');
  dispatchOn(more, 'click');
  assert.equal(menu.style.left, '8px', 'RTL menu aligns to the trigger right edge, clamped inside the viewport');
  assert.equal(menu.getAttribute('dir'), 'rtl', 'portaled menu carries the document direction');
  dispatchOn(items[0], 'keydown', { key: 'Escape' });

  root.setAttribute('dir', 'ltr');
  dispatchOn(more, 'click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pinItem = menu.querySelector('.pin-btn');
  dispatchOn(pinItem, 'click');
  assert.equal(notes[0].pinned, true);
  assert.equal(layers.length, 0);
  assert.match(section._html, /Unpin/);
  const directGridPins = section.querySelectorAll('.card-action-icon.pin-btn');
  assert.deepEqual(directGridPins.map((button) => [button.getAttribute('aria-label'), button.getAttribute('aria-pressed')]), [['Unpin', null], ['Pin', null]], 'direct Pin actions name what they do without exposing a second toggle state');
  assert.deepEqual(section.querySelectorAll('.card-action-icon.archive-btn').map((button) => [button.getAttribute('aria-label'), button.getAttribute('aria-pressed')]), [['Archive', null], ['Archive', null]], 'direct Archive actions name what they do without exposing a second toggle state');

  dispatchOn(section.querySelector('.card-more-btn'), 'click');
  const shareItem = section.querySelector('.card-actions-menu .share-card-btn');
  dispatchOn(shareItem, 'click');
  assert.deepEqual(shareCalls, ['Alpha']);
  assert.equal(layers.length, 1);
  assert.equal(layers[0].id, 'modal-share-card');

  I18n.setLocale('ar', false);
  BrainDump.render();
  assert.match(section._html, /مزيد من الإجراءات/);
  assert.match(section._html, /مشاركة كبطاقة/);
  assert.match(section._html, /حذف/);

  I18n.setLocale('en', false);
  viewMode = 'list';
  BrainDump.render();
  assert.equal(section._html.includes('braindump-list-view'), true);
  assert.equal(section._html.includes('card-more-btn'), false, 'list view keeps the icon actions');
  assert.equal(section.querySelectorAll('.list-item-actions .btn-icon').length, 8);
  const directListPins = section.querySelectorAll('.list-item-actions .pin-btn');
  assert.deepEqual(directListPins.map((button) => [button.getAttribute('aria-label'), button.getAttribute('aria-pressed')]), [['Unpin', null], ['Pin', null]], 'direct Pin actions name what they do without exposing a second toggle state');
  assert.deepEqual(section.querySelectorAll('.list-item-actions .archive-btn').map((button) => [button.getAttribute('aria-label'), button.getAttribute('aria-pressed')]), [['Archive', null], ['Archive', null]], 'direct Archive actions name what they do without exposing a second toggle state');

  notes.forEach((note) => { note._deleted = true; });
  viewMode = 'grid';
  BrainDump.render();
  const empty = section.querySelector('.empty-state');
  assert.ok(empty, 'empty state is rendered');
  assert.match(section._html, /empty-state/);
});

test('Batch D P0-09: css/mobile.css lays out search overlay as a full-screen sheet with 44px close target and filter pill hit areas', () => {
  const mobileCss = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');

  assert.match(mobileCss, /\.search-overlay\s*\{[^}]*padding:\s*0\s*!important;[^}]*align-items:\s*stretch\s*!important;/m);
  assert.match(mobileCss, /\.search-container\s*\{[^}]*width:\s*100%\s*!important;[^}]*max-width:\s*100%\s*!important;[^}]*height:\s*100dvh\s*!important;[^}]*height:\s*var\(--vvh,\s*100dvh\)\s*!important;[^}]*max-height:\s*none\s*!important;[^}]*border-radius:\s*0\s*!important;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/m);
  assert.match(mobileCss, /\.search-header\s*\{[^}]*min-height:\s*56px;[^}]*safe-area-inset-top/m);
  assert.match(mobileCss, /\.search-input\s*\{[^}]*min-width:\s*0\s*!important;[^}]*font-size:\s*16px\s*!important;[^}]*flex:\s*1\s+1\s+0\s*!important;/m);
  assert.match(mobileCss, /\.search-close\s*\{[^}]*width:\s*44px\s*!important;[^}]*height:\s*44px\s*!important;[^}]*min-width:\s*44px\s*!important;[^}]*min-height:\s*44px\s*!important;/m);
  assert.match(mobileCss, /\.search-results\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*max-height:\s*none\s*!important;/m);
  assert.match(mobileCss, /\.search-filter-pill\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/m);
});

test('Batch D P1-04, P1-06 & P2-04: css/layout.css scopes touch feedback to @media (hover: none) and css/mobile.css enforces 44px touch targets', () => {
  const layoutCss = fs.readFileSync(path.join(ROOT, 'css', 'layout.css'), 'utf8');
  const mobileCss = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');

  // P1-06: Global button:active / bell rotate(8deg) removed; @media (hover: none) defines 120ms resting transition
  assert.equal(/^\s*button:active,/m.test(layoutCss), false, 'css/layout.css must remove unscoped global button:active rule');
  assert.equal(layoutCss.includes('rotate(8deg)'), false, 'css/layout.css must remove bell rotate(8deg) pressed rule');
  const hoverNoneBlock = layoutCss.match(/@media\s*\(\s*hover:\s*none\s*\)\s*\{[\s\S]*?\n\}/);
  assert.ok(hoverNoneBlock, 'css/layout.css must define @media (hover: none) touch feedback block');
  assert.match(hoverNoneBlock[0], /transition:\s*transform\s+120ms\s+ease,\s*opacity\s+120ms\s+ease;/);
  assert.match(hoverNoneBlock[0], /button:not\(\.mobile-fab\):active/);
  assert.match(hoverNoneBlock[0], /#mobile-reminders-btn:active/);
  assert.match(hoverNoneBlock[0], /scale\(0\.97\)/);
  assert.match(hoverNoneBlock[0], /scale\(0\.94\)/);

  // P1-04 & P2-04: 44px hit rules and ::after pseudo hit-area expansion in css/mobile.css
  const minHeightBlock = mobileCss.match(/\.modal-close,[\s\S]*?\.onboard-skip\s*\{[^}]*min-height:\s*44px\s*!important;/m);
  assert.ok(minHeightBlock, 'css/mobile.css must enforce min-height: 44px !important across interactive controls');
  for (const sel of [
    '.modal-close',
    '.btn',
    'button.btn-sm',
    'a.btn-sm',
    '.btn-icon',
    '#close-ask-notes',
    '#ask-notes-form button[type="submit"]',
    '#btn-test-sound',
    '.mood-select-btn',
    '.habit-toggle-today-btn',
    '#modal-today-reminders .btn-quick-check-habit',
    '#modal-today-reminders .btn-quick-check-task',
    '#modal-today-reminders .btn-goto-section',
    '#sidebar .nav-item',
    '.folder-chip',
    '.accent-swatch-btn',
    '.onboard-choice',
    '.onboard-skip'
  ]) {
    assert.ok(minHeightBlock[0].includes(sel), `min-height: 44px rule must include ${sel}`);
  }

  const minWidthBlock = mobileCss.match(/\.modal-close,\s*\.btn-icon,[\s\S]*?\.accent-swatch-btn\s*\{[^}]*min-width:\s*44px\s*!important;/m);
  assert.ok(minWidthBlock, 'css/mobile.css must enforce min-width: 44px !important on square/compact controls');
  assert.ok(minWidthBlock[0].includes('.habit-toggle-today-btn'), 'min-width: 44px rule must include .habit-toggle-today-btn');

  assert.match(mobileCss, /\.filter-bar\s+\.filter-btn\s*\{[^}]*min-width:\s*44px\s*!important;[^}]*min-height:\s*44px\s*!important;/m);
  assert.match(
    mobileCss,
    /\.switch::after,\s*input\.ms-checkbox::after,\s*#ai-search-toggle::after,\s*input\[type="checkbox"\]:not\(\.task-checkbox\):not\(\.checklist-item-check\)::after\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;[^}]*width:\s*44px;[^}]*height:\s*44px;/m
  );
});

test('Batch D P1-07 & P1-11: css/mobile.css positions reminders as top sheet under 56px header and cleans up More drawer', () => {
  const mobileCss = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');

  // P1-07 top sheet under 56px header
  assert.match(
    mobileCss,
    /#modal-today-reminders\s*\{[^}]*top:\s*calc\(56px\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)\s*!important;[^}]*height:\s*calc\(100dvh\s*-\s*56px\s*-\s*env\(safe-area-inset-top,\s*0px\)\)\s*!important;[^}]*padding:\s*0\s*!important;[^}]*align-items:\s*flex-start\s*!important;[^}]*justify-content:\s*flex-start\s*!important;/m
  );
  assert.match(
    mobileCss,
    /#modal-today-reminders\s+\.modal-content\s*\{[^}]*margin:\s*0\s*!important;[^}]*border-radius:\s*0\s+0\s+16px\s+16px\s*!important;[^}]*max-height:\s*calc\(100dvh\s*-\s*56px\s*-\s*env\(safe-area-inset-top,\s*0px\)\s*-\s*20px\)\s*!important;[^}]*transform:\s*translateY\(-16px\);[^}]*opacity:\s*0;/m
  );
  assert.match(mobileCss, /#modal-today-reminders\.active\s+\.modal-content\s*\{[^}]*transform:\s*none;[^}]*opacity:\s*1;/m);

  // P1-11 More drawer cleanup
  assert.match(mobileCss, /#sidebar-toggle\s*\{[^}]*display:\s*none\s*!important;/m);
  assert.match(mobileCss, /\.sidebar-footer\s+\.user-info:has\(#user-email:empty\),\s*\.sidebar-footer\s+\.user-info\.is-empty\s*\{[^}]*display:\s*none\s*!important;/m);
});

test('narrow mobile header leaves room for the English title beside four controls', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const header = html.match(/<header class="mobile-header"[^>]*>[\s\S]*?<\/header>/)[0];
  const css = fs.readFileSync(path.join(ROOT, 'css/mobile.css'), 'utf8');
  // At 320px and 16px/rem, 320 - 16 - 4*44 - 6 - 2*4 leaves 114px for 102px text.
  assert.match(css, /\.mobile-header\s*\{[^}]*padding: env\(safe-area-inset-top, 0px\) 8px 0;/);
  assert.match(header, /gap: 6px;[^>]*>\s*<button[^>]*id="mobile-logo-btn"/);
  assert.match(header, /<div>\s*<button[^>]*id="mobile-reminders-btn"/);
  assert.match(css, /\.mobile-header > div:last-child\s*\{[^}]*gap: 0\.25rem;/);
});

test('English mobile branding can wrap at spaces within the 56px header at Extra Large', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css/mobile.css'), 'utf8');
  const title = css.match(/\.mobile-header \.logo-text:lang\(en\)\s*\{[^}]*\}/)[0];
  assert.match(title, /white-space: normal !important/);
  assert.match(title, /overflow-wrap: normal/);
  assert.match(title, /word-break: normal/);
  assert.match(title, /line-height: 1;/);
});

test('mobile tabs share space based on translated content and keep whole labels', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css/mobile.css'), 'utf8');
  const tab = css.match(/\.mobile-tab-bar \.tab-item\s*\{[^}]*\}/)[0];
  assert.match(tab, /flex: 1 1 auto;/);
  assert.match(tab, /min-width: 44px;/);
  assert.match(tab, /min-height: 48px;/);
  assert.doesNotMatch(css, /\.tab-item\[data-section=[^\]]+\]\s*\{[^}]*flex-basis/);
  const label = css.match(/\.mobile-tab-bar \.tab-item span\s*\{[^}]*\}/)[0];
  assert.match(label, /max-width: 100%/);
  assert.match(label, /white-space: nowrap/);
  assert.match(label, /overflow: hidden/);
  assert.match(label, /text-overflow: ellipsis/);
});


test('very narrow Calendar event type gets extra room without losing a 44px color target', () => {
  const sections = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');
  const narrow = sections.match(/@media \(max-width: 325px\)\s*\{\s*#event-form-panel > \.responsive-form-grid-pair\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\)\s*(\d+)px\s*!important;\s*\}\s*\}/);
  assert.ok(narrow, 'the narrow override applies only to the Calendar event form grid');
  assert.ok(Number(narrow[1]) >= 44 && Number(narrow[1]) <= 50, 'keep a 44px color target and reclaim at least 6px');
  assert.match(sections, /#event-form-panel > \.responsive-form-grid-pair\s*\{[^}]*56px\s*!important;[^}]*column-gap:\s*8px\s*!important;/);
  assert.match(sections, /#event-form-panel \.themed-select-value\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*break-word;/);
});


test('selected-day Calendar rows wrap event text while reserving space for the color dot and actions', () => {
  const sections = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');
  assert.match(sections, /#section-calendar \.event-item > div:first-child,\s*#section-calendar \.event-item > div:first-child > div:last-child\s*\{[^}]*min-width:\s*0;/);
  assert.match(sections, /#section-calendar \.event-item > div:first-child > div:last-child\s*\{[^}]*overflow-wrap:\s*break-word;[^}]*word-break:\s*break-word;/);
  assert.match(sections, /#section-calendar \.event-item > div:first-child > :first-child,\s*#section-calendar \.event-item > button\s*\{[^}]*flex-shrink:\s*0;/);
});

test('Progress habit identity wraps the escaped name without sizing the color dot down', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js', 'progress.js'), 'utf8');
  const sections = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');
  assert.match(source, /class="habit-identity-dot"[^>]*width: 16px; height: 16px;/);
  assert.match(source, /dir="auto">\s*<span class="habit-identity-name">\$\{safeHabitName\}<\/span>\s*\$\{sampleBadgeHtml\(h\)\}/);
  assert.match(sections, /#section-progress \.habit-identity > h4\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/);
  assert.match(sections, /#section-progress \.habit-identity-dot\s*\{[^}]*flex:\s*0 0 16px;/);
  assert.match(sections, /#section-progress \.habit-identity-name\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-wrap:\s*break-word;[^}]*overflow-wrap:\s*anywhere;/);
});

test('Progress empty habit cells resolve both theme colors from live CSS', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js', 'progress.js'), 'utf8');
  const sections = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');
  assert.match(source, /isCompleted \? displayColor : \(isFuture \? 'transparent' : 'var\(--progress-habit-empty-bg\)'\)/);
  assert.match(source, /cell\.style\.backgroundColor = 'var\(--progress-habit-empty-bg\)';/);
  assert.doesNotMatch(source, /querySelectorAll\('\.habit-cell:not\(\.completed\)'\)/);
  assert.match(sections, /#section-progress \.habit-grid-container\s*\{[^}]*--progress-habit-empty-bg: rgba\(0,0,0,0\.05\);/);
  assert.match(sections, /:root\[data-theme="dark"\] #section-progress \.habit-grid-container\s*\{[^}]*--progress-habit-empty-bg: var\(--bg-tertiary\);/);
});
