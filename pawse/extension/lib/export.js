// Builds copy/paste reports from a completed request snapshot or from API index entries.
// Snapshots already have credentials redacted; nothing here reads raw values.
import { describeChanges } from './diff.js';

export const FORMATS = [
  { id: 'jira', label: 'Jira', hint: 'Jira wiki markup. Paste into the description field of Jira Data Center, Server, or a wiki-renderer field.' },
  { id: 'markdown', label: 'Markdown', hint: 'Jira Cloud, GitHub, GitLab, Teams and Confluence.' },
  { id: 'slack', label: 'Slack', hint: 'Slack message formatting. Paste straight into a channel.' },
  { id: 'text', label: 'Plain text', hint: 'Email or any tool without formatting.' },
];

export const OUTCOME_LABEL = {
  'forwarded-edited': 'Forwarded with edits',
  'forwarded-original': 'Forwarded original',
  dropped: 'Dropped',
  timeout: 'Timed out, released unchanged',
  released: 'Released unchanged on disarm',
  expired: 'Expired, Chrome ended the session',
  'blocked-redirect': 'Redirect blocked',
  'response-edited': 'Response edited before the app saw it',
  'response-original': 'Response passed to the app unchanged',
  mocked: 'Mocked, the server was not contacted',
};

const MAX_BODY = 6000;
const clipBody = (s) => (s && s.length > MAX_BODY ? s.slice(0, MAX_BODY) + '\n… [truncated]' : s);

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  const tz = -d.getTimezoneOffset();
  const sign = tz >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} UTC${sign}${pad(Math.floor(Math.abs(tz) / 60))}:${pad(Math.abs(tz) % 60)}`;
}

export function responseLabel(snap) {
  if (snap.blockedRedirect) return `Redirect to ${snap.blockedRedirect} blocked by Pawse`;
  if (snap.status) return `${snap.status}${snap.statusText ? ' ' + snap.statusText : ''}`;
  if (snap.error) return snap.error;
  if (snap.outcome === 'dropped') return 'No response, request dropped';
  return 'Not captured';
}

export function defaultTitle(snap) {
  if (snap.stage === 'response') {
    const n = changeRows(snap).length;
    return `${snap.method} ${snap.pathTemplate} response ${snap.originalStatus || ''}${n ? ` edited (${n} change${n > 1 ? 's' : ''})` : ' passed unchanged'}`.replace(/\s+/g, ' ');
  }
  if (snap.outcome === 'mocked') return `${snap.method} ${snap.pathTemplate} mocked with ${snap.status}`;
  const qc = (snap.queryChanges || []).map((q) => `query ${q.name} ${q.kind}`).join(', ');
  const changes = [describeChanges(snap.headerChanges || [], snap.bodyChanges || []), qc].filter(Boolean).join(', ');
  const resp = snap.status ? `returns ${snap.status}` : OUTCOME_LABEL[snap.outcome] || snap.outcome;
  return `${snap.method} ${snap.pathTemplate} ${resp}${changes ? ` with ${changes}` : ''}`;
}

function lang(ct) { return /json/i.test(ct || '') ? 'json' : /xml/i.test(ct || '') ? 'xml' : ''; }

// ---------- Escaping ----------
const jiraEsc = (s) => String(s ?? '').replace(/([{}[\]|*_])/g, '\\$1');
const mdCell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const mdInline = (s) => '`' + String(s ?? '').replace(/`/g, 'ˋ') + '`';
const slackInline = (s) => '`' + String(s ?? '').replace(/`/g, 'ˋ') + '`';

function changeRows(snap) {
  const rows = [];
  for (const h of snap.headerChanges || []) {
    rows.push({
      what: `Header ${h.name}`,
      kind: h.kind,
      before: h.kind === 'added' ? '' : h.sensitive ? '[redacted]' : h.before ?? '',
      after: h.kind === 'removed' ? '' : h.sensitive ? '[redacted]' : h.after ?? '',
    });
  }
  for (const b of snap.bodyChanges || []) {
    if (b.kind === 'reformatted') continue;
    rows.push({ what: `Body ${b.path}`, kind: b.kind, before: b.before ?? '', after: b.after ?? '' });
  }
  for (const q of snap.queryChanges || []) {
    rows.push({ what: `Query ${q.name}`, kind: q.kind, before: q.sensitive && q.before ? '[redacted]' : q.before ?? '', after: q.sensitive && q.after ? '[redacted]' : q.after ?? '' });
  }
  const r = snap.responseChanges;
  if (r) {
    if (r.statusBefore !== r.statusAfter) rows.push({ what: 'Response status', kind: 'changed', before: String(r.statusBefore), after: String(r.statusAfter) });
    for (const h of r.headerChanges || []) {
      rows.push({ what: `Response header ${h.name}`, kind: h.kind, before: h.kind === 'added' ? '' : h.sensitive ? '[redacted]' : h.before ?? '', after: h.kind === 'removed' ? '' : h.sensitive ? '[redacted]' : h.after ?? '' });
    }
    for (const b of r.bodyChanges || []) {
      if (b.kind === 'reformatted') continue;
      rows.push({ what: `Response body ${b.path}`, kind: b.kind, before: b.before ?? '', after: b.after ?? '' });
    }
  }
  return rows;
}

function steps(snap) {
  const s = [
    `Open ${snap.appOrigin} in Chrome with Pawse armed on the tab.`,
    `Trigger the ${snap.method} ${snap.pathTemplate} request (seen as ${snap.url.replace(/\?.*$/, '')}).`,
  ];
  const hc = snap.headerChanges || [];
  const bc = (snap.bodyChanges || []).filter((b) => b.kind !== 'reformatted');
  for (const h of hc) {
    if (h.kind === 'removed') s.push(`Remove the ${h.name} header.`);
    else if (h.kind === 'added') s.push(`Add the ${h.name} header${h.sensitive ? ' with a test value' : `: ${h.after}`}.`);
    else s.push(`Change the ${h.name} header${h.sensitive ? ' to a test value' : ` to ${h.after}`}.`);
  }
  for (const b of bc) s.push(b.kind === 'removed' ? `Remove ${b.path} from the body.` : `Set ${b.path} to ${b.after}.`);
  for (const q of snap.queryChanges || []) {
    const v = q.sensitive ? 'a test value' : q.after;
    s.push(q.kind === 'removed' ? `Remove the ${q.name} query parameter.` : `Set the ${q.name} query parameter to ${v}.`);
  }
  if (snap.stage === 'response') {
    s.push(`Let the request reach the API, then pause its response (${snap.originalStatus || 'status not captured'}).`);
    const r = snap.responseChanges || {};
    if (r.statusBefore !== r.statusAfter) s.push(`Change the response status to ${r.statusAfter}.`);
    for (const h of r.headerChanges || []) s.push(`${h.kind === 'removed' ? 'Remove' : h.kind === 'added' ? 'Add' : 'Change'} the response header ${h.name}${h.sensitive || h.kind === 'removed' ? '' : `: ${h.after}`}.`);
    for (const b of (r.bodyChanges || []).filter((x) => x.kind !== 'reformatted')) s.push(b.kind === 'removed' ? `Remove ${b.path} from the response body.` : `Set ${b.path} in the response body to ${b.after}.`);
    s.push(snap.outcome === 'dropped' ? 'Drop the response.' : 'Pass the response to the app.');
    return s;
  }
  if (snap.outcome === 'mocked') s.push(`Answer with a mocked ${snap.status} response instead of contacting the API.`);
  else if (snap.outcome === 'dropped') s.push('Drop the request.');
  else if (snap.outcome === 'forwarded-original') s.push('Forward the original request without edits.');
  else s.push('Forward the request.');
  return s;
}

// ---------- Single request report ----------
export function buildRequestReport(snap, opts = {}, format = 'markdown') {
  const title = opts.title || defaultTitle(snap);
  const expected = (opts.expected || '').trim() || '_Describe the expected result._';
  const actual = (opts.actual || '').trim() || `API responded: ${responseLabel(snap)}.`;
  const notes = (opts.notes || '').trim();
  const isResp = snap.stage === 'response' || snap.outcome === 'mocked';
  const body = opts.includeBody !== false ? clipBody(isResp ? snap.sentResponseBody ?? snap.originalResponseBody : snap.sentBody ?? snap.originalBody) : null;
  const bodyLabel = isResp ? 'Response body the app received' : 'Request body sent';
  const changesLabel = snap.stage === 'response' ? 'Response changes' : 'Request changes';
  const env = [
    ['App', snap.appOrigin],
    ['API', snap.apiOrigin],
    ['Endpoint', `${snap.method} ${snap.pathTemplate}`],
    ['Rule', snap.ruleName || ''],
    ['Browser', opts.browser || ''],
    ['Tested', fmtTime(snap.decidedAt)],
  ].filter(([, v]) => v);
  const rows = changeRows(snap);
  const st = steps(snap);
  const outcome = OUTCOME_LABEL[snap.outcome] || snap.outcome;
  const resp = responseLabel(snap);

  if (format === 'jira') {
    const L = [];
    L.push(`h2. ${jiraEsc(title)}`, '');
    L.push('h3. Environment');
    env.forEach(([k, v]) => L.push(`* *${k}:* ${jiraEsc(v)}`));
    L.push('', 'h3. Steps to reproduce');
    st.forEach((x) => L.push(`# ${jiraEsc(x)}`));
    L.push('', `h3. ${changesLabel}`);
    if (rows.length) {
      L.push('||Field||Change||Before||After||');
      rows.forEach((r) => L.push(`|${jiraEsc(r.what)}|${r.kind}|${jiraEsc(r.before) || ' '}|${jiraEsc(r.after) || ' '}|`));
    } else L.push('No edits. The original request was sent.');
    if (body) L.push('', `h3. ${bodyLabel}`, `{code${lang(snap.contentType) ? ':' + lang(snap.contentType) : ''}}`, body, '{code}');
    L.push('', 'h3. Expected result', jiraEsc(expected));
    L.push('', 'h3. Actual result', jiraEsc(actual), `Pawse outcome: ${jiraEsc(outcome)}. Response: ${jiraEsc(resp)}.`);
    if (notes) L.push('', 'h3. Notes', jiraEsc(notes));
    L.push('', '_Credentials are redacted by Pawse._');
    return { title, text: L.join('\n') };
  }

  if (format === 'slack') {
    const L = [];
    L.push(`*${title}*`);
    L.push(`${slackInline(`${snap.method} ${snap.pathTemplate}`)} on ${snap.apiOrigin}  |  Response: *${resp}*  |  ${outcome}`);
    L.push(`App: ${snap.appOrigin}  |  Tested ${fmtTime(snap.decidedAt)}`);
    if (rows.length) {
      L.push('', '*Changes*');
      rows.forEach((r) => L.push(`• ${r.what}: ${r.kind}${r.before ? `, was ${slackInline(r.before)}` : ''}${r.after ? `, now ${slackInline(r.after)}` : ''}`));
    }
    L.push('', `*Expected:* ${expected.replace(/^_|_$/g, '')}`);
    L.push(`*Actual:* ${actual}`);
    if (notes) L.push(`*Notes:* ${notes}`);
    if (body) L.push('', '```', body, '```');
    return { title, text: L.join('\n') };
  }

  if (format === 'text') {
    const L = [];
    L.push(title, '='.repeat(Math.min(title.length, 72)), '');
    env.forEach(([k, v]) => L.push(`${k}: ${v}`));
    L.push('', 'Steps to reproduce');
    st.forEach((x, i) => L.push(`${i + 1}. ${x}`));
    L.push('', changesLabel);
    if (rows.length) rows.forEach((r) => L.push(`- ${r.what}: ${r.kind}${r.before ? ` (was ${r.before})` : ''}${r.after ? ` (now ${r.after})` : ''}`));
    else L.push('- No edits. The original request was sent.');
    if (body) L.push('', bodyLabel, body);
    L.push('', `Expected: ${expected.replace(/^_|_$/g, '')}`, `Actual: ${actual}`, `Pawse outcome: ${outcome}. Response: ${resp}.`);
    if (notes) L.push('', `Notes: ${notes}`);
    L.push('', 'Credentials are redacted by Pawse.');
    return { title, text: L.join('\n') };
  }

  // markdown
  const L = [];
  L.push(`## ${title}`, '');
  L.push('**Environment**', '');
  env.forEach(([k, v]) => L.push(`- **${k}:** ${k === 'Endpoint' ? mdInline(v) : v}`));
  L.push('', '**Steps to reproduce**', '');
  st.forEach((x, i) => L.push(`${i + 1}. ${x}`));
  L.push('', `**${changesLabel}**`, '');
  if (rows.length) {
    L.push('| Field | Change | Before | After |', '| --- | --- | --- | --- |');
    rows.forEach((r) => L.push(`| ${mdCell(r.what)} | ${r.kind} | ${mdCell(r.before)} | ${mdCell(r.after)} |`));
  } else L.push('No edits. The original request was sent.');
  if (body) L.push('', `**${bodyLabel}**`, '', '```' + lang(snap.contentType), body, '```');
  L.push('', `**Expected result:** ${expected}`, '', `**Actual result:** ${actual}`, '', `Pawse outcome: ${outcome}. Response: ${resp}.`);
  if (notes) L.push('', `**Notes:** ${notes}`);
  L.push('', '_Credentials are redacted by Pawse._');
  return { title, text: L.join('\n') };
}

