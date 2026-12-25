import os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site'))
SITE = "https://pawse.shrihari-uma-1999.workers.dev/"  # replace with your domain before publishing
SITE = SITE.rstrip("/")  # avoid double slashes in canonical/OG/sitemap URLs
CWS_URL = "https://chromewebstore.google.com/detail/pawse-interceptor/lifdjjnfnemeedpgoieohgafnhmopcmd"
GITHUB_URL = "https://github.com/ShrihariMohan/pawse"
GITHUB_EXT = "https://github.com/ShrihariMohan/pawse/tree/main/pawse/extension"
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
<a href="{base}comparisons/index.html">Compare</a>
<a href="{base}blog/index.html">Blog</a>
<a href="{base}privacy.html">Privacy</a>
<a class="ghlink" href="{GITHUB_URL}" target="_blank" rel="noopener" title="Star Pawse on GitHub" aria-label="Star Pawse on GitHub"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M8 .2a8 8 0 00-2.5 15.6c.4.1.5-.2.5-.4v-1.4c-2 .4-2.5-.5-2.7-1-.1-.3-.6-1-1-1.2-.3-.2-.8-.6 0-.6.7 0 1.2.7 1.4 1 .8 1.3 2 1 2.6.7.1-.6.3-1 .5-1.2-1.8-.2-3.6-.9-3.6-4 0-.9.3-1.6.8-2.1 0-.2-.3-1 .1-2.1 0 0 .7-.2 2.2.8a7.4 7.4 0 014 0c1.5-1 2.2-.8 2.2-.8.4 1.1.1 1.9.1 2.1.5.5.8 1.2.8 2.1 0 3.1-1.9 3.8-3.6 4 .3.2.5.7.5 1.4v2.2c0 .2.1.5.5.4A8 8 0 008 .2z"/></svg><span>Star</span></a>
<a class="btn primary" href="{CWS_URL}" target="_blank" rel="noopener">Install</a>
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
<a href="{base}comparisons/index.html">Comparisons</a><a href="{base}blog/index.html">Blog</a>
<a href="{base}use-cases/test-broken-authorization.html">Test IDOR</a>
</div></div>
<div class="wrap" style="margin-top:20px">© Pawse. Not affiliated with Google or Chrome. “Local only” means no backend, no telemetry, no account.</div>
</footer>
</body></html>'''

def write(path, body, title, desc, schema=""):
    full = head(title, desc, "/"+path, schema) + body + foot("/"+path)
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
<div class="cta"><a class="btn primary lg" href="{CWS_URL}" target="_blank" rel="noopener">Add to Chrome</a><a class="btn lg" href="features.html">See all features</a></div>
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
<p>Pawse sends nothing to its developer or to third parties. The Repeater, fuzzer and scanner send requests to your API only when you run them. There’s no backend, no analytics, no account and no remote code. Rules, settings and the API index stay in your Chrome profile; request bodies are held in memory only unless you explicitly turn on saved history.</p>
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

<div class="band"><div class="wrap">
<h2 style="margin-top:0">How Pawse compares</h2>
<p style="max-width:680px">We'd rather be honest than oversell. Pawse isn't a Burp Suite or a proxy, and it's not trying to be. These write-ups say plainly where the other tools win and where Pawse fits.</p>
<div class="blog-grid" style="margin-top:20px">
<a class="post-card" href="comparisons/pawse-vs-requestly.html"><span class="kicker">vs Requestly</span><h3>vs Requestly</h3><p>Rule-based dev modifier &amp; mocking vs interactive, security-aware testing.</p></a>
<a class="post-card" href="comparisons/pawse-vs-burp-suite.html"><span class="kicker">vs Burp Suite</span><h3>vs Burp Suite</h3><p>A full security proxy vs a no-setup browser tool for lighter passes.</p></a>
<a class="post-card" href="comparisons/pawse-vs-owasp-zap.html"><span class="kicker">vs OWASP ZAP</span><h3>vs OWASP ZAP</h3><p>Open-source scanner vs browser-only, zero-setup testing.</p></a>
</div>
<p style="margin-top:18px"><a class="btn" href="comparisons/index.html">All comparisons</a> <a class="btn" href="blog/index.html">Read the blog</a></p>
</div></div>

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
<h3>From the Chrome Web Store (easiest)</h3>
<p><a class="btn primary" href="{CWS_URL}" target="_blank" rel="noopener">Add Pawse to Chrome</a></p>
<p>For a team, an admin can force-install it from <code>Admin console → Chrome → Apps &amp; extensions</code> using the extension ID.</p>
<h3>Load unpacked from GitHub (latest / to modify)</h3>
<ol>
<li>Get the code: <code>git clone {GITHUB_URL}.git</code>, or <a href="{GITHUB_URL}" target="_blank" rel="noopener">download the repo as a ZIP</a> and unzip it. The extension lives at <a href="{GITHUB_EXT}" target="_blank" rel="noopener"><code>pawse/extension</code></a>.</li>
<li>Open <code>chrome://extensions</code> and turn on <strong>Developer mode</strong> (top right).</li>
<li>Click <strong>Load unpacked</strong> and select the <code>pawse/extension</code> folder from the repo.</li>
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
docs = docs.replace("{CWS_URL}", CWS_URL).replace("{GITHUB_URL}", GITHUB_URL).replace("{GITHUB_EXT}", GITHUB_EXT)
write("docs.html", docs, "Pawse docs — install and usage guide",
      "How to install and use Pawse: add a rule, arm a tab, edit requests and responses, mock APIs, auto-tamper, replay as another user to test IDOR/BOLA, read findings, and export Jira or HAR reports.")

# ---------- Privacy ----------
privacy = '''
<article class="prose">
<h1>Privacy policy</h1>
<p><em>Last updated: 2026-12-25</em></p>
<div class="callout"><strong>Pawse collects nothing.</strong> No analytics, no telemetry, no account, no backend, and no remote code. Pawse sends nothing to its developer or to third parties. The Repeater, fuzzer and scanner send requests to your API only when you run them.</div>

<h2>What Pawse accesses</h2>
<p>When you arm a tab, Pawse uses Chrome’s debugger to read and, at your instruction, change the HTTP requests that tab sends to the API origins in your rules — and, when you ask it to pause responses, the responses to them. It can see request and response URLs, headers and bodies for those calls.</p>

<h2>What Pawse stores</h2>
<table>
<thead><tr><th>Data</th><th>Where</th><th>Lifetime</th></tr></thead>
<tbody>
<tr><td>Rules, settings, API index, notes, auth profiles</td><td>chrome.storage.local (your device)</td><td>Until you delete them or uninstall</td></tr>
<tr><td>Security findings (endpoint, check, header/cookie name — never values)</td><td>chrome.storage.local</td><td>Until you clear them</td></tr>
<tr><td>Paused request/response headers, bodies, drafts</td><td>Service worker memory</td><td>Until you decide, the timeout, or disarm</td></tr>
<tr><td>Recent requests with their original credentials, so the Repeater, fuzzer and scanner can resend them</td><td>Service worker memory</td><td>Until disarm or you clear them</td></tr>
<tr><td>Last 25 requests, redacted</td><td>chrome.storage.session (memory)</td><td>Until Chrome restarts or you clear them</td></tr>
<tr><td>Saved history (opt-in, off by default), redacted</td><td>chrome.storage.local</td><td>Until you turn it off, delete it, or uninstall</td></tr>
</tbody>
</table>

