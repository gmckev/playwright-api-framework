import { APIRequestContext, APIResponse } from '@playwright/test';
import { appendFileSync, mkdirSync } from 'fs';
import { randomUUID } from 'crypto';

export const SCENARIO_LOG = 'test-results/scenarios.txt';
const ADMIN_KEY = process.env.ADMIN_KEY || 'admin-reset-key-qa-2026';

export interface Result {
  status: number;
  code: string;
  body: any;
}

export class Api {
  constructor(private request: APIRequestContext) {}

  async reset() {
    const res = await this.request.post('/admin/reset', { headers: { 'X-Admin-Key': ADMIN_KEY } });
    if (!res.ok()) throw new Error(`reset failed with ${res.status()}`);
  }

  login(username: string, password = 'somepassword') {
    return this.post('/login', { username, password });
  }

  async token(name: string) {
    const res = await this.login(`${name}@test.me`);
    if (!res.body?.token) throw new Error(`could not log in as ${name}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.token as string;
  }

  createPayment(token: string, payment: object) {
    return this.post('/payments', payment, bearer(token));
  }

  getPayment(token: string, id: string) {
    return this.get(`/payments/${id}`, bearer(token));
  }

  async post(path: string, data: object | string, headers: Record<string, string> = {}) {
    const res = await this.request.post(path, {
      data,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
    return read(res);
  }

  async get(path: string, headers: Record<string, string> = {}) {
    return read(await this.request.get(path, { headers }));
  }
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const newKey = () => `order-${randomUUID()}`;

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// polls until the payment is completed or failed
export async function waitForFinalStatus(api: Api, token: string, id: string, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let res = await api.getPayment(token, id);
  while (!['completed', 'failed'].includes(res.body?.status) && Date.now() < deadline) {
    await sleep(1000);
    res = await api.getPayment(token, id);
  }
  return res;
}

// every response goes through here so the scenario code gets logged for the score
async function read(res: APIResponse): Promise<Result> {
  const code = res.headers()['x-scenario-code'] ?? '';
  if (code) {
    mkdirSync('test-results', { recursive: true });
    appendFileSync(SCENARIO_LOG, `${code} ${res.headers()['x-scenario-reward']}\n`);
  }

  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status(), code, body };
}
