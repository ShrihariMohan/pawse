import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePath, explainMatch, templatePath, normalizeOrigin, looksLikeTestHost, endpointKey } from '../extension/lib/match.js';
import { isReadOnlyHeader, isSensitiveHeader, redactHeaderValue, redactBody, isSensitiveKey, sameHeaders } from '../extension/lib/headers.js';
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
