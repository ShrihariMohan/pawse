import os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site'))
SITE = "https://pawse.example.com"  # replace with your domain before publishing
PAW = '<svg class="paw" viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="32" cy="42" rx="14" ry="12"/><ellipse cx="14" cy="27" rx="6" ry="7.5" transform="rotate(-18 14 27)"/><ellipse cx="25" cy="16" rx="6" ry="8"/><ellipse cx="39" cy="16" rx="6" ry="8"/><ellipse cx="50" cy="27" rx="6" ry="7.5" transform="rotate(18 50 27)"/></svg>'

def head(title, desc, path, extra_schema=""):
    url = SITE + path
    base = "../" if path.count("/") > 1 else ""
    schema = {
        "@context": "https://schema.org", "@type": "SoftwareApplication",
        "name": "Pawse Interceptor", "applicationCategory": "DeveloperApplication",
        "operatingSystem": "Chrome 118+",
        "description": "Pause, edit, mock or auto-tamper API requests and responses from a dev or staging app, replay as another user to test IDOR/BOLA, inspect JWTs, and spot security issues. Local only.",
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
    }
    import json
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{url}">
<meta property="og:site_name" content="Pawse">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{desc}">
<meta name="theme-color" content="#17936d">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Cg fill=%22%232fc495%22%3E%3Cellipse cx=%2232%22 cy=%2242%22 rx=%2214%22 ry=%2212%22/%3E%3Cellipse cx=%2214%22 cy=%2227%22 rx=%226%22 ry=%227.5%22/%3E%3Cellipse cx=%2225%22 cy=%2216%22 rx=%226%22 ry=%228%22/%3E%3Cellipse cx=%2239%22 cy=%2216%22 rx=%226%22 ry=%228%22/%3E%3Cellipse cx=%2250%22 cy=%2227%22 rx=%226%22 ry=%227.5%22/%3E%3C/g%3E%3C/svg%3E">
<link rel="stylesheet" href="{base}assets/styles.css">
<script type="application/ld+json">{json.dumps(schema)}</script>
{extra_schema}
</head>
<body>
<header class="site-head"><div class="wrap nav">
<a class="brand" href="{base or './'}index.html">{PAW}<span>Pawse</span></a>
<nav class="nav-links">
<a href="{base}features.html">Features</a>
<a href="{base}docs.html">Docs</a>
<a href="{base}index.html#use-cases">Use cases</a>
<a href="{base}privacy.html">Privacy</a>
<a class="btn primary" href="{base}docs.html#install">Install</a>
</nav></div></header>
<main>'''

def foot(path):
    base = "../" if path.count("/") > 1 else ""
    return f'''</main>
<footer class="site-foot"><div class="wrap foot-grid">
<div><a class="brand" href="{base or './'}index.html" style="font-size:1rem">{PAW}<span>Pawse</span></a>
<p style="margin:8px 0 0;max-width:320px">A manual QA and security-testing tool for your own dev and staging APIs. Runs entirely in your browser.</p></div>
<div class="foot-links">
<a href="{base}features.html">Features</a><a href="{base}docs.html">Docs</a><a href="{base}privacy.html">Privacy</a>
<a href="{base}use-cases/test-broken-authorization.html">Test IDOR</a><a href="{base}use-cases/mock-api-errors.html">Mock errors</a>
</div></div>
<div class="wrap" style="margin-top:20px">© Pawse. Not affiliated with Google or Chrome. “Local only” means no backend, no telemetry, no account.</div>
</footer>
</body></html>'''

def write(path, body, title, desc, schema=""):
    full = head(title, desc, "/"+path, schema) + body + foot(path)
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    open(path, "w").write(full)
    print("wrote", path)

print("generator ready")

# ---------- Home ----------
diff_demo = '''<div class="shot"><div class="bar"><i></i><i></i><i></i></div><div class="body"><pre><span class="tok-mut"># Paused: POST /api/orders</span>
{
  <span class="tok-key">"sku"</span>: "PAW-1",
  <span class="tok-rem">"qty": 2,</span>       <span class="tok-mut">→</span>  <span class="tok-add">"qty": -1,</span>
  <span class="tok-key">"role"</span>: "user"   <span class="tok-mut">→</span>  <span class="tok-add">"role": "admin"</span>
}
<span class="tok-mut"># Header  Authorization: removed</span>
<span class="tok-mut"># Forward · Forward original · Drop · Mock</span></pre></div></div>'''

