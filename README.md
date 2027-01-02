# Generators

Website replacing the "V2 - Generators Diesel/Kwh" Google Sheet: daily meter readings, diesel deliveries, service log, generator health, stock reconciliation and monthly report.

## What it does

- **Daily entry**: one screen per site and day. Shows the previous meter value, the difference as you type, warns when a meter goes down, and a 14-day strip (manager) shows which days are complete, incomplete, missing or a day off. Every Sunday is a day off by default. An employee sees only today and the days that were missed in the last 30 days; on a missed day they either enter the readings or mark **No reading taken this day** (day off, holiday), which a manager can remove. Saving on a missed day asks for confirmation first, so today's readings are not saved under an older day by mistake. Once a tank level or a generator is saved, an employee sees it as **Submitted** with its values, not as fields again; when the whole site is submitted the Save button is gone. A manager sees the same, with an **Edit** button that brings the fields back to correct a value.
- **Daily view** (`/daily`, manager and monitor): one screen made for a phone, look only. Diesel in stock and days left, each site's tank and whether today's readings are entered, the last day entered, what needs attention (diesel to order, services due, missed days, problems reported, entries to fix), the running cycle and the last 7 days. It refreshes itself every 5 minutes. It is the only screen of a monitor: opening the site, in any way, lands on it, and nothing on it leads to the other screens. A manager opens it with **Phone view** in the menu; for a manager, **Full site** at the bottom goes back to the normal screens. Opened through the portal, **All apps** at the top goes back to the portal, to open another app.
- **Dashboard**: energy, diesel, efficiency and cost of the current cycle, tank gauge with "days of diesel left", then one card per subject, each opening its page when clicked: **Maintenance** (hours left before the oil, Marwaha and Sebabet change of every generator) opens Health, **Today's readings** (what is entered today, per site and generator) opens Readings and sits alone at the top, above Maintenance, until every site is complete for the day, **Deliveries** (the last ones, with **Add delivery**) opens Deliveries, and for a manager **Data checks** opens Checks. Charts of the last 30 days below.
- **Readings, Deliveries, Services**: the history, with filters. Deliveries is in the menu. Readings opens from its dashboard card and Services from **Service log** in Health. A generator with no reading saved yet is listed at the top of Readings as "No reading entered yet". Every screen has an **Export CSV** button (opens in Excel).
- **Health**: oil / Marwaha / Sebabet countdown per generator, with an estimated number of days left. **Add service** (at the top, or under a generator to have it already chosen) records a change and restarts its countdown.
- **Checks** (manager): everything that looks wrong, found automatically: missing days, meter going down, tank level rising without a delivery, more hours than the time elapsed, more kWh than the capacity allows, delivery without price, service overdue, cycle closed without physical check. A manager answers each line, on the Checks page or on the day itself in Daily entry: **Normal** (not a mistake: the line leaves the list and stops counting, and can be found again with the Answer filter; with an optional note saying why) or **Needs edit** (the line stays, marked, until the entry is corrected, with an optional note saying what to correct); the note shows under the line. The answer never changes how a reading is counted. The number next to Checks in the menu is the number of lines of the last 30 days not answered Normal, plus the open problem reports.
- **Broken kWh meter** (manager): when a kWh meter shows wrong values until it is repaired, mark it once, from a line of Checks (**Meter broken**) or in Settings > Sites & generators. From the first wrong day until the repair, the kWh typed are kept but not used: each day the site is counted at 3.5 kWh per litre of diesel burned, the working meters keep what they measured and the rest is shared between the broken ones by hours run (on a day without a tank level: hours run × the generator's usual kW, or a kW typed on the period). Estimates are shown with ≈, and those days leave Checks. **Mark as repaired** gives the first day the meter is right again. The database needs `supabase/schema.sql` run again once for this.
- **Report a problem**: an employee cannot change a saved value, but can send a note to the manager, who sees it in Checks.
- **Stock**: reconciliation per cycle, and a **Close cycle** button (physical check + end date + opens the next cycle).
- **Monthly report**: per site and per generator, cycle-by-cycle comparison with a chart, printable.
- **Settings** (manager; called Admin before): add a site or a generator, sites, generators, tank size and order level, cycles, users, Excel import, backup and restore, and a **change history** of every correction and deletion.
- **Always up to date**: what someone else enters shows up by itself within a minute, on every screen, without reloading the page. Nothing is redrawn while a form is open or a field is being filled.
- **On a phone**: open the site, then "Add to Home Screen": it behaves like an app. Added from the Daily view, the icon opens the Daily view.

## Access levels

| | Employee | Monitor | Manager |
|---|---|---|---|
| Daily view (`/daily`) | no | see | see |
| Dashboard, Readings, Deliveries, Services, Health (incl. prices) | see | no | see |
| Add daily readings, deliveries, services | yes | no | yes |
| Report a problem | yes | no | yes |
| Send an alert to the team | no | no | yes |
| Correct or delete an entry | no | no | yes |
| Checks, Stock, Monthly report | no | no | yes |
| Settings: sites, generators, cycles, users, import, backup, change history | no | no | yes |

What the database itself enforces (`supabase/schema.sql`), even for someone who bypasses the site: an employee cannot change or delete anything, cannot add sites, cycles or users, cannot give themselves manager access, cannot import, cannot see the user list or the change history, and cannot sign an entry with someone else's name. A monitor (look only) reads everything a manager reads and cannot add, change or delete anything, cannot import and cannot manage accounts. A manager's corrections and deletions are always recorded in the change history.

What is only hidden on screen: Checks, Stock and Monthly report. They are built from readings and deliveries, which employees can see anyway, so a technical employee could rebuild those figures. The same goes for the Daily view: an employee who opens `/daily` is sent back to the site, but its numbers come from data they can already read. And for a monitor: the site only ever shows them the Daily view, but the database still lets their account read what a manager reads, so a technical monitor could read the rest without the site.

## Try it now (demo mode)

While `js/config.js` is empty the site runs in demo mode: sample data, stored in your browser only. Double-click `index.html`. Use the menu at the bottom left to switch between "manager", "monitor" and "employee". To see the Daily view, choose **Phone view** in the menu as manager, or switch to "monitor": a monitor only gets the Daily view, and switches back at the bottom of it. You can already test your real data: Settings → Import / backup.

## Go live (one time, about 30 minutes)

### 1. Create the database
1. Go to https://supabase.com, create an account, click **New project**. Pick any name, let it generate a database password (save it), choose the region closest to you.
2. Wait until the project is ready (1–2 minutes).

### 2. Create the tables and the rights
1. Open `supabase/schema.sql` in a text editor. At the very bottom, replace `YOUR_EMAIL_HERE` with your Google email, in lowercase. You become the first manager.
2. In Supabase: left menu **SQL Editor** → **New query** → paste the whole file → **Run**. It must answer "Success".

### 3. Connect the site to the database
1. In Supabase: **Project Settings** → **API** (or the **Connect** button at the top). Copy the **Project URL** and the **anon / publishable key**.
2. Open `js/config.js` and paste them between the quotes:
   ```js
   SUPABASE_URL: "https://xxxx.supabase.co",
   SUPABASE_ANON_KEY: "eyJ...",
   ```
   This key is meant to be public. Never paste the `service_role` / secret key here.

### 4. Put the site online
Simplest: go to https://app.netlify.com/drop and drag the whole `Generators` folder onto the page. You get an address like `https://something.netlify.app`. (GitHub Pages works too.) To update the site later, drag the folder again.

### 5. Allow sign-in from that address
In Supabase: **Authentication** → **URL Configuration**. Put your site address in **Site URL** and add it to **Redirect URLs**.

At this point the "sign-in link by email" already works. Sign in with the email you put in step 2.

### 6. Turn on "Sign in with Google"
1. In Supabase: **Authentication** → **Sign In / Providers** → **Google**. Keep this page open: it shows a **Callback URL**.
2. Go to https://console.cloud.google.com → create a project → **APIs & Services** → **OAuth consent screen** (External, fill in the app name and your email) → **Credentials** → **Create credentials** → **OAuth client ID** → type **Web application**. Under **Authorized redirect URIs**, paste the Callback URL from Supabase. Create.
3. Copy the **Client ID** and **Client secret** into the Supabase Google page, enable it, save.

### 7. Bring your history and your team
1. In Google Sheets: **File → Download → Microsoft Excel (.xlsx)**.
2. On the site: **Settings → Import / backup** → choose the file → check the counts → **Replace all data with this file**.
3. **Settings → Users & access** → **Add person**: the Google email of each employee, access "Employee".

## What changed compared with the sheet

- **Tank level is entered once per site per day**, not repeated on every generator row.
- **Diesel consumed** = previous level + deliveries since then − today's level. The sheet used the absolute difference between two levels, which counted a delivery as consumption.
- **Stock "Total consumed"** counts each tank once. The sheet summed the tank's consumption once per generator row (×2 at Mrah Ghanem, ×3 at Printania).
- **Maintenance countdowns** use the meter: hours used = current hours meter − meter at the service. Only when the meter was reset since the service does the site add up the daily hours instead.
- **A day without a tank level is not lost**: its kWh and hours are counted with the next tank level entered, and the diesel is shared over those days.
- **A truck that arrives after the day's reading** is recognised (the level did not rise that day, it rose the next) and counted in the next day.
- **Deliveries without a price** are left out of the average price instead of counting as free.
- **Two cycles of the same tank can never cover the same day**: the site and the database refuse it.
- **Import is all-or-nothing**: the file is checked first (dates, duplicates, overlapping cycles, negative values); if anything is wrong nothing is changed, and a backup of the current data is downloaded before replacing it.
- Unchanged: idle generators count 15 L/h and the rest is split by kWh; efficiency thresholds (≥3.4 optimal, ≥3 low load, below: check system, >4.5 meter error); alerts under 30 h; cycle found from the date.

## The device check

After the password, the person's own phone or computer answers once (Face ID, fingerprint or the computer's PIN), at the portal, for all their apps at once. So a stolen password alone opens nothing.

