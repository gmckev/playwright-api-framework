import { test, expect } from '@playwright/test';
import { Api, newKey, sleep } from '../src/api';

let api: Api;

test.beforeEach(async ({ request }) => {
  api = new Api(request);
  await api.reset();
});

test('login with valid and invalid credentials', async () => {
  const ok = await api.login('alice@test.me');
  expect(ok.status).toBe(200);
  expect(ok.code).toBe('happy_path_login');
  expect(ok.body.token).toBeTruthy();

  const cases = [
    { username: 'alice@test.me', password: 'wrong', status: 401, code: 'invalid_credentials', error: 'invalid credentials' },
    { username: '', password: '', status: 400, code: 'invalid_credentials', error: 'username and password are required' },
    { username: 'not-an-email', password: 'somepassword', status: 400, code: 'invalid_username_format', error: 'username must be a valid email address' },
    // same status and message as a wrong password, only the scenario code is different
    { username: 'alice@gmail.com', password: 'somepassword', status: 401, code: 'unknown_username_domain', error: 'invalid credentials' },
    { username: 'a'.repeat(100) + '@test.me', password: 'somepassword', status: 400, code: 'username_too_long', error: 'username must not exceed 100 characters' },
  ];

  for (const c of cases) {
    const res = await api.login(c.username, c.password);
    expect(res.status, c.username).toBe(c.status);
    expect(res.code, c.username).toBe(c.code);
    expect(res.body.error, c.username).toBe(c.error);
  }
});

test('account locks after 5 failed logins and unlocks after 5 seconds', async () => {
  const user = 'lockout@test.me';
  for (let i = 0; i < 5; i++) {
    expect((await api.login(user, 'wrong')).code).toBe('invalid_credentials');
  }

  // the right password is refused too while the account is locked
  const locked = await api.login(user);
  expect(locked.status).toBe(429);
  expect(locked.code).toBe('account_locked');

  await sleep(6000);
  const afterLock = await api.login(user);
  expect(afterLock.status).toBe(200);
});

test('payment endpoints need a valid bearer token', async () => {
  const token = await api.token('alice');
  const payment = { amount: 10, uniqueId: newKey(), recipient: 'ACC1' };

  const noHeader = await api.post('/payments', payment);
  expect(noHeader.status).toBe(401);
  expect(noHeader.code).toBe('missing_auth_token');

  for (const header of ['Bearer not-a-real-token', `Basic ${token}`, `bearer ${token}`]) {
    const res = await api.post('/payments', payment, { Authorization: header });
    expect(res.status, header).toBe(401);
    expect(res.code, header).toBe('invalid_auth_token');
  }
});