// ---------- API index summary ----------
export function buildIndexSummary(entries, opts = {}, format = 'markdown') {
  const title = opts.title || `API test summary, ${fmtTime(Date.now()).slice(0, 10)}`;
  const notes = (opts.notes || '').trim();
  const sorted = [...entries].sort((a, b) => (b.lastTested || b.lastSeen || 0) - (a.lastTested || a.lastSeen || 0));
  const tested = sorted.filter((e) => e.tests > 0).length;
  const cols = (e) => [
    e.method,
    e.pathTemplate,
    e.apiOrigin,
    String(e.tests || 0),
    e.lastOutcome ? OUTCOME_LABEL[e.lastOutcome] || e.lastOutcome : 'Seen, not tested',
    e.lastStatus ? String(e.lastStatus) : '',
    e.lastTested ? fmtTime(e.lastTested) : '',
    e.notes || '',
  ];
  const head = ['Method', 'Endpoint', 'API origin', 'Tests', 'Last outcome', 'Last status', 'Last tested', 'Notes'];
  const intro = `${sorted.length} APIs in this report, ${tested} tested.`;

  if (format === 'jira') {
    const L = [`h2. ${jiraEsc(title)}`, '', intro, ''];
    if (notes) L.push(jiraEsc(notes), '');
    L.push('||' + head.join('||') + '||');
    sorted.forEach((e) => L.push('|' + cols(e).map((c) => jiraEsc(c) || ' ').join('|') + '|'));
    return { title, text: L.join('\n') };
  }
  if (format === 'slack') {
    const L = [`*${title}*`, intro];
    if (notes) L.push(notes);
    L.push('');
    sorted.forEach((e) => {
      const c = cols(e);
      L.push(`• ${slackInline(`${c[0]} ${c[1]}`)}  ${c[3]} tests  |  ${c[4]}${c[5] ? `, ${c[5]}` : ''}${c[7] ? `  |  ${c[7]}` : ''}`);
    });
    return { title, text: L.join('\n') };
  }
  if (format === 'text') {
    const L = [title, '', intro];
    if (notes) L.push(notes);
    L.push('');
    sorted.forEach((e) => {
      const c = cols(e);
      L.push(`${c[0]} ${c[1]} (${c[2]}): ${c[3]} tests, ${c[4]}${c[5] ? `, ${c[5]}` : ''}${c[6] ? `, ${c[6]}` : ''}${c[7] ? `. ${c[7]}` : ''}`);
    });
    return { title, text: L.join('\n') };
  }
  const L = [`## ${title}`, '', intro, ''];
  if (notes) L.push(notes, '');
  L.push('| ' + head.join(' | ') + ' |', '|' + head.map(() => ' --- ').join('|') + '|');
  sorted.forEach((e) => L.push('| ' + cols(e).map((c, i) => (i === 1 ? mdInline(c) : mdCell(c))).join(' | ') + ' |'));
  return { title, text: L.join('\n') };
}