<h2>Auth profiles</h2>
<p>If you create auth profiles, the header values you enter (such as tokens) are stored locally and unencrypted in your Chrome profile so Pawse can replay requests as those identities. They’re never shown back to you or transmitted anywhere by Pawse. They’re used only when you explicitly run a replay, which sends them to the API you’re testing from your own browser.</p>

<h2>What Pawse sends</h2>
<p>Nothing to us or to third parties. Pawse has no server and makes no background requests. It forwards the requests your app makes, and the Repeater, fuzzer and scanner send additional requests to the API you are testing, only when you run them. Reports leave your device only when you copy or download them yourself.</p>

<h2>Sharing &amp; removal</h2>
<p>Pawse does not sell, share or transfer any data. Uninstalling Pawse, or using <em>Delete all Pawse data</em> in Settings, removes everything it stored.</p>

<h2>Contact</h2>
<p>Questions about this policy: <a href="mailto:shrihari.uma.1999@gmail.com">shrihari.uma.1999@gmail.com</a>.</p>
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
   ("Does the replay use real cookies?","“As sent” uses the cookies from the original request. A profile replaces them: only the Authorization and Cookie values you saved in that profile are sent, so one user’s session is never mixed with another’s."),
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


# ============================================================
# Comparisons + blog (honest, SEO) — appended to the generator
# ============================================================
import json as _json

def _crumbs(trail):
    # trail: list of (label, rel_href_or_None, abs_path_or_None). Last item = current page.
    parts = []
    items = []
    for i, (label, href, absp) in enumerate(trail):
        parts.append(f'<a href="{href}">{label}</a>' if href else f'<span>{label}</span>')
        items.append({"@type":"ListItem","position":i+1,"name":label,**({"item":SITE+absp} if absp else {})})
    bc = {"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":items}
    return '<div class="wrap crumbs">' + ' › '.join(parts) + '</div>', f'<script type="application/ld+json">{_json.dumps(bc)}</script>'

def _article_schema(headline, desc, path, date="2026-12-02"):
    art = {"@context":"https://schema.org","@type":"Article","headline":headline,"description":desc,
           "datePublished":date,"dateModified":date,"author":{"@type":"Organization","name":"Pawse"},
           "publisher":{"@type":"Organization","name":"Pawse"},"mainEntityOfPage":SITE+"/"+path}
    return f'<script type="application/ld+json">{_json.dumps(art)}</script>'

def _faq_schema(faqs):
    fq = {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}} for q,a in faqs]}
    return f'<script type="application/ld+json">{_json.dumps(fq)}</script>'

def _cmp_table(tool, rows):
    head = f'<thead><tr><th>Dimension</th><th class="col-pawse">Pawse</th><th>{tool}</th></tr></thead>'
    body = "".join(f'<tr><th>{d}</th><td class="col-pawse">{p}</td><td>{t}</td></tr>' for d,p,t in rows)
    return f'<table class="cmp">{head}<tbody>{body}</tbody></table>'

# Each comparison: dict with keys below.
COMPARISONS = []
def C(**k): COMPARISONS.append(k)

C(slug="pawse-vs-requestly", tool="Requestly", cat="HTTP request interceptor & API mocking",
  tool_url="https://requestly.com/",
  title="Pawse vs Requestly — intercept & mock API requests in Chrome (honest comparison)",
  desc="An honest Pawse vs Requestly comparison: Requestly is a mature, rule-based request modifier and mock tool with a team/cloud layer; Pawse is a local-only, interactive intercept-edit-and-security-test tool. When to pick each.",
  intro="Requestly is one of the most popular browser tools for developers: it redirects URLs, modifies headers, mocks API responses, injects scripts and more, using rules that apply automatically. It has matured into a broader platform with a desktop app, team workspaces and a cloud/account layer. Pawse overlaps on interception and mocking, but comes at it differently — you arm a tab and pause individual requests to edit them by hand, and it adds a security layer (passive findings, replay-as for IDOR/BOLA, a JWT inspector) with a strict local-only, no-account promise.",
  pick_pawse="You want to pause and edit one live request at a time, test for authorization bugs, and keep everything on your machine with no account.",
  pick_tool="You want mature, always-on rules (redirects, header rules, mocks) across your team, a polished desktop app, and don't need the security-testing angle.",
  rows=[
    ("Model","Interactive: arm a tab, pause a request, edit, forward","Rule-based: define rules that apply automatically"),
    ("Edit request body / headers / query","Yes, on a paused request","Yes, via rules"),
    ("Edit / mock responses","Yes — pause the response, or mock with a rule","Yes — strong mocking, response rules"),
    ("Security testing","Passive findings, replay-as (IDOR/BOLA), JWT inspector","Not a focus"),
    ("Account / cloud","None — local only","Optional account; team/cloud features"),
    ("Data handling","No backend, no telemetry, no account","Has cloud sync / account options"),
    ("Scope","Your own dev/staging APIs in one armed tab","Broad dev workflow, many browsers/app"),
    ("Price","Free","Free tier + paid plans"),
  ],
  tool_wins=["More mature and widely used, with years of polish and a large feature set.","Rule-based automation applies without arming a tab or pausing each request.","Desktop app and team/cloud collaboration.","Broader dev features (URL redirects, script injection, GraphQL rules)."],
  pawse_wins=["Security testing built in: passive findings, IDOR/BOLA replay-as, JWT inspector.","Strict local-only: no account, no backend, no telemetry.","Interactive pause-and-edit of a single live request, with a per-request security report.","Nothing to sync or sign into."],
  bottom="If your job is day-to-day development — redirecting URLs, faking headers, mocking endpoints across the team — Requestly is the more complete, more established tool. If your job is testing your own API's behaviour and security by hand, and you care about keeping request data on your machine, Pawse is the better fit. They're not mutually exclusive; plenty of teams would use Requestly for dev and Pawse for a focused security pass.",
  faqs=[("Is Pawse a Requestly alternative?","For interactive request/response editing and mocking on your own APIs, yes. For Requestly's rule automation, team and cloud features, it isn't a replacement."),
        ("Does Pawse have an account like Requestly?","No. Pawse has no account, backend or telemetry — everything stays in your Chrome profile."),
        ("Can Pawse test for security bugs?","Yes — it runs passive checks on responses, flags possible IDOR/BOLA when you replay a request as another user, and includes a JWT inspector. Requestly doesn't focus on this.")])

