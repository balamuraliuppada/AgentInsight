import assert from 'node:assert/strict';
import { validateBenchmark } from './validate-benchmark.mjs';

function indexBy(rows, key, label) {
  const index = new Map();
  for (const row of rows) {
    const value = key(row);
    assert.ok(value && !index.has(value), `Missing or duplicate ${label}: ${value}`);
    index.set(value, row);
  }
  return index;
}

const byId = (rows, label) => indexBy(rows, row => row.id, label);
const sourceKey = (caseId, name) => JSON.stringify([caseId, name]);

export function validateDataset(data) {
  assert.equal(data.synthetic, true);
  const cases = byId(data.cases, 'case ID');
  const devices = byId(data.devices, 'device ID');
  const participants = byId(data.participants, 'participant ID');
  const evidence = byId(data.evidence, 'evidence ID');
  const users = indexBy(data.users, row => row.name, 'user name');
  const uploads = indexBy(data.uploads, row => sourceKey(row.caseId, row.name), 'source');
  byId(data.users, 'user ID');
  byId(data.uploads, 'upload ID');
  byId(data.findings, 'finding ID');
  byId(data.audits, 'audit ID');
  byId(data.evaluation, 'evaluation ID');
  indexBy(data.participants, row => row.phone, 'masked phone');
  indexBy(data.evidence, row => JSON.stringify([row.caseId, row.sourceFile, row.originalRecordId]), 'original record reference');
  for (const table of [data.devices, data.participants, data.evidence, data.findings, data.uploads, data.audits, data.evaluation]) {
    for (const row of table) assert.ok(cases.has(row.caseId), `Invalid case for ${row.id}`);
  }
  for (const user of data.users) {
    for (const caseId of user.cases) assert.ok(cases.has(caseId), `Invalid assignment for ${user.id}`);
  }
  const sourceCounts = new Map();
  for (const row of data.evidence) {
    assert.ok(data.types.includes(row.type), `Invalid artefact type for ${row.id}`);
    assert.equal(devices.get(row.deviceId)?.caseId, row.caseId, `Device case mismatch for ${row.id}`);
    assert.ok(Number.isFinite(Date.parse(row.timestamp)), `Invalid timestamp for ${row.id}`);
    assert.equal(Date.parse(row.originalTimestamp), Date.parse(row.timestamp), `Timestamp mismatch for ${row.id}`);
    assert.equal(row.participantIds.length, row.participants.length, `Participant count mismatch for ${row.id}`);
    const people = row.participantIds.map((id, i) => {
      const person = participants.get(id);
      assert.equal(person?.caseId, row.caseId, `Participant case mismatch for ${row.id}`);
      assert.equal(person.name, row.participants[i], `Participant name mismatch for ${row.id}`);
      return person;
    });
    for (const phone of row.metadata.phoneEntries ?? []) {
      assert.ok(people.some(person => person.name === phone.name && person.phone === phone.number), `Invalid phone reference for ${row.id}`);
    }
    const key = sourceKey(row.caseId, row.sourceFile);
    assert.ok(uploads.has(key), `Missing source for ${row.id}`);
    assert.ok(Date.parse(uploads.get(key).date) >= Date.parse(row.timestamp), `Source predates its evidence for ${row.id}`);
    sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
  }
  for (const [key, row] of uploads) {
    assert.equal(sourceCounts.get(key), row.count, `Incorrect source count for ${row.id}`);
  }
  function validateReferences(row, refs) {
    for (const id of refs) assert.equal(evidence.get(id)?.caseId, row.caseId, `Evidence case mismatch for ${row.id}`);
  }
  for (const finding of data.findings) {
    assert.ok(finding.evidenceIds.length, `Missing citations for ${finding.id}`);
    validateReferences(finding, finding.evidenceIds);
  }
  for (const audit of data.audits) {
    assert.ok(users.has(audit.user), `Missing audit actor for ${audit.id}`);
    validateReferences(audit, [audit.resource]);
  }
  for (const question of data.evaluation) {
    assert.equal(question.supportingEvidenceIds.length > 0, question.answerable, `Invalid ground truth for ${question.id}`);
    assert.equal(question.expectedAnswer !== null && question.expectedAnswer !== undefined, question.answerable, `Invalid answer for ${question.id}`);
    validateReferences(question, question.supportingEvidenceIds);
  }
  if (data.schemaVersion === 2) validateBenchmark(data, evidence, participants);
}