PAW_INLINE = '<svg width="14" height="14" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true"><ellipse cx="32" cy="42" rx="14" ry="12"/><ellipse cx="14" cy="27" rx="6" ry="7.5"/><ellipse cx="25" cy="16" rx="6" ry="8"/><ellipse cx="39" cy="16" rx="6" ry="8"/><ellipse cx="50" cy="27" rx="6" ry="7.5"/></svg>'
home = f'''
<section class="hero"><div class="wrap">
<span class="tag">{PAW_INLINE} Chrome extension · Manifest V3 · Local only</span>
<h1>Pause, edit and break your own APIs — right in the browser.</h1>
<p class="lead">Pawse holds a request from your dev or staging app before it reaches the API, lets you edit the body, query, headers or the response, mock it, or replay it as another user — then spots the security problems in what comes back. No backend, no telemetry, nothing leaves your machine.</p>
<div class="cta"><a class="btn primary lg" href="docs.html#install">Install for your team</a><a class="btn lg" href="features.html">See all features</a></div>
<p class="note">Works in Chrome 118+. Collects nothing. Free.</p>
{diff_demo}
</div></section>

<section class="wrap"><h2>Everything a manual API test needs</h2>
<div class="grid">
<div class="card"><div class="ic">⏸</div><h3>Intercept requests</h3><p>Pause matching calls from an armed tab, edit the full body, query string and headers, then forward, forward original, or drop.</p></div>
<div class="card"><div class="ic">↩</div><h3>Edit responses</h3><p>Pause the response too. Change its status, headers and body before your app ever sees it — test error states and empty results.</p></div>
<div class="card"><div class="ic">🎭</div><h3>Mock & inject latency</h3><p>Answer a request without calling the API at all. Simulate 500s, slow responses and APIs that don’t exist yet.</p></div>
<div class="card"><div class="ic">🧑‍🤝‍🧑</div><h3>Replay as another user</h3><p>Save auth profiles and resend any request as User B or an admin. Pawse flags IDOR/BOLA when a forbidden identity still gets a 2xx.</p></div>
<div class="card"><div class="ic">🛡️</div><h3>Passive security checks</h3><p>CORS mistakes, cookie flags, missing headers, leaked card numbers, stack traces and database errors — found in responses you already receive.</p></div>
<div class="card"><div class="ic">🔧</div><h3>Auto-tamper rules</h3><p>Rewrite every matching request or response automatically — strip <code>Authorization</code> on <code>/admin/**</code>, force a field, inject latency — for regression runs.</p></div>
<div class="card"><div class="ic">🔑</div><h3>JWT inspector</h3><p>Decode, edit and re-sign JSON Web Tokens. Test <code>alg:none</code>, tamper with claims, expire a token — all on your device.</p></div>
<div class="card"><div class="ic">📊</div><h3>Index, coverage & reports</h3><p>Every API you touch is tracked. Import an OpenAPI spec for coverage, and export Jira, Markdown, Slack, CSV or HAR reports.</p></div>
<div class="card"><div class="ic">📋</div><h3>Copy as cURL / fetch</h3><p>Turn any captured request into a command you can re-run in a terminal or the console — with credentials redacted by default.</p></div>
</div></section>

<div class="band mint"><div class="wrap two-col">
<div><h2 style="margin-top:0">Your data never leaves the browser</h2>
<p>Pawse makes no network requests of its own. There’s no backend, no analytics, no account and no remote code. Rules, settings and the API index stay in your Chrome profile; request bodies are held in memory only unless you explicitly turn on saved history.</p>
<ul class="checks"><li>No telemetry or tracking</li><li>No server to send data to</li><li>Credentials redacted in every report</li><li>One click to delete everything</li></ul></div>
<div class="shot"><div class="bar"><i></i><i></i><i></i></div><div class="body"><pre><span class="tok-key">Pawse collects nothing.</span>

No analytics. No backend. No account.
No remote code. No synced storage.

Rules & index   → chrome.storage.local
Request bodies  → memory only
Reports         → copied by you, redacted</pre></div></div>
</div></div>

<section class="wrap" id="use-cases"><h2>Built for these jobs</h2>
<div class="grid">
<a class="card" href="use-cases/test-broken-authorization.html"><div class="ic">🔓</div><h3>Test broken authorization (IDOR/BOLA)</h3><p>Remove a token or replay as another user and see whether the API still answers.</p></a>
<a class="card" href="use-cases/edit-api-responses-in-chrome.html"><div class="ic">✏️</div><h3>Edit API responses in Chrome</h3><p>Rewrite status, headers and body to test how your front-end handles anything.</p></a>
<a class="card" href="use-cases/mock-api-errors.html"><div class="ic">⚠️</div><h3>Mock API errors & slow responses</h3><p>Force 500s, timeouts and empty states without touching the backend.</p></a>
<a class="card" href="use-cases/modify-request-headers.html"><div class="ic">🧩</div><h3>Modify request headers</h3><p>Edit Authorization, cookies, Origin and custom headers to probe your API.</p></a>
</div></section>

<section class="wrap" style="text-align:center;padding:48px 0">
<h2>Ready to test your API?</h2>
<p style="max-width:520px;margin:0 auto 24px">Load Pawse, arm a tab, and pause your first request in under a minute.</p>
<a class="btn primary lg" href="docs.html#install">Get started</a>
</section>
'''