C(slug="pawse-vs-modheader", tool="ModHeader", cat="Request/response header modifier",
  tool_url="https://modheader.com/",
  title="Pawse vs ModHeader — header editing vs full request interception",
  desc="Pawse vs ModHeader: ModHeader is a focused, reliable header modifier; Pawse edits the whole request and response, mocks, and adds security testing. Honest comparison of where each fits.",
  intro="ModHeader does one thing well: add, modify or remove request and response headers, with profiles you can toggle. It's fast, reliable and hugely popular for exactly that. Pawse is a broader tool — headers are just one of the things it edits on a paused request, alongside the body, query string and the response, plus mocking and security checks.",
  pick_pawse="You need to edit more than headers — bodies, query, responses — or you want to mock and security-test.",
  pick_tool="You only need to set or override headers and want the simplest, most reliable tool for that.",
  rows=[
    ("Edit headers","Yes, on paused requests and responses","Yes — its core strength"),
    ("Edit request body / query","Yes","No"),
    ("Edit / mock responses","Yes","Response headers only; no body editing"),
    ("Pause a live request","Yes","No — rules apply passively"),
    ("Security testing","Passive findings, replay-as, JWT","No"),
    ("Simplicity","A fuller tool with a learning curve","Very simple and focused"),
    ("Price","Free","Free tier + paid"),
  ],
  tool_wins=["Dead simple and extremely reliable for header work.","Header profiles you can flip instantly.","Lower overhead — no arming a tab, no debugger bar.","Well established with a big user base."],
  pawse_wins=["Edits the whole request and response, not just headers.","Mocks, auto-tamper rules, and security findings.","Replay a request as another identity to test IDOR/BOLA.","JWT inspector and boundary-value snippets."],
  bottom="If all you ever do is change headers, ModHeader is the right tool — it's simpler and purpose-built. Reach for Pawse when you need to edit bodies and responses, mock endpoints, or test authorization. Many people keep both: ModHeader for quick header flips, Pawse for a full intercept-and-test session.",
  faqs=[("Can Pawse replace ModHeader?","It can edit headers too, but ModHeader is simpler if headers are all you need. Pawse makes more sense when you also edit bodies/responses or test security."),
        ("Does Pawse edit response headers?","Yes, and the response body and status as well, which ModHeader doesn't do."),
        ("Which is lighter-weight?","ModHeader. Pawse uses Chrome's debugger to pause requests, so Chrome shows a debugging bar while a tab is armed.")])

C(slug="pawse-vs-burp-suite", tool="Burp Suite", cat="Professional web/API security proxy",
  tool_url="https://portswigger.net/burp",
  title="Pawse vs Burp Suite — lightweight browser testing vs a full security proxy",
  desc="Honest Pawse vs Burp Suite comparison. Burp is the professional standard for web/API security with a proxy, scanner and huge plugin ecosystem; Pawse is a no-setup, browser-only, local tool for lighter testing. When to use each.",
  intro="Burp Suite is the industry-standard platform for web and API security testing. It runs as an intercepting proxy with a CA certificate, and its Professional edition adds an automated scanner, Intruder for fuzzing, and a large ecosystem of extensions (including Autorize and Auth Analyzer for authorization testing). Pawse is not trying to replace Burp — it's a browser extension that does a focused slice of the same work with zero setup, no proxy or certificate, and nothing leaving your machine.",
  pick_pawse="You want a quick, no-setup pass on your own app's API in the browser, with no proxy or certificate, and no data leaving your machine.",
  pick_tool="You do professional security work and need a deep active scanner, advanced fuzzing (Intruder), full proxy capture and a plugin ecosystem.",
  rows=[
    ("Setup","Install extension, arm a tab","Install app, configure proxy + CA certificate"),
    ("Captures","Browser requests in the armed tab","All HTTP(S) traffic through the proxy, incl. non-browser"),
    ("Intercept & edit","Yes","Yes"),
    ("Automated scanning","Basic: up to ten checks on requests you captured","Yes (Professional), far deeper"),
    ("Fuzzing / Intruder","Basic: one insertion point, built-in or custom payloads","Yes (Intruder), far more powerful"),
    ("Authorization / IDOR testing","Replay-as auth profiles + finding","Autorize / Auth Analyzer extensions (more automated)"),
    ("Repeater","Yes (in-browser)","Yes (the original)"),
    ("Price","Free","Community free; Professional is paid"),
    ("Data","Local only","Local, but a heavier footprint"),
  ],
  tool_wins=["A far deeper automated vulnerability scanner, with crawling (Professional).","Intruder for fuzzing and brute-forcing at a scale Pawse doesn't attempt.","Proxy captures everything, including native apps and non-browser clients.","Autorize/Auth Analyzer automate the dual-identity IDOR test more fully than a manual replay.","Massive extension ecosystem and professional support."],
  pawse_wins=["Zero setup — no proxy, no CA certificate.","Runs in the page, so requests carry real cookies/CORS automatically.","Local only with no account; nothing to configure or trust.","A gentle on-ramp for developers who find Burp heavy.","Free, with a dev-QA friendly UI."],
  bottom="For serious, thorough security assessments, Burp Suite is the right tool and Pawse's small scanner and fuzzer don't compete with Burp's scanner, Intruder or proxy reach. Pawse's niche is the opposite end: a developer or QA engineer who wants to catch authorization mistakes, bad CORS, leaky responses and token issues on their own app without standing up a proxy. Use Pawse for the quick, local pass; use Burp when you need depth.",
  faqs=[("Is Pawse a Burp Suite alternative?","Only for lightweight, browser-based testing. Pawse has a basic scanner and fuzzer, but Burp's scanner, Intruder and proxy reach go far beyond them."),
        ("Do I need a proxy or certificate for Pawse?","No. Pawse uses Chrome's debugger in one armed tab — there's no proxy or CA certificate to install."),
        ("Can Pawse find IDOR like Burp + Autorize?","It can replay a request as another identity and flag a forbidden one that still gets a 2xx. Autorize automates this across every request more thoroughly.")])

