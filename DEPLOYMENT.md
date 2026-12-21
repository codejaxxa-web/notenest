# NoteNest — Deployment Handoff (Web PWA)

_Last updated: 2026-12-06_

This is the handoff for the **mobile web / PWA** version of NoteNest. It is a
separate delivery from the Tauri desktop/Android build and does not replace it.

## Current state

| Item | Value |
| --- | --- |
| Live app (PWA) | https://notenest-cloud.codejaxxa.workers.dev |
| Worker name | `notenest-cloud` |
| Worker version (this deploy) | `1cb82bc5-4102-4592-b881-251d9c054fdd` |
| Static assets | `build/` uploaded as Worker assets |
| D1 database | `notenest-db` / `e5505320-781e-402b-9fb1-a45479743f1c` |
| Platform | Cloudflare Workers + D1 (no Node server) |

Status: deployed, verified live (HTTP 200 on `/`, manifest, service worker,
icons; `/api/notes` returns 401 without a token; service worker active and
controlling). Existing D1 notes and accounts were not modified by the deploy.

## Architecture

```
SvelteKit (SPA, adapter-static)
  └─ build/  ──uploaded by wrangler──▶  Cloudflare Worker (notenest-cloud)
                                          ├─ /              static assets
                                          ├─ /api/auth/*    register / login
                                          ├─ /api/notes     list / create / update / delete
                                          └─ /api/attachments
                                                  └─ D1 (binding DB)
```

- `svelte.config.js` uses `@sveltejs/adapter-static` with `fallback: 'index.html'`
  (client-side routing only, no SSR server).
- `cloudflare/wrangler.toml` points `[assets].directory` at `../build` and binds
  D1 as `DB`.
- The API contract lives in `cloudflare/src/index.ts`. Notes are soft-deleted
  (`trashed = 1`), attachments are stored as base64 in D1.
- Auth is a Bearer JWT kept in `localStorage`; any 401 clears the session and
  the UI asks the user to sign in again.

## Commands

Run from the project root (`C:\Users\codej\Documents\projecs\notepad\NoteNest`).

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server (hot reload). |
| `npm run build` | Static build into `build/`. |
| `npm run check` | `svelte-check` (currently 0 errors, 4 a11y warnings). |
| `npm run preview:web` | Serves `build/` at http://localhost:4173 with an **in-memory mock API** (`scripts/preview-server.mjs`). Data is thrown away on restart. |
| `npm run deploy:web` | `npm run build` then `cd cloudflare && npx wrangler deploy`. |
| `npm run icons` | Regenerates `static/icon-*.png` from `branding/logo.png`. |

Deploy prerequisites: `npx wrangler whoami` must show an authenticated account
with Workers + D1 access. Wrangler prints a "please update to v4" warning on v3;
it is noise, the deploy still works.

## Deploy procedure

```powershell
# 1. Build + deploy (single command)
npm run deploy:web

# 2. Verify the live site
Invoke-WebRequest https://notenest-cloud.codejaxxa.workers.dev/ -UseBasicParsing |
  Select-Object StatusCode
(Invoke-WebRequest https://notenest-cloud.codejaxxa.workers.dev/api/notes -UseBasicParsing `
  -SkipHttpErrorCheck).StatusCode   # expect 401
```

Post-deploy checklist:

- [ ] `/` returns 200 and the HTML references `/manifest.webmanifest`.
- [ ] `/service-worker.js` returns 200 with `application/javascript`.
- [ ] `/manifest.webmanifest` returns 200 with `application/manifest+json`.
- [ ] `/icon-192.png` and `/icon-512.png` return 200 with `image/png`.
- [ ] `/icon-180.png` returns 200 (iPhone home-screen icon).
- [ ] `/api/notes` without a token returns 401 `{"error":"Unauthorized"}`.
- [ ] Browser console is clean on load.
- [ ] Sign in on a phone, create/edit a note, force-quit and reopen — note persists.

## PWA behaviour

- `static/manifest.webmanifest`: `display: standalone`, theme `#17110b`,
  icons 192/512/1024, shortcut `/?new=1` ("New note").
- `src/app.html` carries the manifest link, apple-touch-icon, `theme-color`,
  `viewport-fit=cover`, and iOS standalone meta tags.
- `src/service-worker.ts`:
  - precaches the app shell (`/`, build assets, icons, manifest),
  - navigation = network-first with cache fallback (offline reload works),
  - hashed assets = cache-first,
  - `/api/*` is never cached,
  - `SKIP_WAITING` message support for the update flow.
- `src/routes/+layout.svelte` shows the "A new NoteNest version is ready →
  Reload" toast and reloads only when the user taps Reload (the first install
  claims clients without forcing a refresh).
- `/?new=1` creates a note on load and strips the param from the URL.

