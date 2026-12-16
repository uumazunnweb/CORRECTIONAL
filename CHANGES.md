# CHANGES — Hospital app → Custodial Centre Management System

Source of truth: the spreadsheet (Roles, Records, Mapping, Phases). Where the prompt and sheet differed, the sheet was followed.

## READ FIRST — what was and was not tested
* The build sandbox had **no network**, so `npm install` could not run and the real app could not be started with real packages.
* Instead I ran every section file under Node 22 with throw-away stand-ins for express / express-session / better-sqlite3 (backed by Node's built-in `node:sqlite`) / bcryptjs / multer / qrcode, and called the **real route handlers** with fake requests. Result: all 36 section files log "Loaded"; **176 scenario checks passed, 0 failed** (blank-phone staff created twice, one user per role opening its dashboard, block creation, inmate registration with no phone/email, photo field, QR tag, reports, welfare, visitors, transfers, release, programmes, documents, uploads route, API, ORG_CODE edit, sidebar per role, **403 on Case & Sentence / Transfers / Release for every non-listed role**, audit rows written).
* **NOT verified here (please check after the first deploy):** real `npm install` on Node 22 (better-sqlite3 ^11.10 ships prebuilt binaries for Node 22; multer 2.x), real HTTP/cookies/session behaviour, multipart photo upload through real multer, and the Render + Whogohost steps. Use `/health` and the first login as the smoke test.
* `package-lock.json` could not be generated offline. Run `npm install` once and commit the single `package-lock.json` (npm only; no yarn/pnpm lock exists).

## Phases (as in the Phases sheet)
1. Foundation: core, roles, numbering, auth, branding, sessions, uploads, health, deployment files.
2. Modules: cell blocks, inmates, staff, documents, welfare, inspections/incidents, assets, next of kin, dashboards, QR, notifications, reports, API.
3. New modules + clean-up: Case & Sentence, Visitors, Transfers, Release, Programmes; text, Hausa, docs, frontend.

## Files
**Rewritten:** 01 core, 06 dashboards, 08 cell blocks (was ward structure), 10 inmate management (was patient management), 12 documents, 13 inmate welfare (was billing), 14 inspections & incidents (was ward rounds), 15 assets & equipment (was medical equipment), 17 reports, 23 API, 30 next of kin & sureties.
**Edited:** 02, 03, 04 (executive dashboard), 05, 07, 09, 11, 16, 20, 21, 26, 28, 29, 31, 32 (role names/keys, routes, texts), plus package.json, render.yaml, public/manifest.json, public/sw.js, public/offline.html, icons/logo (regenerated), `.env.example`, `.gitignore`, DEPLOY-RENDER.md.
**Added:** 34-case-sentence, 35-visitors, 36-transfers, 37-release-discharge, 38-rehabilitation-programmes. 27 does not exist (as in the original).
**Unchanged in behaviour:** 18, 19, 22, 24, 25, 32, 33 apart from role keys/text.
**Frontend:** index.html, config.js (`window.CUSTODY_CONFIG.BACKEND_URL` placeholder), README.txt (Hausa), icons; `.htaccess` and the "backend online" indicator kept. Fixed a duplicated `<header>` tag in the old page.

## Decisions and assumptions
1. **Details left blank in the prompt:** centre name and ORG_CODE were blank. ORG_CODE comes from the environment (default `CMD`) and is editable in Settings; the centre name is editable in Settings → Branding. Registration format = sheet's `{ORG_CODE}/{PREFIX}/{YEAR}/{6-digit}` (e.g. `CMD/INM/2026/000001`).
2. **Role keys** are the lowercase prefixes: ctl, dct, ict, reg, cco, cus, wro, med, rec, lcl, stf, inm. Module access exactly follows the Roles sheet; "groups" is allowed wherever "chat" is (the sheet lists only chat).
3. **Release / Discharge:** the Roles sheet lists no role for it, so it is **Controller and Deputy only**. If LCL or REG should record releases, add them in `CONFIDENTIAL_MODULES.releases` in 01.
4. **Confidential modules** (cases, transfers, releases) are enforced twice: a global gate in 01 for every method/path (also writes an audit row for each request, allowed or blocked) and `requireRole` in each route file. They can never be granted to "Other Authorised Staff" and the module appears in no staff feature list.
5. **Case details inside the inmate record** (offence, court, case no., sentence, expected release) are shown only to ctl, dct, reg, cco, rec, lcl. Warders, Welfare and Medical see the basic view (name, number, category, block/cell, admission date). Saving a case file also updates the inmate record.
6. **Documents:** Committal/Remand Warrant, Court Order and Release Order categories are treated as confidential (only roles allowed Case & Sentence or Release). Inmate-linked documents also need inmate access.
7. **Files:** `/uploads` is no longer a public folder. A logged-in, role-checked route serves files (`staff-` photos: any logged-in user; `inmate-`/`nok-`: inmate access; `doc-`: documents access + category rule). Blocked requests are audited. The service worker never caches pages or uploads.
8. **Inmates** are rows in `users` (role `inm`, no password hash, no login) plus an `inmates` table. Phone and email are optional everywhere and stored as NULL when blank. Duplicate phone/email shows a plain 400 page; a last-resort handler replaces any bare "Server Error".
9. **Top admin:** created from `GM_EMAIL` / `GM_PASSWORD` (env names kept as you specified). If the password is missing a random one is printed once in the log; if the email is missing `controller@example.com` is used with a warning. Forced password change, profile completion and the EDC password/recovery key are unchanged. Advice: delete GM_PASSWORD from Render after first login.
10. **Sessions:** a small SQLite session store written in 01 (table `sessions`, no extra package, so nothing to compile). If SESSION_SECRET is missing a temporary random one is used with a warning.
11. **API:** `/api/v1/inmates`, `/blocks`, `/summary` only; no offence, court, case no., sentence, dates of release, NIN, phone, email, photo, documents, transfers or releases.
12. **Welfare** is deliberately simple: deposit, spending (cannot exceed balance), printable receipt and statement.
13. **Cells:** each cell is one record (prefix CEL) with capacity; Vacant/Occupied is kept in step automatically; Reserved and Under Maintenance are manual. Admissions into a full cell are refused.
14. **Transfers:** request (CTL/DCT/CCO/LCL) → approve/reject (CTL/DCT only) → complete (CTL/DCT/CCO). Block transfers move the inmate; "to another command" marks the inmate transferred out.
15. **Theme:** "Navy / Khaki & Gold" is the default theme in the existing Appearance manager; a dark theme is also seeded.
16. **Notifications** use a simple `NOT-<time>` id (they are not registration numbers). Registration numbers use one atomic counter per prefix and year (`counters` key `PREFIX:YEAR`).
17. Files renamed: 04-gm-executive.js keeps its name (internal only); 08, 10, 13, 14, 15 were renamed as above. Routes were renamed per the Mapping sheet (`/patients`→`/inmates`, `/wards`→`/blocks`, `/payments`→`/welfare`, `/rounds`→`/inspections`, `/equipment`→`/assets`, `/gm/...`→`/controller/...`).
18. Known pre-existing behaviour left as is: language choice is held in a module-level variable per request in 01 (works, but not concurrency-clean); backup/restore (21) and EDC explorer (18) are Controller/ICT only.

## Grep sweep (backend, frontend, docs, comments, manifest)
Pattern (case-insensitive, whole words): hospital, asibiti, "marasa lafiya", patient(s), ward(s), doctor(s), nurse(s), consultant(s), MDCN, NMCN, blood group, genotype, umazunn, umz, billing, payment(s) → **0 matches**. ("Warder" is the Roles-sheet title for CUS, so the sweep uses whole-word `ward`.) "Medical Officer" and "Receipt" (welfare receipts) are intentional.
