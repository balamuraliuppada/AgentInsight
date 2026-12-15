import { delay } from './client.js';

export async function login(email, password, source) {
  if (source.mode === 'live') {
    if (email.trim().toLowerCase().endsWith('@agentinsight.demo')) {
      throw new Error('Demo accounts can only sign in from Demo Mode.');
    }
    const result = await source.request('POST', '/auth/login', {
      data: { email, password }, publicRequest: true,
    });
    const user = result?.user;
    const token = result?.access_token;
    if (!user?.id || typeof user.name !== 'string' || typeof user.role !== 'string' ||
        typeof token !== 'string' || !token.trim()) {
      throw new Error('The live backend returned an invalid sign-in response.');
    }
    source.setLiveSession(result);
    return user;
  }
  const user = (await source.list('users')).find(account => account.email.toLowerCase() === email.toLowerCase() && account.active);
  if (!user || password !== 'Demo2025!') throw new Error('Check your email and demo password.');
  return user;
}

export async function recover(email, source) {
  if (source.mode === 'live') {
    if (email.trim().toLowerCase().endsWith('@agentinsight.demo')) throw new Error('Recovery for demo accounts is available in Demo Mode.');
    return source.request('POST', '/auth/forgot-password', { data: { email }, publicRequest: true });
  }
  await delay();
  source.ensureActive();
}

export async function reset(password, source) {
  if (source.mode === 'live') throw new Error('Live password reset is not available yet.');
  await delay();
  source.ensureActive();
}