write("index.html", home, "Pawse — Pause, edit and test your own APIs in Chrome",
      "Pawse is a local-only Chrome extension for manual API and security testing. Pause requests and responses, edit or mock them, replay as another user to find IDOR/BOLA, inspect JWTs, and export Jira or HAR reports.")
print("home done")

# ---------- Features ----------
def feat(title, items):
    lis = "".join(f"<li>{i}</li>" for i in items)
    return f'<div class="card"><h3>{title}</h3><ul class="checks">{lis}</ul></div>'

features = f'''
<section class="hero" style="padding:56px 0 20px"><div class="wrap">
<h1>Every feature in Pawse</h1>
<p class="lead">A complete manual testing bench for your own dev and staging APIs — interception, mocking, security checks and reporting, all running locally in Chrome.</p>
</div></section>
<section class="wrap"><div class="grid">
{feat("Request interception", ["Pause matching requests from an armed tab","Edit the full text body, pretty-printed JSON","Edit query parameters in a table","Edit request headers; Cookie/Origin/User-Agent behind an advanced toggle","Forward, Forward original, or Drop"])}
{feat("Response interception", ["Pause the response after the API answers","Change status, headers and body","Catch the response of a single request on demand","Streamed and binary responses pass through safely"])}
{feat("Mocking & latency", ["Answer a request without calling the API","Set status, content type and body","Inject a delay to simulate a slow API","Preflights answered locally so mocks just work"])}
{feat("Auto-tamper rules", ["Rewrite every matching request or response with no pausing","Set/remove headers, query params and JSON fields","Replace text; set response status","Lossless JSON keeps big IDs and decimals exact","Group rules and add latency"])}
{feat("Auth profiles & Replay", ["Save header overrides per identity (User A, B, admin)","Repeater: resend a request with your edits","Replay as several profiles side by side","IDOR/BOLA flag when a forbidden identity gets a 2xx","Secrets stay on your device"])}
{feat("Passive security checks", ["CORS: reflected origin, null origin, * with credentials","Cookies: missing Secure, HttpOnly, SameSite","Missing nosniff / HSTS, cacheable authed responses","Card numbers, stack traces, SQL errors, JWTs in responses","Names only — never values"])}
{feat("JWT inspector", ["Decode header and payload","See expiry and claim times","Set exp, expire now, switch to alg:none","Re-sign HS256/384/512 with your secret, locally","Apply the edited token back to the request"])}
{feat("Boundary-value snippets", ["Empty, null, 0, -1, max int, over-64-bit","10k-character strings and unicode","SQL, XSS, path-traversal and template probes","Target a JSON field or insert at the cursor"])}
{feat("API index & coverage", ["Every API you touch, with outcomes and notes","Import OpenAPI / Swagger for coverage","Star, filter and add ticket numbers","Per-API pause switch"])}
{feat("Reports & export", ["Jira, Markdown, Slack and plain text","HAR and CSV export","Copy as cURL or fetch (credentials redacted)","Evidence screenshots from the armed tab"])}
{feat("Workspace", ["Full-tab view of index, findings, history and Repeater","Sortable tables with inline notes","Report preview per request","Same local data as the side panel"])}
{feat("Privacy & control", ["No backend, telemetry, account or remote code","Opt-in saved history, redacted","Export/import rules and settings as JSON","One click to delete everything"])}
</div></section>
<section class="wrap" style="text-align:center;padding:40px 0"><a class="btn primary lg" href="docs.html#install">Install Pawse</a></section>
'''
write("features.html", features, "Pawse features — interception, mocking, replay & security checks",
      "Full feature list: pause and edit API requests and responses, mock and inject latency, auto-tamper rules, auth profiles and Replay-as for IDOR/BOLA, JWT inspector, passive security checks, OpenAPI coverage, and Jira/HAR/CSV reports.")
