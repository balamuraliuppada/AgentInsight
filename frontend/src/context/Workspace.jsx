import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { isAborted, uid } from '../services/client.js';
import {casePath} from '../services/live.js';
import { login } from '../services/authService.js';
import { useDataMode } from './DataMode.jsx';

const Workspace = createContext(null);
const tables = ['cases', 'users', 'devices', 'participants', 'evidence', 'findings', 'uploads', 'audits', 'reports',
  'queries', 'bookmarks'];

export function WorkspaceProvider({ children }) {
  const { source, mode, status } = useDataMode();
  return <WorkspaceSession key={mode} source={source} status={status}>{children}</WorkspaceSession>;
}

function WorkspaceSession({ source, status, children }) {
  const demo = source.mode === 'demo';
  const [user, setUser] = useState(() => {
    if (!demo) return null;
    const stored = sessionStorage.getItem('ai-demo-session') ?? sessionStorage.getItem('ai-session');
    try { return stored === null ? undefined : JSON.parse(stored); } catch { return undefined; }
  });
  const [theme, setTheme] = useState(() => localStorage.getItem('ai-theme') || 'dark');
  const [caseId, setCaseId] = useState(() => demo
    ? sessionStorage.getItem('ai-demo-case') ?? sessionStorage.getItem('ai-case') ?? 'CASE-2025-001'
    : undefined);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(!demo && source.hasSession());
  const requestId = useRef(0);
  useEffect(() => {
    if (demo || !source.hasSession() || status !== 'Connected') return;
    let active = true;
    source.request('GET', '/auth/me').then(account => {
      if (active) setUser(account);
    }).catch(() => {
      if (active) setUser(null);
    }).finally(() => {
      if (active) setRestoring(false);
    });
    return () => { active = false; };
  }, [demo, source, status]);
  const refresh = useCallback(async () => {
    if (!demo && (!user || status !== 'Connected')) return;
    const id = ++requestId.current;
    try {
      const cases = demo ? null : await source.list('cases');
      const scope = cases?.find(row => row.id === caseId)?.id ?? cases?.[0]?.id;
      const entries = await Promise.all(tables.map(async key => [
        key, demo && key === 'participants' ? [] : key === 'cases' && cases ? cases : !demo && user.role !== 'Administrator' && key === 'users'
          ? [] : await source.list(key, demo ? undefined : scope),
      ]));
      if (!demo) {
        entries.push(['dashboard', await source.request('GET', '/dashboard')]);
        if (scope) entries.push(['statistics', {...await source.request('GET', casePath(scope,'/statistics')), caseId:scope}]);
      }
      source.ensureActive();
      if (requestId.current !== id) return;
      setData(Object.fromEntries(entries));
      setError('');
    } catch (err) {
      if (requestId.current !== id || isAborted(err)) return;
      if (!demo && err.status === 401) {
        source.setLiveToken(undefined);
        setUser(null);
        setCaseId(undefined);
        setData(null);
      } else if (demo || source.connection() === 'Connected') {
        setError(err.message);
      }
    }
  }, [caseId, demo, source, status, user]);
  useEffect(() => {
    refresh();
    return () => { requestId.current++; };
  }, [refresh]);
  useEffect(() => {
    document.documentElement.dataset.bsTheme = theme;
    localStorage.setItem('ai-theme', theme);
  }, [theme]);
  useEffect(() => {
    if (!demo) return;
    if (caseId) sessionStorage.setItem('ai-demo-case', caseId);
    if (user !== undefined) sessionStorage.setItem('ai-demo-session', JSON.stringify(user));
  }, [demo, user, caseId]);

  const currentUser = demo
    ? user === undefined
      ? data?.users.find(account => account.role === 'Administrator' && account.active)
      : user && data?.users.find(account => account.id === user.id && account.active)
    : user;
  const allowedCases = (data?.cases ?? []).filter(row =>
    !demo || currentUser?.role === 'Administrator' || currentUser?.cases?.includes(row.id));
  const activeCase = allowedCases.find(row => row.id === caseId) ?? allowedCases[0];
  const activeId = activeCase?.id;
  const scoped = table => (data?.[table] ?? []).filter(row => activeId && row.caseId === activeId);
  async function write(table, row, action) {
    const result = await source.save(table, row);
    if (demo && action) await source.save('audits', {
      id: uid('AUD'), time: new Date().toISOString(), user: currentUser?.name, action,
      caseId: row.caseId ?? activeId, resource: row.id, status: 'Success', details: action,
    });
    await refresh();
    source.ensureActive();
    return result;
  }
  async function signIn(email, password) {
    const account = await login(email, password, source);
    source.ensureActive();
    setUser(account);
  }
  function signOut() {
    requestId.current++;
    if (!demo) {
      source.logout().catch(() => {});
      setData(null);
      setCaseId(undefined);
      setError('');
    }
    setUser(null);
  }
  return (
    <Workspace.Provider value={{ source, demo, user: currentUser, signedOut: user === null && !restoring, signIn,
      signOut, theme, setTheme, caseId: activeId, setCaseId, activeCase, allowedCases, data, error,
      refresh, scoped, write }}>
      {children}
    </Workspace.Provider>
  );
}
export const useWorkspace = () => useContext(Workspace);