C(slug="pawse-vs-owasp-zap", tool="OWASP ZAP", cat="Open-source security proxy & scanner",
  tool_url="https://www.zaproxy.org/",
  title="Pawse vs OWASP ZAP — open-source proxy/scanner vs browser-only testing",
  desc="Pawse vs OWASP ZAP, honestly. ZAP is a free, open-source intercepting proxy with active and passive scanning; Pawse is a zero-setup browser extension for lighter, local API testing. Where each fits.",
  intro="OWASP ZAP is a free, open-source web security scanner — effectively the community alternative to Burp. It runs as an intercepting proxy with passive and active scanners, a spider, fuzzer and scripting. Like Burp, it needs a proxy and certificate setup and can capture all traffic. Pawse covers a narrow slice of this in the browser with no setup and a local-only promise.",
  pick_pawse="You want a fast, local, no-setup check on your own API without running a proxy.",
  pick_tool="You want thorough, open-source active and passive scanning, spidering and fuzzing, and can set up a proxy.",
  rows=[
    ("Cost / licence","Free","Free & open-source"),
    ("Setup","Browser extension, arm a tab","Proxy + CA certificate, desktop app"),
    ("Active scanning","Basic: up to ten checks on requests you captured","Yes, much broader"),
    ("Passive checks","Yes (CORS, cookies, headers, leaks)","Yes (broader)"),
    ("Spider / crawl","No","Yes"),
    ("Fuzzing","Basic: one insertion point, built-in or custom payloads","Yes, more extensive"),
    ("Captures non-browser traffic","No","Yes"),
    ("Data","Local only","Local"),
  ],
  tool_wins=["A much broader active scanner, plus a spider, which Pawse doesn't have.","Captures all traffic via the proxy, not just one tab.","Mature, open-source, extensible with scripts and add-ons.","Broader passive-scan ruleset."],
  pawse_wins=["No proxy or certificate setup at all.","Runs in the real page with real cookies/CORS.","Focused, developer-friendly UI for interactive editing.","Local-only with no account; quick to try."],
  bottom="ZAP is the better choice when you want thorough scanning for free and are willing to run a proxy. Pawse is for the moments you don't want to — a quick, hands-on look at your own API's requests, responses and authorization in the browser. If you already run ZAP, Pawse is a lightweight companion for interactive spot-checks.",
  faqs=[("Is Pawse like a browser-based ZAP?","In part. Pawse has passive checks, a basic active scanner and a fuzzer, but they only work on requests you captured. ZAP scans more deeply and can spider a whole site."),
        ("Is Pawse open-source?","Pawse runs locally and collects nothing; check the project for its current licensing. ZAP is fully open-source under the OWASP project."),
        ("Can I use both?","Yes — ZAP for scanning, Pawse for quick interactive edits and authorization replays in the browser.")])

C(slug="pawse-vs-owasp-penetration-testing-kit", tool="OWASP Penetration Testing Kit", cat="Browser pentest extension",
  tool_url="https://pentestkit.co.uk/",
  title="Pawse vs OWASP Penetration Testing Kit — two browser security extensions compared",
  desc="Pawse vs the OWASP Penetration Testing Kit extension, honestly. Both run in the browser for security testing; the Pentest Kit is a broad recon toolkit, Pawse is a focused intercept-edit-replay loop with a local-only promise.",
  intro="The OWASP Penetration Testing Kit (by pentestkit.co.uk) is the browser extension closest to Pawse in intent. It packs a lot into the browser: a request editor, JWT decoding, Swagger/OpenAPI awareness, technology and recon information, and more — aimed at penetration testers. Pawse is narrower and more opinionated: a clean intercept → edit → mock → replay → findings loop, built as much for developers and QA as for security folks, with a strict local-only stance.",
  pick_pawse="You want a focused, developer-friendly intercept-and-test workflow with built-in IDOR replay and a local-only promise.",
  pick_tool="You want a broad pentester toolkit in the browser — recon, tech fingerprinting, and many utilities in one place.",
  rows=[
    ("Focus","Intercept, edit, mock, replay, findings","Broad pentest/recon toolkit"),
    ("Request editor","Yes, interactive pause-and-edit","Yes"),
    ("JWT tooling","Decode, edit, re-sign, apply back","JWT decoding"),
    ("OpenAPI / Swagger","Import for index coverage","Awareness / parsing"),
    ("IDOR/BOLA replay-as","Yes, with a finding","Varies"),
    ("Passive security findings","Yes (CORS, cookies, headers, leaks)","Recon-oriented"),
    ("Audience","Developers, QA and security","Penetration testers"),
    ("Data","Local only, no account","Check the tool's own policy"),
  ],
  tool_wins=["Broader toolkit — recon, fingerprinting and more utilities.","Established in the pentesting community.","More general-purpose for offensive testing."],
  pawse_wins=["A tighter, more guided intercept-edit-replay-findings loop.","Dev/QA-friendly UI, not just a pentester tool.","Built-in replay-as-profile IDOR/BOLA test with a clear finding.","Explicit local-only, no-collection promise and a clean reporting flow (Jira/Markdown/Slack/HAR)."],
  bottom="If you want a Swiss-army pentest kit in the browser, the OWASP Penetration Testing Kit gives you more breadth. If you want a focused, well-signposted workflow for pausing, editing and replaying your own API's requests — and nice reports to file — Pawse is the more streamlined choice. They overlap, but they're built for slightly different people.",
  faqs=[("Which is more beginner-friendly?","Pawse is more guided and dev/QA-oriented; the Pentest Kit assumes more security background and offers more breadth."),
        ("Do both decode JWTs?","Yes. Pawse also lets you edit, re-sign (HS*) and apply the token back to the request."),
        ("Is either one local-only?","Pawse is explicitly local-only with no account. Check the Pentest Kit's own documentation for its data handling.")])

C(slug="pawse-vs-mitmproxy", tool="mitmproxy", cat="Interactive CLI/Python proxy",
  tool_url="https://mitmproxy.org/",
  title="Pawse vs mitmproxy — scriptable CLI proxy vs a no-setup browser tool",
  desc="Pawse vs mitmproxy, honestly. mitmproxy is a powerful, scriptable, free proxy for the terminal; Pawse is a zero-setup browser extension. When each one is the right tool.",
  intro="mitmproxy is a free, open-source interactive HTTPS proxy you drive from the terminal (or its web UI, mitmweb), with a full Python scripting API for rewriting traffic programmatically. It's a favourite for automation and for capturing traffic from any client, not just browsers. Pawse trades that power for simplicity: no proxy, no certificate, no scripting — just arm a tab and work in a side panel.",
  pick_pawse="You want to click, not script, and you only need your own browser's API traffic.",
  pick_tool="You want to script traffic rewriting, capture non-browser clients, or automate in CI.",
  rows=[
    ("Interface","Browser side panel","Terminal (mitmproxy) or web UI (mitmweb)"),
    ("Setup","Install extension, arm a tab","Install, configure proxy + certificate"),
    ("Scripting / automation","No (rules & auto-tamper only)","Full Python API"),
    ("Captures non-browser traffic","No","Yes"),
    ("Security findings","Yes, built-in","Build your own with scripts"),
    ("IDOR replay-as","Yes, built-in","Scriptable"),
    ("Learning curve","Low","Higher"),
    ("Cost","Free","Free & open-source"),
  ],
  tool_wins=["Full Python scripting for programmatic rewriting and automation.","Captures any client's traffic, not just the browser.","Great for CI and repeatable automated flows.","Open-source and highly extensible."],
  pawse_wins=["No proxy or certificate — nothing to configure.","Point-and-click UI with built-in security findings and IDOR replay.","Runs in the page with real cookies/CORS.","Much lower learning curve for a quick manual test."],
  bottom="mitmproxy wins whenever you want to script or automate traffic manipulation, or capture something that isn't a browser. Pawse wins when you just want to pause a request in your app and poke at it by hand, with security checks already wired up. Different tools for different moods — automation versus a quick manual session.",
  faqs=[("Can Pawse script traffic like mitmproxy?","No. Pawse offers rules and auto-tamper for repeatable edits, but not a full scripting API. For programmatic control, use mitmproxy."),
        ("Do I need to configure a proxy for Pawse?","No — it uses Chrome's debugger in one armed tab."),
        ("Which captures mobile or server traffic?","mitmproxy. Pawse only sees the browser tab you arm.")])

