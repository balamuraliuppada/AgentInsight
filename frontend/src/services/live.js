const scopedTables = new Set(['devices', 'participants', 'evidence', 'findings', 'uploads', 'reports']);
export const casePath = (id, suffix = '') => '/cases/' + encodeURIComponent(id) + suffix;

export function record(table, row) {
  const data = Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key.replace(/_([a-z])/g, (_, char) => char.toUpperCase()), value]));
  if (table === 'cases') return { ...data, investigators: [], notes: data.notes ?? '',
    created: data.createdAt, updated: data.sourceUpdatedAt ?? data.createdAt };
  if (table === 'users') return { ...data, cases: [] };
  if (table === 'evidence') return { ...data, type: data.category, timestamp: data.recordedAt,
    sourceFile: data.sourceFilename, participants: (data.participants ?? []).map(person => person.name),
    participantIds: (data.participants ?? []).map(person => person.id) };
  if (table === 'uploads') return { ...data, name: data.filename, date: data.createdAt, hash: data.sha256,
    count: data.summary?.evidence_count, type: data.filename?.split('.').at(-1)?.toUpperCase() };
  if (table === 'findings') return { ...data, evidenceIds: data.evidenceIds ?? [], history: [], created: data.createdAt, source: data.authorId };
  if (table === 'audits') return { ...data, time: data.createdAt, user: data.actorId ?? 'System',
    resource: data.details?.evidence_id ?? data.details?.upload_id, details: JSON.stringify(data.details ?? {}) };
  if (table === 'reports') return { ...data, created: data.createdAt, caseTitle: data.caseId,
    sections: ['Verified findings'], contents: { 'Verified findings': (data.document?.verified_findings ?? [])
      .map(finding => finding.title + '\n' + finding.description + '\n' +
        finding.evidence.map(item => item.source_filename + ' · ' + item.original_record_id).join('\n')).join('\n\n') } };
  return data;
}

export async function liveList(request, table, caseId) {
  if (['queries', 'bookmarks', 'evidence'].includes(table)) return [];
  if (scopedTables.has(table) && !caseId) return [];
  const path = scopedTables.has(table) ? casePath(caseId, '/' + table) : '/' + table;
  const params = {limit: 50, ...(table === 'audits' && caseId ? {case_id: caseId} : {})};
  const page = await request('GET', path, {params});
  const rows = Array.isArray(page) ? page : page.items;
  if (!Array.isArray(rows)) throw new Error('The live backend returned an invalid list.');
  return rows.map(row => record(table, row));
}

export async function evidencePage(source, id, filters = {}, suffix = '/evidence') {
  const page = await source.request('GET', casePath(id, suffix), {params: filters});
  return {...page, items: page.items.map(row => record('evidence', row))};
}
