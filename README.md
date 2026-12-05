# Motorsport Calendar

F1, F2, F3 and rally championship dates in one calendar that works on phones and laptops.

## Files

| File | What it is |
|---|---|
| `index.html` | The whole app, with all current dates built in |
| `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png`, `favicon-32.png` | App name and icons used by "Add to Home Screen". `icon-maskable-512.png` has extra margin so Android can crop it to a circle |
| `scripts/build-calendars.mjs` | Makes the calendar subscription files from the events in `index.html`. GitHub runs it on every upload |
| `.github/workflows/publish.yml` | Tells GitHub to run that script and publish the site each time you upload |
| `sw.js` | Keeps a copy on your device so the calendar opens without signal, and makes sure the newest version loads when you're online |

## How publishing works

The site is live at https://bsalter36-bit.github.io/motorsport-calendar/ and publishes itself with GitHub Actions.

- **Settings → Pages → Source** must be set to **GitHub Actions**, not "Deploy from a branch". This is what makes the calendar subscription files.
- Every upload starts **Publish site and calendars** in the **Actions** tab. Its first job, **build**, checks the events and makes the calendar files; its second, **deploy**, publishes the site. A green tick means it's live, usually within a couple of minutes. If publishing hiccups, it waits 30 seconds and tries once more by itself.
- **To update dates, upload a new `index.html`.** That's all. The site and every calendar file update together.
- Before publishing, the build checks every event: real dates, end not before start, known championship and status, no repeated `id`, and links that are proper web addresses. If anything fails, the Actions run shows a red cross listing each problem, and the live site keeps its previous version until it's fixed.

**Setting up a new copy from scratch:** upload all the files, including the `scripts` and `.github/workflows` folders. The `.github` folder is hidden on most computers, so create `.github/workflows/publish.yml` with **Add file → Create new file** instead. Then set **Settings → Pages → Source** to **GitHub Actions**.

## On your phone

On iPhone, open the site in Safari, tap **Share → Add to Home Screen**. On Android, open it in Chrome and choose **Install app**.

On **Events**, the shortcuts above the list show **Weekend** (this weekend from Friday to Sunday, or the coming one midweek), **30 days**, **Upcoming** or **All year**.

## Calendar subscriptions

The calendar button at the top asks how you want the events shown on screen: **download** them once (a file that won't change), or **subscribe** so dates keep themselves up to date. Under **Series → Subscribe in your calendar app**, anyone can also subscribe to one calendar per championship, or to everything. Subscribed calendars update by themselves when dates change. iPhones check every few hours; Google Calendar can take up to a day. The app only shows the Subscribe buttons once it has found the published calendar files, so seeing them confirms the feeds are live.

The feeds are at `https://bsalter36-bit.github.io/motorsport-calendar/calendars/<series>.ics`, for example `all.ics`, `f1.ics` or `brc.ics`. They're made from the dates built into `index.html`. If the shared Google Sheet below is set up later, the build script needs extending to read the sheet, or the feeds will keep showing the built-in dates.

## Optional: edit dates in a Google Sheet

With this set up, anyone you give edit access to the sheet can add or change events, and every viewer sees the change the next time they open the site (allow up to about 5 minutes for Google to publish it). Viewers never need an account.

1. In the app, open **Series** and tap **Download all events as a spreadsheet**. Then create a Google Sheet and use **File → Import** to bring that file in. Always make it fresh from the app, so the sheet starts with every event.
2. Choose **File → Share → Publish to web**, pick the sheet tab, choose **Comma-separated values (.csv)**, then **Publish** and copy the link.
3. Open `index.html` in GitHub (pencil icon to edit) and find `CONFIG` near the top of the script:
   - paste the published link into `DATA_URL`
   - paste the sheet's normal editing link into `ADD_EVENT_URL` (this makes the **+** button open the sheet)
4. Commit the change.

### Sheet columns

| Column | Example | Notes |
|---|---|---|
| `id` | `brc-2027-05-28-brc-r3-jim-clark` | The event's permanent ID, so shared links and subscribed calendars keep finding it. Never change it, even when the date or name changes. For a new event, type your own: lowercase letters, numbers and hyphens, such as `brc-2027-new-rally`. If you leave it blank the app makes one from the date and name, but that one changes if you edit either later |
| `catCode` | `BRC` | Code, short name or full name: `WelshRC`, `Welsh` or `Pirelli Welsh Rally Championship` all work |
| `label` | `BRC R2 Jim Clark` | Shown on the calendar |
| `startDate` | `2027-05-28` | `YYYY-MM-DD` is safest; `28/05/2027` also works |
| `endDate` | `2027-05-29` | Leave blank for one-day events |
| `status` | `provisional` | Blank or `confirmed` = confirmed. `provisional` = on a championship's provisional calendar (striped). `unconfirmed` = date known, championship not confirmed (faded, dashed outline). `cancelled` hides the row. Any other word is reported as a problem rather than guessed |
| `note` | `Date announced, round TBC` | Optional, shown in the event details |
| `url` | `https://…` | Optional link to the event's official website |
| `info` | `https://…` | Optional extra page about the event, such as its Rally Wire page. Every event also links to its championship's website |
| `timing` | `https://…` | Optional link to the event's live timing. Without one, F1, F2 and F3 events link to their official live timing, rallies search eWRC, and everything else gets a "Find live timing" search |

Rows the site can't use are left out and listed under **Series → Sheet rows not shown**, with the row number and the reason: a date that doesn't exist (such as 31 February), an end date before the start, an unknown championship or status, an `id` with characters other than letters, numbers and hyphens, or an `id` already used by an earlier row (only the first is kept). If the sheet can't be reached, the site shows the last copy it loaded, or the dates built into `index.html`.

## Adding a new championship

Find `CHAMPIONSHIPS` near the top of the script in `index.html` and add a line with a code, full name, short name, colour and text colour, following the existing lines.
