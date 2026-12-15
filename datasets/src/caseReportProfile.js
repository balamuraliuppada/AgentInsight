export const caseThemes = [
  { slug: 'Financial-Fraud', description: 'Review of a disputed supplier payment and invoice reconciliation.',
    topics: ['supplier invoice review', 'payment reconciliation', 'receipt handover'],
    replies: ['The account suffix differs from the last invoice. Hold the payment while I check the earlier copy.',
      'The ledger shows two transfers on the same morning. Can we check both receipts?',
      'I have the receipt and the original invoice. I will bring both to the meeting.'] },
  { slug: 'Phishing', description: 'Review of an unexpected account notice and its subsequent documentation.',
    topics: ['account notice review', 'mailbox review', 'incident notes handover'],
    replies: ['The notice arrived just after lunch. I reported it without opening the link.',
      'Please keep the original email so we can compare the sender with the earlier notice.',
      'I have the mailbox timestamps and the help desk reference for the handover.'] },
  { slug: 'Harassment', description: 'Review of repeated unwanted contact and the timing of related messages.',
    topics: ['message history review', 'contact boundary discussion', 'conversation export handover'],
    replies: ['The calls started again on Tuesday. I have kept the message history.',
      'I asked them to stop contacting me last week. I can show you the conversation.',
      'I saved the message history with the original dates and the masked number.'] },
  { slug: 'Data-Leakage', description: 'Review of access to a shared project folder and the transfer of documents.',
    topics: ['shared folder review', 'document access review', 'file inventory handover'],
    replies: ['I noticed a copy in the shared folder after the meeting. Can we check who had access?',
      'The version in the folder differs from the one I sent. I will bring the revision history.',
      'The inventory lists two copies with the same name. I have kept their timestamps separate.'] },
  { slug: 'Normal-Activity', description: 'Routine review of personal communications and ordinary device activity.',
    topics: ['library renewal', 'equipment collection', 'community room booking'],
    replies: ['Thanks. I will bring the overdue books so we can renew them together.',
      'The bag is ready at reception. I will bring my collection number.',
      'That works for me. I will bring the spare chairs and open the room before lunch.'] },
];

const givenNames = ['Aarav', 'Aditi', 'Amrita', 'Ananya', 'Arjun', 'Dev', 'Diya', 'Farah', 'Ishita', 'Kabir',
  'Kavya', 'Meera', 'Neel', 'Nisha', 'Priya', 'Rohan', 'Riya', 'Sneha', 'Tanvi', 'Vikram'];
const familyNames = ['Agarwal', 'Banerjee', 'Bose', 'Deshmukh', 'Gokhale', 'Iyer', 'Jadhav', 'Joshi', 'Khan', 'Kulkarni',
  'Mehta', 'Menon', 'Mukherjee', 'Nair', 'Patil', 'Rao', 'Reddy', 'Sen', 'Shah', 'Thomas'];

const handsets = [
  { manufacturer: 'Samsung', model: 'Galaxy A54 5G', operatingSystem: 'Android', osVersion: '14' },
  { manufacturer: 'Apple', model: 'iPhone 13', operatingSystem: 'iOS', osVersion: '18.5' },
  { manufacturer: 'Google', model: 'Pixel 7a', operatingSystem: 'Android', osVersion: '15' },
  { manufacturer: 'Apple', model: 'iPhone 14', operatingSystem: 'iOS', osVersion: '18.4.1' },
  { manufacturer: 'Motorola', model: 'Moto G84 5G', operatingSystem: 'Android', osVersion: '14' },
  { manufacturer: 'Apple', model: 'iPhone 15', operatingSystem: 'iOS', osVersion: '18.5' },
];

export function prepareCaseReport(caseRow, people, devices, caseNumber, seed) {
  const theme = caseThemes[(caseNumber - 1) % caseThemes.length];
  caseRow.title = caseRow.title.replace(/ \(demo \d+\)$/, ` (${String(caseNumber).padStart(3, '0')})`);
  caseRow.description = theme.description;
  for (const person of people.values()) {
    const index = ((Number(person.id.slice(4)) - 1) * 137 + seed) % 400;
    person.name = `${givenNames[index % 20]} ${familyNames[Math.floor(index / 20)]}`;
    person.email = `${person.name.toLowerCase().replace(' ', '.')}@example.org`;
  }
  devices.forEach((device, index) => {
    const handset = handsets[((caseNumber - 1 + seed % 3) % 3) * 2 + index];
    Object.assign(device, handset, { name: `${handset.manufacturer} ${handset.model}` });
  });
  return theme;
}

const visits = [
  ['community.example.org', '/events/saturday-market', 'Saturday market schedule'],
  ['library.example.org', '/catalogue/reservations', 'Library reservations'],
  ['transit.example.org', '/routes/weekend', 'Weekend bus routes'],
  ['weather.example.org', '/forecast/weekly', 'Local weather forecast'],
  ['workspace.example.org', '/calendar/room-bookings', 'Meeting room bookings'],
];
const threads = [
  { activity: 'pick up the library books', place: 'the library entrance', item: 'the library cards' },
  { activity: 'go over the meeting agenda', place: 'the small meeting room', item: 'the agenda printouts' },
  { activity: 'collect the groceries', place: 'the market entrance', item: 'the shopping list' },
  { activity: 'check the equipment inventory', place: 'the reception desk', item: 'the inventory sheet' },
  { activity: 'sort out the weekend travel plans', place: 'the bus station', item: 'the route map' },
  { activity: 'review the project handover', place: 'the upstairs meeting room', item: 'the handover notes' },
  { activity: 'drop off the parcel', place: 'the parcel counter', item: 'the delivery receipt' },
];
const actionFiles = ['weekly-agenda.pdf', 'library-booking.pdf', 'workspace-inventory.xlsx', 'travel-itinerary.pdf',
  'handover-notes.docx', 'room-reservation.ics', 'shopping-list.txt'];

