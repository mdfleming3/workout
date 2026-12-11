# Workout

A mobile-first workout log for Strength A/B/C and daily mobility. Confirmed workouts are appended to a Google Sheet through an Apps Script web app. It is built the same way as Daybook: plain HTML, no framework, no build step, and the same look.

**App:** <https://mdfleming3.github.io/workout/> (once this repo is pushed to GitHub as `workout` and Pages is set to **GitHub Actions**). Open it in Safari on the iPhone, then use Share > Add to Home Screen.

- `client/index.html`: the whole app (styles and script inline). State lives in `localStorage`.
- `client/manifest.webmanifest`, `client/icons/`: home-screen install.
- `.github/workflows/pages.yml`: publishes `client/` on every push to `main` that touches it.
- `tools/serve.ps1`: a local test server at http://localhost:8766/.

## Screens

- `#/` **Today**: tabs for Strength A, B, C and Mobility. It opens on the scheduled workout (Tue = A, Thu = B, Sat = C) and on Mobility on other days (Wed = optional pickleball, Mon/Fri/Sun = rest). Each tab has its own Confirm button.
- `#/days`: past sessions saved on this device.
- `#/settings`: the Apps Script URL.

## What gets sent

Confirming a tab POSTs one JSON body (as `text/plain`, so there is no CORS preflight). A strength tab sends only `strength` rows; the Mobility tab sends only `mobility` rows:

```json
{ "id": "<uuid>", "date": "2026-12-15", "day": "Strength A",
  "strength": [ { "pattern": "Hinge", "exercise": "RDL", "equipment": "either", "sets": "3",
                  "reps": "8–10", "weight": "50", "weight_basis": "per DB", "notes": "" } ],
  "mobility": [] }

{ "id": "<uuid>", "date": "2026-12-15", "day": "Mobility", "strength": [],
  "mobility": [ { "pattern": "Ankle", "exercise": "Ankle CARs", "completed": true } ] }
```

- Strength rows: only checked patterns. "Not programmed" patterns are never sent. `equipment` is the option's tag from the plan (home, gym or either).
- Mobility rows: one per mobility exercise (every exercise, every time), with `completed` TRUE or FALSE.
- `day` is the tab confirmed: `Strength A`, `Strength B`, `Strength C` or `Mobility`.
- If the POST fails, the workout stays queued in `localStorage` and is retried the next time the app opens or comes back online. The `id` lets the script skip a retry that already went through.

## Apps Script setup

1. Go to <https://script.google.com> and click **New project**. Name it **Workout log**.
2. Replace `Code.gs` with the script below and press **Ctrl+S**.
3. Choose `setup` in the function list and click **Run**. Grant access (it needs your spreadsheets). This adds the **Strength** and **Mobility** tabs if they are missing.
4. **Deploy > New deployment** > type **Web app**. Execute as: **Me**. Who has access: **Anyone**. Click **Deploy** and copy the URL ending in `/exec`.
5. In the app, open **Settings**, paste the URL, and tap **Save**.

After any change to the script: **Deploy > Manage deployments** > pencil > Version **New version** > **Deploy**. The URL stays the same.

Unlike Daybook, there is no token: anyone who has the `/exec` URL can append rows to these two tabs (and nothing else). Keep the URL private.

```javascript
/**
 * Workout log: appends confirmed workouts to the Strength and Mobility tabs.
 * The app POSTs JSON as text/plain (Apps Script cannot answer CORS preflights).
 */
var SHEET_ID = '1DGqTt8dVcnMaBu7GG-wTQ7-U0zw8KgF52Hz53ULKGJI';

var TABS = {
  Strength: ['date', 'day', 'pattern', 'exercise', 'equipment', 'sets', 'reps', 'weight', 'weight_basis', 'notes'],
  Mobility: ['date', 'pattern', 'exercise', 'completed']
};

function doGet() {
  // Health check only.
  return json_({ ok: true, app: 'workout' });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e && e.postData && e.postData.contents || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // A retried POST that already went through is acknowledged, not appended twice.
    var cache = CacheService.getScriptCache();
    var seenKey = body.id ? 'done:' + String(body.id).slice(0, 64) : '';
    if (seenKey && cache.get(seenKey)) return json_({ ok: true, duplicate: true });

    var ss = SpreadsheetApp.openById(SHEET_ID);
    var date = clean_(body.date), day = clean_(body.day);
    var strength = (body.strength || []).map(function (r) {
      return [date, day, clean_(r.pattern), clean_(r.exercise), clean_(r.equipment), clean_(r.sets),
        clean_(r.reps), clean_(r.weight), clean_(r.weight_basis), clean_(r.notes)];
    });
    var mobility = (body.mobility || []).map(function (r) {
      return [date, clean_(r.pattern), clean_(r.exercise), r.completed === true];
    });
    append_(ss, 'Strength', strength);
    append_(ss, 'Mobility', mobility);

    if (seenKey) cache.put(seenKey, '1', 21600); // 6 hours
    return json_({ ok: true, strength: strength.length, mobility: mobility.length });
  } catch (err) {
    return json_({ ok: false, error: 'server', message: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Run once by hand: creates the tabs and header rows if they are missing. */
function setup() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  Object.keys(TABS).forEach(function (name) { tab_(ss, name); });
}

function tab_(ss, name) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(TABS[name]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function append_(ss, name, rows) {
  if (!rows.length) return;
  var sh = tab_(ss, name);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, TABS[name].length).setValues(rows);
}

/** Plain text, never a formula. */
function clean_(v) {
  var s = v === null || v === undefined ? '' : String(v).slice(0, 1000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
```

## Changing the program

The schedule, the strength options and the mobility table are constants near the top of the script in `client/index.html` (`STRENGTH`, `SCHEDULE`, `MOBILITY`). Each option is `{ name, equipment: "home" | "gym" | "either", sets, reps, weight, basis: "per DB" | "total" | "BW" | "band" }`. A pattern set to `null` shows as "Not programmed". `LIBRARY` adds extra exercises to every programmed pattern; Hypertrophy #1 and #2 share one list, and #2 hides whatever #1 is set to.