print("features done")

# ---------- Docs ----------
docs = '''
<article class="prose">
<h1>Pawse documentation</h1>
<p>Pawse is a manual QA and security tool for testing your <em>own</em> development and staging APIs from the browser. It uses Chrome’s debugger to pause a request before it leaves the browser, so you can edit it, mock it, or replay it — then checks what comes back for common security problems.</p>

<h2 id="install">Install</h2>
<h3>For your team (Chrome Web Store)</h3>
<ol>
<li>Publish Pawse privately to your Google Workspace domain, or as an unlisted item, from the Chrome Web Store Developer Dashboard.</li>
<li>Share the store link, or have an admin force-install it from <code>Admin console → Chrome → Apps &amp; extensions</code>.</li>
</ol>
<h3>Load unpacked (local)</h3>
<ol>
<li>Open <code>chrome://extensions</code> and turn on <strong>Developer mode</strong>.</li>
<li>Choose <strong>Load unpacked</strong> and select the <code>extension</code> folder.</li>
<li>Pin Pawse and open its side panel.</li>
</ol>
<div class="callout"><strong>Note:</strong> Pawse needs the <code>debugger</code> permission to pause requests, so Chrome shows a “started debugging this browser” bar while a tab is armed. That bar is Chrome’s and can’t be hidden. Use Pawse only on systems you’re authorized to test.</div>

<h2>Quick start</h2>
<ol>
<li><strong>Add a rule.</strong> In the <em>Rules</em> tab, enter your app origin (the site in the tab), the API origin, a method and a path. The preview shows whether an example URL would pause.</li>
<li><strong>Arm the tab.</strong> Open your app and click <em>Arm this tab</em>.</li>
<li><strong>Use your app.</strong> Matching requests pause in the side panel. Edit the <em>Body</em>, <em>Query</em> and <em>Headers</em>, then <em>Forward</em>, <em>Forward original</em>, or <em>Drop</em>.</li>
</ol>

<h2>Path syntax</h2>
<p>Exact by default. Use <code>:id</code> or <code>{id}</code> for one segment, <code>*</code> within a segment, and <code>**</code> for anything. Query strings are ignored when matching.</p>

<h2>Editing responses</h2>
<p>Give a rule <strong>Pause: Responses</strong> (or Requests and responses). The response pauses after the API answers; edit its status, headers or body, then send it on. Or tick <em>Also pause the response</em> on a single paused request.</p>

<h2>Mocking</h2>
<p>A rule with <strong>Action: Mock</strong> answers the request itself — the API is never contacted. Set a status, body and optional delay to simulate errors, empty states and slow APIs.</p>

<h2>Auto-tamper</h2>
<p>A rule with <strong>Action: Auto-tamper</strong> rewrites every match and forwards it without pausing. Add actions like “remove header Authorization” or “set body <code>$.amount</code> to <code>-1</code>”. JSON edits are lossless, so large IDs and decimal amounts keep their exact digits.</p>

<h2>Replay as another user (IDOR/BOLA)</h2>
<p>Create <strong>auth profiles</strong> in Settings — a token for each identity you test as. In the Workspace <em>Repeater</em>, resend any captured request as one or more profiles and compare the responses. Mark a profile as “should be denied”, and Pawse raises a high finding if it still gets a 2xx.</p>

<h2>Findings</h2>
<p>With passive checks on, Pawse inspects the responses your app already receives for CORS, cookie and header problems, leaked card numbers, stack traces and database errors, and for requests that still succeed after you remove credentials. Findings record the endpoint, the check and a header or cookie <em>name</em> — never values.</p>

<h2>Reports &amp; export</h2>
<p>Copy a ready-made report for Jira, Markdown, Slack or plain text, with credentials redacted. From the Workspace, export the API index as CSV, your history as HAR, or back up your rules and settings as JSON.</p>

<h2>Keyboard shortcuts</h2>
<p>With a paused request selected: <code>F</code> forward, <code>O</code> forward original, <code>D</code> drop.</p>

<h2>Data handling</h2>
<p>See the <a href="privacy.html">privacy policy</a>. In short: no backend, no telemetry, no account, no remote code. Everything stays in your Chrome profile, and you can delete it all from Settings.</p>
</article>
'''
write("docs.html", docs, "Pawse docs — install and usage guide",
      "How to install and use Pawse: add a rule, arm a tab, edit requests and responses, mock APIs, auto-tamper, replay as another user to test IDOR/BOLA, read findings, and export Jira or HAR reports.")