function setTime(row, time) {
  row.timestamp = new Date(time).toISOString();
  row.originalTimestamp = new Date(time + 330 * 60_000).toISOString().replace('Z', '+05:30');
}

function writeThreads(rows, people, seed) {
  const groups = new Map();
  for (const row of rows) {
    const key = [row.application, row.deviceId, ...row.participantIds].join(':');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  let index = 0;
  for (const messages of groups.values()) {
    messages.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
    for (let offset = 0; offset < messages.length; offset += 4, index++) {
      const { activity, place, item } = threads[(seed + index) % threads.length];
      const [owner, peer] = messages[offset].participantIds.map(id => people.get(id));
      const time = Date.parse(messages[offset].timestamp);
      const day = new Date(time + 330 * 60_000).toISOString().slice(0, 10);
      const date = `${Number(day.slice(8))} June`;
      const hour = 9 + (index % 8);
      const minute = ['00', '15', '30', '45'][Math.floor(index / 8) % 4];
      const copy = [
        `Hi ${peer.name.split(' ')[0]}, are you free on ${date} at ${hour}:${minute} to ${activity}?`,
        `I can make ${hour}:${minute}. Let's meet at ${place}. Could you bring ${item}?`,
        `Yes, I have ${item} ready for ${date}. I'll message you when I'm on my way.`,
        `Thanks, ${owner.name.split(' ')[0]}. I'll wait at ${place} until ${hour}:${minute} if you're delayed.`,
      ];
      messages.slice(offset, offset + 4).forEach((row, step) => {
        setTime(row, time + step * 60_000);
        row.content = copy[step];
        row.metadata.conversationId = `${row.application}-${row.id.split('-').slice(0, 2).join('-')}-${index + 1}`;
        row.metadata.senderId = step % 2 === 0 ? owner.id : peer.id;
      });
    }
  }
}

export function enrichCaseEvidence(evidence, devices, people, questions, seed) {
  const deviceById = new Map(devices.map(device => [device.id, device]));
  const byPerson = new Map([...people.values()].map(person => [person.id, person]));
  const scenarioIds = new Set(questions.flatMap(question =>
    [...question.supportingEvidenceIds, ...question.negatives.map(row => row.evidenceId)]));
  const messages = [];
  for (const row of evidence) {
    const { type, metadata } = row;
    const device = deviceById.get(row.deviceId);
    const [owner, peer] = row.participantIds.map(id => byPerson.get(id));
    const ordinal = Number(row.id.split('-').at(-1));
    const variant = ordinal + (seed % 1009);
    const scenario = scenarioIds.has(row.id) || Boolean(metadata.relatedReference);
    metadata.origin = 'Handset acquisition';
    if (type === 'Chat Messages' || type === 'SMS') {
      row.application = type === 'Chat Messages' ? 'Signal' : device.operatingSystem === 'iOS' ? 'Messages' : 'Google Messages';
      if (!scenario) messages.push(row);
      else metadata.senderId ??= owner.id;
    } else if (type === 'Emails') {
      row.application = device.operatingSystem === 'iOS' ? 'Apple Mail' : 'Gmail';
      metadata.sender = owner.email;
      metadata.recipients = [peer.email];
      metadata.senderId = owner.id;
      if (!scenario) {
        const action = actionFiles[variant % actionFiles.length];
        metadata.subject = `Updated ${action.split('.')[0].replaceAll('-', ' ')}`;
        row.content = `Hi ${peer.name.split(' ')[0]}, I updated ${action}. Please read the revised version before we meet. Thanks, ${owner.name.split(' ')[0]}`;
      }
    } else if (type === 'Browser History') {
      row.application = device.operatingSystem === 'iOS' ? 'Safari' : 'Chrome';
      if (!scenario) {
        const [host, path, title] = visits[variant % visits.length];
        row.content = `https://${host}${path}`;
        metadata.pageTitle = title;
      }
      metadata.url = row.content;
    } else if (type === 'Location Records') {
      row.application = device.operatingSystem === 'iOS' ? 'Apple Maps' : 'Google Maps';
      metadata.accuracyMetres = 12 + variant % 65;
    } else if (type === 'Application Records') {
      row.application = ['Files', 'Calendar', 'Notes'][variant % 3];
      metadata.action = row.application === 'Calendar' ? 'View reminder' : 'Open document';
      metadata.filename = actionFiles[variant % actionFiles.length];
      row.content = `${metadata.action}: ${metadata.filename}`;
    } else if (type === 'Media Metadata') {
      row.application = 'Camera';
      metadata.filename = `IMG_${String(1000 + ordinal).padStart(4, '0')}.jpg`;
      metadata.mimeType = 'image/jpeg';
      metadata.capturedAt = row.timestamp;
      metadata.width = 4032;
      metadata.height = 3024;
      metadata.bytes = 820_000 + variant * 79_019 % 2_200_000;
      metadata.cameraModel = device.model;
      row.content = `Photo metadata for ${metadata.filename}`;
    } else if (type === 'Device Information') {
      row.application = 'System';
      row.content = `${device.name} · ${device.operatingSystem} ${device.osVersion}`;
    }
  }
  writeThreads(messages, byPerson, seed);
}
