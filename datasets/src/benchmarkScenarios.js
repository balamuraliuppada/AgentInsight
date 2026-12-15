const DAY = 86_400_000;
const MINUTE = 60_000;
const episodeNames = ['archive inventory', 'equipment collection', 'document handover'];
const places = ['Juniper Reading Room', 'Cedar Workshop', 'Orchid Records Desk'];

function timestamp(row, milliseconds) {
  row.timestamp = new Date(milliseconds).toISOString();
  row.originalTimestamp = new Date(milliseconds + 330 * MINUTE).toISOString().replace('Z', '+05:30');
}

function describe(row, content, fields = {}) {
  row.content = content;
  Object.assign(row.metadata, fields);
  return row;
}

export function addBenchmarkScenarios(evidence, devices, people, caseNumber, seed, theme) {
  const byType = new Map();
  for (const row of evidence) {
    if (!byType.has(row.type)) byType.set(row.type, []);
    byType.get(row.type).push(row);
  }
  const [first, second, third, fourth] = [...people].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const locationTemplates = byType.get('Location Records');
  const coordinates = new Map(places.map((place, index) => {
    const { latitude, longitude } = locationTemplates[index].metadata;
    return [place, { latitude, longitude, locationPrecision: 'approximate' }];
  }));
  devices.forEach((device, index) => { device.ownerId = [first.id, second.id][index]; });
  const owners = new Map(devices.map((device, index) => [device.id, [first, second][index]]));
  const peopleById = new Map(people.map(person => [person.id, person]));
  const email = person => `${person.id.toLowerCase()}@example.org`;
  function connect(row, other) {
    const owner = owners.get(row.deviceId);
    row.participantIds = other ? [owner.id, other.id] : [owner.id];
    row.participants = other ? [owner.name, other.name] : [owner.name];
    if (row.metadata.phoneEntries) {
      row.metadata.phoneEntries = (row.type === 'Contacts' ? [other] : [owner, other]).filter(Boolean)
        .map(person => ({ name: person.name, number: person.phone }));
    }
    if (row.type === 'Contacts') row.content = `${other.name} · ${other.phone}`;
    if (row.type === 'Emails') {
      row.metadata.sender = email(owner);
      row.metadata.recipients = [email(other)];
    }
  }
  for (const row of evidence) {
    const owner = owners.get(row.deviceId);
    const personal = ['Device Information', 'Location Records', 'Browser History', 'Application Records', 'Media Metadata'].includes(row.type);
    const other = row.participantIds.map(id => peopleById.get(id)).find(person => person.id !== owner.id) ?? third;
    connect(row, personal ? null : other);
    const ordinal = Number(row.id.split('-').at(-1));
    if (row.type === 'Chat Messages' || row.type === 'SMS') {
      row.metadata.conversationId = `${row.application}-${[owner.id, other.id].sort().join('-')}`;
    }
    if (row.type === 'Call Logs') {
      const durationSeconds = 12 + ((ordinal * 19 + caseNumber + (seed % 185)) % 185);
      row.metadata.durationSeconds = durationSeconds;
      row.content = `${row.metadata.direction} call · ${durationSeconds} seconds`;
    }
  }

  return (theme?.topics ?? episodeNames).flatMap((name, episode) => {
    const reportRef = `JOB-${caseNumber}-${episode + 1}`;
    const confirmation = `CONF-${caseNumber}-${episode + 1}`;
    const otherConfirmation = `CONF-${caseNumber}-D${episode + 1}`;
    const place = places[(caseNumber + episode) % places.length];
    const alternate = places[(caseNumber + episode + 1) % places.length];
    const peer = (caseNumber + episode) % 2 ? third : fourth;
    const other = peer === third ? fourth : third;
    const start = Date.UTC(2025, 6, 3, 9) + episode * DAY + ((seed + caseNumber) % 8) * MINUTE;
    const tz = value => new Date(value).toISOString();
    const pair = (type, offset) => byType.get(type)[episode * 2 + offset];
    function put(type, offset, minutes, content, fields, contact) {
      const row = pair(type, offset);
      connect(row, contact);
      timestamp(row, start + minutes * MINUTE);
      return describe(row, content, fields);
    }

    const chatText = theme ? `Hi ${peer.name.split(' ')[0]}, can we go over the ${name} this morning? I sent the booking details under ${reportRef}.`
      : `Please check the email for ${name} reference ${reportRef}.`;
    const chat = put('Chat Messages', 0, 0, chatText,
      { conversationId: `CHAT-${first.id}-${peer.id}`, reference: reportRef }, peer);
    if (theme) {
      const reply = byType.get('Chat Messages')[6 + episode * 2];
      connect(reply, peer);
      timestamp(reply, start + 2 * MINUTE);
      describe(reply, theme.replies[episode], {
        conversationId: chat.metadata.conversationId, relatedReference: reportRef, senderId: peer.id,
      });
    }
    const ambiguous = put('Chat Messages', 1, 1, `The ${name} was confirmed. Meet at the usual place.`,
      { conversationId: `CHAT-${second.id}-${other.id}` }, other);
    const mailDelay = 3 + ((caseNumber + episode + (seed % 5)) % 5);
    const mailText = theme ? `Hi ${peer.name.split(' ')[0]}, the booking for the ${name} is confirmed. Use ${confirmation} to open the booking page for reference ${reportRef}. I'll call before I head over. Thanks, ${first.name.split(' ')[0]}`
      : `Subject: ${name}. Reference ${reportRef}. Confirmation ${confirmation}.`;
    const mail = put('Emails', 0, mailDelay, mailText,
      { reference: reportRef, confirmation }, peer);
    if (theme) mail.metadata.subject = `Booking confirmation for ${name}`;
    const decoyMail = put('Emails', 1, 6, `Subject: ${name}. Confirmation ${otherConfirmation}.`,
      { confirmation: otherConfirmation }, other);
    const visit = put('Browser History', 0, 10, `https://example.org/appointments/${confirmation}`,
      { confirmation, place }, null);
    const decoyVisit = put('Browser History', 1, 10, `https://example.org/appointments/${otherConfirmation}`,
      { confirmation: otherConfirmation, place: alternate }, null);
    const duration = 30 + ((caseNumber + episode + (seed % 61)) % 61);
    const call = put('Call Logs', 0, 15, `Outgoing call · ${duration} seconds`,
      { durationSeconds: duration, direction: 'Outgoing' }, peer);
    const decoyCall = put('Call Logs', 1, 15, 'Outgoing call · 60 seconds',
      { durationSeconds: 60, direction: 'Outgoing' }, peer);
    const location = put('Location Records', 0, 20, place, { place, ...coordinates.get(place) }, null);
    const decoyLocation = put('Location Records', 1, 20, alternate, { place: alternate, ...coordinates.get(alternate) }, null);
    const calls = [call];
    let totalSeconds = duration;
    if ((caseNumber + episode + seed) % 3 === 0) {
      const followUp = byType.get('Call Logs')[6 + episode * 2];
      const followUpDuration = 15 + episode * 10;
      connect(followUp, peer);
      timestamp(followUp, start + 18 * MINUTE);
      describe(followUp, `Incoming call · ${followUpDuration} seconds`, {
        durationSeconds: followUpDuration, direction: 'Incoming',
      });
      calls.push(followUp);
      totalSeconds += followUpDuration;
    }

    const id = `B-${caseNumber}-${episode + 1}`;
    const context = { reference: reportRef, from: tz(start), to: tz(start + 25 * MINUTE) };
    const negatives = [
      { evidenceId: ambiguous.id, label: 'ambiguous' },
      { evidenceId: decoyMail.id, label: 'distractor' },
      ...[decoyVisit, decoyCall, decoyLocation].map(row => ({ evidenceId: row.id, label: 'misleading-correlation' })),
    ];
    const question = (number, category, operation, prompt, answer, refs) => ({
      id: `${id}-${number}`, caseId: chat.caseId, category,
      question: `For ${name} ${reportRef} (${context.from} to ${context.to} UTC), ${prompt}`,
      query: { ...context, operation },
      answerable: refs.length > 0, expectedAnswer: answer, supportingEvidenceIds: refs.map(row => row.id), negatives,
    });
    const matchingPlace = question(9, 'multi-hop', 'matchingPlace',
      'which recorded place matches the booking page reached via the chat and email?', place, [chat, mail, visit, location]);
    matchingPlace.question = `In ${chat.caseId}, start with ${first.name}'s ${name} chat at ${context.from}. Which recorded place matches the booking page reached via the follow-up email in the next 25 minutes?`;
    matchingPlace.query = { from: context.from, to: context.to, topic: name, operation: 'matchingPlace' };
    return [
      question(1, 'factual', 'confirmation', 'what confirmation code is in the corresponding email?', confirmation, [mail]),
      question(2, 'factual', 'mailDevice', 'which device contains the email?', mail.deviceId, [mail]),
      question(3, 'temporal', 'chatToMail', 'how many minutes elapsed between the chat message and the email?', mailDelay, [chat, mail]),
      question(4, 'temporal', 'eventOrder', 'in what order were the email, browser visit, and matching device location recorded?', ['Emails', 'Browser History', 'Location Records'], [mail, visit, location]),
      question(5, 'aggregation', 'callCount', 'how many calls did the email sender record on that same device with the email recipient in the window?', calls.length, [mail, ...calls]),
      question(6, 'aggregation', 'callSeconds', 'what was the total duration in seconds of calls on the email device with its recipient in the window?', totalSeconds, [mail, ...calls]),
      question(7, 'relationship', 'recipient', 'who received the email and also appears in the call records on that device?', peer.name, [mail, ...calls]),
      question(8, 'multi-hop', 'visitedUrl', 'which URL was opened on the email device using the confirmation code?', visit.content, [mail, visit]),
      matchingPlace,
      question(10, 'unanswerable', 'attendance', 'what check-in record proves the email recipient attended?', null, []),
    ];
  });
}
