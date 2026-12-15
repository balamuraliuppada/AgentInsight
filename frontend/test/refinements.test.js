import assert from 'node:assert/strict';
import test from 'node:test';
import { evidence, cases } from '../src/mocks/dataset.js';
import { createDataSource, list, save } from '../src/services/client.js';
import { filterRecords, search } from '../src/services/searchService.js';
import {
  explain,
  retrieve,
  questions,
} from '../src/services/investigationService.js';

const source = createDataSource('demo');
const caseId = cases[0].id;
const records = evidence.filter((row) => row.caseId === caseId);

test('account suggestions cite mentions and reflect only matching reviews', () => {
  const question = questions[3];
  const rows = retrieve(records, question);
  assert.ok(rows.length);
  assert.deepEqual(retrieve(records, 'account AC-10'), []);
  const entry = {
    id: 'Q',
    caseId,
    question,
    evidenceIds: rows.map((row) => row.id),
  };
  const result = explain(entry, records);
  assert.equal(result.status, 'Partially Supported');
  for (const row of rows)
    assert.ok(result.markdown.includes('[' + row.id + ']'));
  const review = {
    queryId: entry.id,
    title: question,
    description: result.markdown,
    evidenceIds: entry.evidenceIds,
    status: 'Investigator Verified',
  };
  assert.equal(explain(entry, records, [review]).status, review.status);
  assert.equal(
    explain(entry, records, [{ ...review, description: 'edited' }]).status,
    result.status,
  );
  assert.equal(explain(entry, []).status, 'Insufficient Evidence');
});

test('identifier and UTC time filters compose and handle midnight', () => {
  const row = records[0];
  assert.ok(filterRecords(records, { identifier: 'AC101' }).includes(row));
  assert.ok(
    filterRecords(records, {
      identifier: row.metadata.phoneEntries[0].number.replaceAll(' ', ''),
    }).includes(row),
  );
  assert.deepEqual(
    filterRecords([row], { fromTime: '09:00', toTime: '07:59' }),
    [],
  );
  assert.deepEqual(
    filterRecords([row], { fromTime: '23:00', toTime: '08:00' }),
    [row],
  );
});

test('demo imports create case-specific searchable records exactly once', async () => {
  const upload = {
    id: 'FILE-TEST',
    caseId,
    status: 'Processed',
    name: 'example.csv',
    date: '2025-08-01T10:00:00Z',
  };
  const result = await save('uploads', upload, source);
  assert.equal(result.count, 3);
  const rows = await search(caseId, { query: '[Simulated]' }, source);
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((r) => r.id)).size, 3);
  assert.ok(
    rows.every((r) => r.sourceFile === upload.name && r.caseId === caseId),
  );
  assert.ok(
    (await list('devices', caseId, source)).some((d) => d.id === rows[0].deviceId),
  );
  assert.deepEqual(await search(cases[1].id, { query: '[Simulated]' }, source), []);
  await assert.rejects(save('uploads', upload, source), /already/);
});