C(slug="pawse-vs-fiddler", tool="Fiddler", cat="HTTP(S) debugging proxy",
  tool_url="https://www.telerik.com/fiddler",
  title="Pawse vs Fiddler — classic debugging proxy vs a browser extension",
  desc="Pawse vs Fiddler, honestly. Fiddler is a long-standing HTTP(S) debugging proxy for inspecting and replaying traffic; Pawse is a no-setup, browser-only, security-aware tool. When to use each.",
  intro="Fiddler is a long-established HTTP(S) debugging proxy (Fiddler Classic on Windows, and the cross-platform Fiddler Everywhere) for capturing, inspecting, editing and replaying traffic across your whole machine. It's a staple for web debugging. Pawse covers a slimmer slice — browser-tab traffic only — but with no proxy setup and built-in security testing.",
  pick_pawse="You only need your browser's API traffic and want zero setup plus security checks.",
  pick_tool="You need to capture and debug traffic across apps on your machine, not just the browser.",
  rows=[
    ("Scope","One armed browser tab","All system HTTP(S) traffic"),
    ("Setup","Install extension","Install app, configure proxy/certificate"),
    ("Platforms","Chrome (any OS)","Windows (Classic); cross-platform (Everywhere)"),
    ("Edit & replay","Yes","Yes"),
    ("Security findings","Built-in","Not a focus"),
    ("IDOR replay-as","Built-in","Manual"),
    ("Account","None","Everywhere has account/cloud options"),
    ("Cost","Free","Free tier + paid (Everywhere)"),
  ],
  tool_wins=["Captures traffic from any application, not just the browser.","Decades of debugging features and session tooling.","Deep inspection and composer for crafting requests.","Cross-platform via Fiddler Everywhere."],
  pawse_wins=["No proxy or certificate to set up.","Security checks and IDOR replay built in.","Local-only, no account.","Runs in the page with real cookies/CORS."],
  bottom="Fiddler is the better general-purpose debugging proxy, especially when you need to see traffic beyond the browser. Pawse is the quicker choice for a browser-only, security-minded look at your own API — no proxy, no certificate, nothing to sign into.",
  faqs=[("Is Pawse a Fiddler alternative?","For browser API traffic with a security slant, yes. For whole-machine capture and Fiddler's debugging depth, no."),
        ("Does Pawse need admin/proxy setup?","No. Fiddler installs a system proxy and certificate; Pawse uses Chrome's debugger in one tab."),
        ("Which handles non-browser apps?","Fiddler. Pawse is browser-only.")])

C(slug="pawse-vs-charles-proxy", tool="Charles Proxy", cat="HTTP debugging proxy (desktop)",
  tool_url="https://www.charlesproxy.com/",
  title="Pawse vs Charles Proxy — desktop proxy vs a browser extension",
  desc="Pawse vs Charles Proxy, honestly. Charles is a well-loved desktop HTTP proxy for inspecting and rewriting traffic (incl. mobile); Pawse is a no-setup browser extension with security testing. Where each fits.",
  intro="Charles is a popular desktop HTTP proxy, especially loved for debugging mobile app traffic via its proxy and SSL options. It inspects, throttles, rewrites and replays traffic across your machine and devices. Pawse does a narrower, browser-only job, but without the proxy and certificate setup, and with security testing built in.",
  pick_pawse="Your target is a web app's API in the browser and you want zero setup plus security checks.",
  pick_tool="You need to debug mobile or desktop app traffic, or want Charles's throttling and rewrite tooling across devices.",
  rows=[
    ("Scope","One armed browser tab","System + mobile device traffic"),
    ("Setup","Install extension","Install app, proxy + SSL certificates"),
    ("Mobile debugging","No","Yes (its strength)"),
    ("Throttling / bandwidth sim","Latency injection on rules","Yes, detailed"),
    ("Edit & replay","Yes","Yes (rewrite, repeat)"),
    ("Security findings","Built-in","Not a focus"),
    ("Cost","Free","Paid (trial available)"),
  ],
  tool_wins=["Excellent for mobile app traffic debugging.","Detailed throttling and rewrite rules across devices.","Mature desktop tooling and session management.","Sees traffic beyond the browser."],
  pawse_wins=["No proxy or certificates to install.","Free, with security checks and IDOR replay built in.","Local-only, no account.","Runs in the real page with its cookies/CORS."],
  bottom="If you debug mobile or cross-device traffic, Charles is worth its price and Pawse can't help there. For a browser-based, security-aware test of your own API with no setup, Pawse is the lighter option. Teams often own Charles for mobile and reach for a browser tool for quick web checks.",
  faqs=[("Can Pawse debug mobile apps?","No — Pawse is browser-only. Charles is the better choice for mobile traffic."),
        ("Does Pawse simulate slow networks?","It can inject latency per rule when mocking or tampering, but Charles has far more detailed throttling."),
        ("Is Pawse free?","Yes. Charles is paid with a trial.")])

C(slug="pawse-vs-proxyman", tool="Proxyman", cat="Modern macOS/iOS debugging proxy",
  tool_url="https://proxyman.com/",
  title="Pawse vs Proxyman — modern desktop proxy vs a browser extension",
  desc="Pawse vs Proxyman, honestly. Proxyman is a modern, native debugging proxy (macOS/iOS, now cross-platform) often pitched as a Burp/Charles alternative; Pawse is a zero-setup, browser-only, security-aware tool.",
  intro="Proxyman is a modern, native HTTP debugging proxy — polished on macOS and iOS and now broader — frequently recommended as a friendlier Charles or a lighter Burp for inspecting and rewriting traffic, including mobile. Pawse isn't a proxy at all; it's a browser extension that pauses and edits requests in one tab, with security testing included and nothing to configure.",
  pick_pawse="Your target is browser API traffic and you want zero setup plus built-in security checks.",
  pick_tool="You need native desktop/mobile traffic capture with a polished proxy and rewrite tooling.",
  rows=[
    ("Scope","One armed browser tab","System + mobile traffic"),
    ("Setup","Install extension","Install app, proxy + certificate"),
    ("Mobile debugging","No","Yes"),
    ("Rewrite / map / breakpoints","Rules, auto-tamper, pause-and-edit","Yes, rich tooling"),
    ("Security findings","Built-in","Not a focus"),
    ("IDOR replay-as","Built-in","Manual"),
    ("Cost","Free","Free tier + paid"),
  ],
  tool_wins=["Native, polished desktop UX with powerful rewrite/breakpoint tools.","Captures mobile and non-browser traffic.","Great general-purpose debugging proxy.","Scales to heavier inspection work."],
  pawse_wins=["No proxy or certificate setup.","Security checks and IDOR/BOLA replay built in.","Local-only, no account.","Runs in the page with real cookies/CORS."],
  bottom="Proxyman is the stronger general debugging proxy, particularly on macOS and for mobile. Pawse is the quicker, security-minded choice for browser-only API work with no setup. If you already run Proxyman, Pawse complements it for fast in-browser authorization and response checks.",
  faqs=[("Is Pawse a Proxyman alternative?","For browser API testing with a security angle, yes. For native/mobile capture and Proxyman's rewrite tooling, no."),
        ("Do I need a certificate for Pawse?","No. Proxyman installs a proxy and certificate; Pawse uses Chrome's debugger in one tab."),
        ("Which is better for mobile?","Proxyman. Pawse is browser-only.")])