## Offline / sync model

`src/lib/stores/notes.svelte.ts`

| localStorage key | Purpose |
| --- | --- |
| `notenest_notes_cache_v1` | Last known note list, rendered instantly and when offline. |
| `notenest_pending_saves_v1` | Unsent edits keyed by note id (title, body, timestamp). |
| `notenest_cloud_token` / `_email` / `_url` | Session and API base URL. |
| `notenest_ios_hint` | `1` once the iPhone install tip is dismissed. |

Behaviour:

- Edits apply optimistically and queue immediately, so the editor never blocks.
- Queue flushes on save, on `online`, on tab visibility, and on a 5 s retry timer.
- The newest pending edit wins if a save is in flight.
- Status in the editor header: `Saving…`, `Syncing…`, `Saved on device`,
  `Saved`, `Sync error`.
- `AuthError` (401) clears the session and sets `needsSignIn` instead of retrying.
- Deletes are optimistic with rollback on failure (and do not queue offline).

## Mobile UI

Breakpoint: **768px**. Above it the original desktop 3-column grid
(260px sidebar / 320px list / editor) is unchanged.

- `src/routes/+page.svelte`: mobile top bar (menu, brand, offline pill, `+`),
  off-canvas drawer with backdrop, and a `.editing` class that swaps the list for
  a full-screen editor.
- Android back gesture: opening the drawer or the editor pushes one
  `history` entry tagged `nnOverlay`; back pops it and closes the overlay
  instead of leaving the app.
- `src/lib/components/NoteEditor.svelte`: back button, mobile padding, toolbar
  that scrolls horizontally, `pagehide`/`visibilitychange` flush so nothing is
  lost when the PWA is backgrounded or swiped away.
- `src/lib/components/NoteList.svelte`: search (title + stripped body),
  refresh, status banners, empty states.
- `src/lib/components/Sidebar.svelte`: install button via
  `beforeinstallprompt`, offline/account status, "Add to Home screen" hint on
  mobile. The auth modal is moved to `<body>` with a `portal` action — the
  drawer is `transform`ed, which would otherwise trap `position: fixed`.

## Android install

1. Open https://notenest-cloud.codejaxxa.workers.dev in **Chrome** (in-app
   browsers cannot install PWAs).
2. Chrome menu → **Install app** (or the in-app **Install app** button), or
   **Add to Home screen**.
3. Launch from the app drawer; it runs standalone with no address bar.

Notes for the user:

- Data is per-browser. "Clear site data" for the origin signs the user out and
  drops the offline cache (notes stay safe in D1).
- If only a plain shortcut is offered, reload once so the service worker
  activates, then retry.
- Updates arrive via the reload toast after the next deploy.
- This is not an APK and is not on the Play Store.

## iPhone / iPad install

No Mac, Xcode, signing certificate or sideloading tool is required — iOS
supports home-screen web apps (standalone display + service worker since
iOS 11.3).

1. Open https://notenest-cloud.codejaxxa.workers.dev in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Launch from the home screen; it opens full-screen with the NoteNest icon.

Details:

- iOS has **no automatic install prompt** (`beforeinstallprompt` does not
  exist), so the app shows a dismissible "Install on iPhone" banner and an
  **Install app** button in the drawer. Both open the `InstallSheet`
  step-by-step dialog — nothing is a dead-end label.
- The sheet detects **in-app browsers** (Instagram, Facebook, WhatsApp, X,
  TikTok, LinkedIn, LINE, Google app, Snapchat) and tells the user to reopen the
  link in Safari, with a **Copy link** button as the escape hatch.
- If the user reports "Add to Home Screen does nothing": check they are in
  Safari (not an in-app browser), not in Private Browsing (the option is
  hidden), and that the page has finished loading.
- `apple-touch-icon` (180px + 192px) and `apple-mobile-web-app-*` meta tags are
  in `src/app.html`; the status bar is `black-translucent`, and the top bar
  pads for `env(safe-area-inset-top)`.
- Installed home-screen apps are exempt from Safari's 7-day storage eviction,
  so the offline cache survives; uninstalling the icon clears that origin's
  storage.
- Chrome/Firefox on iOS cannot install home-screen web apps reliably — use
  Safari.
- No push notifications are used by NoteNest; sync is pull + save-triggered.

### Why not Xtool / a native iOS build?

Xtool (open source, xtool.dev) automates signing and installing `.ipa` files
onto a **physically connected iPhone** from Windows/Linux. It still needs the
device, an Apple ID (free provisioning expires after 7 days, or a paid developer
account), and the Tauri iOS project — it does not let you run an app on an
iPhone you do not have. The PWA above gives the same day-to-day result (icon,
standalone window, offline, sync) with zero signing and automatic updates, so
it is the supported iOS path for NoteNest. A native iOS build would only be
worth it for native-only APIs (push, widgets, App Store distribution).

