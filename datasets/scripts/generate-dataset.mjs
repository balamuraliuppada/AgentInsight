import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { datasetDefaults, generateDataset } from '../src/generateDataset.js';
import { validateDataset } from './validate-dataset.mjs';
import { exportFormats, writeEvaluation, writeExports } from './dataset-exports.mjs';
import { writeCaseExports } from './case-exports.mjs';

const help = `Usage: npm run dataset:generate -- [options]

  --seed N       Integer seed, 0 to 4294967295 (default 0)
  --cases N      Number of cases, 1 to 100 (default 5)
  --scale N      Activity records per case multiplier, 1 to 20 (default 1)
  --size N       Exact benchmark size: 1000, 10000, 100000 or 500000
                 Use this instead of --cases and --scale
  --case-wise    Export one case archive per case (default format zip)
  --formats LIST Comma-separated json,jsonl,csv,xml,zip (bulk default json)
                 Case mode supports json,csv,xml,zip
  --research-out DIR  Separate directory for case-mode evaluation files
  --out DIR      New output directory (case default generated-dataset/case-wise)
  --help         Show this help
`;

function integer(value, flag, fallback) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new Error(`--${flag} must be a non-negative integer.`);
  return Number(value);
}

async function main() {
  const { values } = parseArgs({
    options: {
      seed: { type: 'string' },
      cases: { type: 'string' },
      scale: { type: 'string' },
      size: { type: 'string' },
      'case-wise': { type: 'boolean', default: false },
      'research-out': { type: 'string' },
      formats: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(help);
    return;
  }
  const caseWise = values['case-wise'];
  const out = values.out ?? (caseWise ? 'generated-dataset/case-wise' : 'generated-dataset');
  if (!out.trim()) throw new Error('--out must name a new directory.');
  const output = resolve(out);
  const formats = [...new Set((values.formats ?? (caseWise ? 'zip' : 'json')).split(',').map(format => format.trim()))];
  if (formats.some(format => !exportFormats.includes(format))) {
    throw new Error('--formats must list json,jsonl,csv,xml or zip.');
  }
  if (values.size !== undefined && (values.cases !== undefined || values.scale !== undefined)) {
    throw new Error('Use --size by itself or configure --cases and --scale.');
  }
  if (caseWise && formats.includes('jsonl')) throw new Error('Case exports support zip,json,xml,csv.');
  const researchOption = values['research-out'];
  if (researchOption !== undefined && (!caseWise || !researchOption.trim())) {
    throw new Error('--research-out must name a separate directory and requires --case-wise.');
  }
  const research = researchOption === undefined ? undefined : resolve(researchOption);
  if (research) {
    const pathFromOutput = relative(output, research);
    const pathFromResearch = relative(research, output);
    const outside = path => isAbsolute(path) || path === '..' || path.startsWith('..' + sep);
    if (!outside(pathFromOutput) || !outside(pathFromResearch)) throw new Error('Keep research and case reports in separate directories.');
  }
  const seed = integer(values.seed, 'seed', datasetDefaults.seed);
  const data = generateDataset(values.size === undefined ? {
    seed, caseWise, caseCount: integer(values.cases, 'cases', datasetDefaults.caseCount),
    scale: integer(values.scale, 'scale', datasetDefaults.scale),
  } : { seed, caseWise, size: integer(values.size, 'size') });
  validateDataset(data);
  await createOutput(output);
  if (caseWise) {
    if (research) {
      await createOutput(research);
      await writeFile(resolve(research, '.gitignore'), '*\n', { flag: 'wx' });
    }
    await writeCaseExports(output, data, formats);
    if (research) {
      const sha256 = await writeEvaluation(research, data.schemaVersion, data.evaluation);
      const metadata = { synthetic: true, config: data.config, count: data.evaluation.length, sha256 };
      await writeFile(resolve(research, 'manifest.json'), JSON.stringify(metadata, null, 2) + '\n', { flag: 'wx' });
      console.log(`Wrote ${data.evaluation.length} evaluation questions to ${research}`);
    }
    console.log(`Exported ${data.cases.length} case reports with ${data.evidence.length} evidence records in ${output}`);
    return;
  }

  const manifest = {
    schemaVersion: data.schemaVersion,
    synthetic: true,
    config: data.config,
    counts: Object.fromEntries(
      Object.entries(data).filter(([, rows]) => Array.isArray(rows)).map(([name, rows]) => [name, rows.length]),
    ),
    evidenceByType: Object.fromEntries(data.types.map(type => [type, 0])),
  };
  for (const row of data.evidence) manifest.evidenceByType[row.type]++;

  manifest.sha256 = await writeExports(output, data, formats);
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(`Generated ${data.cases.length} cases, ${data.evidence.length} evidence records and ${data.evaluation.length} evaluation questions in ${output}`);
}

async function createOutput(output) {
  await mkdir(dirname(output), { recursive: true });
  try {
    await mkdir(output);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Output already exists: ${output}. Choose a new --out directory.`);
    throw error;
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
