# My Journey

A free, ad-free, privacy-first personal productivity app that combines notes, brain dumps, habits, goals, reminders, journaling, and personal progress tracking. Its long-term direction is an AI-powered personal operating system.

The core product is useful without payment. Users own their data, retain access to personal content, and can use all core features locally.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Application Modules](#application-modules)
- [Design System](#design-system)
- [Data Layer](#data-layer)
- [Authentication and Cloud Sync](#authentication-and-cloud-sync)
- [AI Features](#ai-features)
- [Monetization and Entitlements](#monetization-and-entitlements)
- [Google Play Billing](#google-play-billing)
- [Privacy and Security](#privacy-and-security)
- [Backup, Export, and Import](#backup-export-and-import)
- [Native Android Build (Capacitor)](#native-android-build-capacitor)
- [Testing](#testing)
- [Deployment](#deployment)
- [Supabase Backend Setup](#supabase-backend-setup)
- [Environment Variables and Secrets](#environment-variables-and-secrets)
- [What is Built and Working](#what-is-built-and-working)
- [What Still Needs Work](#what-still-needs-work)
- [Business Rules and Constraints](#business-rules-and-constraints)
- [Development Commands](#development-commands)
- [Git History](#git-history)

---

## Architecture Overview

My Journey is a **single-page application (SPA)** built entirely with vanilla HTML, CSS, and JavaScript. No framework (React, Vue, Angular) is used. The entire UI lives in one `index.html` file (2,411 lines, 178 KB) with 26 JavaScript modules attached via IIFE patterns on `window.*`.

```
Browser (IndexedDB + In-Memory Cache)
    |
    v
[ Vanilla JS SPA ] --- Supabase JS Client (CDN) ---> [ Supabase Postgres ]
    |                                                       |
    v                                                       v
[ Service Worker ]                              [ Edge Functions (Deno) ]
  (offline cache)                                 - ai-gateway
                                                  - verify-play-purchase
                                                  - play-billing-webhook
```

Platforms:
- **Web**: Hosted on Vercel as a PWA with offline support via service worker.
- **Android**: Packaged via Capacitor 8.5.3 into a native Android Gradle project. The web app runs inside a native WebView with access to hardware APIs.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Vanilla HTML5, CSS3, JavaScript (ES2020+) |
| Rich Text Editor | Quill.js (CDN) |
| Icons | Lucide Icons (CDN) |
| Fonts | Inter (body), Playfair Display (headings) via Google Fonts CDN |
| HTML Sanitization | DOMPurify (CDN) |
| Local Storage | IndexedDB (primary), localStorage (settings fallback) |
| Backend | Supabase (Auth, Postgres, Edge Functions, Storage) |
| Edge Functions Runtime | Deno (TypeScript) |
| AI Provider (Cloud) | OpenAI gpt-4o-mini (via server-side Edge Function) |
| AI Provider (Local) | Transformers.js (on-device semantic search) |
| AI Provider (BYOK) | OpenAI, Groq, Anthropic (user-provided API keys) |
| Encryption | Web Crypto API (AES-256-GCM, PBKDF2) |
| Mobile Runtime | Capacitor 8.5.3 |
| Android Build | Gradle 8.14.3, AGP 8.13.0, SDK 36, minSDK 24 |
| Web Hosting | Vercel |
| Mobile Distribution | Google Play Store (planned) |
| Testing | Node.js built-in test runner (`node:test`) |

---

## Project Structure

```
My Journy/
|-- index.html                  # Single-page app (2,411 lines, all UI)
|-- sw.js                       # Service worker (cache version: my-journey-v38)
|-- manifest.json               # PWA manifest
|-- capacitor.config.json       # Capacitor native app config
|-- package.json                # npm scripts and dependencies
|-- vercel.json                 # Vercel deployment config (headers, clean URLs)
|-- design.md                   # Visual design specification
|-- student_persona_data.json   # Demo/test fixture data
|-- .gitignore
|
|-- js/                         # 26 JavaScript modules (~609 KB total)
|   |-- app.js                  # App orchestrator, navigation, initialization
|   |-- storage.js              # IndexedDB + in-memory cache, persistent storage API
|   |-- auth.js                 # Supabase Auth, session management, bidirectional sync
|   |-- supabase-client.js      # Supabase connection initialization
|   |-- theme.js                # Light/Dark/System theme switcher
|   |-- settings.js             # Settings modal (9 panes, 82 KB)
|   |-- dashboard.js            # Home dashboard with overview cards
|   |-- braindump.js            # Brain Dump (sticky notes with Quill rich text)
|   |-- journal.js              # Personal journal with mood tracking
|   |-- goals.js                # Goals with milestones, animated progress bars
|   |-- tasks.js                # Task management with filters and priorities
|   |-- calendar.js             # Monthly calendar with events
|   |-- progress.js             # Habit tracking with streaks and color picker
|   |-- reminders.js            # Scheduled reminders and browser notifications
|   |-- search.js               # Global cross-collection search
|   |-- folders.js              # Folder grouping for notes
|   |-- share.js                # Shareable banner card generator
|   |-- voice.js                # Web Speech API voice-to-text
|   |-- plugins.js              # External integrations (weather, etc.)
|   |-- backup.js               # Export/Import engine (65 KB)
|   |-- entitlements.js         # Free vs Plus plans, AI credit quotas
|   |-- billing.js              # Google Play Billing client
|   |-- ai-assistant.js         # AI Writing Assistant (grammar, refine, summarize, expand, organize)
|   |-- ai-provider.js          # AI provider abstraction (Cloud, Local NLP, BYOK)
|   |-- ai-notes.js             # AI Notes Intelligence (related notes, duplicates, auto-tag)
|   |-- ai-search.js            # On-device semantic search (Transformers.js)
|
|-- css/                        # 5 stylesheets (~84 KB, 3,807 lines total)
|   |-- variables.css           # CSS custom properties, color palette
|   |-- base.css                # Reset, typography, global styles
|   |-- layout.css              # Sidebar, main content, responsive grid
|   |-- components.css          # Cards, modals, buttons, progress bars, toggles
|   |-- sections.css            # Section-specific styles
|
|-- assets/
|   |-- favicon.svg / .png / .jpg
|   |-- banners/                # 6 curated aesthetic banners for Share cards
|       |-- cozycats.jpg, monomoon.jpg, paperplanes.jpg,
|       |-- sakura.jpg, sunflower.jpg, twilight.jpg
|
|-- supabase/
|   |-- migrations/
|   |   |-- 20261026000001_entitlements_schema.sql   # 412 lines
|   |-- functions/
|       |-- ai-gateway/index.ts                      # Secure AI gateway Edge Function
|       |-- verify-play-purchase/index.ts            # Google Play purchase verification
|       |-- play-billing-webhook/index.ts            # RTDN subscription lifecycle webhook
|
|-- android/                    # Native Android project (Capacitor-generated)
|   |-- app/
|   |   |-- build.gradle        # App-level build config
|   |   |-- src/main/
|   |       |-- AndroidManifest.xml
|   |       |-- java/com/myjourney/app/MainActivity.java
|   |       |-- assets/public/  # Synced web assets (auto-generated, gitignored)
|   |       |-- res/            # Icons, splash screens, layouts, themes
|   |-- build.gradle            # Root build config
|   |-- variables.gradle        # SDK versions and dependency versions
|
|-- tests/                      # 5 test suites (34 tests total)
|   |-- ai-gateway.test.js      # 8 tests
|   |-- billing.test.js         # 6 tests
|   |-- entitlements.test.js    # 7 tests
|   |-- phase3-capabilities.test.js  # 7 tests
|   |-- privacy-security.test.js     # 6 tests
|
|-- scripts/
|   |-- build-mobile.cjs        # Packages web assets into www/ for Capacitor
|
|-- www/                        # Build output directory (gitignored)
```

---

## Application Modules

### Core Sections (7 main views)

| Section | ID | Module | Description |
|---------|-----|--------|-------------|
| Dashboard | `section-dashboard` | `dashboard.js` | Home view with summary cards, active goals, recent thoughts |
| Brain Dump | `section-braindump` | `braindump.js` | Sticky-note style notes with Quill rich text editor, color coding, folders, pinning, archiving |
| Goals | `section-goals` | `goals.js` | Goal management with milestones, deadline tracking, status (active/completed/paused), animated progress bars with achievement celebrations |
| Tasks | `section-tasks` | `tasks.js` | Task management with filters (all/todo/in-progress/done), priorities (high/medium/low), categories |
| Calendar | `section-calendar` | `calendar.js` | Monthly calendar with event creation and view transitions |
| Progress | `section-progress` | `progress.js` | Habit tracker with daily completion grid, streaks, color-coded habits |
| Journal | `section-journal` | `journal.js` | Personal diary with mood tracking (icons + colors), date entries |

### Settings Modal (9 panes)

| Pane | ID | What it controls |
|------|-----|-----------------|
| Appearance | `settings-pane-appearance` | Theme (light/dark/system), accent color presets, banner image, font sizes |
| Notes | `settings-pane-notes` | Editor defaults, auto-save, note display |
| AI | `settings-pane-ai` | AI provider selection (Cloud/Local/BYOK), BYOK API key entry, model selection, consent toggle |
| Plan & Credits | `settings-pane-plan` | Current plan display, credit usage, upgrade prompt |
| Notifications | `settings-pane-notifications` | Habit reminders, goal deadline alerts, browser notification permissions |
| Privacy & Security | `settings-pane-privacy` | 3-Layer Storage disclosures, AI telemetry guarantee, consent revocation, app lock |
| Data & Backup | `settings-pane-backup` | Cloud sync status, encrypted backup, JSON export, Markdown vault, CSV exports, restore, storage usage |
| Accessibility | `settings-pane-accessibility` | RTL/LTR layout, auto text direction detection, reduced motion, contrast |
| About | `settings-pane-about` | Version info, FAQ accordion, credits |

### Modals (21 total)

Core: `modal-settings`, `modal-confirm`, `modal-plugins`, `modal-feedback`
Brain Dump: `modal-view-braindump`, `modal-export-md-braindump`, `modal-share-braindump`, `modal-save-braindump`
Organization: `modal-folder-form`, `modal-today-reminders`
Share: `modal-share-card`, `modal-accept-challenge`
Backup: `modal-restore-inspect`, `modal-export-encrypted`, `modal-decrypt-backup`, `modal-import-markdown`
AI: `modal-ai-writing-preview`, `modal-ai-actionable-tasks`, `modal-ai-organize-dump`, `modal-ai-goal-planner`
Billing: `modal-subscription-paywall`

---

## Design System

Defined in `design.md` and `css/variables.css`.

### Typography
- **Body**: Inter (system-ui fallback)
- **Headings**: Playfair Display (serif)

### Color Palette (Light Mode Defaults)
| Variable | Value | Usage |
|----------|-------|-------|
| `--bg-primary` | `#FAF8F5` | Page background |
| `--bg-secondary` | `#FFFFFF` | Card backgrounds |
| `--bg-tertiary` | `#F0EDE8` | Subtle backgrounds |
| `--accent-primary` | `#5B7FFF` | Buttons, links, active states |
| `--accent-success` | `#10B981` | Positive states, completion |
| `--accent-warning` | `#F59E0B` | Warnings, pending |
| `--accent-danger` | `#EF4444` | Errors, destructive actions |
| `--text-primary` | `#2D2B28` | Main text |
| `--text-secondary` | `#6B6966` | Supporting text |
| `--border` | `#E8E5E0` | Borders |

Dark mode has a full parallel palette. Users can customize accent color from 8 presets with separate light/dark mode colors.

### Brain Dump Colors (Fixed Pastel Set)
`#FFF9C4`, `#B3E5FC`, `#C8E6C9`, `#F8BBD0`, `#E1BEE7`, `#FFE0B2`

### Spacing and Radii
- `--radius-sm`: 8px, `--radius-md`: 12px, `--radius-lg`: 16px
- `--transition`: `0.3s cubic-bezier(0.4, 0, 0.2, 1)`

---

## Data Layer

### Local Storage (Layer 1)

Primary storage uses **IndexedDB** via `js/storage.js`. Each collection is stored under a localStorage key with an in-memory cache for fast reads:

| localStorage Key | Supabase Table | Description |
|-----------------|----------------|-------------|
| `mj_braindump` | `braindump` | Brain dump sticky notes |
| `mj_goals` | `goals` | Goals with milestones |
| `mj_tasks` | `tasks` | Tasks with priorities |
| `mj_events` | `events` | Calendar events |
| `mj_journal` | `journal` | Journal entries with mood |
| `mj_habits` | `habits` | Habits with daily entries |

Additional local-only keys: `mj_settings`, `mj_folders`, `mj_reminders`, `mj_user_entitlement`, `mj_plugins`, `mj_tombstones` (deletion tracking).

### Data Schema Conventions
- All items have `id` (UUID string), `createdAt`, `updatedAt` (ISO 8601).
- Client uses camelCase (`createdAt`), Supabase uses snake_case (`created_at`). `auth.js` handles bidirectional conversion.
- The `toDbFormat()` function sanitizes outgoing data, allowing only explicitly declared columns per table (prevents schema injection).

---

## Authentication and Cloud Sync

Managed by `js/auth.js` (28 KB).

### Auth Flow
1. Supabase Auth with email/password (signup, login, logout, session restore).
2. Auth state change listener triggers automatic bidirectional sync.
3. Offline queue: mutations made while offline are queued in `mj_offline_queue` and replayed when connectivity returns.

### Sync Algorithm (`syncBidirectional`)
For each collection:
1. Process tombstones: delete cloud rows that were deleted locally.
2. Fetch all cloud rows for the user.
3. For each cloud row:
   - If deleted locally (tombstone exists), delete from cloud.
   - If newer than local, update local.
   - If older than local, upsert to cloud.
4. For local-only items (no cloud match), upsert to cloud.

### Cloud Data Deletion (GDPR/CCPA)
`deleteCloudAccountAndData()` deletes all user rows across all sync tables, then signs the user out. Local data on the device is preserved.

### Supabase Connection
- **URL**: `https://nikgaqbtuahtncbujgsn.supabase.co`
- **Anon Key**: Hardcoded in `js/supabase-client.js` (this is the public anon key, not the service role key).
- The Supabase JS client library is loaded via CDN in `index.html`.

---

## AI Features

### Three Provider Modes (configured in `js/ai-provider.js`)

1. **Cloud (Managed)**: Requests go through `supabase/functions/ai-gateway/index.ts`, which calls OpenAI gpt-4o-mini with a server-side secret. The user never sees the API key.
2. **Local NLP**: Rule-based heuristics that run entirely in the browser. No network calls. Provides basic grammar correction, summarization, and expansion.
3. **BYOK (Bring Your Own Key)**: User enters their own OpenAI, Groq, or Anthropic API key in Settings > AI. Calls are made directly from the browser to the provider.

### Implemented AI Operations

| Operation | Credits | Module | Description |
|-----------|---------|--------|-------------|
| Grammar & Spelling | 1 | `ai-assistant.js` | Fix typos, grammar, punctuation |
| Refine Text | 1 | `ai-assistant.js` | Polish text while preserving voice |
| Summarize | 1 | `ai-assistant.js` | Extract core idea and takeaways |
| Expand Idea | 1 | `ai-assistant.js` | Generate structured considerations |
| Brain Dump Organizer | 2 | `ai-assistant.js` | Categorize dump into tasks, ideas, goals, habits |
| Goal Action Planner | 2 | `goals.js` | Generate milestones, pitfalls, and actionable subtasks |
| Trend Insights | 1 | `progress.js` | Explain habit/goal statistics (grounded in computed data) |

### AI UX Rules
- Every AI result is shown for user review before applying (Apply/Copy/Discard actions).
- Source notes are never deleted by AI operations.
- The AI never silently overwrites saved content.
- The AI gateway logs only operational metadata (token counts, latency, cost). **Content is never logged.**

### AI Gateway Edge Function (`ai-gateway/index.ts`)
1. Validates JWT and extracts user ID.
2. Checks user AI consent setting.
3. Verifies plan and quota (atomic credit reservation via Postgres function).
4. Selects task-specific system prompt and response schema.
5. Calls OpenAI with server-side secret.
6. Validates response, records usage metadata.
7. Refunds credits automatically on provider failure.

---

## Monetization and Entitlements

Managed by `js/entitlements.js`. The **server is the authority** for plan verification. The client caches the entitlement state but cannot self-grant Plus.

### Plans

| Plan | Price | AI Credits/Month | Features |
|------|-------|-------------------|----------|
| Free | $0 forever | 5 | All core features, local storage, basic themes, export/import, no ads |
| Plus Monthly | Price returned by Google Play | 100 | AI Writing Assistant, Brain Dump Organizer, Goal Planner, Trend Insights, advanced themes |
| Plus Annual | Price returned by Google Play | 100/month | Same as Plus Monthly (credits are monthly, not annual lump sum) |

### Business Rules
- Core features (notes, habits, goals, backup, export) are **never paywalled**.
- Credit exhaustion shows a reset date but never blocks access to existing content.
- Subscription expiration never deletes or locks user data.
- No ads. No sale of personal data. No forced cloud sync.
- Prices are loaded from the billing integration, never hardcoded in UI strings.

### Entitlement State Shape
```javascript
{
  plan: 'free' | 'plus',
  status: 'active' | 'grace_period' | 'on_hold' | 'paused' | 'cancelled' | 'expired',
  isPlus: false,
  allocatedCredits: 5,
  usedCredits: 0,
  reservedCredits: 0,
  periodStart: '2026-10-01T00:00:00Z',
  periodEnd: '2026-11-01T00:00:00Z'
}
```

---

## Google Play Billing

Managed by `js/billing.js` and two Edge Functions.

### Product Catalog
```javascript
{
  plus_monthly: {
    id: 'plus_monthly',
    basePlanId: 'monthly-autorenew',
    type: 'SUBSCRIPTION',
    priceText: '',               // empty until Google Play returns a localized price
    period: 'P1M'
  },
  plus_annual: {
    id: 'plus_annual',
    basePlanId: 'annual-autorenew',
    type: 'SUBSCRIPTION',
    priceText: '',               // empty until Google Play returns a localized price
    period: 'P1Y'
  }
}
```

### Purchase Verification Flow
1. User completes purchase in Google Play.
2. Client sends purchase token to `verify-play-purchase` Edge Function.
3. Edge Function validates token against Google Play Developer API v3.
4. Edge Function acknowledges purchase and records the token hash in `billing_purchases` for the authenticated account. A hash already owned by a different account is rejected.
5. Edge Function elevates `user_entitlements.plan` to `'plus'` only after that ownership check succeeds. Re-verification by the same account is idempotent.

### Subscription Lifecycle (RTDN Webhook)
`play-billing-webhook` Edge Function receives Google Cloud Pub/Sub notifications. Push authentication is mandatory: the request must carry a Google-signed OIDC JWT whose audience and service-account email match `PLAY_BILLING_PUBSUB_AUDIENCE` and `PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL`. If either value is unset, the function rejects the request. Lifecycle updates apply only to the account that already owns the purchase token. Events:
- `SUBSCRIPTION_RENEWED` -> keep Plus active
- `SUBSCRIPTION_CANCELED` -> mark cancelled (access continues until period end)
- `SUBSCRIPTION_IN_GRACE_PERIOD` -> set grace period status
- `SUBSCRIPTION_ON_HOLD` -> set on_hold status
- `SUBSCRIPTION_REVOKED` -> downgrade to Free immediately
- `SUBSCRIPTION_EXPIRED` -> downgrade to Free

### Android Manifest Permission
```xml
<uses-permission android:name="com.android.vending.BILLING" />
```

---

## Privacy and Security

### Three-Layer Storage Architecture

| Layer | Status | Description |
|-------|--------|-------------|
| Layer 1: Local-First Storage | Active | All data saved in IndexedDB on device. Offline-capable. No trackers or ad networks. Free forever. |
| Layer 2: Encrypted Personal Backup | Active | AES-256-GCM encrypted `.mjenc` backup files. Password derived via PBKDF2 (100,000 iterations). Encrypted entirely in browser before leaving the app. |
| Layer 3: Optional Cloud Sync | Active (server-encrypted) | Supabase Postgres with TLS in transit and encryption at rest. Client-side zero-knowledge encryption is planned for a future iteration. |

### Privacy Guarantees
- No ads and no third-party advertising or commercial tracking scripts.
- AI telemetry logs only operational metadata (token count, latency, cost). **Prompt text, note content, and AI responses are never logged.**
- Remote AI consent can be revoked at any time, forcing all AI to offline heuristics.
- Cloud data deletion preserves local data (GDPR/CCPA self-service).
- App lock with configurable auto-lock timeout.

### Security Headers (Vercel)
```
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
```

---

## Backup, Export, and Import

Managed by `js/backup.js` (65 KB). The Data & Backup settings pane provides:

### Export Formats
| Format | Description |
|--------|-------------|
| Encrypted Backup (`.mjenc`) | AES-256-GCM encrypted archive. Password-protected. Safe for cloud storage. |
| Full JSON (`.json`) | Complete raw data snapshot of all collections and preferences. |
| Markdown Vault (`.zip`) | Structured folders with YAML frontmatter. Compatible with Obsidian and Logseq. |
| Unified Markdown (`.md`) | Single longform document with all content. |
| Individual CSVs | Tasks, Goals, Habits, Journal exported as separate `.csv` files. |
| All CSVs (`.zip`) | Bundled spreadsheet export of all collections. |

### Import/Restore
- Supports `.mjenc` (prompts for password), `.json` (merge or overwrite), `.md`/`.txt` (import as notes), `.csv` (import as tasks).
- Non-destructive: a safety snapshot is automatically saved before any restore. The user can undo the last restore.

---

## Native Android Build (Capacitor)

### Configuration
- **App ID**: `com.mjourny.app`
- **App Name**: My Journey
- **Web Dir**: `www/` (build output)
- **Android Scheme**: `https`
- **Min SDK**: 24 (Android 7.0)
- **Target SDK**: 36
- **Compile SDK**: 36
- **Gradle**: 8.14.3
- **AGP**: 8.13.0

### How It Works
Capacitor wraps the existing web app in a native Android WebView. All existing features (Quill editor, IndexedDB, WebCrypto AES-256, Lucide icons, Supabase client) run natively without rewriting.

### Build Pipeline
1. `npm run build` runs `scripts/build-mobile.cjs`, which copies `index.html`, `sw.js`, `manifest.json`, `student_persona_data.json`, and `css/`, `js/`, `assets/` directories into `www/`.
2. `npx cap sync android` copies `www/` into `android/app/src/main/assets/public/`.
3. `npm run cap:build` compiles the debug APK.
4. `npm run cap:bundle` compiles the release Android App Bundle (AAB).

### Release Signing and App Bundle

To sign release builds for Google Play without checking secrets into the repository:

1. Copy the example properties file locally:
   ```bash
   cp android/keystore.properties.example android/keystore.properties
   ```
2. Update `android/keystore.properties` with your local upload key details:
   ```properties
   storeFile=path/to/upload-keystore.jks
   storePassword=YOUR_KEYSTORE_PASSWORD
   keyAlias=YOUR_KEY_ALIAS
   keyPassword=YOUR_KEY_PASSWORD
   ```
3. Run the bundle script:
   ```bash
   npm run cap:bundle
   ```
   This packages web assets into `www/`, syncs Capacitor Android assets, and compiles the signed release bundle to `android/app/build/outputs/bundle/release/app-release.aab`.

Note: `android/keystore.properties` and keystore files (`*.jks`, `*.keystore`) are git-ignored. If `android/keystore.properties` is not present, debug builds and unsigned CI builds continue to work normally.

### Android SDK Requirement
Building the APK requires the Android SDK. The SDK location must be set via `ANDROID_HOME` environment variable or `android/local.properties` (`sdk.dir=...`). The current development machine does not have the Android SDK installed (only standalone `adb` platform-tools at `C:\platform-tools`).

### Key Android Files
- `android/app/src/main/AndroidManifest.xml` - Permissions: INTERNET, BILLING
- `android/app/src/main/java/com/myjourney/app/MainActivity.java` - Main activity (Capacitor bridge)
- `android/variables.gradle` - SDK versions and dependency versions

---

## Testing

Tests use the Node.js built-in test runner (`node:test`). All tests mock browser globals (localStorage, window, DOM elements) to run in a pure Node environment.

### Running Tests
```bash
npm test
```

Run tests locally with `npm test`. Continuous Integration (GitHub Actions) runs this test suite automatically on every pull request and push to `main`.

### Test Suites (34 tests total, all passing)

| Suite | File | Tests | What it validates |
|-------|------|-------|-------------------|
| AI Gateway | `tests/ai-gateway.test.js` | 8 | Credit mappings, local heuristic grammar/summarize/expand, token cost math, input limits, provider failure refunds, content-free logging |
| Billing | `tests/billing.test.js` | 6 | Product catalog, lifetime AI purchase prohibition, RTDN notification mapping, subscription downgrade data preservation, token hashing, validation |
| Entitlements | `tests/entitlements.test.js` | 7 | Free/Plus quotas, core feature non-blocking, operation costs, affordability checks, quota exhaustion messaging, atomic credit reservation |
| Phase 3 Capabilities | `tests/phase3-capabilities.test.js` | 7 | Brain Dump Organizer extraction, Goal Planner structure, Trend Insights grounding, JSON parsing resilience, deduplication, source preservation |
| Privacy & Security | `tests/privacy-security.test.js` | 6 | 3-Layer Storage accuracy, no false E2EE claims, content-free telemetry, consent revocation, cloud purge with local preservation, no ad scripts |

---

## Deployment

### Web (Vercel)
- Hosted at the Vercel project linked to `https://github.com/iChillyO/my-journey.git`.
- Deployment config in `vercel.json` (clean URLs, security headers).
- No build step needed for web -- it's a static site. Vercel serves files directly.

### Android (Google Play)
- Build the APK or AAB using `npm run cap:build` (requires Android SDK).
- Or open in Android Studio: `npm run cap:open`.
- Google Play Console setup is not yet completed.

---

## Supabase Backend Setup

### Project
- **URL**: `https://nikgaqbtuahtncbujgsn.supabase.co`
- **Region**: (check Supabase dashboard)

### Required Tables (created by migration)

**User content tables** (created manually or by earlier migrations, used by `auth.js`):
| Table | Columns |
|-------|---------|
| `braindump` | id, user_id, created_at, updated_at, title, text, color, pinned, archived, tags |
| `goals` | id, user_id, created_at, updated_at, title, description, tags, status, category, deadline, milestones |
| `tasks` | id, user_id, created_at, updated_at, title, description, tags, due_date, status, priority, category |
| `events` | id, user_id, created_at, title, notes, color, date, type |
| `journal` | id, user_id, created_at, updated_at, title, content, tags, date, mood |
| `habits` | id, user_id, created_at, color, name, entries |

**Entitlement/billing tables** (created by `20261026000001_entitlements_schema.sql`):
| Table | Purpose |
|-------|---------|
| `user_entitlements` | Authoritative plan state (free/plus), subscription status, store, expiry |
| `ai_usage_periods` | Monthly UTC quota tracking (allocated, used, reserved credits) |
| `ai_usage_ledger` | Per-operation audit log (operation type, model, tokens, cost, latency) |
| `user_ai_settings` | AI consent flag, preferred provider, BYOK key storage |
| `billing_purchases` | Purchase token hashes, product IDs, acknowledgment status |

**RLS**: All tables have Row Level Security enabled. Users can only read their own rows. Modification of entitlement/billing tables is restricted to service-role only.

**Postgres Functions** (created by migration):
- `reserve_ai_credits(user_id, credits, operation)` - Atomic credit reservation
- `finalize_ai_credits(user_id, credits, operation, model, tokens_in, tokens_out, cost, latency_ms)` - Finalizes usage and logs to ledger
- `refund_ai_credits(user_id, credits)` - Refunds on provider failure
- `ensure_user_entitlement(user_id)` - Creates default Free entitlement if none exists
- `ensure_ai_period(user_id)` - Creates current month's usage period if none exists

### Edge Functions (3)
| Function | Path | Purpose |
|----------|------|---------|
| `ai-gateway` | `supabase/functions/ai-gateway/index.ts` | Authenticated AI proxy. Validates JWT, enforces quotas, calls OpenAI, logs usage. |
| `verify-play-purchase` | `supabase/functions/verify-play-purchase/index.ts` | Validates Google Play purchase tokens against Play Developer API v3. |
| `play-billing-webhook` | `supabase/functions/play-billing-webhook/index.ts` | Receives Google Cloud Pub/Sub RTDN notifications for subscription lifecycle events. |

---

## Environment Variables and Secrets

### Supabase Edge Function Secrets (set via `supabase secrets set`)

| Secret | Used By | Description |
|--------|---------|-------------|
| `OPENAI_API_KEY` | `ai-gateway` | Server-side OpenAI API key for managed AI mode |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | `verify-play-purchase` | Google Cloud service account credentials (JSON) for Play Developer API |
| `PLAY_BILLING_PUBSUB_AUDIENCE` | `play-billing-webhook` | Required. Expected `aud` of the Google Pub/Sub push OIDC token (the push endpoint URL). The webhook rejects requests when this is unset. |
| `PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL` | `play-billing-webhook` | Required. Expected `email` claim of the Pub/Sub push service account. The webhook rejects requests when this is unset. |

### Client-Side (Hardcoded)
- Supabase anon key is in `js/supabase-client.js`. This is the **public** anon key (safe to expose). The service role key is **never** in client code.
- BYOK API keys entered by users are stored in the user's `user_ai_settings` row or locally, depending on provider mode.

### Not Yet Configured
- `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` is not yet set up (requires Google Cloud Console configuration).
- `PLAY_BILLING_PUBSUB_AUDIENCE` and `PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL` are not yet set up. The billing webhook stays closed until both are set.
- No `.env` files exist in the project. All secrets are managed through Supabase dashboard or CLI.

---

## What is Built and Working

### Fully Implemented and Tested
- [x] All 7 core sections (Dashboard, Brain Dump, Goals, Tasks, Calendar, Progress, Journal)
- [x] Full settings modal with 9 panes
- [x] Light/Dark/System theme with customizable accent colors
- [x] RTL/LTR layout support with auto text direction detection
- [x] Reduced motion and high contrast accessibility options
- [x] Local-first IndexedDB storage with persistent storage API
- [x] Supabase Auth (email/password) with bidirectional sync
- [x] Offline queue with automatic replay on reconnect
- [x] AES-256-GCM encrypted backup (.mjenc) with PBKDF2 key derivation
- [x] Full JSON export/import with safety snapshot and undo
- [x] Markdown Vault export (Obsidian/Logseq compatible)
- [x] Unified Markdown export
- [x] Individual and bundled CSV exports (Tasks, Goals, Habits, Journal)
- [x] Non-destructive smart restore with merge/overwrite
- [x] AI Writing Assistant (grammar, refine, summarize, expand) with apply/copy/discard
- [x] AI Brain Dump Organizer (categorizes into tasks, ideas, goals, habits)
- [x] AI Goal Action Planner (milestones, pitfalls, subtasks with deduplication)
- [x] AI Grounded Trend Insights (habit/goal stats explanation)
- [x] Three AI provider modes (Cloud/Local/BYOK)
- [x] Server-authoritative entitlements (Free 5 credits / Plus 100 credits per month)
- [x] AI gateway Edge Function with atomic credit reservation and refund
- [x] Content-free AI telemetry (no prompts, notes, or responses logged)
- [x] Google Play Billing client with paywall modal
- [x] Purchase verification Edge Function (Play Developer API v3)
- [x] RTDN subscription lifecycle webhook
- [x] 3-Layer Storage privacy disclosures in settings
- [x] GDPR/CCPA cloud data deletion with local preservation
- [x] AI consent toggle with revocation
- [x] Smooth animated goal progress bars with percentage counter
- [x] 100% milestone completion celebration effect
- [x] Global cross-collection search with keyboard navigation
- [x] Voice-to-text input (Web Speech API)
- [x] Shareable banner card generator with personality archetypes
- [x] Browser notification reminders
- [x] Quill.js rich text editing for brain dumps
- [x] PWA with offline service worker caching
- [x] Capacitor Android project structure with build pipeline
- [x] 34/34 automated tests passing
- [x] Responsive mobile layout
- [x] App lock with auto-lock timeout

### Service Worker Cache (`my-journey-v38`)
The service worker caches all static assets for offline use. The cache version must be incremented manually when deploying new assets.

---

## What Still Needs Work

### High Priority
- [ ] **Android SDK setup**: The dev machine lacks the Android SDK. `gradlew assembleDebug` fails with "SDK location not found". Need to install Android SDK and set `ANDROID_HOME` or create `android/local.properties` with `sdk.dir=...`.
- [ ] **Google Play Console setup**: Create the app listing, configure in-app products (`plus_monthly`, `plus_annual`), set up a Google Cloud service account for server-side purchase verification, and configure Pub/Sub for RTDN webhooks.
- [ ] **Set Supabase Edge Function secrets**: `OPENAI_API_KEY`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, `PLAY_BILLING_PUBSUB_AUDIENCE`, `PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL`. Do not commit secret values. Deploy `play-billing-webhook` with gateway JWT verification disabled so Google's bearer token reaches the function.
- [ ] **Content table creation in Supabase**: The migration only creates entitlement/billing tables. The user content tables (braindump, goals, tasks, events, journal, habits) need their own migration with proper schema, RLS policies, indexes, and foreign keys. They may already exist in the Supabase project from manual setup, but there is no migration file for them.
- [ ] **CI/CD pipeline**: No GitHub Actions or automated deployment. Tests run locally only.

### Medium Priority
- [ ] **App icons**: The Android project uses default Capacitor icons. Custom app icons (adaptive icon foreground/background) need to be designed and placed in `android/app/src/main/res/mipmap-*` directories.
- [ ] **Splash screen**: Uses default Capacitor splash. Needs custom splash screen assets.
- [ ] **Push notifications**: Firebase `google-services.json` is not configured. The Android manifest conditionally applies the Google Services plugin but the file is absent.
- [ ] **Advanced themes**: The Plus plan promises "advanced themes" but no additional premium theme set exists yet.
- [ ] **Advanced widgets**: Listed as a Plus feature but not implemented.
- [ ] **Formatted progress reports**: Listed as a Plus feature but not implemented.
- [ ] **Cloud sync improvements**: Current sync is basic upsert-based. Conflict resolution for simultaneous edits on multiple devices needs improvement.
- [ ] **One-time purchases**: The spec mentions optional theme/icon pack purchases as a future phase. Not implemented.
- [ ] **iOS build**: Capacitor supports iOS but only Android has been set up.
- [ ] **E2E/Integration tests**: Current tests are unit-level with mocked globals. No browser-based integration tests.
- [ ] **Rate limiting**: The AI gateway should implement per-user rate limiting beyond just credit checks.

### Low Priority / Polish
- [ ] **Semantic search**: `ai-search.js` references Transformers.js for on-device semantic search but the actual model loading and inference pipeline may need finishing.
- [ ] **AI Notes Intelligence**: `ai-notes.js` has stubs for related notes, duplicate detection, and auto-tagging using embeddings. Needs completion.
- [ ] **Plugin system**: `plugins.js` has a basic structure for external integrations (weather) but is minimal.
- [ ] **Performance optimization**: The 178 KB `index.html` and 82 KB `settings.js` are large. Code splitting or lazy loading could improve initial load.
- [ ] **Accessibility audit**: ARIA labels are present but a full WCAG 2.1 audit has not been done.
- [ ] **Localization / i18n**: All strings are hardcoded in English.
- [ ] **Marketing site / landing page**: No marketing or onboarding page exists outside the app itself.
- [ ] **App Store listing assets**: Screenshots, feature graphics, descriptions for Google Play.
- [ ] **Privacy Policy and Terms of Service**: Required for Play Store submission. Not yet written.

---

## Business Rules and Constraints

These rules are non-negotiable and must be preserved across all future changes:

1. **No ads.** No sale of personal data. No third-party advertising SDKs.
2. **Core features are always free.** Notes, habits, goals, tasks, journal, calendar, local backup, export, and import can never be paywalled.
3. **No forced cloud sync.** The app must work fully offline with local storage.
4. **No account required** for core local features.
5. **Server is the authority** for entitlements. The UI caches plan state but cannot self-grant Plus features. The backend must verify entitlement for protected operations.
6. **AI outputs require user approval** before creating or modifying records. No silent overwrites.
7. **Subscription expiration never deletes or locks data.** Users retain full access to their content and basic export capabilities.
8. **No unlimited AI promises.** Credits must be validated against actual provider costs before offering unlimited plans.
9. **No aggressive or deceptive paywalls.** When credits are exhausted, explain when they reset. Do not block existing content.
10. **Prices come from the store.** Never hardcode price strings in UI. Load from billing integration at runtime.
11. **Zero emojis** in code, UI text, toasts, commit messages, or documentation.
12. **Content is never logged** in AI telemetry. Only operational metadata (token counts, latency, cost, operation type).

---

## Development Commands

```bash
# Install dependencies
npm install

# Run all tests (34 tests across 5 suites)
npm test

# Package web assets into www/ for mobile
npm run build

# Sync web assets to Android native project
npm run cap:sync

# Open Android project in Android Studio
npm run cap:open

# Full mobile build (requires Android SDK)
npm run cap:build

# Deploy Edge Functions (requires Supabase CLI)
supabase functions deploy ai-gateway
supabase functions deploy verify-play-purchase
supabase functions deploy play-billing-webhook

# Apply database migrations
supabase db push
```

---

## Git History

The project has 9 feature commits ahead of origin on the `master` branch:

| Commit | Description |
|--------|-------------|
| `e3c6192` | Smooth animated progress bar and counter with achievement celebration |
| `d9b9a0d` | Simplified Data & Backup settings pane |
| `1e03444` | Native Android Capacitor project structure |
| `204f735` | Capacitor Android build pipeline and package scripts |
| `49f4463` | Phase 5: Privacy review, 3-layer storage disclosures, cloud data purge |
| `be3dcba` | Phase 4: Google Play Billing, purchase verification, RTDN webhook, paywall UI |
| `23febbc` | Phase 3: Brain Dump Organizer, Goal Action Planner, Grounded Trend Insights |
| `3e6795c` | Phase 2: AI Gateway Edge Function, cloud provider routing, expand action |
| `4efcb91` | Phase 1: Entitlements foundation, SQL migrations, client service |

Earlier commits cover the core app features, themes, accessibility, responsive layout, backup system, and cloud sync.

**Remote**: `origin https://github.com/iChillyO/my-journey.git`

---

## License

ISC
