import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeCaseExports, validateCaseReport } from '../scripts/case-exports.mjs';
import { validateDataset } from '../scripts/validate-dataset.mjs';
import { generateDataset } from '../src/generateDataset.js';

test('case profile preserves identifiers and source provenance, with validated research answers', () => {
  const options = { seed: 42, size: 1000 };
  const baseline = generateDataset(options);
  const data = generateDataset({ ...options, caseWise: true });
  validateDataset(data);
  const provenance = ({ id, caseId, deviceId, sourceFile, originalRecordId }) => ({ id, caseId, deviceId, sourceFile, originalRecordId });
  assert.deepEqual(data.evidence.map(provenance), baseline.evidence.map(provenance));
  assert.equal(data.cases.length, 10);
  assert.equal(data.evaluation.length, 300);
  const first = data.cases[0];
  const forCase = table => data[table].filter(row => row.caseId === first.id);
  const report = { case: first, devices: forCase('devices'), participants: forCase('participants'), evidence: forCase('evidence') };
  const thread = report.evidence.filter(row => row.metadata.conversationId === 'CHAT-PER-1-PER-3');
  assert.ok(thread.some(row => row.metadata.senderId === 'PER-3' && row.metadata.relatedReference));
  assert.ok(report.devices.every(device => device.manufacturer && device.osVersion));
  validateCaseReport(report);
  assert.throws(() => validateCaseReport({ ...report, evidence: [...report.evidence, data.evidence.at(-1)] }), /Foreign evidence/);
  const badOwner = { ...report.devices[0], ownerId: data.participants.at(-1).id };
  assert.throws(() => validateCaseReport({ ...report, devices: [badOwner, report.devices[1]] }), /Missing owner/);
});

test('every case ZIP matches standalone JSON, XML and CSV and repeats byte for byte', async t => {
  const python = process.env.AGENTINSIGHT_PYTHON || 'python';
  const available = spawnSync(python, ['-c', 'import zipfile'], { encoding: 'utf8' });
  if (available.status !== 0) {
    t.skip('Python 3 is required to exercise ZIP exports');
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), 'agentinsight-case-exports-'));
  try {
    const output = join(directory, 'reports');
    const repeat = join(directory, 'repeat');
    await mkdir(output);
    await mkdir(repeat);
    const options = { size: 1000, caseWise: true, seed: 42 };
    await writeCaseExports(output, generateDataset(options), ['zip', 'json', 'xml', 'csv']);
    await writeCaseExports(repeat, generateDataset(options), ['zip']);
    const archives = (await readdir(output)).filter(name => name.endsWith('.zip'));
    assert.equal(archives.length, 10);
    assert.ok(archives.includes('CASE-001-Financial-Fraud.zip'));
    assert.ok(archives.includes('CASE-005-Normal-Activity.zip'));
    assert.ok(archives.includes('CASE-010-Normal-Activity.zip'));
    const result = spawnSync(python, ['-c', `
import csv, hashlib, json, sys, zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

root, repeat = map(Path, sys.argv[1:])
for path in root.glob("*.zip"):
    assert path.read_bytes() == (repeat / path.name).read_bytes()
    artifacts = root / path.stem
    standalone = json.loads((artifacts / "extraction-report.json").read_bytes())
    xml = ET.parse(artifacts / "forensic-report.xml").getroot()
    assert xml.attrib["synthetic"] == "true"
    with zipfile.ZipFile(path) as archive:
        assert sorted(archive.namelist()) == ["case.json", "devices.json", "evidence.json", "manifest.json", "participants.json"]
        manifest = json.loads(archive.read("manifest.json"))
        assert manifest["synthetic"] is True and manifest["compatibleWithUFDR"] is False
        assert manifest["counts"] == {"cases": 1, "devices": 2, "participants": 4, "evidence": 100}
        for filename, digest in manifest["sha256"].items():
            raw = archive.read(filename)
            assert hashlib.sha256(raw).hexdigest() == digest
            table = filename.split(".")[0]
            records = json.loads(raw)
            assert records == standalone[table]
            if table == "case":
                assert records["id"] == manifest["caseId"]
                records = [records]
            else:
                assert all(row["caseId"] == manifest["caseId"] for row in records)
            xml_records = [{f.attrib["name"]: json.loads(f.text) for f in row} for row in xml.findall(f"./Table[@name='{table}']/Record")]
            assert xml_records == records
            with (artifacts / f"{table}.csv").open(encoding="utf-8", newline="") as stream:
                csv_records = list(csv.DictReader(stream))
                assert len(csv_records) == len(records)
                for actual, expected in zip(csv_records, records):
                    for field, value in expected.items():
                        observed = actual[field] if isinstance(value, str) else json.loads(actual[field])
                        assert observed == value
`, output, repeat], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
