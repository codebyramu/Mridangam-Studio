# Mridangam Studio

An installable, one-owner iPhone web app for students, five account ledgers, classes, attendance, fees, calendar reports, and Excel export. The React + TypeScript + Vite frontend and the reminder API deploy together as **one Cloudflare Worker with Static Assets**. D1 holds only the owner's Web Push subscription and anonymous reminder metadata. Student names, contacts, attendance, fees, and payment history stay in an AES-256-GCM encrypted Dexie/IndexedDB vault on the device.

![Mobile dashboard preview](docs/mobile-preview.png)

## Local setup and tests

Node.js 20 or newer is required.

```bash
npm ci
npm test
npm run build
npm run test:push-cpu
npx wrangler deploy --dry-run --outdir /tmp/mridangam-worker-check
```

For a full local Worker test, generate temporary VAPID keys and a token with `node scripts/generate-vapid.mjs`, copy `.dev.vars.example` to `.dev.vars`, and replace its example values. `.dev.vars` is ignored by Git. Then run:

```bash
npm run db:migrate:local
npm run worker:dev
```

Open `http://localhost:8787`. Use the same `ADMIN_TOKEN` in the app's Settings to test the local API. The frontend and API share one origin, so no backend URL is entered in the app. The test notification button needs a real browser push subscription; closed-app delivery must be checked on an installed iPhone after deployment.

## Features and billing rules

- Seven main sections: Home, BankAcc1–5, Attendance.
- Individual student profiles, fees, currencies, and account assignments. Add and edit students, delete profiles without history, or archive profiles with payment or attendance history. Rename all five account labels.
- Recurring and one-time classes; schedule editing starts a new version from an effective date while recorded attendance stays with the old schedule (and one-off edits update in place). Mark individual Present/Absent, **Mark all present**, **Mark all absent**, **No class** (cancels without reducing attendance % or billing per-class fees), **No class today**, and reschedule.
- Manual payment entry, partial payments, and immutable account attribution. Mistaken payments are **voided with a reason** and remain in the ledger.
- Monthly income by currency, pending-fee views, a class calendar, and local `.xlsx` export.
- Passwordless daily opening with a nonextractable device key stored by IndexedDB. Encrypted backup export provides a separate recovery key; both are required for restore. Existing passphrase vaults have a one-time migration screen.
- Generic **after-class** attendance reminders (default: starts immediately after a class ends, repeats every 5 minutes for up to 2 hours until all active students are marked or **No class** is clicked) plus monthly fee Web Push notifications. Offline reminder cancellations remain in the encrypted vault and synchronize when the app opens and reconnects.

Different currencies are reported separately. Monthly fees are treated as due for that month. Per-class fees are estimated from scheduled lessons up to the current date, excluding cancelled lessons. Confirm these billing rules with the teacher before treating pending figures as final invoices. Payment income comes from the actual payment ledger, not the student's current account assignment.

## Free-tier architecture

| Component | Use | Current free-tier fit |
| --- | --- | --- |
| Workers Static Assets | PWA HTML, JS, CSS, icons | Static requests are free and unlimited. |
| Worker API and Cron | Authenticated subscription, sync, test push, 5-minute checks | One owner and 288 scheduled checks per day are far below the current 100,000 daily Worker request allowance (and within the 5 free Cron Triggers limit). |
| D1 | One device subscription and one JSON row of opaque reminders | 288 daily row reads are far below current free limits (5M reads/day, 100k writes/day). |
| Web Push | Generic APNs notification | Apple does not require Developer Program membership for Home Screen web push. |

