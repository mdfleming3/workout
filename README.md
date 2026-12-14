# Workout

A mobile-first workout log for Strength A/B/C and daily mobility. Confirmed workouts are appended to a Google Sheet through an Apps Script web app. It is built the same way as Daybook: plain HTML, no framework, no build step, and the same look.

**App:** <https://mdfleming3.github.io/workout/> (once this repo is pushed to GitHub as `workout` and Pages is set to **GitHub Actions**). Open it in Safari on the iPhone, then use Share > Add to Home Screen.

- `client/index.html`: the whole app (styles and script inline). State lives in `localStorage`.
- `client/manifest.webmanifest`, `client/icons/`: home-screen install.
- `.github/workflows/pages.yml`: publishes `client/` on every push to `main` that touches it.
- `tools/serve.ps1`: a local test server at http://localhost:8766/.
- `tools/voice/`: re-records the Yoga Nidra voice after the script changes. It needs Node.js. Run `npm install` there once, then `node render.mjs ../../client`. It reads the script from `index.html`, records new or changed lines with Kokoro (the model, ~300 MB, downloads on first run), deletes clips no longer used, and rewrites `client/voice/manifest.json`.

## Screens

- `#/` **Today**: tabs for Strength A, B, C and Mobility. It opens on the scheduled workout (Tue = A, Thu = B, Sat = C) and on Mobility on other days (Wed = optional pickleball, Mon/Fri/Sun = rest). Each tab has its own Confirm button.
- **Nidra** (on Today): guided Yoga Nidra for 15, 20, 30 or 45 minutes. A recorded voice (Kokoro's free "Michael" neural voice, pre-recorded as MP3s in `client/voice/`) reads the script (settling, resolve, rotation of awareness, breath, then opposite feelings and visualization from 20 min, inner space from 30 min, two rotation rounds at 45 min, resolve, return); any line without a clip falls back to the phone's built-in voice. Underneath is a warm drone chord that drifts between related chords, with a hall reverb and nothing looping, plus a binaural tone at 196 Hz whose beat glides from 10 Hz to 6 Hz (theta) and back up to 9 Hz for the return. Use headphones, and on iPhone turn off Silent mode (it mutes the sound); **Test voice** checks the voice first. The session timer runs on the real clock and restarts the ambience if iPhone interrupts it; a faint line at the bottom of the dark screen shows the ambience and voice status. The screen stays on and goes dark; leaving the app pauses the session. It is logged when it finishes or you end it (not if under a minute).
- `#/days`: past sessions saved on this device.
- `#/settings`: the Apps Script URL.

## What gets sent

Confirming a tab POSTs one JSON body (as `text/plain`, so there is no CORS preflight). A strength tab sends only `strength` rows; the Mobility tab sends only `mobility` rows:

```json
{ "id": "<uuid>", "date": "2026-12-15", "day": "Strength A",
  "strength": [ { "pattern": "Hinge", "exercise": "RDL", "sets": "3", "reps": "8–10", "weight": "50", "weight_basis": "per DB", "notes": "" } ],
  "mobility": [] }

{ "id": "<uuid>", "date": "2026-12-15", "day": "Mobility", "strength": [],
  "mobility": [ { "pattern": "Ankle", "exercise": "Ankle CARs", "completed": true } ] }
```

- Strength: only checked patterns are sent ("Not programmed" ones never are). The **Strength** tab gets one row per exercise.
- Mobility: every mobility exercise is sent with `completed` true or false. The **Mobility** tab has one row per date and one TRUE/FALSE column per exercise; `pattern` is not written. An exercise logged for the first time gets a new column. Logging the same date again updates that row, and an exercise stays TRUE once it was TRUE that day.
- Yoga Nidra sends `"day": "Yoga Nidra"` and `"nidra": { "length": 20, "minutes": 20, "finished": true }`. The **Nidra** tab gets one row: date, length_min, minutes, finished.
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
 * Workout log: writes confirmed workouts to the Strength, Mobility and Nidra tabs.
 * Strength: one row per exercise. Mobility: one row per date, one TRUE/FALSE column per exercise.
 * Nidra: one row per Yoga Nidra session.
 * The app POSTs JSON as text/plain (Apps Script cannot answer CORS preflights).
 */
var SHEET_ID = '1DGqTt8dVcnMaBu7GG-wTQ7-U0zw8KgF52Hz53ULKGJI';

var TABS = {
  Strength: ['date', 'day', 'pattern', 'exercise', 'sets', 'reps', 'weight', 'weight_basis', 'notes'],
  Mobility: ['date'], // exercise columns are added as they are first logged
  Nidra: ['date', 'length_min', 'minutes', 'finished']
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
    // A retried POST that already went through is acknowledged, not written twice.
    var cache = CacheService.getScriptCache();
    var seenKey = body.id ? 'done:' + String(body.id).slice(0, 64) : '';
    if (seenKey && cache.get(seenKey)) return json_({ ok: true, duplicate: true });

    var ss = SpreadsheetApp.openById(SHEET_ID);
    var date = clean_(body.date), day = clean_(body.day);
    var strength = (body.strength || []).map(function (r) {
      return [date, day, clean_(r.pattern), clean_(r.exercise), clean_(r.sets),
        clean_(r.reps), clean_(r.weight), clean_(r.weight_basis), clean_(r.notes)];
    });
    if (strength.length) {
      var st = tab_(ss, 'Strength');
      st.getRange(st.getLastRow() + 1, 1, strength.length, TABS.Strength.length).setValues(strength);
    }
    var mobility = mobility_(ss, date, body.mobility || []);
    var nidra = 0;
    if (body.nidra) {
      tab_(ss, 'Nidra').appendRow([date, num_(body.nidra.length), num_(body.nidra.minutes), body.nidra.finished === true]);
      nidra = 1;
    }

    if (seenKey) cache.put(seenKey, '1', 21600); // 6 hours
    return json_({ ok: true, strength: strength.length, mobility: mobility, nidra: nidra });
  } catch (err) {
    return json_({ ok: false, error: 'server', message: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/**
 * One row per date. A new exercise gets a new column at the end. Logging the same date
 * again updates that row: an exercise stays TRUE once it has been TRUE that day.
 */
function mobility_(ss, date, items) {
  if (!items.length || !date) return 0;
  var sh = tab_(ss, 'Mobility');
  var header = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  items.forEach(function (r) {
    var name = clean_(r.exercise);
    if (name && header.indexOf(name) < 0) {
      header.push(name);
      sh.getRange(1, header.length).setValue(name);
    }
  });

  var tz = ss.getSpreadsheetTimeZone();
  var last = sh.getLastRow(), rowNum = 0;
  if (last > 1) {
    var dates = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < dates.length; i++) {
      var v = dates[i][0];
      var d = v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v);
      if (d === date) { rowNum = i + 2; break; }
    }
  }

  var row = rowNum
    ? sh.getRange(rowNum, 1, 1, header.length).getValues()[0]
    : header.map(function () { return ''; });
  row[0] = date;
  items.forEach(function (r) {
    var col = header.indexOf(clean_(r.exercise));
    if (col > 0) row[col] = row[col] === true || r.completed === true;
  });
  sh.getRange(rowNum || last + 1, 1, 1, header.length).setValues([row]);
  return 1;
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

/** A number, or blank if it isn't one. */
function num_(v) {
  var n = Number(v);
  return v !== '' && v !== null && isFinite(n) ? n : '';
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

The exercise lists, the schedule and the mobility table are constants near the top of the script in `client/index.html`:

- `LIBRARY`: the exercises offered for each pattern, as `[name, basis]` with basis `"per DB" | "total" | "BW" | "band"`. Every day offers the whole list for every pattern. Hypertrophy #1 and #2 share the `Hypertrophy` list, and #2 hides whatever #1 is set to.
- `DEFAULTS`: the starting sets and reps for each day (A, B, C) and pattern. After an exercise has been logged once, its last sets, reps and weight are used instead.
- `SCHEDULE`: which tab opens on each weekday (Tue A, Thu B, Sat C, otherwise Mobility).
- `MOBILITY`: the mobility checklist.
