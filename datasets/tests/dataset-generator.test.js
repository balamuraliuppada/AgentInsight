import assert from 'node:assert/strict';
import test from 'node:test';
import { evidence as demoEvidence } from '../../frontend/src/mocks/dataset.js';
import { generateDataset } from '../src/generateDataset.js';
import { validateDataset } from '../scripts/validate-dataset.mjs';

test('default export preserves demo identifiers, content and timestamps', () => {
  const data = generateDataset();
  validateDataset(data);
  const recordFields = ({ id, content, timestamp, participantIds }) => ({ id, content, timestamp, participantIds });
  assert.deepEqual(data.evidence.map(recordFields), demoEvidence.map(recordFields));
  assert.equal(data.evaluation.length, 10);
});

test('seeded generation is reproducible and scales with independent case references', () => {
  const options = { seed: 42, caseCount: 12, scale: 3 };
  const data = generateDataset(options);
  validateDataset(data);
  assert.deepEqual(data, generateDataset(options));
  assert.notDeepEqual(data.evidence, generateDataset({ ...options, seed: 43 }).evidence);
  assert.equal(data.participants.length, 48);
  assert.equal(data.devices.length, 24);
  assert.equal(data.evidence.length, 12 * (100 * 3 + 2));

  const byId = new Map(data.evidence.map(row => [row.id, row]));
  for (const row of generateDataset({ ...options, caseCount: 5, scale: 1 }).evidence) {
    assert.deepEqual(byId.get(row.id), row);
  }
  const financialCases = data.cases.filter(row => row.category === 'Financial Fraud');
  const accountIds = financialCases.map(row => data.evidence.find(e => e.caseId === row.id).content.match(/AC-\d+/)[0]);
  assert.equal(new Set(accountIds).size, financialCases.length);
});

test('input constraints and reference validation reject inconsistent exports', () => {
  assert.throws(() => generateDataset({ scale: 0 }), /scale/);
  assert.throws(() => generateDataset({ caseCount: 101 }), /caseCount/);
  assert.throws(() => generateDataset({ seed: 1.5 }), /seed/);
  const data = generateDataset();
  data.evaluation[0].supportingEvidenceIds = [data.evidence.at(-1).id];
  assert.throws(() => validateDataset(data), /Evidence case mismatch/);
});