# ---------- Privacy ----------
privacy = '''
<article class="prose">
<h1>Privacy policy</h1>
<p><em>Last updated: 2026-12-01. Replace this date and the contact line before you publish.</em></p>
<div class="callout"><strong>Pawse collects nothing.</strong> No analytics, no telemetry, no account, no backend, and no remote code. Pawse makes no network requests of its own; it only holds or rewrites the requests your app makes.</div>

<h2>What Pawse accesses</h2>
<p>When you arm a tab, Pawse uses Chrome’s debugger to read and, at your instruction, change the HTTP requests that tab sends to the API origins in your rules — and, when you ask it to pause responses, the responses to them. It can see request and response URLs, headers and bodies for those calls.</p>

<h2>What Pawse stores</h2>
<table>
<thead><tr><th>Data</th><th>Where</th><th>Lifetime</th></tr></thead>
<tbody>
<tr><td>Rules, settings, API index, notes, auth profiles</td><td>chrome.storage.local (your device)</td><td>Until you delete them or uninstall</td></tr>
<tr><td>Security findings (endpoint, check, header/cookie name — never values)</td><td>chrome.storage.local</td><td>Until you clear them</td></tr>
<tr><td>Paused request/response headers, bodies, drafts</td><td>Service worker memory</td><td>Until you decide, the timeout, or disarm</td></tr>
<tr><td>Last 25 requests, redacted</td><td>chrome.storage.session (memory)</td><td>Until Chrome restarts or you clear them</td></tr>
<tr><td>Saved history (opt-in, off by default), redacted</td><td>chrome.storage.local</td><td>Until you turn it off, delete it, or uninstall</td></tr>
</tbody>
</table>

<h2>Auth profiles</h2>
<p>If you create auth profiles, the header values you enter (such as tokens) are stored locally in your Chrome profile so Pawse can replay requests as those identities. They’re never shown back to you or transmitted anywhere by Pawse. They’re used only when you explicitly run a replay, which sends them to the API you’re testing from your own browser.</p>

<h2>What Pawse sends</h2>
<p>Nothing, on its own. Pawse has no server and makes no background requests. The only network traffic is the requests you choose to forward or replay to your own API, which would have happened anyway, and reports leave your device only when you copy or download them yourself.</p>

<h2>Sharing &amp; removal</h2>
<p>Pawse does not sell, share or transfer any data. Uninstalling Pawse, or using <em>Delete all Pawse data</em> in Settings, removes everything it stored.</p>

<h2>Contact</h2>
<p>Questions about this policy: <em>[your team email]</em>.</p>
</article>
'''
write("privacy.html", privacy, "Pawse privacy policy — local only, collects nothing",
      "Pawse collects nothing: no analytics, backend, account or remote code. Everything stays in your Chrome profile. Read exactly what Pawse stores, where, and for how long.")
print("docs+privacy done")

# ---------- Use-case pages ----------
def usecase(slug, title, h1, lead, intro, steps, demo, faqs, desc):
    import json
    steps_html = "".join(f'<li><strong>{t}</strong> {d}</li>' for t,d in steps)
    faq_html = "".join(f'<h3>{q}</h3><p>{a}</p>' for q,a in faqs)
    faq_schema = {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}} for q,a in faqs]}
    schema = f'<script type="application/ld+json">{json.dumps(faq_schema)}</script>'
    body = f'''
<section class="hero" style="padding:52px 0 16px;text-align:left"><div class="wrap">
<span class="tag">Use case</span>
<h1 style="max-width:760px">{h1}</h1>
<p class="lead" style="margin-left:0">{lead}</p>
<div class="cta" style="justify-content:flex-start"><a class="btn primary" href="../docs.html#install">Install Pawse</a><a class="btn" href="../features.html">All features</a></div>
</div></section>
<article class="prose">
<p>{intro}</p>
<div class="shot" style="margin:24px 0"><div class="bar"><i></i><i></i><i></i></div><div class="body"><pre>{demo}</pre></div></div>
<h2>How to do it with Pawse</h2>
<ol>{steps_html}</ol>
<h2>Good to know</h2>
{faq_html}
<div class="callout" style="margin-top:28px"><strong>Local only.</strong> Pawse runs entirely in your browser — no backend, no telemetry. <a href="../privacy.html">Read the privacy policy</a>.</div>
<p style="margin-top:28px"><a class="btn primary lg" href="../docs.html#install">Get started with Pawse</a></p>
</article>
'''
    write(f"use-cases/{slug}.html", body, title, desc, schema)

