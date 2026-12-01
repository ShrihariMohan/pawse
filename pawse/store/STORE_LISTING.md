# Chrome Web Store submission text for Pawse

Copy these into the Developer Dashboard. Edit the contact details before you submit.

## Store listing

**Name:** Pawse Interceptor

**Summary (132 characters max):**
Pause API requests from your dev or staging app, edit the body and headers, then forward or drop them. Local only.

**Description:**

Pawse is a manual QA tool for testing your own development and staging APIs from the browser.

Add a rule for your app origin and API origin, arm the tab, and use your app as normal. Matching requests pause in a side panel before they leave Chrome. Edit the full text body and request headers, then Forward, Forward original, or Drop.

- Test authorization by removing the Authorization header or swapping in a test-role token
- Turn pausing on or off for a single API without touching your rules
- Revisit any API you tested from the API index, with notes and outcomes
- Copy a ready-made report for Jira, Slack, Markdown or plain text, with credentials redacted

Pawse runs entirely on your device. It has no backend, no analytics, and makes no network requests of its own. Rules and the API index stay in your browser profile; request bodies are held in memory only.

Pawse uses Chrome’s debugger to pause requests, so Chrome shows a “started debugging this browser” bar while a tab is armed. Use it only with systems you are authorized to test.

**Category:** Developer Tools
**Language:** English

**Assets:** `icon-128.png`, `screenshot-1280x800.png` (both in this folder).

## Privacy practices tab

**Single purpose:**
Pawse lets a tester pause, inspect, edit and forward or drop HTTP requests that a web app in one armed tab sends to a test API, for manual QA.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| debugger | Required to pause a matching request before it is sent and continue it with the tester’s edits, using the DevTools Protocol Fetch domain. Attached only to the one tab the user explicitly arms, and detached on disarm or navigation. |
| sidePanel | The request queue and editor live in Chrome’s side panel so the tester can keep the app visible. |
| storage | Saves the user’s rules, settings and API index in local extension storage. Session storage (memory only) holds recent request snapshots for reports. |
| clipboardWrite | Copies a bug report to the clipboard when the user selects Copy. |

**Remote code:** No. All code is bundled in the package.

**Data usage:** Pawse does not collect or transmit user data. Request content the user inspects stays on the device. Declare no data collection categories, and certify the three limited-use statements.

**Privacy policy URL:** Host `PRIVACY.md` (below) on your internal site, GitHub Pages or a public doc and paste its URL.

---

# Pawse privacy policy

_Last updated: [date]_

Pawse Interceptor (“Pawse”) is a browser extension for manual testing of web APIs.

**What Pawse accesses.** When you arm a tab, Pawse uses Chrome’s debugger to read and, at your instruction, change the HTTP requests that tab sends to the API origins in your rules. It can see request URLs, headers and bodies for those requests.

**What Pawse stores.** Your rules, settings and an API index (method, origin, path pattern, test counts, outcomes, response status codes and your notes) are saved in Chrome’s local extension storage on your device. Paused request bodies and headers are kept in memory only and discarded when you decide on the request or disarm. Up to 25 recent request snapshots, with credential headers and secret body fields redacted, are kept in memory-only session storage so you can create reports; they are cleared when Chrome restarts or when you select Clear.

**What Pawse sends.** Nothing. Pawse has no server, uses no analytics or telemetry, and makes no network requests of its own. Reports leave your device only when you copy or download them yourself.

**Sharing.** Pawse does not sell, share or transfer any data.

**Removal.** Uninstalling Pawse removes all of its stored data.

**Contact:** [team email]
