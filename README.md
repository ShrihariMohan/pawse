# Pawse Interceptor

Pause, edit, mock and replay your app's API requests from Chrome's side panel. No proxy, no certificate, no account.

**[Add to Chrome](https://chromewebstore.google.com/detail/pawse-interceptor/lifdjjnfnemeedpgoieohgafnhmopcmd)** · [Website and docs](https://pawse.shrihari-uma-1999.workers.dev/) · [Full guide](pawse/README.md) · [Privacy policy](https://pawse.shrihari-uma-1999.workers.dev/privacy)

Free. Manifest V3, Chrome 118 or later. Use it only on systems you are authorized to test.

## Your first mock

1. Install Pawse, pin it, and click its icon to open the side panel.
2. Open your app in the tab and select **Arm this tab**. Chrome shows a debugging bar while a tab is armed.
3. In **Rules**, select **Add a rule**. The app origin is filled in. Enter your **API origin**, such as `https://api.staging.example.com`, and a path, such as `/api/orders/**`.
4. Set **Action** to **Mock**, choose a status and body, then select **Add rule**.
5. Use your app. Matching calls get your response, and the real API is never contacted.

Reloading the page disarms the tab. To keep it armed, turn on **Stay armed when the page reloads** in Settings.

## What it does

| Area | Features |
| --- | --- |
| Intercept | Pause a request or response and edit its body, query, headers or status, then forward, forward the original, or drop it |
| Mock | Mock rules, one-off mocks, delays, and CORS preflights answered for you |
| Automate | Auto-tamper rules, redirect rules, match and replace |
| Test authorization | Auth profiles, a Repeater that replays a request as another user, IDOR/BOLA findings, a JWT inspector |
| Probe | Passive security findings, a fuzzer, an active scanner, boundary-value snippets |
| Review | API index with notes and OpenAPI coverage, a full-tab Workspace, response diff, decoder, optional history |
| Share | Jira, Markdown, Slack and text reports; copy as cURL, fetch or Postman; HAR, Postman, CSV and JSON exports |
| Make it yours | Themes, keyboard shortcuts, rule and settings import and export |

The [full guide](pawse/README.md) explains each one, its limits, and what to check when nothing pauses.

## Privacy

Pawse sends nothing to its developer or to third parties: no backend, telemetry, account or remote code. The Repeater, fuzzer and scanner send requests to your API only when you run them.

Rules, settings, the API index and auth profiles stay in your Chrome profile. Auth profile values are stored unencrypted, so use test accounts. Saved history is off by default. See [data handling](pawse/README.md#data-handling) for the full list.

## Develop

The project lives in [`pawse/`](pawse):

```
pawse/extension/      The extension. Load this folder unpacked
pawse/test-server/    Local test app, API and out-of-scope server, with no dependencies
pawse/tests/          Unit and end-to-end tests
pawse/scripts/        Packaging and website generator
pawse/site/           Website
pawse/store/          Chrome Web Store text and images
```

To run it from source, open `chrome://extensions`, turn on **Developer mode**, select **Load unpacked** and choose `pawse/extension`.

```bash
cd pawse
npm test                 # unit tests, Node 22 or later
npm run test-server      # app :4100, API :4200, out-of-scope :4300
npm run test:e2e         # in another terminal; needs Playwright with Chromium
npm run package          # writes dist/pawse-<version>.zip
```

There is nothing to `npm install` for the extension or the unit tests. To try Pawse against the test server, open http://127.0.0.1:4100 and use `http://127.0.0.1:4200` as the API origin.

Publishing and hosting steps are in [DEPLOY.md](pawse/DEPLOY.md).
