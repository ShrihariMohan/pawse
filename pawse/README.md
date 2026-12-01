# Pawse Interceptor

Pause a browser request before it reaches your dev or staging API, or its response before it reaches your app. Edit the body, query, headers or status, mock it, or drop it, and let Pawse flag security problems in the responses it sees. Manifest V3, Chrome 118+, local only, collects nothing.

```
extension/      The extension (load this folder, or zip it for the Web Store)
test-server/    Zero-dependency test app, API and out-of-scope server
tests/          Unit tests and end-to-end tests that drive the real extension
store/          Web Store listing text, permission justifications, privacy policy, assets
scripts/        package.sh (Web Store zip) and update.xml (self-hosting template)
```

## Install for local use

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Select **Load unpacked** and choose the `extension` folder.
3. Pin Pawse, then click its toolbar icon to open the side panel.

## Use it

1. **Rules** tab, **Add rule**: enter the app origin (the site in the tab), the API origin, a method and a path. The preview shows whether an example URL would pause, and why not if it wouldn’t.
   Path syntax: exact by default, `:id` or `{id}` for one segment, `*` inside a segment, `**` for anything. Query strings are ignored.
2. Open the app and select **Arm this tab**. Chrome shows a “started debugging this browser” bar while the tab is armed. That bar is Chrome’s and can’t be hidden.
3. Use the app. Matching requests appear under **Paused** with a countdown. Edit **Body** and **Headers**; **Changes** shows the diff. Then:
   - **Forward** sends your edits (the button reads *Forward with edits* when there are any).
   - **Forward original** discards edits and sends the request as the app made it.
   - **Drop** cancels it. The app sees a network error.
4. Select a finished request under **Recent** to see what was sent and the response status, then **Copy report**.

### Turning one API on or off

Three levels, from broad to narrow:

| Control | Where | Effect |
| --- | --- | --- |
| Intercept on/off | Top bar | Everything. Turning it off releases paused requests unchanged; the tab stays armed. |
| Rule switch | Rules tab | Every request that rule covers. |
| Pause this API | Under the editor, and on each API index row | One method and path pattern, for example `GET /api/orders/{id}`. |

### API index

Every API Pawse pauses is listed with test counts, outcomes, last response status and when it was last tested. IDs, UUIDs, long tokens and emails in paths collapse to `{id}` or `{email}`, so `/orders/17` and `/orders/42` are one entry. Star APIs, add notes such as ticket numbers, and filter by starred, not pausing, or not tested.

**Intercept again** re-enables a rule for that exact API, creating one if needed. **Copy test summary** turns the filtered list into a table for a ticket or channel.

The index holds metadata only. Bodies and credentials are never written to storage.

### Reports

| Format | Paste into |
| --- | --- |
| Jira | Jira Data Center or Server, or any field using wiki markup. Braces and pipes are escaped, so `{id}` isn’t read as a macro. |
| Markdown | Jira Cloud, GitHub, GitLab, Teams, Confluence |
| Slack | A Slack channel or thread |
| Plain text | Email or anything without formatting |

Each report has a title, environment, steps to reproduce, a table of changes, the body sent (optional), expected and actual results, and Pawse’s outcome. Authorization-style headers and secret body fields (`password`, `token`, `apiKey`, `cardNumber` and similar) are redacted before a report is built. **Download** saves the same text as `.md` or `.txt`.

### Query, formatting and headers

- **Query** tab: every query parameter as an editable table, decoded. Edits go out through Chrome's URL override; the path and origin stay fixed.
- JSON bodies open **formatted** (Settings, on by default). Formatting is token-based, so long IDs and amounts keep their exact digits. If you only change whitespace, Pawse sends the **original bytes**, which keeps signed (HMAC) payloads valid. A real edit to a compact body goes out compact.
- **Advanced header editing** (Settings, off by default) unlocks Cookie, Origin, Referer, User-Agent and Sec-* on requests, and Set-Cookie on responses. Content-Length, Host and connection headers always stay with Chrome. The worker enforces the lock, not just the UI.