usecase("test-broken-authorization",
  "Test broken authorization (IDOR / BOLA) in Chrome — Pawse",
  "Test for IDOR and broken object-level authorization in the browser",
  "Remove a token or replay a request as another user, and see whether your API still hands back data it shouldn’t.",
  "Broken object-level authorization (BOLA/IDOR) is the top API security risk: an endpoint returns another user’s record because it never checks who’s asking. Pawse makes it a two-click test — strip the <code>Authorization</code> header and resend, or replay the exact request as a different identity and compare the responses.",
  [("Add an auth profile.","In Settings, save the token for a low-privilege user as a profile, and mark it “should be denied”."),
   ("Capture a request.","Arm your app’s tab and trigger the call you want to test, e.g. <code>GET /api/orders/42</code>."),
   ("Replay as the other user.","In the Workspace Repeater, resend it as that profile. Pawse shows both responses side by side."),
   ("Read the verdict.","If the forbidden profile still gets a 2xx, Pawse raises a high <em>Possible IDOR/BOLA</em> finding.")],
  '<span class="tok-mut"># GET /api/orders/42  replayed as two identities</span>\nAs sent  <span class="tok-add">200 OK</span>   {"id":42,"status":"open"}\nViewer   <span class="tok-rem">200 OK</span>   {"id":42,"status":"open"}   <span class="tok-rem">← Possible IDOR</span>\nAdmin    200 OK   {"id":42,"status":"open"}   (same as sent)',
  [("Can I test without a second account?","Yes — removing the <code>Authorization</code> header or cookie and getting a 2xx is itself flagged. A second token just makes the test stronger."),
   ("Does the replay use real cookies?","Yes. Replays run from your armed tab, so the request carries the page’s cookies and respects CORS, exactly like your app."),
   ("Where do the tokens go?","Auth-profile values stay in your Chrome profile and are only sent to your own API when you run a replay.")],
  "Test for IDOR and BOLA (broken object-level authorization) in Chrome: strip a token or replay an API request as another user with Pawse, and get a finding when a forbidden identity still gets a 2xx. Local only.")

usecase("edit-api-responses-in-chrome",
  "Edit API responses in Chrome — Pawse",
  "Edit API responses before your front-end sees them",
  "Rewrite the status, headers or body of a live API response to test how your UI handles anything the backend might return.",
  "Hard-to-reproduce states — an empty list, a 403, a malformed field — are easy when you can rewrite the response yourself. Pawse pauses the response after the API answers and lets you change it before your app receives it, with no server or mock framework.",
  [("Add a response rule.","Create a rule for the endpoint and set <em>Pause: Responses</em>."),
   ("Trigger the call.","Use your app; the response pauses in the side panel."),
   ("Edit it.","Change the status (e.g. 200 → 500), tweak headers, or edit the JSON body."),
   ("Send it on.","Your front-end receives your edited response as if it came from the API.")],
  '<span class="tok-mut"># Response to GET /api/orders/42</span>\nStatus  <span class="tok-rem">200</span>  <span class="tok-mut">→</span>  <span class="tok-add">500</span>\n{\n  <span class="tok-rem">"status": "open"</span>  <span class="tok-mut">→</span>  <span class="tok-add">"error": "Server error"</span>\n}',
  [("Can I edit binary or streamed responses?","Those pass through unchanged with a notice. JSON and text responses are fully editable."),
   ("Is this the same as a mock?","Related. Editing a response lets the real API run first; a mock answers without calling the API at all. Pawse does both."),
   ("Will it break CORS?","No — Pawse keeps the response on the same origin and recomputes framing headers for you.")],
  "Edit live API responses in Chrome with Pawse: change the status, headers or JSON body before your front-end receives them, to test error states and edge cases without a mock server. Local only.")