Sources: [Workers Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [WebKit web push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). The deployment uses a free `workers.dev` subdomain and no paid service. The current free tier does not have a scheduled expiration, but it is a quota, not a promise of infinite service: limits and availability can change. Keep the Cloudflare account on its free plan and monitor failures.

The Cron Trigger is `*/5 * * * *` (UTC), checking every 5 minutes. By default, no notifications are sent during class; as soon as a class finishes (`end` time) and attendance is still pending, generic `after-class` push alerts become due every 5 minutes (for up to 2 hours, configurable in Settings) until attendance is completed or **No class** is tapped. Notifications are grouped when multiple reminders are due, so the teacher receives at most one generic push per 5-minute check. A failed push is retried; an expired (404/410) subscription is removed. A compare-and-swap claim removes due reminders before sending so overlapping Cron invocations do not duplicate them. The server accepts only opaque IDs, timestamps, and reminder types. Test pushes are throttled to one per minute.

The [local Web Push CPU benchmark](docs/push-cpu-benchmark.json) exercises 100 encrypted VAPID payloads and fails if its 95th percentile reaches the current 10 ms free Cron limit. This is a screening test; Cloudflare's actual scheduled-invocation CPU metric still needs verification after an approved deployment.

## Cloudflare deployment commands — run only after approval

The app is **not deployed**. The user explicitly requested testing and approval before publication. These commands are the prepared deployment procedure:

1. Sign in to a free Cloudflare account and create the only D1 database:

   ```bash
   npx wrangler login
   npx wrangler d1 create mridangam-reminders
   ```

2. Copy the database ID from the output into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`. Apply the two numbered migrations:

   ```bash
   npm run db:migrate:remote
   ```

3. Generate VAPID credentials and a random owner token locally:

   ```bash
   node scripts/generate-vapid.mjs
   cp .prod.vars.example .prod.vars
   ```

   Edit the ignored `.prod.vars` file with the four generated values. Set `VAPID_SUBJECT` to a contact URI such as `mailto:owner@example.com`. Do not put private keys in `src/`, `public/`, `dist/`, URLs, or Git. The production Worker uses its own origin, so `APP_ORIGIN` is unnecessary.

4. Deploy the Worker, static assets, and required secrets in one approved operation:

   ```bash
   npm run worker:deploy
   ```

   This script builds the app, validates that `.prod.vars` has generated credentials, and runs `wrangler deploy --secrets-file .prod.vars`. Keep a private copy of the owner token for iPhone setup. Delete the local `.prod.vars` after securely storing the credentials; Wrangler keeps the deployed secrets encrypted.

5. Open the returned `https://...workers.dev` URL on the teacher's iPhone in Safari. Tap **Share → Add to Home Screen**, then open the installed app. Create the studio without a daily password, enter `ADMIN_TOKEN` once in Settings, save, tap **Enable notifications**, and allow permission. Tap **Send test notification**, lock the iPhone, and confirm the generic push arrives. Check that marking attendance cancels future reminders after sync.

6. In Cloudflare's Worker metrics, inspect the CPU time of scheduled invocations and verify it stays within the current **10 ms free Cron CPU limit**. `npm run test:push-cpu` benchmarks VAPID encryption locally, but it does not substitute for this Cloudflare measurement. Keep the service on the free plan; stop using live reminders if the CPU limit causes failed Cron runs.

## Privacy and operational limits

The static application code is public, but the owner data is encrypted before local storage. The API requires a high-entropy bearer token. This is a one-time notification setup credential, not a daily app password; a public Worker cannot safely accept anonymous device registration. Its registration endpoint keeps one active device subscription. Endpoint validation limits outgoing push requests to known push-service domains. There are no analytics, ads, trackers, bank credentials, remote student database, or student-facing accounts.

The vault is local to one browser installation. Losing the phone, deleting the Home Screen app, or clearing its storage can destroy the only copy. Export encrypted backups frequently, save each recovery key separately from its backup, and test restore. A backup without its recovery key cannot be opened. Excel files are **not encrypted**. The app opens directly on this device; its phone screen lock is the main access barrier. The IndexedDB key protects stored bytes but any script running in the app origin can use it. It is a PWA, so it does not provide native Face ID or offline background local notifications. Push requires internet access and can be silenced by Focus. Offline cancellations synchronize when the app is reopened with connectivity; already delivered notifications cannot be recalled.
