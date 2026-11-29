# Motorsport Calendar

F1, F2, F3 and rally championship dates in one calendar that works on phones and laptops.

## Files

| File | What it is |
|---|---|
| `index.html` | The whole app, with all current dates built in |
| `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png`, `favicon-32.png` | App name and icons used by "Add to Home Screen" |
| `scripts/build-calendars.mjs` | Makes the calendar subscription files from the events in `index.html`. GitHub runs it on every upload |
| `.github/workflows/publish.yml` | Tells GitHub to run that script and publish the site each time you upload |
| `sw.js` | Keeps a copy on your device so the calendar opens without signal, and makes sure the newest version loads when you're online |

## Publish on GitHub Pages

1. In your repository, choose **Add file → Upload files** and drag in every file from this folder.
2. Choose **Commit changes**.
3. Go to **Settings → Pages**, set **Source** to "Deploy from a branch", pick `main` and `/ (root)`, then **Save**.
4. After about a minute the site is live at `https://<your-username>.github.io/<repository-name>/`.

On iPhone, open the link in Safari, tap **Share → Add to Home Screen**. On Android, open it in Chrome and choose **Install app**.

## Calendar subscriptions

Under **Series → Subscribe in your calendar app**, anyone can subscribe to one calendar per championship, or to everything. Subscribed calendars update by themselves when dates change. iPhones check every few hours; Google Calendar can take up to a day.

GitHub builds the calendar files fresh every time you upload, so they always match the app. This needs a one-time set-up:

1. **Settings → Pages**: under **Build and deployment**, change **Source** to **GitHub Actions**. The site stays online.
2. **Add the build script**: **Add file → Create new file**, type `scripts/build-calendars.mjs` as the name (the slash makes the folder), paste in the script's contents, then **Commit changes**.
3. **Add the publishing instructions**: **Add file → Create new file**, type `.github/workflows/publish.yml` as the name, paste in its contents, then **Commit changes**. This starts the first publish.
4. Open the **Actions** tab: **Publish site and calendars** should get a green tick within a few minutes.

After that, uploading a new `index.html` is all it takes. The site and every calendar file update together.

If the shared Google Sheet is set up later, the calendar files will still be made from the dates built into `index.html` until the build script is extended to read the sheet.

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
| `id` | `brc-2027-05-28-brc-r3-jim-clark` | The event's permanent ID. Keep it when you change a date or name, so shared links and calendar entries still find the event. Leave it blank for a new event and one is made automatically |
| `catCode` | `BRC` | Code, short name or full name: `WelshRC`, `Welsh` or `Pirelli Welsh Rally Championship` all work |
| `label` | `BRC R2 Jim Clark` | Shown on the calendar |
| `startDate` | `2027-05-28` | `YYYY-MM-DD` is safest; `28/05/2027` also works |
| `endDate` | `2027-05-29` | Leave blank for one-day events |
| `status` | `provisional` | `provisional` = on a championship's provisional calendar (striped). `unconfirmed` = date known, championship not confirmed (faded, dashed outline). Anything else counts as confirmed |
| `note` | `Date announced, round TBC` | Optional, shown in the event details |
| `url` | `https://…` | Optional link to the event's official website |
| `info` | `https://…` | Optional extra page about the event, such as its Rally Wire page. Every event also links to its championship's website |

Rows the site can't read are skipped, and the count appears under **Series → Dates** so you can fix them. If the sheet can't be reached, the site shows the last copy it loaded, or the dates built into `index.html`.

## Adding a new championship

Find `CHAMPIONSHIPS` near the top of the script in `index.html` and add a line with a code, full name, short name, colour and text colour, following the existing lines.
