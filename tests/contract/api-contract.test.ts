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

  it('Smart Match Alerts endpoints enforce auth, validate payloads, and persist preferences', async () => {
    const capRes = await app.inject({ method: 'GET', url: '/api/alerts/capability' });
    expect(capRes.statusCode).toBe(200);
    expect(typeof capRes.json().pushAvailable).toBe('boolean');
    expect(capRes.json()).not.toHaveProperty('vapidPrivateKey');

    const unauthPrefs = await app.inject({ method: 'GET', url: '/api/alerts/preferences' });
    expect(unauthPrefs.statusCode).toBe(401);

    const updatePrefs = await app.inject({
      method: 'PUT',
      url: '/api/alerts/preferences',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { wickets: true, fours: true, overs: false },
    });
    expect(updatePrefs.statusCode).toBe(200);
    expect(updatePrefs.json().preferences.fours).toBe(true);

    const subMatch = await app.inject({
      method: 'POST',
      url: '/api/matches/demo/alerts/subscribe',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(subMatch.statusCode).toBe(201);
    expect(subMatch.json().subscribed).toBe(true);

    const badPushSub = await app.inject({
      method: 'POST',
      url: '/api/alerts/subscriptions',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { endpoint: 'invalid-url', keys: { p256dh: 'x', auth: 'y' } },
    });
    expect(badPushSub.statusCode).toBe(400);

    const endpoint = `https://fcm.googleapis.com/fcm/send/test-${Date.now()}`;
    const goodPushSub = await app.inject({
      method: 'POST',
      url: '/api/alerts/subscriptions',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: {
        endpoint,
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
      },
    });
    expect(goodPushSub.statusCode).toBe(201);

    const delPushSub = await app.inject({
      method: 'DELETE',
      url: '/api/alerts/subscriptions',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { endpoint },
    });
    expect(delPushSub.statusCode).toBe(200);
    expect(delPushSub.json().removed).toBe(true);
  });

  it('GET /api/matches/demo/pulse returns valid MatchPulse snapshot totaling 100%', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/matches/demo/pulse' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.matchId).toBe('demo');
    expect(body.pulse.winProbability.battingTeamPct + body.pulse.winProbability.bowlingTeamPct).toBe(100);
    expect(Array.isArray(body.pulse.timeline)).toBe(true);

    const missing = await app.inject({ method: 'GET', url: '/api/matches/nonexistent/pulse' });
    expect(missing.statusCode).toBe(404);
  });

  it('Krikbuzz XI Studio endpoints enforce auth, team rules, and user ownership', async () => {
    const playersRes = await app.inject({
      method: 'GET',
      url: '/api/fantasy/matches/demo/players',
    });
    expect(playersRes.statusCode).toBe(200);
    const players = playersRes.json().players as Array<{ id: string }>;
    expect(players).toHaveLength(22);

    const recsRes = await app.inject({
      method: 'GET',
      url: '/api/fantasy/matches/demo/recommendations',
    });
    expect(recsRes.statusCode).toBe(200);
    const recs = recsRes.json().recommendations;
    const validIds = recs.recommendedXI.map((p: { playerId: string }) => p.playerId);

    // Unauthenticated POST rejected
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/fantasy/teams',
      payload: {
        matchId: 'demo',
        name: 'Unauth XI',
        playerIds: validIds,
        captainId: recs.captain.playerId,
        viceCaptainId: recs.viceCaptain.playerId,
      },
    });
    expect(unauth.statusCode).toBe(401);

    // Invalid XI (<11 players) rejected server-side
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/fantasy/teams',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: {
        matchId: 'demo',
        name: 'Short XI',
        playerIds: validIds.slice(0, 5),
        captainId: validIds[0],
        viceCaptainId: validIds[1],
      },
    });
    expect(invalid.statusCode).toBe(400);

    // Valid XI created
    const created = await app.inject({
      method: 'POST',
      url: '/api/fantasy/teams',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: {
        matchId: 'demo',
        name: 'Contract Valid XI',
        playerIds: validIds,
        captainId: recs.captain.playerId,
        viceCaptainId: recs.viceCaptain.playerId,
      },
    });
    expect(created.statusCode).toBe(201);
    const teamId = created.json().team.id as string;

    // Second user cannot modify or delete first user's team
    const user2Signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: {
        email: `other-fan-${Date.now()}@example.com`,
        password: 'securepassword',
        name: 'Other Fan',
      },
    });
    const otherToken = user2Signup.json().token as string;

    const forbiddenGet = await app.inject({
      method: 'GET',
      url: `/api/fantasy/teams/${teamId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(forbiddenGet.statusCode).toBe(403);

    const forbiddenDel = await app.inject({
      method: 'DELETE',
      url: `/api/fantasy/teams/${teamId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(forbiddenDel.statusCode).toBe(403);

    // Owner updates and deletes
    const updated = await app.inject({
      method: 'PUT',
      url: `/api/fantasy/teams/${teamId}`,
      headers: { authorization: `Bearer ${fanToken}` },
      payload: {
        name: 'Renamed XI',
        playerIds: validIds,
        captainId: recs.viceCaptain.playerId,
        viceCaptainId: recs.captain.playerId,
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().team.name).toBe('Renamed XI');

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/fantasy/teams/${teamId}`,
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(deleted.statusCode).toBe(200);
  });

  it('Fan Arena endpoints support reactions, moderated polls, voting, engagement, and reports', async () => {
    // 1. Unauthenticated reaction rejected
    const unauthReact = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/reactions',
      payload: { targetType: 'match', targetId: 'match', reaction: 'amazing' },
    });
    expect(unauthReact.statusCode).toBe(401);

    // 2. Upsert, change, and remove reaction
    const react1 = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/reactions',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { targetType: 'match', targetId: 'match', reaction: 'amazing' },
    });
    expect(react1.statusCode).toBe(200);
    expect(react1.json().counts.amazing).toBeGreaterThanOrEqual(1);

    const react2 = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/reactions',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { targetType: 'match', targetId: 'match', reaction: 'cricket' },
    });
    expect(react2.statusCode).toBe(200);

    const reactClear = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/reactions',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { targetType: 'match', targetId: 'match', reaction: null },
    });
    expect(reactClear.statusCode).toBe(200);

    // 3. Abusive poll rejected with 422
    const badPoll = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/polls',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: {
        question: 'You are fucking stupid?',
        options: ['Yes', 'No'],
      },
    });
    expect(badPoll.statusCode).toBe(422);

    // 4. Create locked poll (allowVoteChange: false)
    const goodPoll = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/polls',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: {
        question: 'Who wins this T20?',
        options: ['Mumbai Mavericks', 'Bengaluru Blasters'],
        allowVoteChange: false,
      },
    });
    expect(goodPoll.statusCode).toBe(201);
    const poll = goodPoll.json().poll;

    // 5. Vote & reject duplicate vote when allowVoteChange is false
    const vote1 = await app.inject({
      method: 'POST',
      url: `/api/arena/polls/${poll.id}/vote`,
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { optionId: poll.options[0].id },
    });
    expect(vote1.statusCode).toBe(200);
    expect(vote1.json().totalVotes).toBe(1);

    const dupVote = await app.inject({
      method: 'POST',
      url: `/api/arena/polls/${poll.id}/vote`,
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { optionId: poll.options[1].id },
    });
    expect(dupVote.statusCode).toBe(409);

    // 6. Close poll & reject voting after closure
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/arena/polls/${poll.id}/close`,
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(closeRes.statusCode).toBe(200);

    const closedVote = await app.inject({
      method: 'POST',
      url: `/api/arena/polls/${poll.id}/vote`,
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { optionId: poll.options[0].id },
    });
    expect(closedVote.statusCode).toBe(409);

    // 7. Engagement points & leaderboard integration
    const meEng = await app.inject({
      method: 'GET',
      url: '/api/arena/matches/demo/me',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(meEng.statusCode).toBe(200);
    expect(meEng.json().totalPoints).toBe(11); // 1 reaction + 5 pollCreate + 5 pollVote

    const lb = await app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard' });
    expect(lb.statusCode).toBe(200);
    expect(lb.json().leaderboard.some((e: { totalPoints: number }) => e.totalPoints >= 11)).toBe(
      true
    );

    // 8. Report & admin RBAC on /api/arena/reports
    const rep = await app.inject({
      method: 'POST',
      url: '/api/arena/matches/demo/reports',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { targetType: 'poll', targetId: poll.id, reason: 'Duplicate poll' },
    });
    expect(rep.statusCode).toBe(201);

    const repListFan = await app.inject({
      method: 'GET',
      url: '/api/arena/reports',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(repListFan.statusCode).toBe(403);
  });

  it('AI Match Companion endpoints enforce auth, validation, refusal, and honest provider status', async () => {
    const ctxRes = await app.inject({
      method: 'GET',
      url: '/api/matches/demo/companion/context',
    });
    expect(ctxRes.statusCode).toBe(200);
    expect(ctxRes.json().context.matchId).toBe('demo');

    const missingCtx = await app.inject({
      method: 'GET',
      url: '/api/matches/nonexistent/companion/context',
    });
    expect(missingCtx.statusCode).toBe(404);

    const unauthAsk = await app.inject({
      method: 'POST',
      url: '/api/matches/demo/companion/ask',
      payload: { question: 'Why is this team under pressure?' },
    });
    expect(unauthAsk.statusCode).toBe(401);

    const invalidAsk = await app.inject({
      method: 'POST',
      url: '/api/matches/demo/companion/ask',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { question: 'hi' },
    });
    expect(invalidAsk.statusCode).toBe(400);

    const unsupportedAsk = await app.inject({
      method: 'POST',
      url: '/api/matches/demo/companion/ask',
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { question: 'What is the weather forecast tomorrow?' },
    });
    expect(unsupportedAsk.statusCode).toBe(200);
    expect(unsupportedAsk.json().provenance).toBe('unsupported_question');
  });
});
