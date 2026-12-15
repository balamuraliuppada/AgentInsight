export function simulateImport(upload) {
  const { id, caseId, date, name, device } = upload;
  const deviceId = 'DEV-' + id;
  const people = ['Demo owner ' + id.slice(-6), 'Demo contact ' + id.slice(-6)];
  const samples = [
    ['Device Information', 'System', 'Registered simulation device'],
    ['Chat Messages', 'Signal', 'Can we meet at the library?'],
    ['SMS', 'Messages', 'The library opens at ten.'],
  ];
  return {
    device: { id: deviceId, caseId, name: device || 'Simulation device' },
    records: samples.map(([type, application, text], index) => {
      const timestamp = new Date(
        Date.parse(date) - (samples.length - index - 1) * 60000,
      ).toISOString();
      return {
        id: 'EV-' + id + '-' + index,
        caseId,
        deviceId,
        type,
        application,
        participants: people,
        participantIds: people.map((_, i) => 'PER-' + id + '-' + i),
        timestamp,
        originalTimestamp: timestamp,
        originalRecordId: 'SIM-' + id + '-' + index,
        sourceFile: name,
        content: '[Simulated] ' + text,
        metadata: {
          origin: 'Synthetic upload example. File contents were not parsed.',
          uploadId: id,
        },
      };
    }),
  };
}
