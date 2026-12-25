import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilePath, explainMatch, templatePath, normalizeOrigin, looksLikeTestHost, endpointKey } from '../extension/lib/match.js';
import { isReadOnlyHeader, isSensitiveHeader, redactHeaderValue, redactBody, isSensitiveKey, sameHeaders, redactUrl } from '../extension/lib/headers.js';
import { headerChanges, bodyChanges, describeChanges } from '../extension/lib/diff.js';
import { buildRequestReport, buildIndexSummary, defaultTitle } from '../extension/lib/export.js';

test('path rules', () => {
  assert.ok(compilePath('/api/orders').test('/api/orders'));
  assert.ok(compilePath('/api/orders').test('/api/orders/'));
  assert.ok(!compilePath('/api/orders').test('/api/orders/1'));
  assert.ok(compilePath('/api/orders/:id').test('/api/orders/42'));
  assert.ok(!compilePath('/api/orders/:id').test('/api/orders/42/items'));
  assert.ok(compilePath('/api/orders/{id}').test('/api/orders/abc'));
  assert.ok(compilePath('/api/**').test('/api/a/b/c'));
  assert.ok(!compilePath('/api/**').test('/apix/a'));
  assert.ok(compilePath('/api/*.json').test('/api/x.json'));
  assert.ok(!compilePath('/api/*.json').test('/api/a/x.json'));
  assert.ok(!compilePath('/a.b').test('/aXb'), 'dots are literal');
});

test('explainMatch checks scheme, port, method and path', () => {
  const rule = { appOrigin: 'http://127.0.0.1:4100', apiOrigin: 'http://127.0.0.1:4200', method: 'POST', path: '/api/**', enabled: true };
  assert.ok(explainMatch(rule, { appOrigin: 'http://127.0.0.1:4100', method: 'post', url: 'http://127.0.0.1:4200/api/x?y=1' }).ok);
  const bad = explainMatch(rule, { appOrigin: 'http://127.0.0.1:4101', method: 'GET', url: 'https://127.0.0.1:4200/other' });
  assert.equal(bad.reasons.length, 4);
});

test('endpoint templates collapse ids, uuids, tokens and emails', () => {
  assert.equal(templatePath('/api/orders/42'), '/api/orders/{id}');
  assert.equal(templatePath('/api/u/3f2504e0-4f89-11d3-9a0c-0305e82c3301/x'), '/api/u/{id}/x');
  assert.equal(templatePath('/api/u/64b7f0c2a1e4c3d2b1a09f8e'), '/api/u/{id}');
  assert.equal(templatePath('/api/users/ada%40example.com'), '/api/users/{email}');
  assert.equal(templatePath('/api/orders/latest'), '/api/orders/latest');
  assert.equal(endpointKey('get', 'https://a', '/x'), 'GET https://a/x');
});

test('origins', () => {
  assert.deepEqual(normalizeOrigin('https://Api.Example.com:443'), { ok: true, origin: 'https://api.example.com' });
  assert.equal(normalizeOrigin('https://x.com/path').ok, false);
  assert.equal(normalizeOrigin('ftp://x').ok, false);
  assert.ok(looksLikeTestHost('https://api.staging.example.com'));
  assert.ok(looksLikeTestHost('http://localhost:3000'));
  assert.ok(looksLikeTestHost('https://qa2-api.example.com'));
  assert.ok(!looksLikeTestHost('https://api.example.com'));
});

test('header classes and redaction', () => {
  assert.ok(isReadOnlyHeader('Cookie'));
  assert.ok(isReadOnlyHeader('sec-ch-ua'));
  assert.ok(!isReadOnlyHeader('Authorization'));
  assert.ok(isSensitiveHeader('Authorization'));
  assert.ok(isSensitiveHeader('X-Session-Id'));
  assert.ok(!isSensitiveHeader('Content-Type'));
  assert.equal(redactHeaderValue('Authorization', 'Bearer abcdef'), 'Bearer [redacted, 6 chars]');
  assert.equal(redactHeaderValue('Accept', 'x'), 'x');
  assert.ok(sameHeaders([{ name: 'A', value: '1' }], [{ name: 'a', value: '1' }]));
});

test('body redaction', () => {
  for (const k of ['password', 'accessToken', 'refresh_token', 'apiKey', 'client-secret', 'cardNumber', 'cvv']) assert.ok(isSensitiveKey(k), k);
  for (const k of ['author', 'shipping', 'sortKey', 'tokenCount', 'name']) assert.ok(!isSensitiveKey(k), k);
  const r = JSON.parse(redactBody('{"name":"Ada","password":"hunter2","nested":{"token":"t"}}', 'application/json'));
  assert.equal(r.password, '[redacted]');
  assert.equal(r.nested.token, '[redacted]');
  assert.equal(r.name, 'Ada');
  assert.equal(redactBody('user=a&password=b', 'application/x-www-form-urlencoded'), 'user=a&password=%5Bredacted%5D');
});

test('diffs', () => {
  const hc = headerChanges(
    [{ name: 'Authorization', value: 'Bearer a' }, { name: 'X-A', value: '1' }],
    [{ name: 'X-A', value: '2' }, { name: 'X-Test', value: 'yes' }]);
  assert.deepEqual(hc.map((x) => `${x.name}:${x.kind}`).sort(), ['Authorization:removed', 'X-A:changed', 'X-Test:added']);
  const bc = bodyChanges('{"a":1,"b":{"c":2},"password":"x"}', '{"a":2,"b":{"c":2,"d":3},"password":"y"}');
  assert.deepEqual(bc.map((x) => `${x.path}:${x.kind}`).sort(), ['$.a:changed', '$.b.d:added', '$.password:changed']);
  assert.equal(bc.find((x) => x.path === '$.password').after, '[redacted]');
  assert.equal(bodyChanges('{"a":1}', '{ "a": 1 }')[0].kind, 'reformatted');
  assert.equal(bodyChanges('a=1', 'a=2')[0].path, '(body)');
  assert.match(describeChanges(hc, bc), /Authorization removed/);
});

