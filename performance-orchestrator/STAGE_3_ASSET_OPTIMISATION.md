# Stage 3 — Compression and Asset Optimisation

Priority: HIGH. Every change here is visible to users, so each one was verified in a real
browser (Chromium via Playwright) as well as over raw sockets.

## 1. HTTP compression

`server.js` now uses `compression()` (added to `dependencies`; `package.json` and
`package-lock.json` updated on the feature branch) immediately after `helmet`, before
`express.static` and the routes.

| response | before | after (wire) |
|---|---:|---:|
| `/admin/workspace` HTML | 3,876,443 B uncompressed | **7,006 B** (brotli; 148,312 B raw) |
| `/admin/projects` HTML | 1,044,620 B | **3,874 B** |
| `/admin` HTML | 33,168 B | **4,141 B** |
| `/styles.css` | 46,103 B | **9,481 B** |
| `/api/notifications` JSON | 26,529 B | **1,012 B** |

Images are skipped by the 1 KB threshold check and by content type, so the JPEG is not
double-compressed. Responses below the threshold (e.g. the 115-byte counts payload) stay
uncompressed on purpose.

## 2. Logo

`public/images/logo.jpeg` was a **1536×1024 PNG** (1,139,873 B) served as `image/jpeg`,
displayed at 24–40 px (`brand-logo`, `brand-logo--sidebar`, `brand-logo--auth`). It is now
a real 512×341 JPEG at **14,084 B** — a 98.8 % reduction with no visible change at any
display size in the app, including 2× DPR.

* Re-encoded with ImageMagick (`-resize 512x -quality 85 -strip`), no new dependency.
* Filename unchanged, so the four existing references (header, sidebar, login, signup)
  and the favicon `<link>` all keep working; the favicon's `type="image/jpeg"` is now
  truthful.
* Branding, aspect ratio and transparency handling are unchanged (the source had no alpha).

Result: `/login` now transfers **26,159 B** total instead of **1,231,094 B**.

## 3. Static cache policy

`express.static` now sends `Cache-Control: public, max-age=3600` for documents and
`public, max-age=604800` for images/fonts (via `setHeaders`), instead of the previous
`public, max-age=0`. ETags are still generated, so a changed file is revalidated rather
than assumed fresh. One hour for CSS/JS keeps deploys safe without a hashing step.

## 4. The missing notification client

The header rendered a bell, a badge, a dropdown and a list, `public/styles.css` styled
`.notif-item`, `.notif-link`, `.notif-title`, `.notif-mark-read`, the server emitted to
`user:<id>` and `role:<role>` rooms, and `/api/notifications*` existed — but
`public/js/notification-manager.js` did not, so every page 404'd and the footer's inline
`new NotificationBell(...)` threw `ReferenceError`.

This is intended product functionality, so it was **repaired rather than removed**:

* `public/js/notification-manager.js` implements the `NotificationBell` contract the
  markup expects (`{ role, userId, socketUrl }`), using the existing endpoints
  (`GET /api/notifications`, `GET /api/notifications/unread-count`,
  `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`) and the existing
  socket events (`user:join`, `role:join`, `notification`).
* It self-initialises from `data-role` / `data-user-id` on `<body>`, so the duplicate inline
  initialiser in `footer.ejs` was removed along with the duplicated `<script>` tag.
* DOM is built with `textContent` (no `innerHTML`), so notification text cannot inject HTML.
* Both scripts are `defer`-loaded, so they no longer block parsing.

## 5. Socket.IO client only where it is used

`/socket.io/socket.io.js` (155,836 B, 37,660 B compressed) was fetched on every page,
including login and signup where no bell exists. The two scripts are now inside
`<% if (currentUser) { %>` in `views/partials/header.ejs`. Anonymous pages drop from 6
requests to 3 and from ~1.23 MB to ~26 KB.

This is *not* the removal of real-time notifications: signed-in pages still load the client
and the repaired manager uses it.

## 6. Dead resource audit

| resource | before | after |
|---|---|---|
| `/js/notification-manager.js` | 404 on every page | 200, 9,138 B (2,416 B compressed) |
| duplicate manager `<script>` in footer | 2 requests (one 404) | 1 request |
| Socket.IO client on anonymous pages | loaded | not loaded |
| collapsed mobile nav script | inline, unchanged | unchanged (works, left alone) |

## Result (cold cache, loopback Chromium)

| page | transfer before | transfer after | FCP before | FCP after |
|---|---:|---:|---:|---:|
| `/login` | 1,231,094 B | **26,159 B** | 136 ms | **52 ms** |
| `/` | 1,231,324 B | **26,349 B** | 172 ms | **100 ms** |
| `/admin/workspace` | 5,101,879 B | **74,417 B** | 444 ms | **120 ms** |
| `/admin/projects` | 2,270,056 B | **71,285 B** | 340 ms | **88 ms** |

Broken resource requests: **1 → 0** on every page.

## Files touched

`server.js`, `package.json`, `package-lock.json`, `public/images/logo.jpeg`,
`public/js/notification-manager.js` (new), `views/partials/header.ejs`,
`views/partials/footer.ejs`.
