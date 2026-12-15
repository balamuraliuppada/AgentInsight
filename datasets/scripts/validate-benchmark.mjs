import assert from 'node:assert/strict';

function one(rows, label) {
  assert.equal(rows.length, 1, `Expected one ${label}, found ${rows.length}`);
  return rows[0];
}

// Resolve the structured question from the corpus alone, without using the
// author's expected answer, references, or relevance labels.
export function resolveQuestion(rows, query) {
  const { from, to, reference, operation } = query;
  const window = rows.filter(row => row.timestamp >= from && row.timestamp <= to);
  const pick = (type, matches) => window.filter(row => row.type === type && matches(row));
  const anchor = operation === 'matchingPlace'
    ? one(pick('Chat Messages', row => row.timestamp === from && row.content.includes(query.topic)), 'starting chat')
    : null;
  const mail = one(pick('Emails', row => row.metadata.reference === (anchor?.metadata.reference ?? reference)), 'reference email');
  if (operation === 'confirmation') return [mail.metadata.confirmation, [mail]];
  if (operation === 'mailDevice') return [mail.deviceId, [mail]];
  if (operation === 'attendance') {
    assert.ok(!window.some(row => row.metadata.checkInReference === reference), 'Unexpected evidence of check-in');
    return [null, []];
  }
  const sameDevice = row => row.deviceId === mail.deviceId;
  if (operation === 'chatToMail') {
    const chat = one(pick('Chat Messages', row => sameDevice(row) && row.metadata.reference === reference), 'reference chat');
    return [(Date.parse(mail.timestamp) - Date.parse(chat.timestamp)) / 60_000, [chat, mail]];
  }
  if (['callCount', 'callSeconds', 'recipient'].includes(operation)) {
    const recipientId = mail.participantIds[1];
    const calls = pick('Call Logs', row => sameDevice(row) && row.participantIds.includes(recipientId));
    if (operation === 'callCount') return [calls.length, [mail, ...calls]];
    if (operation === 'callSeconds') return [calls.reduce((sum, row) => sum + row.metadata.durationSeconds, 0), [mail, ...calls]];
    assert.ok(calls.length && recipientId, 'Email recipient must appear in matching calls');
    return [mail.participants[1], [mail, ...calls]];
  }
  const browser = one(pick('Browser History', row => sameDevice(row) && row.metadata.confirmation === mail.metadata.confirmation), 'confirmation URL');
  if (operation === 'visitedUrl') return [browser.content, [mail, browser]];
  const point = one(pick('Location Records', row => sameDevice(row) && row.metadata.place === browser.metadata.place), 'matching location');
  if (operation === 'eventOrder') {
    return [[mail, browser, point].sort((a, b) => a.timestamp.localeCompare(b.timestamp)).map(row => row.type), [mail, browser, point]];
  }
  if (operation === 'matchingPlace') {
    assert.ok(sameDevice(anchor), 'Starting chat and email must share a device');
    return [point.metadata.place, [anchor, mail, browser, point]];
  }
  throw new Error(`Unknown question operation: ${operation}`);
}

export function validateBenchmark(data, evidence, participants) {
  if (data.config.size !== undefined) {
    assert.equal(evidence.size, data.config.size, 'Incorrect benchmark size');
    assert.ok(data.evaluation.length >= 300, 'At least 300 evaluation questions required');
  }
  assert.equal(data.evaluation.length, data.cases.length * 30, 'Incorrect question count');
  assert.equal(new Set(data.evaluation.map(row => row.question)).size, data.evaluation.length, 'Duplicate question text');
  const rowsByCase = new Map(data.cases.map(row => [row.id, []]));
  const owners = new Map(data.devices.map(device => {
    assert.equal(participants.get(device.ownerId)?.caseId, device.caseId, `Invalid owner for ${device.id}`);
    return [device.id, device.ownerId];
  }));
  for (const row of evidence.values()) {
    assert.equal(row.participantIds[0], owners.get(row.deviceId), `Incorrect device owner for ${row.id}`);
    assert.equal(new Date(row.timestamp).toISOString(), row.timestamp, `Expected canonical UTC timestamp for ${row.id}`);
    assert.match(row.originalTimestamp, /\+05:30$/, `Unexpected capture offset for ${row.id}`);
    rowsByCase.get(row.caseId).push(row);
  }
  for (const question of data.evaluation) {
    const [answer, refs] = resolveQuestion(rowsByCase.get(question.caseId), question.query);
    assert.deepEqual(question.expectedAnswer, answer, `Wrong answer for ${question.id}`);
    assert.deepEqual([...question.supportingEvidenceIds].sort(), refs.map(row => row.id).sort(), `Wrong citations for ${question.id}`);
    const labelled = new Set(question.supportingEvidenceIds);
    for (const { evidenceId, label } of question.negatives) {
      assert.ok(['ambiguous', 'distractor', 'misleading-correlation'].includes(label), `Unknown relevance label for ${question.id}`);
      assert.equal(evidence.get(evidenceId)?.caseId, question.caseId, `Negative evidence case mismatch for ${question.id}`);
      assert.ok(!labelled.has(evidenceId), `Duplicate or conflicting relevance label for ${question.id}`);
      labelled.add(evidenceId);
    }
  }
}
