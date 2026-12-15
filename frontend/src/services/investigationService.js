import { list } from './client.js';
export const questions = [
  'Find conversations related to financial transactions.',
  'Who communicated most frequently with Person A?',
  'Show calls made during a selected date range.',
  'Identify contacts associated with a particular account.',
  'Summarize the evidence related to a fictional investigation.',
  'Reconstruct the chronological sequence of relevant events.',
];
export function retrieve(rows, question) {
  const q = question.toLowerCase();
  const account = q.match(/ac-\d+/)?.[0];
  if (account || q.includes('particular account')) {
    const code =
      account ??
      rows
        .map((r) => r.content.match(/AC-\d+/i)?.[0])
        .find(Boolean)
        ?.toLowerCase();
    if (!code) return [];
    return rows
      .filter((r) =>
        r.content
          .toLowerCase()
          .match(/ac-\d+/g)
          ?.includes(code),
      )
      .slice(0, 5);
  }
  if (/financial|transaction|transfer/.test(q))
    return rows
      .filter((e) => e.type === 'Chat Messages' && /transfer|receipt/.test(e.content))
      .slice(0, 5);
  if (/calls?/.test(q)) {
    const dates = q.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    return rows
      .filter(
        (e) =>
          e.type === 'Call Logs' &&
          (!dates[0] || e.timestamp.slice(0, 10) >= dates[0]) &&
          (!dates[1] || e.timestamp.slice(0, 10) <= dates[1]),
      )
      .slice(0, 5);
  }
  if (/chronolog|sequence|timeline/.test(q))
    return [...rows].sort((a, b) => a.timestamp.localeCompare(b.timestamp)).slice(0, 5);
  if (/summarize|summary/.test(q))
    return [...new Map(rows.map((e) => [e.type, e])).values()].sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp),
    );
  if (/most frequently/.test(q)) {
    const first = rows.find((e) => e.type === 'Chat Messages')?.participants[0];
    const comm = rows.filter(
      (e) =>
        ['Chat Messages', 'Call Logs', 'SMS'].includes(e.type) && e.participants.includes(first),
    );
    const counts = {};
    comm.forEach((e) =>
      e.participants
        .filter((p) => p !== first)
        .forEach((p) => {
          counts[p] = (counts[p] ?? 0) + 1;
        }),
    );
    const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    return comm
      .filter((e) => e.participants.includes(top))
      .map((e) => ({ ...e, focus: first, peer: top }));
  }
  return [];
}
export async function investigate(caseId, question, source, signal) {
  if (source.mode === 'live') return source.request('POST', '/investigation', { data: { caseId, question }, signal });
  return caseId ? retrieve(await list('evidence', caseId, source), question) : [];
}

export function explain(entry, records, findings = []) {
  const rows = entry.evidenceIds
    .map((id) => records.find((r) => r.id === id && r.caseId === entry.caseId))
    .filter(Boolean);
  if (!rows.length)
    return {
      status: 'Insufficient Evidence',
      markdown: 'Insufficient evidence in the active case to answer this question.',
    };
  const q = entry.question.toLowerCase();
  const account = /ac-\d+|particular account/.test(q);
  const frequency = q.includes('most frequently') && entry.peer;

  const title = account
    ? 'Account mentions - ownership unconfirmed'
    : frequency
      ? 'Most frequent communication partner'
      : /chronolog|sequence|timeline/.test(q)
        ? 'Earliest recorded events'
        : /calls?/.test(q)
          ? 'Call log sample'
          : /financial|transaction|transfer/.test(q)
            ? 'Transaction mentions - payment unconfirmed'
            : 'Case overview by artefact type';
  const refs = rows.map((r) => '[' + r.id + ']');
  const lines = frequency
    ? [
        entry.focus +
          ' (Person A) and ' +
          entry.peer +
          ' share ' +
          rows.length +
          ' communication records, the highest count for Person A. ' +
          refs.join(' '),
      ]
    : rows.map(
        (r, i) =>
          r.timestamp.slice(0, 16).replace('T', ' ') +
          ' UTC | ' +
          r.type +
          ' | ' +
          r.participants.join(' / ') +
          ' | ' +
          r.content +
          ' ' +
          refs[i],
      );
  if (!frequency && rows.length > 1) {
    const ordered = [...rows].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const people = new Set(rows.flatMap((row) => row.participants));
    lines.unshift(
      'This sample covers ' +
        people.size +
        ' participants across ' +
        rows.length +
        ' records from ' +
        ordered[0].timestamp.slice(0, 10) +
        ' to ' +
        ordered.at(-1).timestamp.slice(0, 10) +
        ' (UTC). ' +
        refs.join(' '),
    );
  }
  const markdown = '### ' + title + '\n' + lines.map((line) => '- ' + line).join('\n');
  const review = findings.find(
    (f) =>
      f.queryId === entry.id &&
      f.title === entry.question &&
      f.description === markdown &&
      f.evidenceIds.join() === entry.evidenceIds.join(),
  );
  const partial =
    account ||
    rows.length !== entry.evidenceIds.length ||
    (!frequency && /financial|transaction|transfer/.test(q));
  return { markdown, status: review?.status ?? (partial ? 'Partially Supported' : 'Supported') };
}