- **Who:** everyone, whatever their access level.
- **The switch** is on the portal's Users page, one per app: *Off* (nothing changes, it starts there), *Offered at sign-in* (people can set up their device, nothing is refused) and *Required*. Only the portal's owner account changes it, and *Required* only from a sign-in that passed the check.
- **Someone who forgot their PIN or changed phone:** a manager presses **Unblock** on the portal's Users page. The password alone is enough until midnight in Lebanon. **Reset** forgets the devices of a lost or stolen phone.
- **Where it is refused:** in the database. `app_role()` in `supabase/schema.sql` gives no role to a sign-in that did not pass, and every access right asks `app_role()`. A new table or function must ask it too: `tests/device-check.sql` tries every table.
- **Where the device's answer is checked:** `api/portal/device`, explained at the top of `api/_lib/device.js`. The same code is in the fuel station and in Electricity.
- **In an emergency** (the owner locked out), in Supabase > SQL Editor: `update public.portal_device_switch set mode = 'off' where id;`

To set it up:
1. Run `supabase/schema.sql` again in Supabase (SQL Editor). Until then the site works as before.
2. `SUPABASE_SECRET_KEY` must be set in Vercel (the same as for the notifications, below).

## Employee view

The owner can see the site exactly as an employee does, to try a change: on the portal, **Employee view**. Until they switch back (or for two hours), the database gives that sign-in an employee's rights and the pages follow; a yellow line at the bottom says so. What is saved meanwhile is real.

