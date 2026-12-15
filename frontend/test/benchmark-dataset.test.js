import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generateDataset } from '../src/mocks/generateDataset.js';
import { writeExports } from '../scripts/dataset-exports.mjs';
import { validateDataset } from '../scripts/validate-dataset.mjs';

test('1,000-record preset has 300 independently validated questions across six categories', () => {
  const data = generateDataset({ size: 1000, seed: 42 });
  validateDataset(data);
  assert.deepEqual(data, generateDataset({ size: 1000, seed: 42 }));
  assert.equal(data.evidence.length, 1000);
  assert.equal(data.evaluation.length, 300);
  assert.deepEqual(new Set(data.evaluation.map(row => row.category)),
    new Set(['factual', 'temporal', 'aggregation', 'relationship', 'multi-hop', 'unanswerable']));
  const evidence = new Map(data.evidence.map(row => [row.id, row]));
  const question = data.evaluation.find(row => row.query.operation === 'matchingPlace');
  assert.equal(new Set(question.supportingEvidenceIds.map(id => evidence.get(id).type)).size, 4);
  const counts = new Set(data.evaluation.filter(row => row.query.operation === 'callCount').map(row => row.expectedAnswer));
  assert.deepEqual(counts, new Set([1, 2]));
  question.expectedAnswer = 'Wrong location';
  assert.throws(() => validateDataset(data), /Wrong answer/);
});

test('benchmark validator rejects incorrect owners and relevance labels', () => {
  assert.throws(() => generateDataset({ size: 1024 }), /size must be/);
  assert.throws(() => generateDataset({ size: 1000, scale: 2 }), /either size or caseCount and scale/);
  const data = generateDataset({ size: 1000 });
  const originalOwner = data.devices[0].ownerId;
  data.devices[0].ownerId = data.devices.at(-1).ownerId;
  assert.throws(() => validateDataset(data), /Invalid owner/);
  data.devices[0].ownerId = originalOwner;
  data.evaluation[0].negatives[0].evidenceId = data.evidence.at(-1).id;
  assert.throws(() => validateDataset(data), /Negative evidence case mismatch/);
});

test('export keeps evaluation files outside every structured corpus and hashes the written bytes', async () => {
  const data = generateDataset({ size: 1000, seed: 42 });
  const directory = await mkdtemp(join(tmpdir(), 'agentinsight-benchmark-'));
  try {
    const hashes = await writeExports(directory, data, ['json', 'jsonl', 'csv', 'xml']);
    for (const [name, hash] of Object.entries(hashes)) {
      assert.equal(createHash('sha256').update(await readFile(join(directory, name))).digest('hex'), hash);
    }
    const read = name => readFile(join(directory, name), 'utf8');
    const corpus = JSON.parse(await read('dataset.json'));
    assert.deepEqual(corpus.evidence, data.evidence);
    assert.equal(corpus.evaluation, undefined);
    const lines = (await read('dataset.jsonl')).trimEnd().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(lines.filter(row => row.table === 'evidence').map(row => row.record), data.evidence);
    const questions = (await read('evaluation-questions.jsonl')).trimEnd().split('\n').map(line => JSON.parse(line));
    assert.equal(questions.length, 300);
    assert.ok(questions.every(row => !('expectedAnswer' in row) && !('query' in row)));
    assert.match(await read('synthetic-forensic-report.xml'), /SyntheticForensicReport schemaVersion="2" synthetic="true"/);
    assert.doesNotMatch(await read('synthetic-forensic-report.xml'), /expectedAnswer|supportingEvidenceIds/);
    assert.equal((await read('evidence.csv')).split('\r\n').length, 1002);
  } finally {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});
