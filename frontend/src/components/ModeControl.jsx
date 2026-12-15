import { Moon, Sun } from 'lucide-react';
import { useDataMode } from '../context/DataMode.jsx';
import { useWorkspace } from '../context/Workspace.jsx';

export function ModeControl() {
  const { mode, status, switchMode } = useDataMode();
  return (
    <div className="mode-control">
      <div className="mode-toggle" role="group" aria-label="Operating mode">
        <button type="button" aria-pressed={mode === 'demo'} onClick={() => switchMode('demo')}>
          Demo Mode
        </button>
        <button type="button" aria-pressed={mode === 'live'} onClick={() => switchMode('live')}>
          Live Mode
        </button>
      </div>
      {status && <span role="status" className={'mode-status ' + status.toLowerCase()}>{status}</span>}
    </div>
  );
}

export function ModeHeader() {
  const { theme, setTheme } = useWorkspace();
  return (
    <header className="mode-header">
      <ModeControl />
      <button type="button" className="icon-btn" aria-label="Toggle theme"
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </button>
    </header>
  );
}