- **Who:** only the portal's owner account, on the browser where they switched. Their role in the list of people is never changed.
- **Where:** `app_role()` in `supabase/schema.sql` answers "employee" for that sign-in. `tests/employee-view.sql` compares what it can read, add, change and delete with a real employee, table by table.

To set it up: run `supabase/schema.sql` again in Supabase (SQL Editor). Until then the site works as before.

## Notifications on a phone

Managers and monitors get a notification by themselves when:
- a service is within 24 h of running, and once more when it is late (oil, marwaha, sebabet);
- a tank holds less than 1,000 L.

A service with nothing in the service log sends nothing until one is entered. Each thing is said once; it can be said again after the service is done or the tank is filled. The site looks twice a day (05:00 and 14:00 UTC).

Each person turns them on once per phone or computer, in the portal ("Turn on notifications"). To set it up:
1. Run `supabase/schema.sql` again in Supabase (SQL Editor).
2. In Vercel > this project > Settings > Environment Variables, add `SUPABASE_SECRET_KEY` (Supabase > Project Settings > API keys > secret key), `CRON_SECRET` (any long random text), and `NEXT_PUBLIC_VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` with the same values as in the Station Mezout project.
3. Redeploy.

**Send alert** (Checks page, on a service that is overdue): a manager tells the team right away, with a message they can change first. It shows on top of the screen of everyone who has Generators open, employees included, within about 30 seconds, until they press OK (12 hours at most). Everyone who turned notifications on, employees included, also gets a notification on that phone or computer, even with the app closed. Employees get only these, not the automatic ones above. To set it up, run `supabase/schema.sql` again; the phones use the settings above.