### Responses and mocks

| Want to… | Do this |
| --- | --- |
| Edit every response of an API | Rule **Action: Pause**, **Pause: Responses** (or Requests and responses). The response pauses after the API answers; edit status, headers or body, then **Send edited response**, **Pass original**, or **Drop**. |
| Edit the response of one request | On a paused request, tick **Also pause the response when it comes back**, then forward it. |
| Answer without the API | Rule **Action: Mock** with status, content type, body and an optional delay. Pawse answers the request and its CORS preflight itself, so the API never sees it. Or use the **Mock** tab on one paused request. |

Streamed (`text/event-stream`), binary and responses over 2 MB pass through unchanged with a notice. Redirect responses (3xx) are never paused.

### Findings (passive security checks)

Pawse checks the responses your app already receives from your rules' API origins. It never sends requests of its own.

| Severity | Check |
| --- | --- |
| High | A request still got a 2xx after you removed Authorization or Cookie · CORS allowed an Origin you edited in · a Luhn-valid card number in a paused response body |
| Medium | CORS `*` with credentials, or `null` origin · session-like cookie without HttpOnly · cookie without Secure on HTTPS · SameSite=None without Secure · stack traces or database errors in a paused response body |
| Low | Missing nosniff · missing HSTS on HTTPS · authenticated response without `Cache-Control: no-store/private` · cookie without SameSite |
| Info | Server version in `Server`/`X-Powered-By` · JWT in a response body |

Findings hold the endpoint, the check and a header or cookie **name**, never values. Card numbers are shown as BIN and last four only. Dismiss, filter by severity, and copy a findings report in any format.

### Auto-tamper rules

A rule with **Action: Auto-tamper** rewrites every matching request (and, if you add response actions, its response) and forwards it **without pausing**. Build a list of actions:

| Where | Actions |
| --- | --- |
| Request | set/remove header, set/remove query parameter, set/remove a JSON field (`$.path.to.field`), replace text in the body |
| Response | set status, set/remove header, set/remove JSON field, replace text |

JSON edits are lossless: a big ID like `12345678901234567890` or an amount like `10.50` keeps its exact digits. Add a delay (ms) to inject latency. Good for regression runs ("always strip `Authorization` on `/admin/**`", "force `amount` to `-1`"). Give rules a **Group** to organise them.

### JWT inspector

When a paused request carries a JSON Web Token in a header or the body, select **Inspect JWT**. Decode and edit the header and payload, see when it expires, and one-click **Set exp to +1h**, **Expire now** or **alg: none**. For `HS256/384/512` enter the secret to re-sign (it stays on your device); `RS/ES` tokens can't be re-signed in the browser, so Pawse keeps or blanks the signature and says so. **Apply** writes the new token back into the request for you to forward.

### Boundary-value snippets

On any paused body, **Test values** inserts one-click fuzzing values: empty, `null`, `0`, `-1`, max-safe-int, an over-64-bit number, a 10,000-character string, unicode and injection probes (`' OR 1=1 --`, `<script>`, path traversal, `${7*7}`). For a JSON body, pick a field and Pawse sets it; otherwise it inserts at the cursor.

### Copy as cURL / fetch

**Copy as cURL** or **Copy as fetch** turns a paused request into a command you can re-run in a terminal or the devtools console. Credentials are replaced with `REDACTED` by default (turn that off in Settings > Tools).

### Multipart uploads

Off by default, multipart form uploads pass through unchanged. Turn on **Pause multipart form uploads** in Settings to pause them and edit their headers (for example to test upload auth); the body is shown read-only.

### Auth profiles and Replay (IDOR/BOLA)

Create **auth profiles** in Settings — a named set of request-header overrides for each identity you test as (User A, User B, admin, no auth). The values are secrets kept only on your device. In the Workspace **Repeater**, resend any captured request as one or more profiles and compare the responses side by side. Mark a profile as **should be denied**, and Pawse raises a high finding if replaying as it still returns a 2xx — the classic IDOR/BOLA signal. The Repeater also resends a request with your own edits any number of times.