// ---------- Security findings ----------
const SEV_ORDER = { high: 0, medium: 1, low: 2, info: 3 };
export function buildFindingsReport(findings, opts = {}, format = 'markdown') {
  const title = opts.title || `Pawse security findings, ${fmtTime(Date.now()).slice(0, 10)}`;
  const notes = (opts.notes || '').trim();
  const list = [...findings].sort((a, b) => (SEV_ORDER[a.severity] - SEV_ORDER[b.severity]) || (b.lastSeen - a.lastSeen));
  const counts = ['high', 'medium', 'low', 'info'].map((s) => [s, list.filter((f) => f.severity === s).length]).filter(([, n]) => n);
  const intro = `${list.length} finding${list.length === 1 ? '' : 's'}${counts.length ? ': ' + counts.map(([s, n]) => `${n} ${s}`).join(', ') : ''}. Found passively by Pawse from responses the app received; confirm each before filing.`;
  const ep = (f) => `${f.method} ${f.pathTemplate}`;
  if (format === 'jira') {
    const L = [`h2. ${jiraEsc(title)}`, '', jiraEsc(intro), ''];
    if (notes) L.push(jiraEsc(notes), '');
    L.push('||Severity||Finding||Endpoint||API origin||Detail||Seen||');
    list.forEach((f) => L.push(`|${f.severity}|${jiraEsc(f.title)}|${jiraEsc(ep(f))}|${jiraEsc(f.apiOrigin)}|${jiraEsc(f.detail)}|${f.count}x, last ${jiraEsc(fmtTime(f.lastSeen))}|`));
    return { title, text: L.join('\n') };
  }
  if (format === 'slack') {
    const L = [`*${title}*`, intro];
    if (notes) L.push(notes);
    L.push('');
    list.forEach((f) => L.push(`• *${f.severity.toUpperCase()}* ${f.title}: ${slackInline(ep(f))} on ${f.apiOrigin}. ${f.detail}`));
    return { title, text: L.join('\n') };
  }
  if (format === 'text') {
    const L = [title, '', intro];
    if (notes) L.push(notes);
    L.push('');
    list.forEach((f) => L.push(`[${f.severity.toUpperCase()}] ${f.title}`, `  ${ep(f)} on ${f.apiOrigin}`, `  ${f.detail}`, `  Seen ${f.count} time${f.count > 1 ? 's' : ''}, last ${fmtTime(f.lastSeen)}`, ''));
    return { title, text: L.join('\n') };
  }
  const L = [`## ${title}`, '', intro, ''];
  if (notes) L.push(notes, '');
  L.push('| Severity | Finding | Endpoint | API origin | Detail | Seen |', '| --- | --- | --- | --- | --- | --- |');
  list.forEach((f) => L.push(`| ${f.severity} | ${mdCell(f.title)} | ${mdInline(ep(f))} | ${mdCell(f.apiOrigin)} | ${mdCell(f.detail)} | ${f.count}x, last ${fmtTime(f.lastSeen)} |`));
  return { title, text: L.join('\n') };
}