## Local testing without touching live data

```powershell
npm run build
npm run preview:web        # http://localhost:4173, mock API, reset on restart
```

- Mock endpoints mirror the worker: register/login, notes CRUD, attachments.
- `POST /__reset` clears all mock users/notes.
- `?ios=1` on any HTML page fakes an iPhone user agent **before the app boots**,
  so the iOS install hints can be checked on a desktop browser (dev-only; the
  injection lives in `scripts/preview-server.mjs`, never in the build).
- Add `&inapp=Instagram` to also fake an in-app browser and check that warning.
- To point a local build at the real worker instead:
  `http://localhost:4173/?server=https://notenest-cloud.codejaxxa.workers.dev`
  (the override is stored in `notenest_cloud_url`; use the same URL to reset it).
- Mobile layout can be checked with DevTools device mode; 320px and 390px were
  verified with no horizontal overflow.

## Gotchas / lessons

- **Missing build config**: `svelte.config.js`, `vite.config.ts`, `tsconfig.json`
  and `src/service-worker.ts` were absent locally; without them the build fails
  with `Cannot resolve entry module index.html`. They are restored and committed
  as project files — do not delete them.
- **The live site was newer than local source**: the previously deployed build
  could not be recovered. The repo build is now the source of truth; deploying
  overwrites the live assets (D1 untouched).
- **Transformed drawer + fixed modal**: a `transform` on an ancestor makes it the
  containing block for `position: fixed` children. Hence the `portal` action.
- **Fixed toast width**: a fixed element with only `left: 50%` shrink-fits to the
  remaining viewport width. The update toast uses `width: max-content` +
  `max-width`.
- **Click-through on modals**: a dialog inside a clickable backdrop needs
  `onclick={(e) => e.stopPropagation()}` on the panel, otherwise every click
  inside (including Copy link) closes it. Both the auth modal and `InstallSheet`
  do this.
- **Dead "Add to Home Screen" label**: the iOS tip used to be plain text that
  looked like a button. Any install affordance must open `InstallSheet` (or call
  `beforeinstallprompt`) — never be inert.
- **Wrangler version**: v3 works but warns. Upgrading to v4 is safe for this
  config (`[assets]` syntax is already the modern one).
- **`svelte-check` warnings**: four `a11y_click_events_have_key_events` /
  `no_static_element_interactions` warnings on click-handling `<div>`s (auth
  backdrop, note card, editor body). Cosmetic; no type errors.

## Rollback

```powershell
cd cloudflare
npx wrangler deployments list
npx wrangler rollback            # previous Worker version (assets included)
```

Alternatively, check out the previous source, run `npm run deploy:web` again.
The D1 schema and data are not versioned with the Worker — never run destructive
migrations during a UI rollback.

## Files that make up this delivery

```
svelte.config.js                     adapter-static + index.html fallback
vite.config.ts                       SvelteKit plugin, host: true
tsconfig.json                        project TS config
src/app.html                         PWA meta, manifest, theme, viewport
src/service-worker.ts                precache + navigation fallback + SKIP_WAITING
src/routes/+layout.svelte            SW update toast
src/routes/+page.svelte              mobile shell, drawer, overlay history
src/lib/api.ts                       API client, timeouts, 401 handling, ?server=
src/lib/platform.ts                  iOS / standalone detection for install hints
src/lib/stores/notes.svelte.ts       cache, pending queue, retry, offline state
src/lib/stores/ui.svelte.ts          install-sheet open/close state
src/lib/components/InstallSheet.svelte  step-by-step install dialog (iOS/Android/desktop)
src/lib/components/Sidebar.svelte    drawer, install button, auth modal (portalled)
src/lib/components/NoteList.svelte   search, refresh, status banners, iOS tip
src/lib/components/NoteEditor.svelte back button, flush-on-hide, mobile layout
static/manifest.webmanifest          PWA manifest
static/icon-{180,192,512,1024}.png   generated by scripts/make-icons.ps1
scripts/preview-server.mjs           local static + mock API server
```

## Open items / next steps

- Notebooks, Tags, Archive, Trash in the sidebar are still static placeholders
  (marked "not wired yet"); only Notes is functional.
- Four accessibility warnings remain (keyboard handlers on clickable divs).
- Attachments are base64 in D1 — large files will hit request/size limits;
  consider R2 if that becomes a problem.
- iOS: while the software keyboard is open, the fixed formatting toolbar can sit
  underneath it (the editor body still scrolls the caret into view). A fix would
  bind the app-shell height to `window.visualViewport.height` on iOS.
- No automated tests; the manual checklist above is the regression suite.
