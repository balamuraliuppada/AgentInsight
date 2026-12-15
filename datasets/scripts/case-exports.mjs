import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { caseThemes } from '../src/caseReportProfile.js';
import { csvRows, packageZip, writeHashed, xmlReport } from './dataset-exports.mjs';

const json = value => JSON.stringify(value, null, 2) + '\n';
const reserved = /\b(?:synthetic|demo|dummy|mock|fixture|test)\b/i;

function reportCase(row) {
  const { id, title, description, category, city, created, updated } = row;
  return { id, title, description, category, city, created, updated };
}

export function validateCaseReport(report) {
  const caseId = report.case.id;
  const people = new Map(report.participants.map(person => [person.id, person]));
  const devices = new Map(report.devices.map(device => [device.id, device]));
  assert.equal(people.size, report.participants.length, `Duplicate participant in ${caseId}`);
  assert.equal(devices.size, report.devices.length, `Duplicate device in ${caseId}`);
  assert.equal(new Set(report.evidence.map(row => row.id)).size, report.evidence.length, `Duplicate evidence in ${caseId}`);
  for (const person of people.values()) {
    assert.equal(person.caseId, caseId, `Invalid participant case for ${person.id}`);
    assert.match(person.email, /^[^@]+@example\.org$/, `Unsafe email for ${person.id}`);
  }
  for (const device of devices.values()) {
    assert.equal(device.caseId, caseId, `Invalid device case for ${device.id}`);
    assert.ok(people.has(device.ownerId), `Missing owner for ${device.id}`);
  }
  const sources = new Map();
  const originalIds = new Set();
  for (const row of report.evidence) {
    assert.equal(row.caseId, caseId, `Foreign evidence ${row.id}`);
    const device = devices.get(row.deviceId);
    assert.ok(device && device.ownerId === row.participantIds[0], `Invalid source device for ${row.id}`);
    assert.ok(row.participantIds.length === row.participants.length, `Invalid participant names for ${row.id}`);
    row.participantIds.forEach((id, i) => {
      assert.equal(people.get(id)?.name, row.participants[i], `Unknown participant ${id} for ${row.id}`);
    });
    if (row.metadata.senderId) assert.ok(row.participantIds.includes(row.metadata.senderId), `Invalid sender for ${row.id}`);
    if (row.type === 'Emails') {
      assert.equal(row.metadata.sender, people.get(row.metadata.senderId)?.email, `Invalid email sender for ${row.id}`);
      assert.deepEqual(row.metadata.recipients, row.participantIds.slice(1).map(id => people.get(id).email), `Invalid recipients for ${row.id}`);
    }
    assert.ok(row.sourceFile && row.originalRecordId, `Missing provenance for ${row.id}`);
    const originalKey = JSON.stringify([row.sourceFile, row.originalRecordId]);
    assert.ok(!originalIds.has(originalKey), `Duplicate original reference for ${row.id}`);
    originalIds.add(originalKey);
    const source = sources.get(row.sourceFile) ?? { name: row.sourceFile, deviceId: row.deviceId, count: 0 };
    assert.equal(source.deviceId, row.deviceId, `Source shared by devices for ${row.id}`);
    source.count++;
    sources.set(row.sourceFile, source);
    assert.ok(![row.content, row.sourceFile, row.application].some(value => reserved.test(value)), `Inappropriate display text for ${row.id}`);
  }
  assert.ok(![report.case.title, report.case.description, ...report.participants.map(person => person.name),
    ...report.devices.map(device => device.name)].some(value => reserved.test(value)), `Inappropriate display text for ${caseId}`);
  return [...sources.values()];
}

function* caseReports(data) {
  const scopes = new Map(data.cases.map(row => [row.id, { case: reportCase(row), devices: [], participants: [], evidence: [] }]));
  for (const type of ['devices', 'participants', 'evidence']) {
    for (const row of data[type]) scopes.get(row.caseId)[type].push(row);
  }
  for (const [index, report] of [...scopes.values()].entries()) {
    const number = String(index + 1).padStart(3, '0');
    const slug = caseThemes[index % caseThemes.length].slug;
    yield [`CASE-${number}-${slug}`, report];
  }
}

async function writeCaseZip(output, name, report, header) {
  const staging = await mkdtemp(resolve(output, '.case-'));
  try {
    const checksums = {};
    for (const [table, rows] of Object.entries(report)) {
      const filename = `${table}.json`;
      checksums[filename] = await writeHashed(resolve(staging, filename), [json(rows)]);
    }
    await writeFile(resolve(staging, 'manifest.json'), json({ ...header, sha256: checksums }), { flag: 'wx' });
    await packageZip(staging, resolve(output, `${name}.zip`), ['manifest.json', ...Object.keys(checksums)], ['--verify-case']);
  } finally {
    for (const filename of await readdir(staging)) await unlink(resolve(staging, filename));
    await rmdir(staging);
  }
}

export async function writeCaseExports(output, data, formats) {
  await writeFile(resolve(output, '.gitignore'), '*\n', { flag: 'wx' });
  for (const [name, report] of caseReports(data)) {
    const sources = validateCaseReport(report);
    const evidenceByType = {};
    for (const row of report.evidence) evidenceByType[row.type] = (evidenceByType[row.type] ?? 0) + 1;
    const header = {
      format: 'AgentInsight forensic extraction report',
      schemaVersion: 1,
      synthetic: true,
      compatibleWithUFDR: false,
      caseId: report.case.id,
      config: { seed: data.config.seed, caseId: report.case.id },
      counts: { cases: 1, devices: report.devices.length, participants: report.participants.length, evidence: report.evidence.length },
      evidenceByType,
      sources,
    };
    if (formats.includes('zip')) await writeCaseZip(output, name, report, header);
    if (formats.some(format => format !== 'zip')) {
      const directory = resolve(output, name);
      await mkdir(directory);
      const tables = [['case', [report.case]], ['devices', report.devices], ['participants', report.participants], ['evidence', report.evidence]];
      const checksums = {};
      async function write(filename, chunks) {
        checksums[filename] = await writeHashed(resolve(directory, filename), chunks);
      }
      if (formats.includes('json')) {
        await write('extraction-report.json', [json({ manifest: header, ...report })]);
      }
      if (formats.includes('xml')) {
        await write('forensic-report.xml', xmlReport(header, tables, true));
      }
      if (formats.includes('csv')) {
        for (const [table, rows] of tables) await write(`${table}.csv`, csvRows(rows));
      }
      await writeFile(resolve(directory, 'manifest.json'), json({ ...header, sha256: checksums }), { flag: 'wx' });
    }
  }
}