C(slug="pawse-vs-postman", tool="Postman", cat="API client (build & send requests)",
  tool_url="https://www.postman.com/",
  title="Pawse vs Postman — sending requests vs intercepting them",
  desc="Pawse vs Postman, honestly — they solve different problems. Postman builds and sends API requests from scratch; Pawse intercepts and edits the requests your real app already sends, and tests their security.",
  intro="Postman is an API client: you build requests from scratch, organise them in collections, write tests and share them with your team. It's where you design and exercise an API deliberately. Pawse works on the other side — it intercepts the requests your real front-end already makes, so you test the app's actual behaviour, and it adds security checks. They're complementary more than competing.",
  pick_pawse="You want to test the requests your real app sends — as the app, with its cookies and context — and check their security.",
  pick_tool="You want to design, organise, document and share API requests, write tests, and run collections.",
  rows=[
    ("Core job","Intercept & edit the app's real requests","Build & send requests you craft"),
    ("Runs as the app (cookies/CORS)","Yes","No — a separate client"),
    ("Collections / docs / sharing","No","Yes, its strength"),
    ("Automated test scripts","No","Yes"),
    ("Mocking","Yes, in the browser","Yes (mock servers)"),
    ("Security findings / IDOR replay","Yes","Not a focus"),
    ("Account / cloud","None","Account & cloud workspace"),
    ("Price","Free","Free tier + paid"),
  ],
  tool_wins=["Purpose-built for designing, organising and documenting APIs.","Collections, environments, test scripts and team sharing.","Runs a request independent of any app.","Mature ecosystem and collaboration."],
  pawse_wins=["Tests the requests your real app actually sends, in context.","Edits a live request mid-flight and sees the app's reaction.","Security checks and IDOR/BOLA replay built in.","Local-only, no account."],
  bottom="This isn't really either/or: Postman is for building and sharing API requests; Pawse is for intercepting and security-testing the ones your app sends for real. Use Postman to design and document, and Pawse to verify how the live app behaves and whether its API leaks or mis-authorises. Many developers use both.",
  faqs=[("Is Pawse a Postman alternative?","Not directly — Postman builds requests; Pawse intercepts the ones your app already makes. They solve different problems."),
        ("Can Pawse send a request from scratch?","Its Repeater can edit and resend a captured request, but Pawse isn't an API client like Postman."),
        ("Which tests security?","Pawse — passive findings and IDOR/BOLA replay. Postman focuses on building and testing API calls, not security assessment.")])

def comparison_page(c):
    trail = [("Home","../index.html","/index.html"),("Comparisons","index.html","/comparisons/index.html"),(f"vs {c['tool']}",None,None)]
    crumbs_html, crumbs_schema = _crumbs(trail)
    rows = _cmp_table(c["tool"], c["rows"])
    tw = "".join(f"<li>{x}</li>" for x in c["tool_wins"])
    pw = "".join(f"<li>{x}</li>" for x in c["pawse_wins"])
    faqs_html = "".join(f"<h3>{q}</h3><p>{a}</p>" for q,a in c["faqs"])
    body = f'''{crumbs_html}
<section class="hero" style="padding:28px 0 8px;text-align:left"><div class="wrap">
<span class="tag">Comparison · honest, not sales</span>
<h1 style="max-width:820px">Pawse vs {c['tool']}</h1>
<p class="lead" style="margin-left:0">{c['tool']} — {c['cat']}. Here's where it's stronger, where Pawse is, and which to pick.</p>
</div></section>
<article class="prose">
<p>{c['intro']}</p>
<div class="verdict">
<div class="vrow"><b>Pick Pawse if…</b><span>{c['pick_pawse']}</span></div>
<div class="vrow"><b>Pick {c['tool']} if…</b><span>{c['pick_tool']}</span></div>
</div>
<h2>Feature comparison</h2>
{rows}
<div class="cols-2">
<div class="box lose"><h3>Where {c['tool']} is stronger</h3><ul>{tw}</ul></div>
<div class="box win"><h3>Where Pawse is stronger</h3><ul>{pw}</ul></div>
</div>
<h2>Which should you use?</h2>
<p>{c['bottom']}</p>
<h2>FAQ</h2>
{faqs_html}
<p class="tool-note">{c['tool']} is a trademark of its respective owner. Pawse is an independent project and isn't affiliated with or endorsed by {c['tool']}. This comparison reflects general, public capabilities at the time of writing; features change, so check each tool's site (<a href="{c['tool_url']}" rel="nofollow noopener" target="_blank">{c['tool_url']}</a>) for the latest.</p>
<p style="margin-top:24px"><a class="btn primary lg" href="../docs.html#install">Try Pawse</a> <a class="btn lg" href="index.html">See all comparisons</a></p>
</article>'''
    schema = _article_schema(f"Pawse vs {c['tool']}", c["desc"], f"comparisons/{c['slug']}.html") + _faq_schema(c["faqs"]) + crumbs_schema
    write(f"comparisons/{c['slug']}.html", body, c["title"], c["desc"], schema)

def build_comparisons():
    cards = "".join(
        f'<a class="post-card" href="{c["slug"]}.html"><span class="kicker">vs {c["tool"]}</span><h3>Pawse vs {c["tool"]}</h3><p>{c["cat"]}.</p></a>'
        for c in COMPARISONS)
    body = f'''<div class="wrap crumbs"><a href="../index.html">Home</a> › <span>Comparisons</span></div>
<section class="hero" style="padding:28px 0 8px;text-align:left"><div class="wrap">
<h1>How Pawse compares</h1>
<p class="lead" style="margin-left:0">Honest, no-spin comparisons with the other tools people use to intercept, edit, mock and security-test API traffic. Each page says plainly where the other tool wins.</p>
</div></section>
<section class="wrap"><div class="blog-grid">{cards}</div>
<p class="tool-note">All names are trademarks of their respective owners. Pawse is an independent project, not affiliated with any of them. Comparisons reflect general public capabilities at the time of writing.</p></section>'''
    write("comparisons/index.html", body, "Pawse comparisons — vs Requestly, Burp Suite, ZAP, mitmproxy & more",
          "Honest comparisons of Pawse with Requestly, ModHeader, Burp Suite, OWASP ZAP, mitmproxy, Fiddler, Charles, Proxyman, Postman and the OWASP Penetration Testing Kit. Where each tool wins.")
    for c in COMPARISONS:
        comparison_page(c)
    print(f"comparisons done ({len(COMPARISONS)})")


