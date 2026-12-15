import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { datasetDefaults, generateDataset } from '../src/mocks/generateDataset.js';
import { validateDataset } from './validate-dataset.mjs';
import { exportFormats, writeExports } from './dataset-exports.mjs';

const help = `Usage: npm run dataset:generate -- [options]

  --seed N       Integer seed, 0 to 4294967295 (default 0)
  --cases N      Number of cases, 1 to 100 (default 5)
  --scale N      Activity records per case multiplier, 1 to 20 (default 1)
  --size N       Exact benchmark size: 1000, 10000, 100000 or 500000
                 Use this instead of --cases and --scale
  --formats LIST Comma-separated json,jsonl,csv,xml,zip (default json)
                 ZIP uses Python 3 and includes the synthetic XML report
  --out DIR      New output directory (default generated-dataset)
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
      formats: { type: 'string', default: 'json' },
      out: { type: 'string', default: 'generated-dataset' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(help);
    return;
  }
  if (!values.out.trim()) throw new Error('--out must name a new directory.');
  const formats = [...new Set(values.formats.split(',').map(format => format.trim()))];
  if (formats.some(format => !exportFormats.includes(format))) {
    throw new Error('--formats must list json,jsonl,csv,xml or zip.');
  }
  if (values.size !== undefined && (values.cases !== undefined || values.scale !== undefined)) {
    throw new Error('Use --size by itself or configure --cases and --scale.');
  }
  const seed = integer(values.seed, 'seed', datasetDefaults.seed);
  const data = generateDataset(values.size === undefined ? {
    seed, caseCount: integer(values.cases, 'cases', datasetDefaults.caseCount),
    scale: integer(values.scale, 'scale', datasetDefaults.scale),
  } : { seed, size: integer(values.size, 'size') });
  validateDataset(data);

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

  const output = resolve(values.out);
  await mkdir(dirname(output), { recursive: true });
  try {
    await mkdir(output);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Output already exists: ${output}. Choose a new --out directory.`);
    throw error;
  }
  manifest.sha256 = await writeExports(output, data, formats);
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(`Generated ${data.cases.length} cases, ${data.evidence.length} evidence records and ${data.evaluation.length} evaluation questions in ${output}`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
