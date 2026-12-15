import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export const exportFormats = ['json', 'jsonl', 'csv', 'xml', 'zip'];

export async function writeHashed(path, chunks) {
  const hash = createHash('sha256');
  const hashing = new Transform({
    transform(chunk, encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  async function* batches() {
    let buffer = '';
    for (const chunk of chunks) {
      buffer += chunk;
      if (buffer.length >= 64 * 1024) {
        yield buffer;
        buffer = '';
      }
    }
    if (buffer) yield buffer;
  }
  await pipeline(batches(), hashing, createWriteStream(path, { flags: 'wx' }));
  return hash.digest('hex');
}

function* jsonCorpus(header, tables) {
  yield JSON.stringify(header, null, 2).slice(0, -2);
  for (const [table, rows] of tables) {
    yield `,\n  "${table}": [`;
    for (let index = 0; index < rows.length; index++) {
      yield (index ? ',\n    ' : '\n    ') + JSON.stringify(rows[index]);
    }
    yield rows.length ? '\n  ]' : ']';
  }
  yield '\n}\n';
}

function* jsonLines(header, tables) {
  yield JSON.stringify({ table: 'dataset', record: header }) + '\n';
  for (const [table, rows] of tables) {
    for (const record of rows) yield JSON.stringify({ table, record }) + '\n';
  }
}

function csvCell(value) {
  const string = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  return '"' + string.replaceAll('"', '""') + '"';
}

export function* csvRows(rows) {
  const columns = new Set();
  for (const row of rows) for (const field of Object.keys(row)) columns.add(field);
  yield [...columns].map(csvCell).join(',') + '\r\n';
  for (const row of rows) yield [...columns].map(field => csvCell(row[field])).join(',') + '\r\n';
}

const escapeXml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&apos;');

export function* xmlReport(header, tables, caseReport = false) {
  yield '<?xml version="1.0" encoding="UTF-8"?>\n';
  const root = caseReport ? 'ForensicExtractionReport' : 'SyntheticForensicReport';
  yield `<${root} schemaVersion="${header.schemaVersion}" synthetic="true">\n`;
  yield caseReport ? '  <Title>Forensic extraction report</Title>\n' : '  <Title>Synthetic forensic report for AgentInsight</Title>\n';
  yield '  <Notice>Generated demonstration records. This format has no UFDR compatibility.</Notice>\n';
  yield `  <Configuration encoding="json">${escapeXml(JSON.stringify(header.config))}</Configuration>\n`;
  for (const [table, rows] of tables) {
    yield `  <Table name="${table}">\n`;
    for (const row of rows) {
      yield `    <Record id="${escapeXml(row.id)}">`;
      for (const [field, value] of Object.entries(row)) {
        yield `<Field name="${field}" encoding="json">${escapeXml(JSON.stringify(value))}</Field>`;
      }
      yield '</Record>\n';
    }
    yield '  </Table>\n';
  }
  yield `</${root}>\n`;
}

export async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export function packageZip(output, archive, files, options = []) {
  const script = fileURLToPath(new URL('./package-dataset.py', import.meta.url));
  return promisify(execFile)(process.env.AGENTINSIGHT_PYTHON || 'python', [
    script, output, archive, ...files, ...options,
  ]);
}

export async function writeEvaluation(output, schemaVersion, evaluation, checksums = {}) {
  async function write(name, content) {
    checksums[name] = await writeHashed(resolve(output, name), content);
  }
  if (schemaVersion === 1) {
    await write('evaluation.json', [JSON.stringify(evaluation, null, 2) + '\n']);
  } else {
    await write('evaluation-questions.jsonl', evaluation.map(({ id, caseId, category, question }) =>
      JSON.stringify({ id, caseId, category, question }) + '\n'));
    await write('evaluation-answers.jsonl', evaluation.map(({ id, answerable, expectedAnswer, query }) =>
      JSON.stringify({ questionId: id, answerable, expectedAnswer, query }) + '\n'));
    await write('evaluation-relevance.jsonl', evaluation.flatMap(({ id, supportingEvidenceIds, negatives }) =>
      [...supportingEvidenceIds.map(evidenceId => ({ evidenceId, label: 'supporting' })), ...negatives]
        .map(label => JSON.stringify({ questionId: id, ...label }) + '\n')));
  }
  return checksums;
}

export async function writeExports(output, data, formats) {
  await writeFile(resolve(output, '.gitignore'), '*\n', { flag: 'wx' });
  const { evaluation, types, schemaVersion, synthetic, config, ...collections } = data;
  const header = { schemaVersion, synthetic, config, types };
  const tables = Object.entries(collections);
  const checksums = {};
  async function write(name, content) {
    checksums[name] = await writeHashed(resolve(output, name), content);
  }

  if (formats.includes('json')) await write('dataset.json', jsonCorpus(header, tables));
  if (formats.includes('jsonl')) await write('dataset.jsonl', jsonLines(header, tables));
  if (formats.includes('csv')) {
    for (const [table, rows] of tables) await write(`${table}.csv`, csvRows(rows));
  }
  if (formats.includes('zip')) {
    const reportName = 'synthetic-forensic-report.xml';
    // A ZIP always carries the XML report, plus any other selected corpus files.
    await write(reportName, xmlReport(header, tables));
    const archive = 'synthetic-forensic-report.zip';
    const packageInfo = {
      title: 'AgentInsight synthetic forensic report',
      synthetic: true,
      format: 'AgentInsight synthetic forensic package',
      schemaVersion,
      sha256: { ...checksums },
    };
    await write('package-info.json', [JSON.stringify(packageInfo, null, 2) + '\n']);
    await packageZip(output, archive, Object.keys(checksums));
    checksums[archive] = await fileHash(resolve(output, archive));
  } else if (formats.includes('xml')) {
    await write('synthetic-forensic-report.xml', xmlReport(header, tables));
  }
  await writeEvaluation(output, schemaVersion, evaluation, checksums);
  return checksums;
}