# ---------- Blog ----------
BLOG = []
def B(**k): BLOG.append(k)

B(slug="best-chrome-extensions-to-intercept-http-requests",
  title="Best Chrome extensions to intercept and modify HTTP requests (2026)",
  desc="A practical, honest roundup of Chrome extensions for intercepting, modifying and mocking HTTP requests in 2026 — Requestly, ModHeader, Pawse and others — with what each is actually good at.",
  kicker="Roundup", date="2026-12-02",
  intro="If you build or test web apps, you eventually need to change a request or response without changing the code. Browser extensions make that quick. Here are the ones worth knowing, and — honestly — what each is best at. We include our own tool, Pawse, and try to be fair about where the others beat it.",
  sections=[
    ("Requestly — the all-rounder","<a href='https://requestly.com/' rel='nofollow noopener' target='_blank'>Requestly</a> is the most full-featured: rule-based URL redirects, header modification, API mocking, script injection and more, with a desktop app and team/cloud features. If you want always-on rules across a team, start here. The trade-offs are that it's rule-based rather than interactive, and it has an optional account/cloud layer.","../comparisons/pawse-vs-requestly.html"),
    ("ModHeader — headers, done simply","<a href='https://modheader.com/' rel='nofollow noopener' target='_blank'>ModHeader</a> does one thing — add, change or remove request/response headers — and does it reliably with toggleable profiles. If headers are all you need, nothing is simpler.","../comparisons/pawse-vs-modheader.html"),
    ("Pawse — interactive editing + security checks","Pawse (ours) pauses a live request so you can edit the body, query, headers or the response by hand, mock it, or replay it as another user to test for IDOR/BOLA — plus passive security checks. It's local-only with no account. It's heavier than ModHeader and less rule-automated than Requestly; it shines for interactive, security-minded testing of your own API.",None),
    ("Others worth a look","There are smaller players for mocking and interception (for example Mockery and various 'HTTP interceptor' extensions). They're fine for narrow jobs; evaluate them against the two leaders above.",None),
  ],
  closing="There's no single winner — it depends on the job. Rules across a team: Requestly. Quick header flips: ModHeader. Interactive editing with security testing on your own API, kept local: Pawse. Many developers keep more than one installed.",
  faqs=[("What's the difference between rule-based and interactive interception?","Rule-based tools (like Requestly) apply changes automatically whenever a request matches. Interactive tools (like Pawse) pause a specific live request so you can edit it by hand before it's sent."),
        ("Can these extensions see HTTPS traffic?","Yes — they operate inside the browser, so they work with HTTPS pages without a proxy or certificate."),
        ("Are any of them local-only?","Pawse is explicitly local-only with no account or backend. Others may offer cloud/account features — check each tool's policy.")])

B(slug="lightweight-burp-suite-alternatives-for-api-testing",
  title="Lightweight Burp Suite alternatives for API security testing",
  desc="Honest look at lighter alternatives to Burp Suite for API security testing — OWASP ZAP, mitmproxy, Proxyman and browser-based tools like Pawse — and when a full proxy is still worth it.",
  kicker="Guide", date="2026-12-02",
  intro="Burp Suite is the professional standard for web and API security, but it's heavyweight: a proxy, a certificate, and a lot of tool. Sometimes you want something lighter for a quick pass. Here are honest alternatives, from free proxies to browser extensions — including when you should just use Burp.",
  sections=[
    ("OWASP ZAP — free and open-source","<a href='https://www.zaproxy.org/' rel='nofollow noopener' target='_blank'>OWASP ZAP</a> is the closest free alternative to Burp: an intercepting proxy with passive and active scanning, spidering and fuzzing. If you want real scanning without a licence, it's the answer. It still needs a proxy and certificate setup.","../comparisons/pawse-vs-owasp-zap.html"),
    ("mitmproxy — scriptable and automatable","<a href='https://mitmproxy.org/' rel='nofollow noopener' target='_blank'>mitmproxy</a> is a free, scriptable proxy driven from the terminal. Great when you want to automate traffic rewriting or capture non-browser clients. Higher learning curve.","../comparisons/pawse-vs-mitmproxy.html"),
    ("Proxyman — a friendlier proxy","<a href='https://proxyman.com/' rel='nofollow noopener' target='_blank'>Proxyman</a> is a polished native proxy often pitched as a lighter Burp/Charles, strong on macOS and mobile. Still a proxy with a certificate, but a nicer UX.","../comparisons/pawse-vs-proxyman.html"),
    ("Pawse — no proxy at all","If your target is a web app's API and you don't want to set up a proxy, Pawse (ours) runs in the browser: pause and edit requests and responses, mock, and replay as another user to test IDOR/BOLA, with passive security checks. It's local-only. It also has a basic scanner and fuzzer that work on requests you captured, but no crawler, so it's a complement to the tools above, not a replacement for Burp's depth.",None),
  ],
  closing="For thorough assessments, Burp or ZAP earn their weight. For a quick, local, no-setup look — especially at authorization and response hygiene — a browser tool like Pawse gets you moving in a minute. Pick by depth: deep audit versus fast spot-check.",
  faqs=[("Is there a free Burp Suite alternative?","OWASP ZAP is free and open-source with active and passive scanning. mitmproxy is free and scriptable. Browser tools like Pawse are free but narrower."),
        ("Do I always need a proxy for API security testing?","No. A proxy captures everything (including non-browser clients) but needs setup. For browser-only testing, an extension like Pawse avoids the proxy and certificate entirely."),
        ("What can't a browser tool do that Burp can?","Deep automated scanning with crawling, large-scale fuzzing (Intruder), and capturing traffic from non-browser clients. Use Burp or ZAP for those.")])

B(slug="what-is-idor-bola-and-how-to-test-it",
  title="What is IDOR / BOLA, and how to test for it in the browser",
  desc="A plain-English explainer of IDOR / Broken Object-Level Authorization (BOLA) — the top API security risk — and practical ways to test for it, including in the browser with Pawse.",
  kicker="Explainer", date="2026-12-02",
  intro="IDOR — Insecure Direct Object Reference, known in API security as BOLA (Broken Object-Level Authorization) — is consistently ranked the number-one API risk. It's also one of the easiest classes of bug to test for. Here's what it is and how to check your own app, by hand and with tools.",
  sections=[
    ("What IDOR / BOLA actually is","An endpoint returns an object by id — <code>GET /api/orders/42</code> — but never checks whether the caller is allowed to see object 42. Change the id, or send the request as a different user, and you get back someone else's data. The fix is server-side authorization on every object access; the test is to try reaching one user's data as another.",None),
    ("How to test it by hand","Capture a request that fetches a resource you own. Then either (a) remove the <code>Authorization</code> header or cookie and resend — if you still get a 2xx, that's a red flag — or (b) resend the exact request with a second, lower-privilege user's token. If the second user gets the first user's data, you've found BOLA.",None),
    ("Testing it in the browser with Pawse","Pawse (ours) makes this a couple of clicks: save each identity as an auth profile, capture the request, and use the Repeater to replay it as another profile. Mark a profile as one that <em>should</em> be denied, and Pawse raises a high finding if it still gets a 2xx. A profile replaces the original Authorization and cookies, so save whichever one your app uses. See <a href='../use-cases/test-broken-authorization.html'>testing broken authorization</a>.","../comparisons/pawse-vs-burp-suite.html"),
    ("Doing it at scale","For large apps and professional work, Burp Suite with the Autorize or Auth Analyzer extensions automates the dual-identity comparison across every request — more thorough than a manual, per-request replay. Browser tools are for quick, targeted checks.",None),
  ],
  closing="BOLA is common because it's an easy mistake and an easy thing to forget to test. Whether you use a browser tool for a quick pass or Burp for a full sweep, the core method is the same: try to reach one user's objects as another, and make sure the server says no.",
  faqs=[("Is IDOR the same as BOLA?","Practically, yes. BOLA (Broken Object-Level Authorization) is the API-specific name; IDOR is the older, broader term for the same class of bug."),
        ("How do I test IDOR without a second account?","Removing the token or cookie and still getting a 2xx is a strong signal. A second account makes the test conclusive."),
        ("Can I test IDOR in the browser?","Yes. A tool like Pawse can replay a captured request as another identity and flag a forbidden one that still succeeds. For exhaustive coverage, Burp + Autorize automates it further.")])

