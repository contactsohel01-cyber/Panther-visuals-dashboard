# Before / After Benchmarks

Both sides measured with the identical harness
(`performance-orchestrator/harness/run.mjs`), identical dataset (1,200 projects, 12 editors,
20 clients, 300 notifications), identical machine, loopback HTTP, `NODE_ENV` unset, median
of 5 requests after one warm-up.

* before → `performance-orchestrator/results/baseline-1200.json` (`main` @ `3cbd696`)
* after → `performance-orchestrator/results/final-1200.json`

Regenerate with:

```bash
node performance-orchestrator/harness/run.mjs --label final-1200 --projects 1200 --browser --verify
node performance-orchestrator/harness/compare.mjs baseline-1200 final-1200
```

## Server response

| page | before ms | after ms | Δ | before queries | after queries | before bytes | after bytes | after wire |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 2.3 | 1.5 | 0.65× | 0 | 0 | 5,888 | 5,415 | 1,884 |
| `/login` | 1.8 | 1.3 | 0.72× | 0 | 0 | 5,658 | 5,185 | 1,694 |
| `/admin` | 127.6 | **13.6** | **0.11×** | **73** | **7** | 33,168 | 32,806 | 4,141 |
| `/admin/workspace` | 203.3 | **12.9** | **0.06×** | 6 | 6 | 3,876,443 | 148,312 | **7,006** |
| `/admin/projects` | 209.8 | **10.3** | **0.05×** | 6 | 7 | 1,044,620 | 31,089 | 3,874 |
| `/admin/projects/new` | 7.1 | 6.3 | 0.89× | 4 | 4 | 32,505 | 32,161 | 7,082 |
| `/admin/analytics` | 73.7 | **5.3** | **0.07×** | 3 | 5 | 8,954 | 8,610 | 2,471 |
| `/admin/profits` | 60.8 | **13.2** | **0.22×** | 6 | 9 | 220,136 | 30,008 | 4,387 |
| `/admin/editor-payments` | 43.0 | 23.4 | 0.54× | 4 | 4 | 135,299 | 84,380 | 6,062 |
| `/admin/editors` | 8.2 | 4.6 | 0.56× | 3 | 3 | 22,045 | 21,701 | 2,972 |
| `/admin/payment-status` | 49.9 | **21.7** | **0.43×** | 4 | 4 | 80,461 | 21,801 | 3,079 |
| `/admin/users` | 3.3 | 2.8 | 0.85× | 2 | 2 | 12,335 | 11,991 | 2,578 |
| `/admin/clients` | 5.3 | 4.7 | 0.89× | 3 | 3 | 27,748 | 27,404 | 3,164 |
| `/editor/projects` | 12.5 | 6.0 | 0.48× | 3 | 5 | 98,390 | 32,195 | 3,636 |
| `/editor/earnings` | 10.7 | 6.8 | 0.64× | 3 | 3 | 18,868 | 18,524 | 2,700 |
| `/editor/assets` | 8.3 | 6.8 | 0.82× | 3 | 3 | 7,392 | 7,048 | 2,335 |
| `/editor/profile` | 2.5 | 2.1 | 0.84× | 2 | 2 | 8,515 | 8,171 | 2,640 |
| `/api/notifications` | 5.9 | 4.6 | 0.78× | 3 | 3 | 26,529 | 26,529 | 1,012 |
| `/api/notifications/unread-count` | 4.1 | 2.3 | 0.56× | 2 | 2 | 13 | 13 | 13 |
| `/api/projects/counts` | 68.4 | **2.4** | **0.04×** | 2 | 2 | 115 | 115 | 115 |
| `/styles.css` | 1.1 | 0.9 | 0.82× | 0 | 0 | 46,103 | 46,423 | 9,481 |
| `/images/logo.jpeg` | 3.3 | 0.9 | 0.27× | 0 | 0 | **1,139,873** | **14,084** | 14,084 |
| `/js/notification-manager.js` | 404 | 200 | — | 0 | 0 | 165 | 9,138 | 2,416 |
| `/socket.io/socket.io.js` | 1.1 | 1.0 | 0.91× | 0 | 0 | 155,836 | 155,836 | 37,660 |

`/admin` summed query time fell from **688.4 ms to 32.6 ms**; `Project.find().lean()`
(now unused by request handlers) measures 72.1 ms → 53.1 ms run-to-run variance on the same
data, which is itself evidence of how costly that pattern was.

## Browser (cold cache, loopback Chromium, 1440×900)

| page | TTFB before | TTFB after | FCP before | FCP after | load before | load after | transfer before | transfer after | DOM before | DOM after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 8 | 4 | 172 | **100** | 138 | 86 | 1,231,324 | **26,349** | 54 | 50 |
| `/login` | 3 | 3 | 136 | **52** | 54 | 28 | 1,231,094 | **26,159** | 49 | 45 |
| `/admin` | 166 | **21** | 332 | **120** | 298 | 115 | 1,258,604 | **71,250** | 527 | 525 |
| `/admin/workspace` | 218 | **16** | 444 | **120** | 1,042 | **84** | 5,101,879 | **74,417** | 42,939 | **1,281** |
| `/admin/projects` | 172 | **12** | 340 | **88** | 667 | **79** | 2,270,056 | **71,285** | 20,516 | **543** |
| `/admin/analytics` | 77 | **7** | 212 | **60** | 135 | 55 | 1,234,390 | **69,882** | 115 | 113 |
| `/editor/projects` | 19 | **8** | 152 | **80** | 79 | 76 | 1,323,826 | **71,047** | 1,829 | **504** |

LCP equals FCP on every page because there is no below-the-fold lazy content and no
render-blocking font; the LCP element is the logo, which is now 14 KB instead of 1.14 MB.

4xx responses per page: **1 → 0** (the missing notification script now exists).

## Against the mission's acceptance targets

| target | measured | status |
|---|---|---|
| admin dashboard server response < 100 ms | **13.6 ms** | pass |
| admin queries per request ≤ 10 | **7** | pass |
| summed DB query time < 50 ms | **32.6 ms** | pass |
| admin workspace HTML < 250 KB raw | **148,312 B** | pass |
| admin projects HTML < 250 KB raw | **31,089 B** | pass |
| compressed workspace HTML < 60 KB | **7,006 B** | pass |
| login page total transfer < 100 KB | **26,159 B** | pass |
| list page DOM nodes < 5,000 | **1,281** max | pass |
| broken resource requests 0 | **0** | pass |
| existing tests 100 % passing | **98/98 Playwright, 36/36 unit** | pass |
| financial calculation parity 100 % | **verified** (`DATA_INTEGRITY_REPORT.md`) | pass |
| permission regression 0 | **verified** (suite + gates untouched) | pass |

## Honest caveats

* These are loopback, unthrottled, single-tenant numbers on an isolated in-memory MongoDB.
  They measure work removed, not a production SLA. Real-world wins will be larger on
  network-bound database round trips (73 → 7 statements) and on mobile CPU (DOM 42,939 →
  1,281).
* INP could not be measured meaningfully: the pages have no long tasks to sample in this
  environment, and no production URL exists to profile.
* Two small timing regressions are possible and were accepted: `/admin/projects` gained one
  `countDocuments` (6 → 7 statements) and `/editor/projects` gained per-status counters
  (3 → 5), because correct pagination requires knowing the filtered total. Wall time still
  improved in both cases.
