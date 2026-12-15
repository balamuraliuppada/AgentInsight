import assert from 'node:assert/strict';
import test from 'node:test';
import { AxiosError } from 'axios';
import { createDataSource, initialMode, MODE_KEY } from '../src/services/client.js';
import { login } from '../src/services/authService.js';
import { search } from '../src/services/searchService.js';

test('saved mode takes priority over the deployment default and invalid values fall back', () => {
  const storage = new Map();
  const read = { getItem: key => storage.get(key) };
  assert.equal(initialMode(read, undefined), 'demo');
  assert.equal(initialMode(read, 'live'), 'live');
  storage.set(MODE_KEY, 'demo');
  assert.equal(initialMode(read, 'live'), 'demo');
  storage.set(MODE_KEY, 'unknown');
  assert.equal(initialMode(read, 'unknown'), 'demo');
});

test('demo sign-in and reads work with an unavailable transport and never call it', async () => {
  const source = createDataSource('demo', { transport: { request: () => assert.fail('Demo contacted live API') } });
  const account = await login('admin@agentinsight.demo', 'Demo2025!', source);
  assert.equal(account.role, 'Administrator');
  assert.equal((await source.list('cases')).length, 5);
  await assert.rejects(source.request('GET', '/cases'), /require Live Mode/);
});

test('live health failure and retry never fall back to demo, or send credentials to health', async () => {
  const traffic = [];
  let available = false;
  const source = createDataSource('live', {
    healthEndpoint: '/ready',
    transport: { request(request) {
      traffic.push(request);
      if (!available) return Promise.reject(new AxiosError('offline', 'ERR_NETWORK'));
      if (request.url === '/ready') return { data: { status: 'ok' } };
      return Promise.reject({ response: { status: 501 } });
    } },
  });
  assert.equal(source.connection(), 'Connecting');
  await source.probe();
  assert.equal(source.connection(), 'Unavailable');
  await assert.rejects(source.list('cases'), /Unable to connect/);
  available = true;
  await source.probe();
  assert.equal(source.connection(), 'Connected');
  await assert.rejects(source.list('cases'), /unavailable on the live backend/);
  assert(traffic.filter(request => request.url === '/ready').every(request => !request.headers.Authorization));
});

test('live credentials and writes are isolated from demo sessions and records', async () => {
  const traffic = [];
  const source = createDataSource('live', { transport: { request(request) {
    traffic.push(request);
    if (request.url === '/auth/login') return { data: {
      user: { id: 'live-user', name: 'Live Operator', role: 'Investigator' },
      access_token: 'live-session-token',
    } };
    if (request.method === 'POST') return { data: request.data };
    return { data: [{ id: 'case-shared-id', content: 'Live source record' }] };
  } } });
  await assert.rejects(login('admin@agentinsight.demo', 'Demo2025!', source), /Demo accounts/);
  assert.equal(traffic.length, 0);
  const account = await login('live@example.org', 'live-password', source);
  assert.equal(account.id, 'live-user');
  assert.equal(traffic[0].headers.Authorization, undefined);
  assert.equal((await search('case-shared-id', {}, source))[0].content, 'Live source record');
  await source.save('findings', { id: 'F-new', caseId: 'case-shared-id', title: 'Live finding' });
  assert(traffic.slice(1).every(request => request.headers.Authorization === 'Bearer live-session-token'));
  const demo = createDataSource('demo');
  assert(!(await demo.list('findings')).some(row => row.id === 'case-shared-id'));
});

test('closing a source cancels pending reads and delayed demo writes', async () => {
  let resolve;
  let signal;
  const live = createDataSource('live', { transport: { request(config) {
    signal = config.signal;
    return new Promise(done => { resolve = done; });
  } } });
  const request = live.list('cases');
  const cancelledRead = assert.rejects(request, { name: 'AbortError' });
  live.close();
  assert.equal(signal.aborted, true);
  resolve({ data: [{ id: 'late-live-record' }] });
  await cancelledRead;
  await assert.rejects(live.save('reports', { id: 'obsolete' }), { name: 'AbortError' });

  const demo = createDataSource('demo');
  const write = demo.save('reports', { id: 'discarded-report' });
  demo.close();
  await assert.rejects(write, { name: 'AbortError' });
  assert(!(await createDataSource('demo').list('reports')).some(row => row.id === 'discarded-report'));
});