usecase("mock-api-errors",
  "Mock API errors and slow responses — Pawse",
  "Mock API errors, timeouts and empty states",
  "Answer a request yourself — force a 500, a slow response or an empty payload — without touching the backend or writing a mock server.",
  "You need to see how your app behaves when the API fails, stalls or returns nothing. Pawse can answer a matching request directly, so the API is never called. Set the status, body and an optional delay, and test your loading and error paths in seconds.",
  [("Add a mock rule.","Create a rule for the endpoint and choose <em>Action: Mock</em>."),
   ("Set the response.","Pick a status (e.g. 503), a content type and a body. Add a delay to simulate a slow API."),
   ("Use your app.","Matching requests get your mocked response; the real API is never contacted."),
   ("Or mock one request.","On any paused request, use the Mock tab to answer just that one.")],
  '<span class="tok-mut"># Rule: Mock  GET /api/**</span>\nStatus      <span class="tok-add">503 Service Unavailable</span>\nDelay       <span class="tok-add">2000 ms</span>\nBody        {"error":"maintenance"}\n<span class="tok-mut"># The API is never called.</span>',
  [("Does Pawse handle the CORS preflight?","Yes — it answers the preflight for mock rules itself, so a mocked endpoint works even if it doesn’t exist yet."),
   ("Can I simulate a timeout?","Set a delay longer than your app’s request timeout to see how it handles a stall."),
   ("Can I mock an endpoint that isn’t built?","Yes. That’s a common use — build the front-end against a mocked response before the API exists.")],
  "Mock API errors, timeouts and empty states in Chrome with Pawse: answer a request with a chosen status, body and delay without calling the backend, to test loading and error handling. Local only.")

usecase("modify-request-headers",
  "Modify request headers in Chrome — Pawse",
  "Modify request headers before they reach your API",
  "Edit Authorization, cookies, Origin, User-Agent and custom headers on a live request to probe how your API responds.",
  "Many API tests come down to headers: does the endpoint reject a missing token, trust a spoofed <code>Origin</code>, or leak with a swapped role header? Pawse pauses the request and lets you edit any header before it’s sent — with sensitive values masked and an advanced mode for the ones Chrome normally manages.",
  [("Arm the tab and trigger the call.","The request pauses in the side panel."),
   ("Open the Headers tab.","Edit, add or remove headers. Turn on advanced editing for Cookie, Origin, Referer and User-Agent."),
   ("Forward it.","Pawse sends your edited headers; it recomputes <code>Content-Length</code> for you."),
   ("Automate it.","Make it an auto-tamper rule to apply the same header change to every matching request.")],
  '<span class="tok-mut"># POST /api/orders — headers</span>\n<span class="tok-rem">Authorization: Bearer admin-token</span>   <span class="tok-mut">(removed)</span>\n<span class="tok-add">X-Role: viewer</span>                   <span class="tok-mut">(added)</span>\nOrigin: <span class="tok-rem">https://app.test</span> <span class="tok-mut">→</span> <span class="tok-add">https://evil.test</span>',
  [("Can I edit Cookie and Origin?","Yes, with advanced header editing on. Pawse enforces the locks in the service worker, not just the UI."),
   ("Will a spoofed Origin get flagged?","Yes — if the API reflects your edited Origin and allows it, Pawse raises a CORS finding."),
   ("Can I apply a header change to every request?","Yes — an auto-tamper rule does it automatically, with no pausing.")],
  "Modify request headers in Chrome with Pawse: edit Authorization, cookies, Origin, User-Agent and custom headers on a live request, or automate it with a rule, to probe your API. Local only.")
print("use-cases done")

# ---------- sitemap + robots ----------
pages = ["", "features.html", "docs.html", "privacy.html",
         "use-cases/test-broken-authorization.html", "use-cases/edit-api-responses-in-chrome.html",
         "use-cases/mock-api-errors.html", "use-cases/modify-request-headers.html"]
sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
for p in pages:
    sm.append(f"  <url><loc>{SITE}/{p}</loc><changefreq>monthly</changefreq></url>")
sm.append("</urlset>")
open("sitemap.xml","w").write("\n".join(sm)+"\n")
open("robots.txt","w").write(f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n")
print("sitemap+robots done")
