import * as fixtures from '../../frontend/src/mocks/dataset.js';
import { addBenchmarkScenarios } from './benchmarkScenarios.js';
import { enrichCaseEvidence, prepareCaseReport } from './caseReportProfile.js';

export const benchmarkSizes = new Map([[1000, 10], [10000, 25], [100000, 50], [500000, 100]]);

const backgroundMessages = [
  'I left a note about the room reservation.',
  'The library opens an hour later tomorrow.',
  'I will bring the printed schedule.',
  'Please check the shared calendar before we meet.',
  'Thanks for confirming the appointment.',
  'I picked up the documents at reception.',
];

export const datasetDefaults = { seed: 0, caseCount: 5, scale: 1 };
const limits = { seed: [0, 0xffffffff], caseCount: [1, 100], scale: [1, 20] };

function validateOptions(options) {
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (!Number.isInteger(options[key]) || options[key] < min || options[key] > max) {
      throw new RangeError(`${key} must be an integer from ${min} to ${max}.`);
    }
  }
}

// Mix the coordinates of each record independently so increasing the scale
// leaves existing records intact.
function variation(seed, caseNumber, typeIndex, ordinal) {
  let value = seed ^ Math.imul(caseNumber, 0x9e3779b1) ^ Math.imul(typeIndex + 1, 0x85ebca6b) ^ ordinal;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

function participantsFor(templateRows, caseNumber) {
  const participants = new Map();
  for (const row of templateRows) {
    row.participantIds.forEach((id, index) => {
      if (participants.has(id)) return;
      const slot = (Number(id.slice(4)) - 1) % 4 + 1;
      const number = (caseNumber - 1) * 4 + slot;
      participants.set(id, {
        id: 'PER-' + number,
        name: caseNumber <= fixtures.cases.length ? row.participants[index] : `Demo participant ${caseNumber}-${slot}`,
        phone: '+91 98XXX ' + (41000 + number),
      });
    });
  }
  return participants;
}

function makeEvidence(rows, context) {
  const { caseNumber, caseId, people, devices, seed, scale, recordsPerCase } = context;
  const account = 'AC-' + (100 + caseNumber);
  const extraActivity = recordsPerCase === undefined ? 0 : recordsPerCase - rows.length;
  const counts = fixtures.types.map(type => rows.filter(row => row.type === type).length);
  const activityCounts = counts.slice(0, -1);
  const allocations = activityCounts.map(count => Math.floor(Math.max(0, extraActivity) * count / 100));
  // Assign rounding remainders to chat, leaving all source families represented.
  allocations[0] += extraActivity - allocations.reduce((sum, count) => sum + count, 0);
  return fixtures.types.flatMap((type, typeIndex) => {
    const templates = rows.filter(row => row.type === type);
    // Each device has one inventory record regardless of evidence volume.
    const count = type === 'Device Information' ? templates.length :
      recordsPerCase === undefined ? templates.length * scale : templates.length + allocations[typeIndex];
    return Array.from({ length: count }, (_, index) => {
      const template = templates[index % templates.length];
      const row = structuredClone(template);
      const peopleForRow = template.participantIds.map(id => people.get(id));
      const deviceIndex = index % devices.length;
      const random = variation(seed, caseNumber, typeIndex, index + 1);

      row.id = `EV-${caseNumber}-${String(typeIndex + 1).padStart(2, '0')}-${String(index + 1).padStart(3, '0')}`;
      row.caseId = caseId;
      row.deviceId = devices[deviceIndex].id;
      row.sourceFile = `extraction-${caseNumber}-${deviceIndex + 1}.json`;
      row.originalRecordId = `${row.application.toLowerCase()}-${index + 1}`;
      row.participants = peopleForRow.map(person => person.name);
      row.participantIds = peopleForRow.map(person => person.id);
      row.content = row.content.replace(/AC-101\b/g, account);

      if (row.metadata.phoneEntries) {
        row.metadata.phoneEntries = template.metadata.phoneEntries.map(entry => {
          const person = peopleForRow[template.participants.indexOf(entry.name)];
          return { name: person.name, number: person.phone };
        });
      }
      if (type === 'Contacts') {
        const contact = peopleForRow[1];
        row.content = `${contact.name} · ${contact.phone}`;
      }
      if (row.metadata.sender && caseNumber > fixtures.cases.length) {
        row.metadata.sender = `${peopleForRow[0].id.toLowerCase()}@example.org`;
      }
      if (type === 'Call Logs') {
        row.metadata.direction = row.content.startsWith('Incoming') ? 'Incoming' : 'Outgoing';
      }
      if (index >= templates.length) {
        if (type === 'Chat Messages' || type === 'SMS') {
          row.content = backgroundMessages[random % backgroundMessages.length];
        }
        if (type === 'Media Metadata') row.content = `IMG_${100 + index}.jpg · EXIF metadata`;
        if (type === 'Application Records') row.content = `Opened demo-notes-${index}.txt`;
      }
      if (seed !== 0 || index >= templates.length) {
        const base = index < templates.length
          ? Date.parse(template.timestamp)
          : Date.UTC(2025, 5, 15) + (index - templates.length) * 60_000;
        const time = base + (random % 60) * 1000;
        row.timestamp = new Date(time).toISOString();
        row.originalTimestamp = new Date(time + 330 * 60_000).toISOString().replace('Z', '+05:30');
      }
      return row;
    });
  });
}

const evaluationPrompts = [
  'Which demo account is mentioned in the transfer receipt message?',
  'What does the message ask the recipient to review?',
  'What request is recorded in the conversation?',
  'Where does the message say the sample document was moved?',
  'What did the participant say they picked up?',
];

export function generateDataset(options = {}) {
  const config = { ...datasetDefaults, ...options };
  const benchmark = config.size !== undefined;
  if (benchmark) {
    if (!benchmarkSizes.has(config.size)) throw new RangeError('size must be 1000, 10000, 100000 or 500000.');
    if (options.caseCount !== undefined || options.scale !== undefined) {
      throw new Error('Use either size or caseCount and scale.');
    }
    config.caseCount = benchmarkSizes.get(config.size);
  }
  validateOptions(config);
  const { caseCount, seed, scale, size, caseWise } = config;
  const data = {
    schemaVersion: benchmark || caseWise ? 2 : 1,
    synthetic: true,
    config: { caseCount, seed, ...(benchmark ? { size } : { scale }), ...(caseWise ? { caseWise: true } : {}) },
    types: [...fixtures.types],
    cases: [], users: [], participants: [], devices: [], evidence: [], findings: [], uploads: [], audits: [],
    evaluation: [],
  };

  for (let index = 0; index < caseCount; index++) {
    const caseNumber = index + 1;
    const templateIndex = index % fixtures.cases.length;
    const template = fixtures.cases[templateIndex];
    const caseId = 'CASE-2025-' + String(caseNumber).padStart(3, '0');
    const caseRow = structuredClone(template);
    caseRow.id = caseId;
    if (index >= fixtures.cases.length) caseRow.title += ` (demo ${caseNumber})`;
    const rows = fixtures.evidence.filter(row => row.caseId === template.id);
    const people = participantsFor(rows, caseNumber);
    const devices = ['Android handset', 'iOS handset'].map((name, i) => ({
      id: 'DEV-' + (index * 2 + i + 1), name, caseId,
    }));
    const theme = caseWise ? prepareCaseReport(caseRow, people, devices, caseNumber, seed) : undefined;
    const recordsPerCase = benchmark ? size / caseCount : undefined;
    const evidence = makeEvidence(rows, { caseNumber, caseId, people, devices, seed, scale, recordsPerCase });
    if (benchmark || caseWise) {
      const questions = addBenchmarkScenarios(evidence, devices, [...people.values()], caseNumber, seed, theme);
      if (caseWise) enrichCaseEvidence(evidence, devices, people, questions, seed);
      data.evaluation.push(...questions);
    }
    const latest = evidence.reduce((max, row) => row.timestamp > max ? row.timestamp : max, caseRow.updated);
    const ingestionDate = new Date(Date.parse(latest) + 60_000).toISOString();
    const lastAuditDate = new Date(Date.parse(ingestionDate) + 10 * 60_000).toISOString();
    caseRow.updated = lastAuditDate.slice(0, 10);
    data.cases.push(caseRow);
    data.participants.push(...[...people.values()].map(person => ({ ...person, caseId })));
    data.devices.push(...devices);
    data.evidence.push(...evidence);

    const sourceCounts = new Map();
    for (const row of evidence) sourceCounts.set(row.sourceFile, (sourceCounts.get(row.sourceFile) ?? 0) + 1);
    for (const [i, [name, count]] of [...sourceCounts].entries()) {
      data.uploads.push({
        id: `IMP-${index}-${i + 1}`, caseId, name, count, type: 'JSON',
        size: 524288 + index * 10240 + (i + 1) * 4096, hash: '', status: 'Processed', date: ingestionDate,
      });
    }

    const templateFindings = fixtures.findings.filter(row => row.caseId === template.id);
    const templateAudits = fixtures.audits.filter(row => row.caseId === template.id);
    templateFindings.forEach((finding, i) => {
      const row = evidence[i];
      data.findings.push({
        ...structuredClone(finding), id: 'F-' + row.id, caseId, evidenceIds: [row.id],
        description: row.content, created: ingestionDate,
      });
    });
    templateAudits.forEach((audit, i) => {
      const row = evidence[i];
      const time = new Date(Date.parse(ingestionDate) + (i + 1) * 60_000).toISOString();
      data.audits.push({ ...audit, id: 'AUD-' + row.id, caseId, resource: row.id, time });
    });

    const expectedAnswer = [
      'AC-' + (100 + caseNumber), 'The sample email and its demo sign-in link.',
      'Stop sending messages to this account.', 'The shared folder.', 'The library books.',
    ][templateIndex];
    if (!benchmark && !caseWise) data.evaluation.push(
      { id: `Q-${caseNumber}-1`, caseId, question: evaluationPrompts[templateIndex],
        answerable: true, expectedAnswer, supportingEvidenceIds: [evidence[0].id] },
      { id: `Q-${caseNumber}-2`, caseId, question: 'What is the serial number of the missing sculpture?',
        answerable: false, expectedAnswer: null, supportingEvidenceIds: [] },
    );
  }
  data.users = fixtures.users.map(user => ({ ...user, cases: data.cases.map(row => row.id) }));
  return data;
}
