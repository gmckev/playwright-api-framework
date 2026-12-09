import { test, expect } from '@playwright/test';
import { randomUUID } from 'crypto';
import { Api, Result } from '../src/api';

let api: Api;

test.beforeEach(async ({ request }) => {
  api = new Api(request);
  await api.reset();
});

test('login is rate limited per IP', async () => {
  // a different user each time with the right password, so the account lockout doesn't kick in first
  let limited: Result | undefined;
  for (let i = 0; i < 25 && !limited; i++) {
    const res = await api.login(`user${i}@test.me`);
    if (res.status === 429) limited = res;
  }
  expect(limited?.code).toBe('rate_limit_login');
});

test('payments are rate limited per user, globally and on overload', async () => {
  const id = randomUUID(); // doesn't need to exist, we only care about the limits
  const token = await api.token('alice');
  const burst = (n: number, t: string) => Promise.all(Array.from({ length: n }, () => api.getPayment(t, id)));

  // per user: burst of 5
  const perUser = await burst(15, token);
  const throttled = perUser.find((r) => r.code === 'rate_limit_payment');
  expect(throttled?.status).toBe(429);

  // global: burst of 20 across all users. 10 users x 3 requests keeps every
  // user under their own limit but goes over the global one
  const tokens: string[] = [];
  for (let i = 0; i < 10; i++) {
    await api.reset(); // login is limited per IP
    tokens.push(await api.token(`user${i}`));
  }
  await api.reset();
  const everyone = (await Promise.all(tokens.map((t) => burst(3, t)))).flat();
  const global = everyone.find((r) => r.code === 'rate_limit_global');
  expect(global?.status).toBe(429);

  // overload: more than 50 requests within 10 seconds from one user
  await api.reset();
  const flood = await burst(55, token);
  const overload = flood.find((r) => r.code === 'load_test_detected');
  expect(overload?.status).toBe(503);
});
