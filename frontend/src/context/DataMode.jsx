import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { createDataSource, initialMode, MODE_KEY } from '../services/client.js';

const ModeContext = createContext(null);

export function DataModeProvider({ children }) {
  const [source, setSource] = useState(() => createDataSource(initialMode(localStorage)));
  const dirty = useRef(new Set()).current;
  const navigate = useNavigate();
  const status = useSyncExternalStore(source.subscribe, source.connection);
  useEffect(() => { source.probe(); }, [source]);

  function switchMode(mode) {
    if (mode === source.mode) return;
    if (dirty.size && !window.confirm('Switch modes and discard unsaved changes?')) return;
    source.close();
    toast.remove();
    localStorage.setItem(MODE_KEY, mode);
    setSource(createDataSource(mode));
    navigate('/', { replace: true });
  }

  return (
    <ModeContext.Provider value={{ source, mode: source.mode, status, switchMode, dirty }}>
      {children}
    </ModeContext.Provider>
  );
}

export const useDataMode = () => useContext(ModeContext);

export function useUnsavedChanges(unsaved) {
  const { dirty } = useDataMode();
  useLayoutEffect(() => {
    if (!unsaved) return;
    const entry = Symbol();
    dirty.add(entry);
    return () => dirty.delete(entry);
  }, [dirty, unsaved]);
}
