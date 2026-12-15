import { useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { Link, useNavigate } from 'react-router-dom';
import { Brand } from '../components/Layout.jsx';
import { ModeHeader } from '../components/ModeControl.jsx';
import { useUnsavedChanges } from '../context/DataMode.jsx';
import { useWorkspace } from '../context/Workspace.jsx';
import { recover, reset } from '../services/authService.js';
import { isAborted } from '../services/client.js';

const titles = {
  login: 'Sign in to your workspace', forgot: 'Recover your account',
  reset: 'Reset your password', unauthorized: 'Access restricted', missing: 'Page not found',
};

export default function Auth({ mode = 'login', showHeader = true }) {
  const { signIn, source, demo } = useWorkspace();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const form = ['login', 'forgot', 'reset'].includes(mode);
  useUnsavedChanges(form && !done && Boolean(email || password));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'login') {
        await signIn(email, password);
        source.ensureActive();
        navigate('/');
      } else {
        if (mode === 'forgot') await recover(email, source);
        else await reset(password, source);
        setDone(true);
      }
    } catch (err) {
      if (!isAborted(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {showHeader && <ModeHeader />}
      <div className="auth-page">
        <div className="auth-card panel">
          <Brand />
          <h1>{titles[mode]}</h1>
          <p>AI-Powered Digital Forensic Intelligence</p>
          {form ? (
            <Form onSubmit={submit}>
              {mode !== 'reset' && <Form.Group controlId="auth-email" className="mb-3">
                <Form.Label>Email address</Form.Label>
                <Form.Control required type="email" value={email} autoComplete="username"
                  onChange={event => setEmail(event.target.value)}
                  placeholder={demo ? 'name@agentinsight.demo' : 'name@example.com'} />
              </Form.Group>}
              {mode !== 'forgot' && <Form.Group controlId="auth-password" className="mb-3">
                <Form.Label>{mode === 'reset' ? 'New password' : 'Password'}</Form.Label>
                <Form.Control required type="password" minLength={mode === 'reset' ? 8 : undefined}
                  value={password} onChange={event => setPassword(event.target.value)} />
              </Form.Group>}
              {error && <p role="alert" className="text-danger">{error}</p>}
              {done && <p role="status">{mode === 'forgot'
                ? (demo ? 'Recovery request simulated. No email was sent.' : 'Recovery request submitted.')
                : 'Password reset simulated. Demo credentials still apply.'}</p>}
              <Button type="submit" disabled={busy} className="w-100">
                {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'forgot' ? 'Request reset' : 'Reset password'}
              </Button>
              <div className="auth-links">
                {mode === 'login' ? <Link to="/forgot-password">Forgot password?</Link>
                  : <Link to={demo && done && mode === 'forgot' ? '/reset-password' : '/login'}>
                    {demo && done && mode === 'forgot' ? 'Open demo reset form' : 'Back to sign in'}
                  </Link>}
              </div>
            </Form>
          ) : <Link to="/">Return to dashboard</Link>}
          {demo && mode === 'login' && <div className="demo-signin">
            <small>DEMO ACCESS</small>
            {['admin', 'investigator', 'reviewer'].map(role => (
              <button className="btn btn-outline-secondary" key={role}
                onClick={() => { setEmail(role + '@agentinsight.demo'); setPassword('Demo2025!'); }}>{role}</button>
            ))}
          </div>}
        </div>
      </div>
    </>
  );
}
