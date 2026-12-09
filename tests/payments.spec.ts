import { test, expect } from '@playwright/test';
import { randomUUID } from 'crypto';
import { Api, bearer, newKey, sleep, waitForFinalStatus } from '../src/api';

let api: Api;
let token: string;

test.beforeEach(async ({ request }) => {
  api = new Api(request);
  await api.reset();
  token = await api.token('alice');
});

test('create payment validation and amount limits', async () => {
  const cases = [
    { body: { amount: 0, recipient: 'ACC1' }, status: 400, code: 'invalid_amount' },
    { body: { amount: 10 }, status: 400, code: 'invalid_amount' },
    { body: { amount: -5, recipient: 'ACC1' }, status: 400, code: 'negative_amount' },
    { body: { amount: 10000, recipient: 'ACC1' }, status: 201, code: 'happy_path_payment' },
    { body: { amount: 10000.01, recipient: 'ACC1' }, status: 402, code: 'insufficient_funds' },
    { body: { amount: '10', recipient: 'ACC1' }, status: 400, code: 'malformed_request' },
    { body: { amount: 10, recipient: 'A'.repeat(101) }, status: 400, code: 'recipient_too_long' },
    { body: { amount: 10, recipient: 'INVALID_ACC' }, status: 422, code: 'invalid_recipient' },
    { body: { amount: 10, recipient: 'FAKE_ACC' }, status: 422, code: 'unknown_recipient' },
  ];

  for (const c of cases) {
    // the per-user burst is only 5 requests, so reset before each one
    await api.reset();
    const res = await api.createPayment(token, { uniqueId: newKey(), ...c.body });
    expect(res.status, JSON.stringify(c.body)).toBe(c.status);
    expect(res.code, JSON.stringify(c.body)).toBe(c.code);
  }

  const brokenJson = await api.post('/payments', '{"amount": 10, "uniqueId": ', bearer(token));
  expect(brokenJson.status).toBe(400);
  expect(brokenJson.code).toBe('malformed_request');
});

test('payment goes from created to in_progress to completed', async () => {
  // 100.01 - 1000 stays in_progress for about 2 seconds
  const created = await api.createPayment(token, { amount: 500, uniqueId: newKey(), recipient: 'ACC9876543' });
  expect(created.status).toBe(201);
  expect(created.code).toBe('happy_path_payment');
  expect(created.body.status).toBe('created');
  const id = created.body.id;

  // has to be read right away, the worker picks the payment up almost immediately
  const first = await api.getPayment(token, id);
  expect(first.code).toBe('payment_status_created');

  await sleep(1000);
  const second = await api.getPayment(token, id);
  expect(second.code).toBe('payment_status_in_progress');

  const done = await waitForFinalStatus(api, token, id);
  expect(done.code).toBe('payment_status_completed');
  expect(done.body).toMatchObject({ id, amount: 500, recipient: 'ACC9876543', status: 'completed' });
});

test('FAIL_ and SLOW_ recipients', async () => {
  const failing = await api.createPayment(token, { amount: 10, uniqueId: newKey(), recipient: 'FAIL_ACC' });
  const slow = await api.createPayment(token, { amount: 10, uniqueId: newKey(), recipient: 'SLOW_ACC' });
  const normal = await api.createPayment(token, { amount: 10, uniqueId: newKey(), recipient: 'ACC1' });
  expect(failing.status).toBe(201);
  expect(failing.code).toBe('failed_recipient');
  expect(slow.status).toBe(201);
  expect(slow.code).toBe('slow_recipient');

  // after 2.5s a normal small payment (~1s) is done, SLOW_ adds 3s so it should still be running
  await sleep(2500);
  await api.reset(); // refill the per-user burst, the token still works after a reset
  expect((await api.getPayment(token, normal.body.id)).body.status).toBe('completed');
  expect((await api.getPayment(token, slow.body.id)).body.status).toBe('in_progress');

  const failed = await waitForFinalStatus(api, token, failing.body.id);
  expect(failed.code).toBe('payment_status_failed');
  expect(failed.body.status).toBe('failed');
});

test('uniqueId works as an idempotency key', async () => {
  const key = newKey();
  const payment = { amount: 500, uniqueId: key, recipient: 'ACC1' };

  // same key sent twice at the same time: one gets created, the other is a concurrent duplicate
  const [a, b] = await Promise.all([api.createPayment(token, payment), api.createPayment(token, payment)]);
  expect([a.code, b.code].sort()).toEqual(['concurrency_duplicate', 'happy_path_payment']);
  expect([a.status, b.status].sort()).toEqual([201, 409]);

  // once the payment has finished, reusing the key is a normal conflict, even with another amount
  await sleep(3000);
  const again = await api.createPayment(token, { ...payment, amount: 99 });
  expect(again.status).toBe(409);
  expect(again.code).toBe('idempotency_conflict');
  expect(again.body.error).toBe('uniqueId has already been used');
});

test("get payment with a bad id, an unknown id and someone else's payment", async () => {
  const created = await api.createPayment(token, { amount: 10, uniqueId: newKey(), recipient: 'ACC1' });
  expect(created.status).toBe(201);

  const badId = await api.getPayment(token, 'not-a-uuid');
  expect(badId.status).toBe(400);
  expect(badId.code).toBe('invalid_payment_id');

  const unknown = await api.getPayment(token, randomUUID());
  expect(unknown.status).toBe(404);
  expect(unknown.code).toBe('payment_not_found');

  const bob = await api.token('bob');
  const notMine = await api.getPayment(bob, created.body.id);
  expect(notMine.status).toBe(404);
  expect(notMine.code).toBe('payment_unauthorized');
  // looks exactly like a payment that doesn't exist, so it doesn't leak that the id is real
  expect(notMine.body).toEqual(unknown.body);
});