const snap = {
  id: 'r1', method: 'POST', url: 'http://127.0.0.1:4200/api/orders/42?x=1', apiOrigin: 'http://127.0.0.1:4200', appOrigin: 'http://127.0.0.1:4100',
  pathTemplate: '/api/orders/{id}', ruleName: 'Orders', contentType: 'application/json', outcome: 'forwarded-edited',
  pausedAt: Date.now() - 5000, decidedAt: Date.now(), status: 401, statusText: 'Unauthorized',
  headerChanges: [{ name: 'Authorization', kind: 'removed', sensitive: true }, { name: 'X-Role', kind: 'added', sensitive: false, after: 'viewer|ro' }],
  bodyChanges: [{ path: '$.qty', kind: 'changed', before: '2', after: '-1' }],
  sentBody: '{\n  "qty": -1\n}', originalBody: '{"qty":2}',
};

test('reports in every format', () => {
  assert.match(defaultTitle(snap), /POST \/api\/orders\/\{id\} returns 401 with Authorization removed/);
  const jira = buildRequestReport(snap, { expected: 'Expect 401' }, 'jira').text;
  assert.match(jira, /^h2\. /);
  assert.match(jira, /\\\{id\\\}/, 'braces escaped so Jira does not read a macro');
  assert.match(jira, /viewer\\\|ro/, 'pipes escaped in table cells');
  assert.match(jira, /\{code:json\}/);
  assert.match(jira, /\|\|Field\|\|Change\|\|Before\|\|After\|\|/);
  const md = buildRequestReport(snap, {}, 'markdown').text;
  assert.match(md, /\| Header X-Role \| added \|  \| viewer\\\|ro \|/);
  assert.match(md, /```json/);
  const slack = buildRequestReport(snap, {}, 'slack').text;
  assert.match(slack, /^\*POST/);
  assert.match(slack, /• Header Authorization: removed/);
  const text = buildRequestReport(snap, { includeBody: false }, 'text').text;
  assert.doesNotMatch(text, /"qty": -1/);
  assert.match(text, /1\. Open http:\/\/127\.0\.0\.1:4100/);
  for (const f of ['jira', 'markdown', 'slack', 'text']) assert.doesNotMatch(buildRequestReport(snap, {}, f).text, /admin-token/);
});

test('index summary', () => {
  const entries = [
    { method: 'GET', pathTemplate: '/api/orders/{id}', apiOrigin: 'https://api', tests: 2, lastOutcome: 'forwarded-original', lastStatus: 200, lastTested: Date.now(), notes: 'ok' },
    { method: 'POST', pathTemplate: '/api/orders', apiOrigin: 'https://api', tests: 0, lastSeen: Date.now() - 1000 },
  ];
  const md = buildIndexSummary(entries, {}, 'markdown').text;
  assert.match(md, /2 APIs in this report, 1 tested/);
  assert.match(md, /Seen, not tested/);
  assert.match(buildIndexSummary(entries, {}, 'jira').text, /\|\|Method\|\|Endpoint/);
});

// ---------- 1.1: body formatting, query, advanced headers, checks, import/export ----------
import { prettyJson, minifyJson, outgoingBody, displayBody, parseQuery, withQuery, queryChanges, sameQuery, statusPhrase } from '../extension/lib/body.js';
import { enforceLockedHeaders, isReadOnlyResponseHeader, stripResponseFraming } from '../extension/lib/headers.js';
import { headerFindings, cookieFindings, bodyFindings, editFindings, luhn, splitSetCookie } from '../extension/lib/checks.js';
import { parseImport, mergeRules, exportRulesFile, exportSettingsFile, sanitizeSettings, validateRule, mergeIndex } from '../extension/lib/config.js';
import { buildFindingsReport } from '../extension/lib/export.js';

test('pretty and minify keep number literals byte-exact', () => {
  const src = '{"id":12345678901234567890,"amt":10.50,"s":"a, b: {c}","e":[],"o":{},"n":[1,{"x":"\\"q\\""}]}';
  const pretty = prettyJson(src);
  assert.match(pretty, /"id": 12345678901234567890/);
  assert.match(pretty, /"amt": 10.50/);
  assert.match(pretty, /"s": "a, b: \{c\}"/);
  assert.match(pretty, /"e": \[\]/);
  assert.equal(minifyJson(pretty), src);
  assert.equal(prettyJson('not json'), 'not json');
  assert.equal(prettyJson('42'), '42', 'scalars are left alone');
  assert.equal(displayBody(src, false), src);
});

test('outgoingBody sends original bytes when only whitespace changed', () => {
  const orig = '{"sku":"PAW-1","qty":2}';
  assert.deepEqual(outgoingBody(orig, prettyJson(orig)), { body: orig, changed: false });
  const edited = prettyJson(orig).replace('2', '3');
  assert.deepEqual(outgoingBody(orig, edited), { body: '{"sku":"PAW-1","qty":3}', changed: true });
  const multi = '{\n  "a": 1\n}';
  const e2 = '{\n    "a": 2\n}';
  assert.deepEqual(outgoingBody(multi, e2), { body: e2, changed: true }, 'indented originals are sent as typed');
  assert.deepEqual(outgoingBody('a=1', 'a=2'), { body: 'a=2', changed: true });
  assert.deepEqual(outgoingBody(orig, '{"sku": '), { body: '{"sku": ', changed: true }, 'broken JSON is sent as written');
});

test('query parse, rebuild and diff', () => {
  const url = 'https://api.test/v1/orders?page=2&tag=a&tag=b&q=hello%20world#frag';
  const q = parseQuery(url);
  assert.deepEqual(q.map((x) => x.name), ['page', 'tag', 'tag', 'q']);
  assert.equal(q[3].value, 'hello world');
  const next = q.filter((x) => x.name !== 'tag').concat({ name: 'limit', value: '500' });
  const u = new URL(withQuery(url, next));
  assert.equal(u.pathname, '/v1/orders');
  assert.equal(u.searchParams.get('limit'), '500');
  assert.equal(u.hash, '#frag');
  const ch = queryChanges(q, next);
  assert.deepEqual(ch.map((c) => `${c.name}:${c.kind}`).sort(), ['limit:added', 'tag:removed']);
  assert.ok(sameQuery(q, q.map((x) => ({ ...x }))));
  assert.equal(queryChanges([{ name: 'token', value: 'a' }], [{ name: 'token', value: 'b' }])[0].sensitive, true);
  assert.equal(statusPhrase(299), 'OK');
});

test('locked headers are enforced unless advanced editing is on', () => {
  const orig = [{ name: 'Cookie', value: 'a=1' }, { name: 'Authorization', value: 'x' }, { name: 'Content-Length', value: '9' }];
  const edited = [{ name: 'Cookie', value: 'a=2' }, { name: 'Authorization', value: 'y' }];
  const basic = enforceLockedHeaders(orig, edited, false);
  assert.equal(basic.find((h) => h.name === 'Cookie').value, 'a=1');
  assert.equal(basic.find((h) => h.name === 'Authorization').value, 'y');
  const adv = enforceLockedHeaders(orig, edited, true);
  assert.equal(adv.find((h) => h.name === 'Cookie').value, 'a=2');
  assert.equal(adv.find((h) => h.name === 'Content-Length').value, '9', 'framing stays locked');
  assert.equal(isReadOnlyHeader('Origin', true), false);
  assert.equal(isReadOnlyHeader('Host', true), true);
  assert.equal(isReadOnlyResponseHeader('Set-Cookie', false), true);
  assert.equal(isReadOnlyResponseHeader('Set-Cookie', true), false);
  assert.deepEqual(stripResponseFraming([{ name: 'Content-Encoding', value: 'gzip' }, { name: 'X', value: '1' }]), [{ name: 'X', value: '1' }]);
  assert.equal(redactHeaderValue('Set-Cookie', 'sid=abc'), '[redacted, 7 chars]');
});

test('passive header and cookie checks', () => {
  const f = headerFindings({ url: 'https://api.test/x', status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Credentials': 'true', 'Content-Type': 'application/json', Server: 'nginx/1.18.0' }, requestHadAuth: true });
  const ids = f.map((x) => x.check).sort();
  assert.deepEqual(ids, ['auth-cacheable', 'cors-any-credentials', 'no-hsts', 'no-nosniff', 'version-disclosure']);
  const clean = headerFindings({ url: 'https://api.test/x', status: 200, headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Content-Type-Options', value: 'nosniff' }, { name: 'Strict-Transport-Security', value: 'max-age=1' }, { name: 'Cache-Control', value: 'no-store' }], requestHadAuth: true });
  assert.deepEqual(clean, []);
  const refl = headerFindings({ url: 'http://api.test/x', status: 200, headers: { 'access-control-allow-origin': 'https://evil.test', 'access-control-allow-credentials': 'true' }, sentOrigin: 'https://evil.test', appOrigin: 'https://app.test' });
  assert.ok(refl.some((x) => x.check === 'cors-reflected-origin' && x.severity === 'high'));
  const c = cookieFindings({ url: 'https://api.test/', setCookies: splitSetCookie({ 'set-cookie': 'session_id=abc; Path=/\ntheme=dark; Secure; SameSite=Lax\nold=; Max-Age=0' }) });
  assert.deepEqual(c.map((x) => `${x.check}:${x.subject}`).sort(), ['cookie-no-httponly:session_id', 'cookie-no-samesite:session_id', 'cookie-no-secure:session_id']);
  assert.ok(!JSON.stringify(c).includes('abc'), 'cookie values never appear in findings');
});

test('passive body checks: cards, stack traces, SQL errors, JWTs', () => {
  assert.ok(luhn('4111111111111111'));
  assert.ok(!luhn('4111111111111112'));
  const card = bodyFindings({ body: '{"pan":"4111 1111 1111 1111","order":12345678901234}' });
  assert.equal(card.length, 1);
  assert.equal(card[0].check, 'card-number');
  assert.match(card[0].detail, /411111…1111/);
  assert.ok(!card[0].detail.includes('4111111111111111'));
  assert.deepEqual(bodyFindings({ body: '{"id":1234567812345670}' }).length, 0, 'non-card prefixes are ignored');
  assert.equal(bodyFindings({ body: 'Error\n    at handler (/srv/app/index.js:12:5)' })[0].check, 'stack-trace');
  assert.equal(bodyFindings({ body: 'SQLSTATE[42000]: Syntax error' })[0].check, 'sql-error');
  assert.equal(bodyFindings({ body: '{"t":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk"}' })[0].check, 'jwt-in-body');
  assert.deepEqual(bodyFindings({ body: '{"ok":true}' }), []);
});

test('removing credentials and getting a 2xx is flagged', () => {
  const snap = { method: 'GET', pathTemplate: '/api/orders/{id}', status: 200, headerChanges: [{ name: 'Authorization', kind: 'removed' }] };
  assert.equal(editFindings(snap)[0].check, 'auth-removed-accepted');
  assert.deepEqual(editFindings({ ...snap, status: 401 }), []);
  assert.deepEqual(editFindings({ ...snap, headerChanges: [{ name: 'X-Test', kind: 'removed' }] }), []);
});

test('rules import validates untrusted input and merges without duplicates', () => {
  const good = { name: 'Orders', appOrigin: 'http://127.0.0.1:4100/', apiOrigin: 'http://127.0.0.1:4200', method: 'post', path: 'api/orders', enabled: true, id: 'evil', stage: 'response' };
  const file = JSON.stringify({ pawse: 1, kind: 'rules', rules: [good, { name: 'bad', appOrigin: 'javascript:alert(1)', apiOrigin: 'x', path: '/' }, { ...good, mode: 'mock', mock: { status: 999, body: 1, delayMs: 99999 } }] });
  const r = parseImport(file);
  assert.equal(r.ok, true);
  assert.equal(r.rules.length, 2);
  assert.equal(r.errors.length, 1);
  assert.equal(r.rules[0].appOrigin, 'http://127.0.0.1:4100');
  assert.equal(r.rules[0].path, '/api/orders');
  assert.equal(r.rules[0].method, 'POST');
  assert.notEqual(r.rules[0].id, 'evil', 'imported rules get fresh IDs');
  assert.deepEqual(r.rules[1].mock, { status: 200, contentType: 'application/json', body: '', delayMs: 30000 });
  const m = mergeRules([r.rules[0]], r.rules, 'merge');
  assert.equal(m.added, 1);
  assert.equal(m.skipped, 1);
  assert.equal(mergeRules([r.rules[0]], [], 'replace').rules.length, 0);
  assert.equal(parseImport('{').ok, false);
  assert.equal(parseImport(JSON.stringify({ pawse: 99, rules: [] })).ok, false);
  const exp = exportRulesFile(r.rules);
  assert.ok(!('id' in exp.rules[0]));
  assert.equal(parseImport(JSON.stringify(exp)).rules.length, 2, 'round trip');
});

test('settings export and import', () => {
  assert.deepEqual(sanitizeSettings({ timeoutSec: 5, advancedHeaders: 'yes', keepHistory: true, junk: 1 }), { timeoutSec: 15, blockOutOfScopeRedirects: true, autoFormat: true, advancedHeaders: false, passiveChecks: true, keepHistory: true, pauseMultipart: false, redactCopies: true, rearmOnReload: false });
  const idx = { 'GET http://a.test/x': { key: 'GET http://a.test/x', method: 'GET', apiOrigin: 'http://a.test', appOrigin: 'http://b.test', pathTemplate: '/x', notes: 'JIRA-1', starred: true, tests: 2 } };
  const file = exportSettingsFile({ settings: { timeoutSec: 60 }, rules: [], index: idx, includeIndex: true });
  const back = parseImport(JSON.stringify(file));
  assert.equal(back.kind, 'settings');
  assert.equal(back.settings.timeoutSec, 60);
  assert.equal(back.index.length, 1);
  assert.equal(back.index[0].notes, 'JIRA-1');
  const merged = mergeIndex({}, back.index);
  assert.equal(merged.added, 1);
  assert.ok(!('index' in exportSettingsFile({ settings: {}, rules: [], index: idx })), 'index is opt-in');
  assert.equal(validateRule({ appOrigin: 'https://a.test', apiOrigin: 'https://b.test', path: '/x', id: 'keep' }, { keepId: true }).rule.id, 'keep');
});

test('findings report', () => {
  const f = [{ severity: 'low', title: 'Missing nosniff', method: 'GET', pathTemplate: '/x', apiOrigin: 'http://a', detail: 'd|x', count: 1, lastSeen: 1 }, { severity: 'high', title: 'Card', method: 'GET', pathTemplate: '/y', apiOrigin: 'http://a', detail: 'pan', count: 2, lastSeen: 2 }];
  const md = buildFindingsReport(f, {}, 'markdown').text;
  assert.ok(md.indexOf('Card') < md.indexOf('Missing nosniff'), 'high severity first');
  assert.match(md, /d\\\|x/);
  for (const fmt of ['jira', 'slack', 'text']) assert.ok(buildFindingsReport(f, {}, fmt).text.includes('Card'));
});

// ---------- Phase 3/4: tamper, jwt, snippets, copy-as ----------
import { parsePath, formatPath, setPath, getPath, removePath, applyTamper, leafPaths, setJsonField, parseLossless, stringifyLike } from '../extension/lib/tamper.js';
import { decodeJwt, encodeJwt, verifyHs, findJwt, claimNotes } from '../extension/lib/jwt.js';
import { SNIPPETS, snippetJsonValue, toCurl, toFetch } from '../extension/lib/snippets.js';
import { sanitizeTamper } from '../extension/lib/config.js';

test('JSON paths parse, get, set and remove', () => {
  assert.deepEqual(parsePath('$.a.b[0]'), ['a', 'b', 0]);
  assert.deepEqual(parsePath('a.0.c'), ['a', 0, 'c']);
  assert.deepEqual(parsePath('$["x y"].z'), ['x y', 'z']);
  assert.deepEqual(parsePath('/items/2/id'), ['items', 2, 'id']);
  assert.equal(formatPath(['a', 0, 'x y']), '$.a[0]["x y"]');
  const o = { a: { b: [{ id: 1 }] } };
  assert.equal(getPath(o, ['a', 'b', 0, 'id']), 1);
  setPath(o, ['a', 'b', 0, 'id'], 9);
  assert.equal(o.a.b[0].id, 9);
  removePath(o, ['a', 'b', 0, 'id']);
  assert.equal('id' in o.a.b[0], false);
  assert.deepEqual(leafPaths('{"a":1,"b":{"c":[2,3]}}').sort(), ['$.a', '$.b.c[0]', '$.b.c[1]']);
});

test('lossless JSON keeps big ints and trailing-zero decimals', () => {
  const src = '{"id":12345678901234567890,"amt":10.50}';
  const v = parseLossless(src);
  v.extra = true;
  const out = stringifyLike(src, v);
  assert.match(out, /"id":12345678901234567890/);
  assert.match(out, /"amt":10.50/);
  assert.match(out, /"extra":true/);
  const set = setJsonField('{"qty":2}', '$.qty', '3');
  assert.deepEqual(set, { ok: true, body: '{"qty":3}' });
  assert.equal(setJsonField('not json', 'x', '1').ok, false);
  assert.equal(setJsonField('{"a":1}', '$.b', '"x"').body, '{"a":1,"b":"x"}');
});

test('applyTamper edits headers, query and JSON, and reports misses', () => {
  const target = { headers: [{ name: 'Authorization', value: 'Bearer a' }], body: '{"role":"user","qty":2}', url: 'https://api.test/x?page=1' };
  const actions = [
    { op: 'remove-header', where: 'request', name: 'Authorization' },
    { op: 'set-header', where: 'request', name: 'X-Test', value: '1' },
    { op: 'set-json', where: 'request', name: '$.role', value: '"admin"' },
    { op: 'set-query', where: 'request', name: 'limit', value: '-1' },
    { op: 'remove-json', where: 'request', name: '$.missing' },
  ];
  const r = applyTamper(target, actions, 'request');
  assert.equal(r.headers.find((h) => h.name === 'Authorization'), undefined);
  assert.equal(r.headers.find((h) => h.name === 'X-Test').value, '1');
  assert.match(r.body, /"role":"admin"/);
  assert.match(r.body, /"qty":2/);
  assert.match(r.url, /limit=-1/);
  assert.equal(r.applied.length, 4);
  assert.equal(r.errors.length, 1);
  const resp = applyTamper({ headers: [], body: '{"ok":true}', status: 200 }, [{ op: 'set-status', where: 'response', name: '', value: '500' }], 'response');
  assert.equal(resp.status, 500);
  assert.equal(sanitizeTamper({ actions: [{ op: 'set-status', where: 'request', name: '', value: '1' }, { op: 'nope' }, { op: 'set-json', where: 'request', name: 'a', value: 'b' }] }).actions.length, 1, 'set-status is response-only; unknown ops dropped');
});

test('JWT decode, edit, re-sign and verify (HS256)', async () => {
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMiLCJyb2xlIjoidXNlciJ9.3Rr7Cu8d4Z0J3o8l0mkd4aЕ';
  const good = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.';
  const d = decodeJwt(good + 'x');
  assert.equal(d.ok, true);
  assert.equal(d.header.alg, 'HS256');
  assert.equal(d.payload.sub, '123');
  const signed = await encodeJwt({ header: { alg: 'HS256', typ: 'JWT' }, payload: { sub: '123', role: 'admin' }, secret: 'secret' });
  assert.equal(signed.ok && signed.signed, true);
  const v = await verifyHs(signed.token, 'secret');
  assert.equal(v.valid, true);
  assert.equal((await verifyHs(signed.token, 'wrong')).valid, false);
  const none = await encodeJwt({ header: { alg: 'none' }, payload: { admin: true } });
  assert.ok(none.token.endsWith('.'));
  const rs = await encodeJwt({ header: { alg: 'RS256' }, payload: { a: 1 }, keepSignature: 'orig' });
  assert.equal(rs.signed, false);
  assert.ok(rs.token.endsWith('.orig'));
  assert.equal(findJwt('Bearer ' + signed.token), signed.token);
  assert.equal(claimNotes({ exp: 1 }).find((c) => c.claim === 'exp').warn, true);
});

test('snippets and copy-as-curl/fetch', () => {
  assert.equal(snippetJsonValue('null'), null);
  assert.equal(snippetJsonValue('neg'), -1);
  assert.equal(snippetJsonValue('long').length, 10000);
  assert.ok(SNIPPETS.find((s) => s.id === 'sqli'));
  const req = { method: 'POST', url: 'https://api.test/x', headers: [{ name: 'Authorization', value: 'Bearer secret' }, { name: 'Cookie', value: 'a=1' }, { name: 'X-Test', value: '1' }], body: '{"a":1}' };
  const curl = toCurl(req);
  assert.match(curl, /curl 'https:\/\/api\.test\/x'/);
  assert.match(curl, /-X POST/);
  assert.match(curl, /Authorization: REDACTED/);
  assert.ok(!curl.includes('secret'), 'auth redacted by default');
  assert.ok(!curl.includes('Cookie'), 'managed headers dropped by default');
  assert.match(curl, /--data-raw '\{"a":1\}'/);
  assert.ok(toCurl(req, { redactAuth: false }).includes('Bearer secret'));
  assert.ok(toCurl(req, { includeManaged: true, redactAuth: false }).includes('Cookie: a=1'));
  const f = toFetch(req);
  assert.match(f, /"method": "POST"/);
  assert.match(f, /credentials/);
});

// ---------- Phase 5: profiles, HAR, OpenAPI ----------
import { sanitizeProfile, sanitizeProfiles } from '../extension/lib/config.js';
import { buildHar } from '../extension/lib/har.js';
import { parseOpenApi, endpointsToIndex, coverage, specPathToTemplate } from '../extension/lib/openapi.js';

test('auth profiles are sanitised', () => {
  const p = sanitizeProfile({ name: '  User B  ', headers: [{ name: 'Authorization', value: 'Bearer b' }, { name: '', value: 'x' }], color: '#ff0000', expectForbidden: true });
  assert.equal(p.name, 'User B');
  assert.equal(p.headers.length, 1);
  assert.equal(p.color, '#ff0000');
  assert.equal(p.expectForbidden, true);
  assert.ok(p.id);
  assert.equal(sanitizeProfile({ headers: [] }), null, 'needs a name');
  assert.equal(sanitizeProfile({ name: 'x', color: 'red' }).color, '', 'bad colour dropped');
  const list = sanitizeProfiles([{ name: 'A', id: 'keep', headers: [] }, null, { nope: 1 }]);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'keep');
});

test('HAR export shapes request and response', () => {
  const snap = { stage: 'response', method: 'POST', url: 'https://api.test/orders?x=1', sentHeaders: [{ name: 'Authorization', value: '[redacted, 5 chars]' }, { name: 'Content-Type', value: 'application/json' }],
    sentBody: '{"a":1}', status: 201, statusText: 'Created', responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], sentResponseBody: '{"id":1}', pausedAt: 1000, decidedAt: 1200, outcome: 'response-edited', ruleName: 'Orders' };
  const har = buildHar([snap], { version: '1.2.0' });
  assert.equal(har.log.version, '1.2');
  const e = har.log.entries[0];
  assert.equal(e.request.method, 'POST');
  assert.deepEqual(e.request.queryString, [{ name: 'x', value: '1' }]);
  assert.equal(e.request.postData.text, '{"a":1}');
  assert.equal(e.response.status, 201);
  assert.equal(e.response.content.text, '{"id":1}');
  assert.match(JSON.stringify(e), /redacted/);
  assert.ok(!JSON.stringify(har).includes('password'));
});

test('OpenAPI parse, index and coverage', () => {
  assert.equal(specPathToTemplate('/orders/{orderId}/items/{itemId}'), '/orders/{id}/items/{id}');
  const spec = { openapi: '3.0.1', info: { title: 'Shop', version: '1' }, servers: [{ url: 'https://api.shop.dev/v1' }],
    paths: { '/orders': { get: { summary: 'List', tags: ['orders'] }, post: {} }, '/orders/{id}': { get: {}, delete: {} } } };
  const r = parseOpenApi(spec);
  assert.equal(r.ok, true);
  assert.equal(r.apiOrigin, 'https://api.shop.dev');
  assert.equal(r.endpoints.length, 4);
  const idx = {};
  for (const e of endpointsToIndex(r.endpoints)) idx[e.key] = e;
  assert.equal(Object.keys(idx).length, 4);
  assert.ok(idx['GET https://api.shop.dev/orders'].fromSpec);
  let cov = coverage(idx);
  assert.deepEqual(cov, { total: 4, tested: 0, untested: 4, pct: 0 });
  idx['GET https://api.shop.dev/orders'].tests = 2;
  cov = coverage(idx);
  assert.equal(cov.tested, 1);
  assert.equal(cov.pct, 25);
  // swagger 2 with basePath
  const v2 = parseOpenApi({ swagger: '2.0', host: 'api.v2.test', basePath: '/api', schemes: ['https'], paths: { '/ping': { get: {} } } });
  assert.equal(v2.ok, true);
  assert.equal(v2.endpoints[0].key, 'GET https://api.v2.test/api/ping');
  // needs an origin when servers are relative/missing
  const rel = parseOpenApi({ openapi: '3.0.0', info: {}, paths: { '/x': { get: {} } } });
  assert.equal(rel.ok, false);
  assert.equal(rel.error, 'needs-origin');
  assert.equal(parseOpenApi({ openapi: '3.0.0', info: {}, servers: [{ url: '/x' }], paths: { '/x': { get: {} } } }, { apiOrigin: 'https://chosen.test' }).apiOrigin, 'https://chosen.test');
  assert.equal(parseOpenApi({ foo: 1 }).ok, false);
});

// ---------- Phase 6: postman, decode, theme, scan, fuzz, new checks ----------
import { collectionFromSnap, collectionFromIndex, requestItem } from '../extension/lib/postman.js';
import { runCodec, detect, CODECS } from '../extension/lib/decode.js';
import { themeVars, effectiveDark, sanitizeTheme, contrastRatio, PRESETS } from '../extension/lib/theme.js';
import { probeRequests, interpret, SCAN_CHECKS, estimateRequests } from '../extension/lib/scan.js';
import { fuzzRequests, markOutliers, PAYLOAD_SETS, parsePayloads } from '../extension/lib/fuzz.js';
import { sanitizeScan, sanitizeRedirect, sanitizeMatchReplace, DEFAULT_SCAN } from '../extension/lib/config.js';
import { bodyFindings as bodyFindings2, headerFindings as headerFindings2 } from '../extension/lib/checks.js';

test('Postman collection v2.1 from a snapshot', () => {
  const snap = { method: 'POST', pathTemplate: '/api/orders', url: 'https://api.test/api/orders?x=1', sentHeaders: [{ name: 'Authorization', value: '[redacted, 5 chars]' }, { name: 'Content-Type', value: 'application/json' }],
    sentBody: '{"a":1}', contentType: 'application/json', status: 201, statusText: 'Created', stage: 'response', responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], sentResponseBody: '{"id":1}', outcome: 'response-edited', ruleName: 'Orders' };
  const col = collectionFromSnap(snap);
  assert.match(col.info.schema, /v2\.1\.0/);
  const item = col.item[0];
  assert.equal(item.request.method, 'POST');
  assert.equal(item.request.url.raw, 'https://api.test/api/orders?x=1');
  assert.deepEqual(item.request.url.query, [{ key: 'x', value: '1' }]);
  assert.equal(item.request.body.raw, '{"a":1}');
  assert.equal(item.response[0].code, 201);
  assert.equal(item.response[0].body, '{"id":1}');
  assert.match(JSON.stringify(item), /redacted/);
  const idx = collectionFromIndex([{ method: 'GET', apiOrigin: 'https://api.test', pathTemplate: '/api/x', samplePath: '/api/x', notes: 'n' }]);
  assert.equal(idx.item[0].request.method, 'GET');
});

test('decoders encode/decode and auto-detect', () => {
  assert.equal(runCodec('base64', 'encode', 'hi there').value, 'aGkgdGhlcmU=');
  assert.equal(runCodec('base64', 'decode', 'aGkgdGhlcmU=').value, 'hi there');
  assert.equal(runCodec('url', 'decode', 'a%20b%2Bc').value, 'a b+c');
  assert.equal(runCodec('hex', 'encode', 'AB').value, '4142');
  assert.equal(runCodec('hex', 'decode', '4142').value, 'AB');
  assert.equal(runCodec('hex', 'decode', 'zz').ok, false);
  const d = detect('aGVsbG8gd29ybGQ=');
  assert.ok(d.some((x) => x.codec === 'base64' && x.value === 'hello world'));
  assert.deepEqual(detect(''), []);
  assert.equal(runCodec('unicode', 'decode', '\\u0041\\u0042').value, 'AB');
});

test('theme vars, mode and contrast', () => {
  assert.equal(sanitizeTheme({ mode: 'dark', primary: '#ABCDEF' }).primary, '#abcdef');
  assert.equal(sanitizeTheme({ mode: 'nope', primary: 'red' }).mode, 'system');
  const light = themeVars({ primary: '#17936d', secondary: '#2f7dd1' }, false);
  assert.match(light['--mint'], /^#[0-9a-f]{6}$/);
  assert.equal(light['--focus'], '#2f7dd1');
  const dark = themeVars({ primary: '#17936d', secondary: '#2f7dd1' }, true);
  assert.notEqual(dark['--mint'], light['--mint'], 'dark accent differs from light');
  assert.ok(contrastRatio('#ffffff', '#000000') > 20);
  assert.equal(effectiveDark({ mode: 'dark' }), true);
  assert.equal(effectiveDark({ mode: 'light' }), false);
  assert.ok(PRESETS.length >= 5);
});

test('scan probes and interpretation', () => {
  const base = { method: 'GET', url: 'https://api.test/api/orders/42?q=a', headers: [{ name: 'Authorization', value: 'Bearer x' }], body: null };
  const authProbes = probeRequests('auth-bypass', base);
  assert.equal(authProbes.length, 1);
  assert.ok(!authProbes[0].request.headers.some((h) => /authorization/i.test(h.name)), 'auth stripped');
  assert.deepEqual(interpret('auth-bypass', base, null, [{ probe: authProbes[0], result: { ok: true, status: 200, bodyLength: 10 } }]).map((f) => f.check), ['auth-removed-accepted']);
  assert.deepEqual(interpret('auth-bypass', base, null, [{ probe: authProbes[0], result: { ok: true, status: 401, bodyLength: 5 } }]), []);
  const idProbes = probeRequests('idor-id-fuzz', base);
  assert.ok(idProbes.length >= 2 && idProbes.every((p) => /\/api\/orders\/\d+/.test(p.request.url)));
  const q = probeRequests('injection-query', base);
  assert.ok(q.length && q[0].request.url.includes('q='));
  const sqlFind = interpret('injection-query', base, { body: 'ok' }, [{ probe: { ...q[0], inj: 'sql' }, result: { ok: true, status: 500, body: 'You have an error in your SQL syntax' } }]);
  assert.equal(sqlFind[0].check, 'sql-error');
  // POST auth-bypass only under aggressive write check
  const post = { ...base, method: 'POST' };
  assert.equal(probeRequests('auth-bypass', post).length, 0, 'safe auth-bypass skips non-GET');
  assert.equal(probeRequests('auth-bypass-write', post).length, 1);
  assert.equal(probeRequests('method-tamper-write', base, { aggressive: false }).length, 0);
  assert.ok(probeRequests('method-tamper-write', base, { aggressive: true }).length >= 1);
  assert.ok(estimateRequests(['security-headers', 'auth-bypass'], [base], false) >= 2);
  assert.equal(SCAN_CHECKS.filter((c) => c.mode === 'aggressive').length >= 2, true);
});

test('fuzzer expands payloads over an insertion point', () => {
  const base = { method: 'GET', url: 'https://api.test/x?id=1', headers: [{ name: 'X-Test', value: 'a' }], body: '{"name":"x"}' };
  const q = fuzzRequests(base, { location: 'query', name: 'id' }, ['1', '2', '3']);
  assert.equal(q.length, 3);
  assert.ok(q[1].request.url.includes('id=2'));
  const h = fuzzRequests(base, { location: 'header', name: 'X-Test' }, ['p']);
  assert.equal(h[0].request.headers.find((x) => x.name === 'X-Test').value, 'p');
  const j = fuzzRequests(base, { location: 'json', name: '$.name' }, ['admin']);
  assert.match(j[0].request.body, /"name":"admin"/);
  const marked = markOutliers([{ ok: true, status: 200, bodyLength: 100 }, { ok: true, status: 200, bodyLength: 100 }, { ok: true, status: 403, bodyLength: 20 }]);
  assert.equal(marked[2].outlier, true);
  assert.ok(PAYLOAD_SETS.sqli.list.length);
  assert.equal(parsePayloads('a\nb\n').length, 3);
});

test('scan/redirect/match-replace config sanitation', () => {
  const sc = sanitizeScan({ aggressive: false, checks: { 'auth-bypass-write': true, 'auth-bypass': false }, delayMs: 99999, maxRequests: 1 });
  assert.equal(sc.checks['auth-bypass-write'], false, 'aggressive check off when aggressive is off');
  assert.equal(sc.checks['auth-bypass'], false);
  assert.equal(sc.delayMs, 5000);
  assert.equal(sc.maxRequests, 10);
  assert.equal(sanitizeScan({ aggressive: true, checks: { 'auth-bypass-write': true } }).checks['auth-bypass-write'], true);
  assert.equal(sanitizeRedirect({ from: '', to: 'x' }), null);
  assert.equal(sanitizeRedirect({ from: 'a', to: 'b', apiOrigin: 'https://A.test' }).apiOrigin, 'https://a.test');
  assert.equal(sanitizeMatchReplace({ find: '', target: 'req-body' }), null);
  assert.equal(sanitizeMatchReplace({ find: 'x', replace: 'y', target: 'bad' }).target, 'req-body');
  assert.equal(Object.keys(DEFAULT_SCAN.checks).length, SCAN_CHECKS.length);
});

test('added passive checks: secrets, clickjacking, token-in-url, graphql, pii', () => {
  assert.equal(bodyFindings2({ body: '{"k":"AKIAIOSFODNN7EXAMPLE"}' })[0].check, 'secret-in-response');
  assert.ok(bodyFindings2({ body: '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----' }).some((f) => f.check === 'private-key'));
  assert.ok(bodyFindings2({ body: '{"__schema":{"types":[1]}}' }).some((f) => f.check === 'graphql-introspection'));
  const pii = bodyFindings2({ body: JSON.stringify({ users: ['a@b.com', 'c@d.com', 'e@f.com', 'g@h.com', 'i@j.com'] }) });
  assert.ok(pii.some((f) => f.check === 'pii-in-response'));
  const hf = headerFindings2({ url: 'https://api.test/x?token=abcdef123', status: 200, headers: { 'content-type': 'text/html' } });
  assert.ok(hf.some((f) => f.check === 'token-in-url'));
  assert.ok(hf.some((f) => f.check === 'no-clickjacking'));
});

test('redaction covers common secret keys, tokens in any field, and text that does not parse', () => {
  const J = 'application/json';
  for (const k of ['jwt', 'sessionId', 'auth', 'pwd', 'passphrase', 'pan', 'cardNo', 'accountNumber', 'iban', 'securityCode']) assert.ok(!redactBody(JSON.stringify({ [k]: 'S3CRET' }), J).includes('S3CRET'), k);
  assert.ok(redactBody('{"name":"Ada","note":"ok"}', J).includes('Ada'));
  assert.ok(!redactBody('{"a":1,"password":"S3CRET",}', J).includes('S3CRET'), 'malformed JSON');
  assert.ok(!redactBody('{"password":"S3CR', J).includes('S3CR'), 'truncated JSON');
  assert.equal(redactBody('<a><password>S3CRET</password><id>7</id></a>', 'text/xml'), '<a><password>[redacted]</password><id>7</id></a>');
  assert.ok(!redactBody('{"value":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl"}', J).includes('eyJ'));
  assert.equal(redactHeaderValue('Authorization', 'Bearer [redacted, 5 chars]'), 'Bearer [redacted, 5 chars]', 'idempotent');
  assert.equal(redactUrl('https://a.test/x?q=a%20b'), 'https://a.test/x?q=a%20b', 'untouched when nothing is secret');
});

test('Postman and HAR exports redact a live request', () => {
  const snap = { stage: 'request', method: 'POST', url: 'https://a.test/x?access_token=S3CRET&q=1', pathTemplate: '/x', contentType: 'application/json', ruleName: 'R', outcome: 'captured', sentHeaders: [{ name: 'Authorization', value: 'Bearer S3CRET' }, { name: 'X-Role', value: 'admin' }], sentBody: '{"password":"S3CRET","sku":"A"}' };
  const pm = JSON.stringify(collectionFromSnap(snap));
  assert.ok(!pm.includes('S3CRET') && pm.includes('X-Role') && pm.includes('sku'), pm);
  assert.ok(!JSON.stringify(buildHar([{ ...snap, sentHeaders: [], sentBody: null }])).includes('S3CRET'));
});

test('website: every internal link and anchor resolves, with no template text left', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../site');
  const pages = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 24);
  const bad = [];
  for (const f of pages) {
    const file = path.join(root, f);
    const html = fs.readFileSync(file, 'utf8');
    if (/Replace this date|\[your |\[date\]/.test(html)) bad.push(`${f}: template text`);
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?|data|mailto):/.test(url)) continue;
      const [rel, hash] = url.split('#');
      const target = rel ? path.resolve(path.dirname(file), rel) : file;
      if (!fs.existsSync(target)) bad.push(`${f}: ${url}`);
      else if (hash && !fs.readFileSync(target, 'utf8').includes(`id="${hash}"`)) bad.push(`${f}: ${url} (anchor)`);
    }
  }
  assert.deepEqual(bad, []);
});