### Evidence, HAR and OpenAPI

- **Capture screenshot** of the armed tab (via CDP) as evidence.
- **Export HAR** of your request history (credentials redacted) for other tools.
- **Import OpenAPI / Swagger** (JSON) to seed the API index, then watch the **coverage** bar ("tested X of Y") as you work. Filter the index by **From spec**.

### Keyboard shortcuts

With a paused request selected: `F` forward, `O` forward original, `D` drop.

### Stay armed on reload

Off by default. Turn on **Stay armed when the page reloads** in Settings so a same-origin reload keeps the tab armed; navigating to a different origin still disarms.

### Settings page

Open it from the gear in the side panel (or `chrome://extensions` > Pawse > Extension options):

- **Privacy and data:** what Pawse stores and where, the opt-in **Save request history** switch, **Delete saved history**, **Delete all Pawse data**.
- **Interception:** release timeout (default 120 seconds; keep it shorter than your app's own timeout), blocking out-of-scope redirects of edited requests, auto-format, passive checks.
- **Header editing:** the advanced switch above.
- **Tools and testing:** pause multipart uploads, and redact credentials in Copy as cURL / fetch.
- **Auth profiles:** header-override sets for Replay as another identity (IDOR/BOLA).
- **Stay armed on reload** toggle lives under Interception. (The snippets, JWT inspector and copy tools are always available on a paused request.)
- **Rules:** switch or delete rules, **Export rules** to a `.json` file, **Import rules** (validated, previewed, add or replace).
- **Backup and restore:** export or import settings and rules in one file, optionally with the API index and notes.
- **Workspace:** opens the Workspace.

Rule and settings files are versioned (`"pawse": 1`). Imports check every origin, method and path, give rules new IDs, and skip anything invalid with a reason.

### Workspace

A full-tab page (the window icon in the side panel, or Settings > Open Workspace) built on the same data as the side panel: a sortable API index with inline notes, stars and pause switches, all findings, and request history with a report preview for each request. Copy or download summaries, findings and evidence in Jira, Markdown, Slack or plain text, or download the index as CSV. It reads this profile's storage only; nothing is uploaded.

## What to know while testing

These were confirmed in the end-to-end tests:

- **CORS preflights pass through.** Chrome pauses `OPTIONS` preflights too, so Pawse lets them through unless a rule names `OPTIONS`. The real request pauses right after.
- **A redirect hop carries the original body and headers.** After a 307, Chrome sends the next hop without your edits. If you removed `Authorization`, the hop has it again. In-scope hops pause with a warning and an **Apply previous edits** button. Pawse never re-applies edits by itself.
- **Added headers skip CORS approval.** A header you add after the preflight is sent even if the server didn’t allow it. A pass in Pawse doesn’t prove a real browser client could send that header.
- **Out-of-scope redirects of edited requests are blocked**, but Chrome may first send a credential-less preflight to the redirect target.
- **Not supported in this release:** multipart, binary and streamed bodies pass through unchanged, with a notice. Requests from cross-origin iframes and from the app’s own service worker are separate targets and don’t pause.
- **Any top-level navigation disarms the tab**, including a reload. Re-arm with one click.

## Troubleshooting: nothing pauses

Check these in order:

1. **The API origin in the rule must match exactly**, including scheme and port. The test bench’s API is `http://127.0.0.1:4200`, not `:4100`, and `localhost` is a different origin from `127.0.0.1`. When a call fits a rule’s path but not its origin or method, the Intercept tab lists it under **Seen but not paused** with the reason and a one-click fix.
2. **Arm after the app has loaded**, then trigger the request. Calls made before arming aren’t paused.
3. **Check the API isn’t muted.** In API index, a row whose switch is off passes through.
4. **Requests from a cross-origin iframe or the app’s own service worker** don’t pause, because they belong to separate debugger targets.
5. **After editing the extension’s files**, select reload on Pawse in `chrome://extensions`, then reopen the side panel and re-arm.

## Data handling

**Pawse collects nothing.** No backend, telemetry, account, remote code or synced storage. Pawse makes no network requests of its own; the e2e suite checks this.

| Data | Where | Lifetime |
| --- | --- | --- |
| Rules, settings, API index, notes | `chrome.storage.local` | Until you delete them or uninstall |
| Findings (endpoint, check, header or cookie name; no values) | `chrome.storage.local` | Until you clear them |
| Paused request and response headers, bodies, drafts | Service worker memory | Until a decision, timeout or disarm |
| Up to 25 recent snapshots (redacted) | `chrome.storage.session`, memory only | Until Chrome restarts or you select Clear |
| **Saved history, opt-in, off by default:** up to 500 snapshots with headers, request and response bodies, credentials and secret fields redacted; other body values kept as they were | `chrome.storage.local` | Until you turn it off (which deletes it), delete it, or uninstall |

## Test it

```bash
npm test                 # unit tests (Node 18+)
npm run test-server      # app :4100, API :4200, out-of-scope :4300
npm run test:e2e         # in another terminal; needs Playwright with Chromium
```

For manual testing, open http://127.0.0.1:4100 and add the rule shown on that page. http://127.0.0.1:4200/__log lists exactly what reached each server, so you can check server-side that a held request didn’t arrive and a forwarded one arrived once.

## The website

A static marketing and docs site lives in `site/` (home, features, docs, privacy policy, and SEO use-case pages), themed to match the extension. See `site/README.md` to set your domain and host it. Regenerate the pages with `python3 scripts/gen-site.py`.

## Host it

### Option A: Chrome Web Store, private to your team (recommended)

1. **Register.** Open the Chrome Web Store Developer Dashboard with a shared team Google account and pay the one-time $5 registration fee.
2. **Package.** Bump `version` in `extension/manifest.json`, then run `npm run package`. This writes `dist/pawse-<version>.zip` with `manifest.json` at the zip root.
3. **Upload.** In the dashboard select **New item** and upload the zip.
4. **Store listing.** Copy the text from `store/STORE_LISTING.md`. Upload `store/icon-128.png` and `store/screenshot-1280x800.png`. Category: Developer Tools.
5. **Privacy practices.** Paste the single-purpose statement and the four permission justifications from `store/STORE_LISTING.md`. Answer *No* to remote code. Declare no data collection. Host the privacy policy (also in that file) somewhere reachable and paste its URL.
6. **Distribution.** Choose a visibility:
   - **Private:** only your Google Workspace domain, or named trusted testers and Google Groups. Best for an internal QA tool.
   - **Unlisted:** anyone with the link can install it; it doesn’t appear in search.
   - **Public:** listed for everyone.

   Every visibility goes through the same review.
7. **Submit for review.** The `debugger` permission usually means a closer review, so allow extra time and keep the justifications specific.
8. **Roll it out.** Share the store link, or have your Google Workspace admin force-install it from **Admin console > Chrome browser > Apps & extensions** using the extension ID.
9. **Update.** Bump the version, run `npm run package` again, upload the new zip and submit. Installed copies update automatically after approval.

### Option B: Self-hosted, enterprise-managed Chrome only

Use this only when the Web Store isn’t an option. Chrome installs extensions from outside the Web Store only through enterprise policy. On Windows, the machines also have to be joined to an Active Directory domain or enrolled in Chrome Browser Cloud Management.

1. In `chrome://extensions`, select **Pack extension**, choose the `extension` folder, and keep the generated `.pem` private key safe. Every future version must be signed with the same key, or the ID changes.
2. Load the `.crx` once to read its extension ID.
3. Add `"update_url": "https://tools.example.com/pawse/update.xml"` to `manifest.json` and pack again.
4. Fill in `scripts/update.xml` with the ID, the `.crx` URL and the version. Host both files over HTTPS.
5. Push the `ExtensionInstallForcelist` policy (value `EXTENSION_ID;https://tools.example.com/pawse/update.xml`), or `ExtensionSettings` with `installation_mode: force_installed` and that `update_url`.
6. To release, pack a new version with the same `.pem`, upload it, and update the version and URL in `update.xml`.
