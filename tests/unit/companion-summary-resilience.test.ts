import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../apps/api/src/utils/logger.js';
import { env } from '../../apps/api/src/config/env.js';
import { callGroq } from '../../apps/api/src/services/groq.js';
import { aiCoordinator } from '../../apps/api/src/services/ai-coordinator.js';
import * as companionMod from '../../apps/api/src/modules/ai/companion.js';
import * as pulseService from '../../apps/api/src/modules/matches/pulse-service.js';
import { db } from '../../apps/api/src/database/client.js';

describe('Companion Summary & Groq Resilience (11 Scenarios)', () => {
  const originalKey = env.GROQ_API_KEY;
  const originalModel = env.GROQ_MODEL;

  beforeEach(() => {
    vi.restoreAllMocks();
    aiCoordinator.resetForTests();
    env.GROQ_API_KEY = 'gsk_test_secret_value_should_never_log';
    env.GROQ_MODEL = 'qwen/qwen3.8-27b';
    // Stub audit log DB insert so unit tests stay DB-free
    vi.spyOn(db, 'insert').mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    } as never);
    // Stub DB queries used by buildCompanionContext
    vi.spyOn(db.query.matches, 'findFirst').mockResolvedValue({
      id: 'demo',
      name: 'Mumbai Mavericks vs Bengaluru Blasters (Demo T20)',
      format: 'T20',
      status: 'live',
      currentInnings: 2,
      currentOver: 14,
      currentLegalBall: 3,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    vi.spyOn(db.query.matchState, 'findFirst').mockResolvedValue({
      matchId: 'demo',
      innings: 2,
      totalRuns: 143,
      wickets: 6,
      legalBalls: 96,
      currentRunRate: 8.94,
      target: 185,
      striker: 'Chirag Kumar',
      nonStriker: 'Varun Shetty',
      currentBowler: 'Tushar Deshmukh',
      partnership: { runs: 18, balls: 10, batter1: 'Chirag Kumar', batter2: 'Varun Shetty' },
      engineState: {
        matchId: 'demo',
        matchName: 'Mumbai Mavericks vs Bengaluru Blasters (Demo T20)',
        status: 'live',
        currentInnings: 2,
        target: 185,
        cycleStartSeq: 0,
        lastSeq: 10,
        oversPerInnings: 20,
        innings1: {
          innings: 1,
          battingTeam: 'Mumbai Mavericks',
          bowlingTeam: 'Bengaluru Blasters',
          totalRuns: 184,
          wickets: 5,
          legalBalls: 120,
          striker: 'Arjun Mehta',
          nonStriker: 'Rohan Verma',
          currentBowler: 'Anirudh Acharya',
          partnership: { runs: 30, balls: 18, batter1: 'Arjun Mehta', batter2: 'Rohan Verma' },
          batters: {},
          bowlers: {},
        },
        innings2: {
          innings: 2,
          battingTeam: 'Bengaluru Blasters',
          bowlingTeam: 'Mumbai Mavericks',
          totalRuns: 143,
          wickets: 6,
          legalBalls: 96,
          striker: 'Chirag Kumar',
          nonStriker: 'Varun Shetty',
          currentBowler: 'Tushar Deshmukh',
          partnership: { runs: 18, balls: 10, batter1: 'Chirag Kumar', batter2: 'Varun Shetty' },
          batters: {},
          bowlers: {},
        },
      },
      updatedAt: new Date(),
    } as never);

    vi.spyOn(pulseService, 'fetchCycleBalls').mockResolvedValue([
      {
        seq: 10,
        innings: 2,
        overNumber: 15,
        ballInOver: 6,
        batter: 'Chirag Kumar',
        bowler: 'Tushar Deshmukh',
        runsBat: 6,
        extras: 0,
        totalRuns: 6,
        extraType: 'none',
        isLegal: true,
        isWicket: false,
        wicketType: 'none',
      },
    ]);

    vi.spyOn(db, 'select').mockReturnValue({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [
              {
                seq: 10,
                overNumber: 15,
                ballInOver: 6,
                batter: 'Chirag Kumar',
                bowler: 'Tushar Deshmukh',
                runsBat: 6,
                extras: 0,
                totalRuns: 6,
                isWicket: false,
                wicketType: 'none',
              },
            ],
          }),
        }),
      }),
    } as never);
  });

  afterEach(() => {
    env.GROQ_API_KEY = originalKey;
    env.GROQ_MODEL = originalModel;
    vi.unstubAllGlobals();
  });

  it('1. returns 200 verified_match_data for successful Companion Summary', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const res = await companionMod.generateCompanionSummary(
      'demo',
      async () => ({
        ok: true,
        durationMs: 200,
        content: JSON.stringify({
          summary: 'Bengaluru Blasters are 143/6 chasing 185.',
          phases: ['Death overs pressure'],
          turningPoints: ['Six by Chirag Kumar'],
          bowlingHighlights: ['Tushar Deshmukh bowling at death'],
          situation: 'Need 42 off 24 balls.',
        }),
      }),
      true
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.isAiGenerated).toBe(true);
    expect(res.body.provenance).toBe('verified_match_data');
    expect(infoSpy).toHaveBeenCalled();
  });

  it('2. falls back from HTTP 400 in jsonMode to prompt-enforced JSON and succeeds', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('json_validate_failed', { status: 400 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"summary":"Valid after 400 fallback."}' } }],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const out = await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize',
      jsonMode: true,
    });

    expect(out.ok).toBe(true);
    expect(out.content).toContain('Valid after 400 fallback');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('3 & 9. retries once on HTTP 429 and succeeds when retry returns 200', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"summary":"Recovered after 429"}' } }],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const out = await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize',
      timeoutMs: 8000,
    });

    expect(out.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('4. retries once on HTTP 5xx and returns ok=false when provider stays down', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('upstream error', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    const out = await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize',
      timeoutMs: 8000,
    });

    expect(out.ok).toBe(false);
    expect(out.error).toContain('503');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warnSpy.mock.calls)).toContain('provider_5xx');
  });

  it('5. handles AbortError timeout cleanly without throwing', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const abortErr = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortErr));

    const out = await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize',
      timeoutMs: 1000,
    });

    expect(out.ok).toBe(false);
    expect(JSON.stringify(warnSpy.mock.calls)).toContain('timeout');
  });

  it('6. retries once on malformed JSON and returns 503 if still invalid', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const caller = vi.fn().mockResolvedValue({ ok: true, content: 'not json at all', durationMs: 50 });

    const res = await companionMod.generateCompanionSummary('demo', caller, true);

    expect(caller).toHaveBeenCalledTimes(2);
    expect(res.statusCode).toBe(503);
    expect(res.body.provenance).toBe('provider_unavailable');
    expect(JSON.stringify(warnSpy.mock.calls)).toContain('json_parse_error');
  });

  it('7. retries once on Zod validation failure (empty summary) and succeeds if retry fixes it', async () => {
    const caller = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        content: JSON.stringify({ summary: '   ', phases: [] }),
        durationMs: 50,
      })
      .mockResolvedValueOnce({
        ok: true,
        content: JSON.stringify({
          summary: 'Bengaluru Blasters need 42 off 24 balls.',
          phases: ['Middle overs'],
          turningPoints: [],
          bowlingHighlights: [],
          situation: 'Chase in balance.',
        }),
        durationMs: 70,
      });

    const res = await companionMod.generateCompanionSummary('demo', caller, true);

    expect(caller).toHaveBeenCalledTimes(2);
    expect(res.statusCode).toBe(200);
    expect(res.body.isAiGenerated).toBe(true);
  });

  it('8. returns 503 provider_unavailable when API key is missing', async () => {
    const res = await companionMod.generateCompanionSummary('demo', vi.fn(), false);
    expect(res.statusCode).toBe(503);
    expect(res.body.provenance).toBe('provider_unavailable');
    expect(res.body.isAiGenerated).toBe(false);
  });

  it('10. keeps Companion Ask functional alongside Summary', async () => {
    const res = await companionMod.askMatchCompanion(
      'demo',
      'Why is this team under pressure?',
      [],
      async () => ({
        ok: true,
        durationMs: 120,
        content: JSON.stringify({
          explanation: 'They need 42 runs from 24 balls with 6 wickets down.',
          supportingFacts: ['143/6 chasing 185'],
          recentEvents: ['Chirag Kumar hit 6'],
          outlook: 'Requires boundaries in the next two overs.',
        }),
      }),
      true
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.isAiGenerated).toBe(true);
    expect(res.body.provenance).toBe('verified_match_data');
  });

  it('11. never leaks API key or Authorization headers into logs', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('bad', { status: 500 })));

    await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      timeoutMs: 8000,
    });

    const allLogs = JSON.stringify([...infoSpy.mock.calls, ...warnSpy.mock.calls]);
    expect(allLogs).not.toContain('gsk_test_secret_value_should_never_log');
    expect(allLogs).not.toContain('Bearer ');
  });
});
