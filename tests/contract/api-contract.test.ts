import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildServer } from '../../apps/api/src/server.js';
import { runMigrations } from '../../apps/api/src/database/migrate.js';
import { ensureDemoMatchAndAdmin } from '../../apps/api/src/database/seed.js';
import { pool } from '../../apps/api/src/database/client.js';

describe('API Contract Tests', () => {
  let app: Awaited<ReturnType<typeof buildServer>>['app'];
  let wsServer: Awaited<ReturnType<typeof buildServer>>['wsServer'];
  let fanToken = '';

  beforeAll(async () => {
    await runMigrations();
    await ensureDemoMatchAndAdmin();
    const built = await buildServer();
    app = built.app;
    wsServer = built.wsServer;
  });

  afterAll(async () => {
    await wsServer?.close();
    await app?.close();
    await pool.end();
  });

  it('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('POST /api/auth/signup and /login enforce fan role and reject duplicates', async () => {
    const email = `contract-${Date.now()}@example.com`;
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email, password: 'securepassword', name: 'Contract Fan', role: 'admin' },
    });
    expect(signup.statusCode).toBe(201);
    const body = signup.json();
    expect(body.token).toBeTypeOf('string');
    expect(body.user.role).toBe('fan'); // Never trusts client-submitted role
    fanToken = body.token;

    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email, password: 'securepassword', name: 'Contract Fan' },
    });
    expect(dup.statusCode).toBe(409);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'securepassword' },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().user.email).toBe(email);
  });

  it('enforces admin RBAC on POST /api/matches/demo/simulate and /api/admin/diagnostics', async () => {
    const simNoAuth = await app.inject({ method: 'POST', url: '/api/matches/demo/simulate' });
    expect(simNoAuth.statusCode).toBe(401);

    const simFan = await app.inject({
      method: 'POST',
      url: '/api/matches/demo/simulate',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(simFan.statusCode).toBe(403);

    const diagFan = await app.inject({
      method: 'GET',
      url: '/api/admin/diagnostics',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(diagFan.statusCode).toBe(403);
  });

  it('GET /api/matches and /api/matches/demo/balls return expected contracts', async () => {
    const matchesRes = await app.inject({ method: 'GET', url: '/api/matches' });
    expect(matchesRes.statusCode).toBe(200);
    expect(Array.isArray(matchesRes.json().matches)).toBe(true);
    expect(matchesRes.json().matches.some((m: { id: string }) => m.id === 'demo')).toBe(true);

    const ballsRes = await app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=0' });
    expect(ballsRes.statusCode).toBe(200);
    expect(Array.isArray(ballsRes.json().balls)).toBe(true);
  });

  it('POST /api/matches/demo/ask returns { answer, provenance }', async () => {
    const askRes = await app.inject({
      method: 'POST',
      url: '/api/matches/demo/ask',
      payload: { question: 'What is the weather tomorrow?' },
    });
    expect(askRes.statusCode).toBe(200);
    expect(askRes.json().provenance).toBe('unsupported_question');
    expect(askRes.json().answer).toBeTypeOf('string');
  });
});
