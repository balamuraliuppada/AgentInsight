import axios from 'axios';
import { simulateImport } from '../mocks/importRecords.js';
import * as seed from '../mocks/dataset.js';
import {liveList, casePath, record} from './live.js';

const env = import.meta.env ?? {};
export const MODE_KEY = 'ai-data-mode';
export const apiBaseUrl = env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1';
const api = axios.create({ baseURL: apiBaseUrl, timeout: 12000 });
const healthPath = env.VITE_API_HEALTH_PATH || '/health';
const tables = ['cases', 'users', 'devices', 'evidence', 'findings', 'uploads', 'audits', 'reports',
  'queries', 'bookmarks'];
const demoRecords = Object.fromEntries(tables.map(key => [key, structuredClone(seed[key] ?? [])]));

export function initialMode(storage, defaultMode = env.VITE_DATA_MODE) {
  const saved = storage?.getItem(MODE_KEY);
  if (saved === 'demo' || saved === 'live') return saved;
  return defaultMode === 'live' ? 'live' : 'demo';
}

export const delay = (ms = 160) => new Promise(resolve => setTimeout(resolve, ms));
export const isAborted = error => error?.name === 'AbortError';
function cancelled() { return new DOMException('Request cancelled.', 'AbortError'); }

export function createDataSource(mode, { transport = api, healthEndpoint = healthPath } = {}) {
  const lifetime = new AbortController();
  const listeners = new Set();
  let status = mode === 'live' ? 'Connecting' : null;
  let probeController;
  let liveToken;
  let refreshToken = mode === 'live' ? globalThis.sessionStorage?.getItem('ai-live-refresh') : null;
  let refreshing;
  function setStatus(value) {
    if (lifetime.signal.aborted || value === status) return;
    status = value;
    listeners.forEach(notify => notify());
  }
  function ensureActive() {
    if (lifetime.signal.aborted) throw cancelled();
  }
  async function request(method, path, { params, data, publicRequest = false, signal, retried = false, headers = {}, onUploadProgress, timeout } = {}) {
    ensureActive();
    if (mode !== 'live') throw new Error('Live requests require Live Mode.');
    if (!/^\/(?![\/\\])/.test(path) || path.includes('\\')) throw new Error('Invalid API endpoint.');
    const requestSignal = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
    const sentToken = liveToken;
    try {
      const response = await transport.request({
        method, url: path, params, data, signal: requestSignal,
        headers: {...headers, ...(!publicRequest && liveToken ? { Authorization: 'Bearer ' + liveToken } : {})},
        onUploadProgress, ...(timeout ? {timeout} : {}),
        withCredentials: false,
      });
      if (requestSignal.aborted) throw cancelled();
      if (response.status === 204) return null;
      if (response.data === undefined || typeof response.data === 'string') {
        throw new Error('The live API returned an unexpected response.');
      }
      return response.data;
    } catch (error) {
      if (requestSignal.aborted || axios.isCancel(error)) throw cancelled();
      const code = error.response?.status;
      if ((axios.isAxiosError(error) && !code) || [502, 503, 504].includes(code)) {
        setStatus('Unavailable');
        throw new Error('Unable to connect to the live backend.');
      }
      if (code === 404 || code === 405 || code === 501) {
        throw new Error('This action is unavailable on the live backend.');
      }
      if (code === 401) {
        if (!publicRequest && !retried && liveToken && liveToken !== sentToken) {
          return request(method, path, {params, data, signal, retried: true, headers, onUploadProgress, timeout});
        }
        if (!publicRequest && !retried && refreshToken) {
          try {
            refreshing ??= request('POST', '/auth/refresh', {
              data: { refresh_token: refreshToken }, publicRequest: true,
            }).then(session => {
              if (!session.access_token || !session.refresh_token) throw new Error('Invalid session response.');
              liveToken = session.access_token;
              refreshToken = session.refresh_token;
              globalThis.sessionStorage?.setItem('ai-live-refresh', refreshToken);
            }).finally(() => { refreshing = undefined; });
            await refreshing;
            return request(method, path, { params, data, signal, retried: true, headers, onUploadProgress, timeout });
          } catch (refreshError) {
            if (isAborted(refreshError)) throw refreshError;
            liveToken = undefined;
            refreshToken = null;
            globalThis.sessionStorage?.removeItem('ai-live-refresh');
          }
        }
        throw Object.assign(new Error('Live sign-in failed or your session expired.'), { status: 401 });
      }
      if (code === 403) throw new Error('Your live account does not have access.');
      const detail = error.response?.data?.detail;
      if (typeof detail === 'string' || typeof detail?.error === 'string') {
        throw new Error(typeof detail === 'string' ? detail : detail.error);
      }
      if (code) throw new Error('The live backend could not complete this request.');
      throw error;
    }
  }
  async function probe() {
    if (mode !== 'live' || lifetime.signal.aborted) return;
    probeController?.abort();
    const attempt = new AbortController();
    probeController = attempt;
    setStatus('Connecting');
    try {
      const health = await request('GET', healthEndpoint, { publicRequest: true, signal: attempt.signal });
      if (!health || (health.ok !== true && !['ok', 'healthy', 'ready', 'up'].includes(health.status))) {
        throw new Error('Unexpected health response.');
      }
      if (!attempt.signal.aborted) setStatus('Connected');
    } catch {
      if (!attempt.signal.aborted) setStatus('Unavailable');
    }
  }
  async function rows(path, params) {
    const result = await request('GET', path, { params });
    if (!Array.isArray(result)) throw new Error('The live backend returned an invalid list.');
    return result;
  }
  return {
    mode,
    signal: lifetime.signal,
    ensureActive,
    request,
    rows,
    probe,
    connection: () => status,
    subscribe(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    close() { liveToken = undefined; refreshToken = null; globalThis.sessionStorage?.removeItem('ai-live-refresh'); lifetime.abort(); },
    setLiveToken(token) {
      ensureActive();
      if (mode !== 'live') throw new Error('Live sessions require Live Mode.');
      liveToken = token;
    },
    setLiveSession(session) {
      ensureActive();
      liveToken = session.access_token;
      refreshToken = session.refresh_token;
      if (refreshToken) globalThis.sessionStorage?.setItem('ai-live-refresh', refreshToken);
    },
    hasSession: () => Boolean(refreshToken),
    async logout() {
      try { await request('POST', '/auth/logout'); }
      finally {
        liveToken = undefined;
        refreshToken = null;
        globalThis.sessionStorage?.removeItem('ai-live-refresh');
      }
    },
    async list(table, caseId) {
      ensureActive();
      if (mode === 'live') {
        return liveList(request, table, caseId);
      }
      await delay();
      ensureActive();
      return structuredClone(demoRecords[table].filter(row => !caseId || row.caseId === caseId));
    },
    async save(table, row) {
      ensureActive();
      if (mode === 'live') {
        if (table === 'cases') {
          const {title, description, category, priority, status, id} = row;
          const existing = !id.startsWith('CASE-');
          return record(table, await request(existing ? 'PATCH' : 'POST',
            existing ? casePath(id) : '/cases', {data: {title, description, category, priority,
              ...(existing ? {status} : {})}}));
        }
        if (table === 'findings') {
          const {id, caseId, title, description, notes = '', evidenceIds = [], workflow} = row;
          const path = casePath(caseId, '/findings');
          const detail = path + '/' + encodeURIComponent(id);
          if (workflow === 'submit') return request('POST', detail + '/submit');
          if (workflow === 'approve' || workflow === 'reject')
            return request('POST', detail + '/review', {data: {decision: workflow, notes}});
          return id.startsWith('F-')
            ? request('POST', path, {data: {title, description, notes, evidence_ids: evidenceIds}})
            : request('PATCH', detail, {data: {notes, evidence_ids: evidenceIds}});
        }
        if (table === 'reports' && row.status === 'Generated')
          return record(table, await request('POST', casePath(row.caseId, '/reports'), {data: {title: row.title}}));
        if (table === 'users') {
          const {id, name, email, role, active, password} = row;
          return id.startsWith('USR-')
            ? request('POST', '/users', {data: {name, email, role, password}})
            : request('PATCH', '/users/' + encodeURIComponent(id), {data: {name, role, active}});
        }
        throw new Error('This action is not available in Live Mode.');
      }
      await delay();
      ensureActive();
      if (table === 'uploads' && row.status === 'Processed') {
        if (demoRecords.uploads.some(upload => upload.id === row.id)) throw new Error('This file has already been imported.');
        const { device, records } = simulateImport(row);
        demoRecords.devices.push(device);
        demoRecords.evidence.unshift(...records);
        row = { ...row, count: records.length };
      }
      demoRecords[table] = [structuredClone(row), ...demoRecords[table].filter(item => item.id !== row.id)];
      return structuredClone(row);
    },
  };
}

export const list = (table, caseId, source) => source.list(table, caseId);
export const save = (table, row, source) => source.save(table, row);
export function uid(prefix) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
  return prefix + '-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}
