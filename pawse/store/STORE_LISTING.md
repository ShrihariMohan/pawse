# Chrome Web Store submission text for Pawse

Copy these into the Developer Dashboard. Edit the contact details before you submit.

## Store listing

**Name:** Pawse Interceptor

**Summary (132 characters max):**
Pause, edit, mock or auto-tamper API requests and responses, replay as another user to find IDOR/BOLA, inspect JWTs, and spot issues. Local only.

**Description:**

Pawse is a manual QA tool for testing your own development and staging APIs from the browser.

Add a rule for your app origin and API origin, arm the tab, and use your app as normal. Matching requests pause in a side panel before they leave Chrome. Edit the full text body and request headers, then Forward, Forward original, or Drop.

- Test authorization by removing the Authorization header or swapping in a test-role token
- Edit responses before your app sees them, or mock an API that doesn’t exist yet
- Edit query parameters, and (optionally) Cookie, Origin and User-Agent
- Get passive security findings: CORS, cookie flags, missing headers, leaked card numbers, stack traces
- Replay any request as another user (auth profiles) to test for IDOR/BOLA
- Auto-tamper rules that rewrite every matching request or response with no pausing
- Decode, edit and re-sign JWTs; insert boundary-value and injection test snippets
- Copy any request as a cURL or fetch command (credentials redacted)
- Share rules as JSON files, back up settings, and review everything in a full-tab Workspace
- Turn pausing on or off for a single API without touching your rules
- Revisit any API you tested from the API index, with notes and outcomes
- Copy a ready-made report for Jira, Slack, Markdown or plain text, with credentials redacted

Pawse runs entirely on your device and collects nothing. It has no backend and no analytics, and sends nothing to its developer or to third parties. The Repeater, fuzzer and scanner send requests to your API only when you run them. Rules and the API index stay in your browser profile; request bodies are held in memory only unless you turn on Save request history, which keeps redacted copies in your browser profile.

Pawse uses Chrome’s debugger to pause requests, so Chrome shows a “started debugging this browser” bar while a tab is armed. Use it only with systems you are authorized to test.

**Category:** Developer Tools
**Language:** English

**Assets:** `icon-128.png`, `screenshot-1280x800.png` (both in this folder).

## Privacy practices tab

**Single purpose:**
Pawse lets a tester pause, inspect, edit and forward or drop HTTP requests that a web app in one armed tab sends to a test API, and resend them to that API on demand, for manual QA and security testing.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| debugger | Required to pause a matching request before it is sent and continue it with the tester’s edits, using the DevTools Protocol Fetch domain. Also used to resend a request from that tab when the user runs the Repeater, fuzzer or scanner. Attached only to the one tab the user explicitly arms, and detached on disarm or navigation. |
| sidePanel | The request queue and editor live in Chrome’s side panel so the tester can keep the app visible. |
| storage | Saves the user’s rules, settings, API index and findings in local extension storage. Session storage (memory only) holds recent request snapshots for reports. If the user turns on Save request history, redacted snapshots are also kept in local storage. Nothing is synced or transmitted. |
| clipboardWrite | Copies a bug report to the clipboard when the user selects Copy. |

**Remote code:** No. All code is bundled in the package.

**Data usage:** Pawse does not collect or transmit user data. Request content the user inspects stays on the device. Declare no data collection categories, and certify the three limited-use statements.

**Privacy policy URL:** https://pawse.shrihari-uma-1999.workers.dev/privacy

---

# Pawse privacy policy

_Last updated: 2026-12-25_

Pawse Interceptor (“Pawse”) is a browser extension for manual testing of web APIs.

**What Pawse accesses.** When you arm a tab, Pawse uses Chrome’s debugger to read and, at your instruction, change the HTTP requests that tab sends to the API origins in your rules. It can see request URLs, headers and bodies for those requests, and, when you ask it to pause responses, the responses to them.

**What Pawse stores.** Your rules, settings, auth profiles and an API index (method, origin, path pattern, test counts, outcomes, response status codes and your notes) are saved in Chrome’s local extension storage on your device. Paused request bodies and headers are kept in memory only and discarded when you decide on the request or disarm. Copies of recent requests with their original credentials stay in memory, so the Repeater, fuzzer and scanner can resend them, until you disarm or clear them. Auth profile values are stored unencrypted. Up to 25 recent request snapshots, with credential headers and secret body fields redacted, are kept in memory-only session storage so you can create reports; they are cleared when Chrome restarts or when you select Clear. Security findings (endpoint, check name, and header or cookie names, never values) are saved locally until you clear them.

**Optional saved history.** Off by default. If you turn on Save request history in Settings, Pawse saves up to 500 request and response snapshots, including headers and bodies, in Chrome’s local extension storage on your device. Credential headers and secret fields are redacted before saving; other values in those bodies are saved as they were. Turning the setting off deletes the saved history, and Delete all Pawse data removes everything.

**What Pawse sends.** Nothing to its developer or to third parties. Pawse has no server and uses no analytics or telemetry. The Repeater, fuzzer and scanner send requests to the API you are testing, only when you run them. Reports leave your device only when you copy or download them yourself.

**Sharing.** Pawse does not sell, share or transfer any data.

**Removal.** Uninstalling Pawse removes all of its stored data.

**Contact:** shrihari.uma.1999@gmail.com