B(slug="how-to-mock-api-responses-without-a-mock-server",
  title="How to mock API responses without a mock server",
  desc="Three ways to mock API responses without standing up a mock server — browser extensions, interception rules and editing live responses — with honest pros and cons.",
  kicker="How-to", date="2026-12-02",
  intro="You need your front-end to see a 500, an empty list or a slow response, but writing and hosting a mock server is overkill. You don't need one. Here are lighter ways to fake API responses, right where the request happens.",
  sections=[
    ("Option 1: Mock in the browser with a rule","A browser tool can answer a matching request itself, so the real API is never called. Set a status, body and optional delay and you've simulated an error or empty state. <a href='https://requestly.com/' rel='nofollow noopener' target='_blank'>Requestly</a> does this with mock rules; Pawse (ours) does it with a Mock rule or per-request, and answers the CORS preflight for you so a not-yet-built endpoint still works. See <a href='../use-cases/mock-api-errors.html'>mocking API errors</a>.","../comparisons/pawse-vs-requestly.html"),
    ("Option 2: Edit the real response","Sometimes you want the real API to run and only tweak what comes back. Pausing the response and editing its status, headers or body does that — closer to reality than a full mock. See <a href='../use-cases/edit-api-responses-in-chrome.html'>editing API responses</a>.",None),
    ("Option 3: A proxy with a map/rewrite rule","Desktop proxies (Charles, Proxyman, mitmproxy) can map a request to a local file or rewrite the response. More setup, but they work beyond the browser and across devices.","../comparisons/pawse-vs-proxyman.html"),
  ],
  closing="For most front-end work, mocking or editing responses in the browser is the fastest path — no server, no deploy. Reach for a proxy when you need to mock traffic outside the browser or across devices.",
  faqs=[("Can I mock an API that doesn't exist yet?","Yes. A browser mock answers the request directly. Pawse also answers the CORS preflight, so a not-yet-built cross-origin endpoint still resolves."),
        ("What's the difference between mocking and editing a response?","A mock skips the API entirely; editing a response lets the real API run and changes only what comes back — closer to production behaviour."),
        ("Do I need a mock server?","Often not. For browser front-ends, mocking or editing responses in the browser avoids standing up and hosting a server.")])

def blog_post(b):
    trail_html = f'<div class="wrap crumbs"><a href="../index.html">Home</a> › <a href="index.html">Blog</a> › <span>{b["kicker"]}</span></div>'
    secs = ""
    for item in b["sections"]:
        h3, para, link = (item + (None,))[:3] if len(item)==2 else item
        secs += f"<h2>{h3}</h2><p>{para}</p>"
        if link: secs += f'<p><a href="{link}">Read the detailed comparison →</a></p>'
    faqs_html = "".join(f"<h3>{q}</h3><p>{a}</p>" for q,a in b["faqs"])
    body = f'''{trail_html}
<article class="prose">
<p class="kicker" style="color:var(--mint-ink);font-weight:700;text-transform:uppercase;letter-spacing:.04em;font-size:.8rem">{b["kicker"]}</p>
<h1>{b["title"]}</h1>
<p class="post-meta">Published {b["date"]} · by the Pawse team</p>
<p class="lead" style="margin-left:0;font-size:1.1rem">{b["intro"]}</p>
{secs}
<h2>FAQ</h2>
{faqs_html}
<p class="tool-note">Product names are trademarks of their respective owners; Pawse is independent and not affiliated with them. Capabilities described reflect general public information at the time of writing and can change.</p>
<p style="margin-top:24px"><a class="btn primary lg" href="../docs.html#install">Try Pawse</a> <a class="btn lg" href="index.html">More articles</a></p>
</article>'''
    schema = _article_schema(b["title"], b["desc"], f"blog/{b['slug']}.html", b["date"]) + _faq_schema(b["faqs"])
    write(f"blog/{b['slug']}.html", body, b["title"], b["desc"], schema)

def build_blog():
    cards = "".join(
        f'<a class="post-card" href="{b["slug"]}.html"><span class="kicker">{b["kicker"]}</span><h3>{b["title"]}</h3><p>{b["desc"][:120]}…</p></a>'
        for b in BLOG)
    body = f'''<div class="wrap crumbs"><a href="../index.html">Home</a> › <span>Blog</span></div>
<section class="hero" style="padding:28px 0 8px;text-align:left"><div class="wrap">
<h1>Pawse blog</h1>
<p class="lead" style="margin-left:0">Practical, honest writing on API testing and security — interception, mocking, IDOR/BOLA, and how the tools compare.</p>
</div></section>
<section class="wrap"><div class="blog-grid">{cards}</div></section>'''
    write("blog/index.html", body, "Pawse blog — API testing & security, honestly",
          "Practical guides on intercepting and mocking API requests, testing for IDOR/BOLA, and choosing tools — from the team behind Pawse.")
    for b in BLOG:
        blog_post(b)
    print(f"blog done ({len(BLOG)})")

# ---------- comparisons + blog appended below by the generator ----------
build_comparisons()
build_blog()

# ---------- sitemap + robots (auto-discovered) ----------
import glob as _glob
html = sorted(_glob.glob("**/*.html", recursive=True))
def _loc(f):
    return "" if f == "index.html" else f
sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
for f in html:
    pr = "1.0" if f == "index.html" else "0.7" if "/" not in f else "0.6"
    sm.append(f"  <url><loc>{SITE}/{_loc(f)}</loc><changefreq>monthly</changefreq><priority>{pr}</priority></url>")
sm.append("</urlset>")
open("sitemap.xml","w").write("\n".join(sm)+"\n")
open("robots.txt","w").write(f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n")
print(f"sitemap+robots done ({len(html)} pages)")