The two limits are at the top of `js/calc.js` (`ALERT_SERVICE_H`, `ALERT_DIESEL_L`).

## What the site may load (protection against injected scripts)

`vercel.json` sends a `Content-Security-Policy` header with every page. The browser then refuses any script that is not on its list, so a script slipped into a page cannot run or call out:

- Scripts: this site's own files in `js/`, which include the Supabase library (`js/vendor/`, see "Supabase library files" below), and the Excel reader from `cdn.sheetjs.com` (`js/import.js`). Nothing else, and no script written inside a page: that is why `js/theme.js` and `js/boot.js` are files.
- Network: this site and its Supabase project only.

Keep it in step when one of these changes:

- the Supabase address in `js/config.js` → the same address in `connect-src`;
- the address or version of the Excel reader in `js/import.js` → `script-src`. Open the site with the browser console after a change: a blocked file is named there in red;
- a new `<script>` in a page must be a file (`<script src="...">`), and buttons get their action from the JS files, not from `onclick="..."` in the HTML.

`vercel.json` also sends anyone who opens the old address (`generators-one.vercel.app`) to the same page on `generators.station-aoun.com`. The scheduler's own route (`/api/cron/*`) is left out.

## Supabase library files

The Supabase library is not fetched from a CDN: the site serves its own copy, two files in `js/vendor/`, loaded by `init()` in `js/store.js`. An update happens only when these files are replaced here.

- `js/vendor/supabase-ssr.js`: used when the site is opened under the company domain (the login shared with the portal). It is `createBrowserClient` of `@supabase/ssr` 0.12.7, in one file with everything it needs: `@supabase/supabase-js` 2.116.0, `cookie` 1.1.1, `tslib` 2.8.1, `iceberg-js` 0.8.1.
- `js/vendor/supabase.js`: used on any other address (this site's own login page). It is the browser file of `@supabase/supabase-js` 2.116.0, copied as it is.

To refresh them, in an empty folder outside this one (needs Node). Change the version numbers as wanted, in the commands and in the comment line the fourth command writes at the top of the file, and keep the same `supabase-js` version in both files:

```bash
npm init -y
npm install --ignore-scripts --save-exact @supabase/ssr@0.12.7 @supabase/supabase-js@2.116.0 cookie@1.1.1 iceberg-js@0.8.1 esbuild@0.28.1
echo "export { createBrowserClient } from '@supabase/ssr';" > entry.mjs
npx esbuild entry.mjs --bundle --format=esm --platform=browser --target=es2020 --minify '--banner:js=// @supabase/ssr 0.12.7 with @supabase/supabase-js 2.116.0 and cookie 1.1.1 (MIT licence), in one file. Made as README.md says, "Supabase library files".' --outfile=supabase-ssr.js
cp node_modules/@supabase/supabase-js/dist/umd/supabase.js supabase.js
```

Copy the two files to `js/vendor/`, then update the numbers in this section and in the comment at the top of `js/store.js`. Before merging, open the site with the browser console in both ways (its own login page, and under the company domain).

## Tests

```bash
npm test
```
Checks the calculations against rows of the original sheet (27-28 Feb 2026) and the corrected cases.

```bash
bash tests/run-rights-test.sh
```
Creates a throwaway local Postgres, loads `supabase/schema.sql` and checks what a stranger, an employee and a manager can and cannot do, then the device check (`tests/device-check.sql`) and the employee view (`tests/employee-view.sql`). Needs Postgres installed.

The device check in a real browser, with the portal and the other apps: `npm run e2e` in the portal's repository (`GENERATORS_DIR=../<this folder>` to try a branch).

## Files

- `index.html`, `css/`, `js/` – the site (no build step).
- `daily/index.html`, `js/daily.js`, `daily.webmanifest` – the Daily view (the phone view of managers and monitors).
- `js/config.js` – database connection.
- `js/vendor/` – the Supabase library, kept on the site (see "Supabase library files").
- `vercel.json` – hosting settings: the notification schedule, the security headers and the redirect from the old address.
- `api/cron/alerts.js`, `api/_lib/alerts.js` – the phone notifications (`npm install` once to run their test).
- `api/portal/device/`, `api/_lib/device.js` – the device check; `api/portal/accounts/` – the accounts, for the portal's Users page.
- `api/team-alert.js`, `js/team-alert.js` – the alerts a manager sends: sending, and showing them on open screens.
- `supabase/schema.sql` – tables, access rights, device check, change history.
- `tests/` – automated checks.
