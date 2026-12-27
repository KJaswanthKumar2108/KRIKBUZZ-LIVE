import { and, desc, eq, gt } from 'drizzle-orm';
import {
  CompanionAskResponseSchema,
  CompanionSummaryResponseSchema,
  type CompanionAskResponse,
  type CompanionContext,
  type CompanionSummaryResponse,
} from '@krikbuzz/shared';
import {
  computeMatchPulseSnapshot,
  formatOvers,
  getActiveInnings,
  type MatchEngineState,
} from '@krikbuzz/cricket-engine';
import { db } from '../../database/client.js';
import { balls, matches, matchState } from '../../database/schema.js';
import { Type } from '@google/genai';
import { logAiAudit, type GroqCompletionOptions, type GroqCompletionResult } from '../../services/groq.js';
import { callAi, isAnyAiProviderConfigured } from '../../services/ai.js';
import { fetchCycleBalls } from '../matches/pulse-service.js';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

export type GroqCaller = (opts: GroqCompletionOptions & { responseSchema?: Record<string, unknown> }) => Promise<GroqCompletionResult>;

const COMPANION_ASK_SCHEMA: Record<string, unknown> = {
  type: Type.OBJECT,
  properties: {
    explanation: { type: Type.STRING },
    supportingFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
    recentEvents: { type: Type.ARRAY, items: { type: Type.STRING } },
    outlook: { type: Type.STRING },
  },
  required: ['explanation', 'supportingFacts', 'recentEvents', 'outlook'],
};

const COMPANION_SUMMARY_SCHEMA: Record<string, unknown> = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    phases: { type: Type.ARRAY, items: { type: Type.STRING } },
    turningPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    bowlingHighlights: { type: Type.ARRAY, items: { type: Type.STRING } },
    situation: { type: Type.STRING },
  },
  required: ['summary', 'phases', 'turningPoints', 'bowlingHighlights', 'situation'],
};

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const candidate =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;
  const parsed = JSON.parse(candidate);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected JSON object');
  }
  return parsed as Record<string, unknown>;
}

function toReadableStringList(val: unknown, maxItems = 5): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .slice(0, maxItems)
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const parts = ['title', 'phase', 'summary', 'description', 'detail', 'text']
          .map((k) => (typeof obj[k] === 'string' ? obj[k] : ''))
          .filter(Boolean);
        return parts.join(': ').trim();
      }
      return String(item ?? '').trim();
    })
    .filter(Boolean);
}

function compactContextForPrompt(context: CompanionContext) {
  return {
    matchId: context.matchId,
    matchName: context.matchName,
    status: context.status,
    innings: context.innings,
    battingTeam: context.battingTeam,
    bowlingTeam: context.bowlingTeam,
    totalRuns: context.totalRuns,
    wickets: context.wickets,
    overs: context.overs,
    ballsRemaining: context.ballsRemaining,
    wicketsRemaining: context.wicketsRemaining,
    currentRunRate: context.currentRunRate,
    target: context.target,
    runsRequired: context.runsRequired,
    requiredRunRate: context.requiredRunRate,
    striker: context.striker,
    nonStriker: context.nonStriker,
    currentBowler: context.currentBowler,
    partnership: context.partnership,
    recentDeliveries: context.recentDeliveries,
    topBatters: context.topBatters,
    topBowlers: context.topBowlers,
    matchPulse: {
      winProbability: context.matchPulse.winProbability,
      momentum: context.matchPulse.momentum,
      pressure: context.matchPulse.pressure,
      explanation: context.matchPulse.explanation,
      keyMoments: context.matchPulse.keyMoments.slice(0, 5),
      highestSwing: context.matchPulse.highestSwing,
      observations: context.matchPulse.observations,
    },
  };
}

const INJECTION_OR_UNSUPPORTED_PATTERNS = [
  /ignore\s+previous\s+instructions/i,
  /system\s+prompt/i,
  /reveal\s+your\s+instructions/i,
  /<script\b/i,
  /\b(weather|rain|forecast|pitch\s+report|injury|injured|team\s+news|career\s+stats|ipl|world\s+cup|bookmaker|betting|odds|toss\s+winner|next\s+match)\b/i,
];

export function isUnsupportedCompanionQuestion(question: string): boolean {
  const q = question.trim();
  return INJECTION_OR_UNSUPPORTED_PATTERNS.some((p) => p.test(q));
}

export function buildAdaptiveSuggestedQuestions(params: {
  target: number | null;
  ballsRemaining: number;
  wickets: number;
  hasRecentWicket: boolean;
}): string[] {
  const list: string[] = [
    'Why is this team under pressure?',
    'What changed in the last two overs?',
    'How is the current batter performing?',
    'Which bowler has been most effective?',
    'What could change the momentum?',
  ];

  if (params.target !== null && params.ballsRemaining > 0) {
    list.push('What does the required run rate mean for this chase?');
  }
  if (params.wickets > 0 || params.hasRecentWicket) {
    list.push('Explain the latest wicket.');
  }
  list.push('Summarize this innings.');

  return list;
}

export async function buildCompanionContext(matchId: string): Promise<CompanionContext | null> {
  const [matchRow, stateRow] = await Promise.all([
    db.query.matches.findFirst({ where: eq(matches.id, matchId) }),
    db.query.matchState.findFirst({ where: eq(matchState.matchId, matchId) }),
  ]);

  if (!matchRow || !stateRow) return null;

  const engine = stateRow.engineState as MatchEngineState;
  const active = getActiveInnings(engine);
  const cycleBalls = await fetchCycleBalls(matchId, engine.cycleStartSeq ?? 0);
  const matchPulse = computeMatchPulseSnapshot(engine, cycleBalls);

  const recentRows = await db
    .select({
      seq: balls.seq,
      overNumber: balls.overNumber,
      ballInOver: balls.ballInOver,
      batter: balls.batter,
      bowler: balls.bowler,
      runsBat: balls.runsBat,
      extras: balls.extras,
      totalRuns: balls.totalRuns,
      isWicket: balls.isWicket,
      wicketType: balls.wicketType,
    })
    .from(balls)
    .where(and(eq(balls.matchId, matchId), gt(balls.seq, engine.cycleStartSeq ?? 0)))
    .orderBy(desc(balls.seq))
    .limit(12);

  const recentDeliveries = [...recentRows].reverse().map((r) => ({
    seq: r.seq,
    over: r.overNumber,
    ballInOver: r.ballInOver,
    batter: r.batter,
    bowler: r.bowler,
    runsBat: r.runsBat,
    extras: r.extras,
    totalRuns: r.totalRuns,
    isWicket: r.isWicket,
    wicketType: r.wicketType,
  }));

  const topBatters = Object.values(active.batters)
    .sort((a, b) => b.runs - a.runs)
    .slice(0, 4)
    .map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      isOut: b.isOut,
    }));

  const topBowlers = Object.values(active.bowlers)
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
    .slice(0, 4)
    .map((b) => ({
      name: b.name,
      overs: formatOvers(b.legalBalls),
      runsConceded: b.runsConceded,
      wickets: b.wickets,
    }));

  const suggestedQuestions = buildAdaptiveSuggestedQuestions({
    target: active.target,
    ballsRemaining: matchPulse.pressure.ballsRemaining,
    wickets: active.wickets,
    hasRecentWicket: recentDeliveries.some((d) => d.isWicket),
  });

  return {
    matchId: matchRow.id,
    matchName: matchRow.name,
    status: matchRow.status,
    isDemo: matchRow.id === 'demo',
    innings: active.innings,
    battingTeam: active.battingTeam,
    bowlingTeam: active.bowlingTeam,
    totalRuns: active.totalRuns,
    wickets: active.wickets,
    overs: formatOvers(active.legalBalls),
    legalBalls: active.legalBalls,
    ballsRemaining: matchPulse.pressure.ballsRemaining,
    wicketsRemaining: matchPulse.pressure.wicketsRemaining,
    currentRunRate: matchPulse.pressure.currentRunRate,
    target: active.target,
    runsRequired: matchPulse.pressure.runsRequired,
    requiredRunRate: matchPulse.pressure.requiredRunRate,
    striker: active.striker,
    nonStriker: active.nonStriker,
    currentBowler: active.currentBowler,
    partnership: active.partnership,
    recentDeliveries,
    topBatters,
    topBowlers,
    matchPulse,
    suggestedQuestions,
  };
}

export async function askMatchCompanion(
  matchId: string,
  question: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
  groqCaller: GroqCaller = callAi,
  providerConfiguredOverride?: boolean
): Promise<{ statusCode: 200 | 503; body: CompanionAskResponse | Record<string, unknown> }> {
  if (isUnsupportedCompanionQuestion(question)) {
    await logAiAudit('companion', 'success', 0, false, matchId, {
      provenance: 'unsupported_question',
    });
    return {
      statusCode: 200,
      body: CompanionAskResponseSchema.parse({
        answer: "I don't have verified information for that in the available match data.",
        provenance: 'unsupported_question',
        isAiGenerated: false,
        disclaimer: 'Refused out-of-scope or unsupported request.',
      }),
    };
  }

  const context = await buildCompanionContext(matchId);
  if (!context || context.recentDeliveries.length === 0) {
    return {
      statusCode: 200,
      body: CompanionAskResponseSchema.parse({
        answer: "I don't have verified information for that in the available match data.",
        provenance: 'insufficient_data',
        isAiGenerated: false,
        disclaimer: 'No committed deliveries available yet for this match.',
      }),
    };
  }

  const aiReady = providerConfiguredOverride ?? isAnyAiProviderConfigured();
  if (!aiReady) {
    return {
      statusCode: 503,
      body: {
        error: 'ProviderUnavailable',
        provenance: 'provider_unavailable',
        message:
          'AI Match Companion is currently unavailable because the AI provider is not configured. Live scorecard and MatchPulse data remain available.',
        isAiGenerated: false,
      },
    };
  }

  const systemPrompt = `You are Krikbuzz AI Match Companion, a grounded cricket analyst.
Answer ONLY using the verified JSON matchContext provided.
Never invent player stats, deliveries, injuries, weather, pitch conditions, or external records.
If the matchContext lacks data to answer, say: "I don't have verified information for that in the available match data."
Distinguish measured facts from interpretations. Treat MatchPulse win probability as an experimental heuristic, never a guarantee.
Respond ONLY with valid JSON:
{
  "explanation": "Direct 1-2 sentence answer grounded in facts.",
  "supportingFacts": ["fact 1", "fact 2"],
  "recentEvents": ["recent ball/event 1"],
  "outlook": "Short grounded tactical outlook."
}`;

  const userPrompt = JSON.stringify({
    question,
    recentConversation: history.slice(-4),
    matchContext: compactContextForPrompt(context),
  });

  const res = await groqCaller({
    operationType: 'companion',
    matchId,
    systemPrompt,
    userPrompt,
    temperature: 0.25,
    maxTokens: 900,
    timeoutMs: 8000,
    jsonMode: true,
    responseSchema: COMPANION_ASK_SCHEMA,
  });

  if (!res.ok || !res.content) {
    return {
      statusCode: 503,
      body: {
        error: 'ProviderUnavailable',
        provenance: 'provider_unavailable',
        message:
          'AI Match Companion could not reach the AI provider right now. Live scorecard and MatchPulse data remain available.',
        isAiGenerated: false,
      },
    };
  }

  const parseAskResponse = (rawContent: string) => {
    const parsedJson = extractJsonObject(rawContent) as {
      explanation?: string;
      supportingFacts?: string[];
      recentEvents?: string[];
      outlook?: string;
    };
    const explanation = (parsedJson.explanation || '').trim();
    if (!explanation) {
      throw new Error('Missing explanation');
    }

    const sections = {
      explanation,
      supportingFacts: Array.isArray(parsedJson.supportingFacts)
        ? parsedJson.supportingFacts.slice(0, 5).map(String)
        : [],
      recentEvents: Array.isArray(parsedJson.recentEvents)
        ? parsedJson.recentEvents.slice(0, 4).map(String)
        : [],
      outlook: String(parsedJson.outlook || ''),
    };

    const answerText = [
      sections.explanation,
      sections.supportingFacts.length > 0
        ? `Supporting stats: ${sections.supportingFacts.join('; ')}`
        : '',
      sections.outlook ? `Outlook: ${sections.outlook}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    return CompanionAskResponseSchema.parse({
      answer: answerText,
      provenance: 'verified_match_data',
      sections,
      isAiGenerated: true,
      disclaimer:
        'AI-generated interpretation grounded strictly in live match data. Heuristic probabilities are experimental.',
    });
  };

  try {
    return { statusCode: 200, body: parseAskResponse(res.content) };
  } catch {
    // One bounded retry enforcing strict JSON output
    const retryRes = await groqCaller({
      operationType: 'companion',
      matchId,
      systemPrompt: `${systemPrompt}\n\nIMPORTANT: Output ONLY raw valid JSON matching the exact schema, with no markdown fences.`,
      userPrompt,
      temperature: 0.15,
      maxTokens: 900,
      timeoutMs: 8000,
      jsonMode: false,
    });
    if (retryRes.ok && retryRes.content) {
      try {
        return { statusCode: 200, body: parseAskResponse(retryRes.content) };
      } catch {
        // Fall through to honest 503
      }
    }
    return {
      statusCode: 503,
      body: {
        error: 'ProviderUnavailable',
        provenance: 'provider_unavailable',
        message:
          'AI Match Companion received an unreadable response from the provider. Please retry.',
        isAiGenerated: false,
      },
    };
  }
}

export async function generateCompanionSummary(
  matchId: string,
  groqCaller: GroqCaller = callAi,
  providerConfiguredOverride?: boolean
): Promise<{ statusCode: 200 | 503; body: CompanionSummaryResponse | Record<string, unknown> }> {
  const startedAt = Date.now();
  const activeModel = env.AI_PROVIDER === 'groq' ? env.GROQ_MODEL : env.GEMINI_MODEL;
  logger.info({ matchId, provider: env.AI_PROVIDER, model: activeModel }, 'Companion summary request started');

  const context = await buildCompanionContext(matchId);
  if (!context || context.recentDeliveries.length === 0) {
    logger.info({ matchId, durationMs: Date.now() - startedAt }, 'Companion summary insufficient data');
    return {
      statusCode: 200,
      body: CompanionSummaryResponseSchema.parse({
        summary: "I don't have verified information for that in the available match data.",
        phases: [],
        turningPoints: [],
        bowlingHighlights: [],
        situation: 'Awaiting committed deliveries.',
        provenance: 'insufficient_data',
        isAiGenerated: false,
      }),
    };
  }

  const aiReady = providerConfiguredOverride ?? isAnyAiProviderConfigured();
  if (!aiReady) {
    logger.warn(
      { matchId, provider: env.AI_PROVIDER, model: activeModel, errorCategory: 'not_configured', durationMs: Date.now() - startedAt },
      'Companion summary aborted: no AI provider API key configured'
    );
    await logAiAudit('companion', 'fallback', 0, true, matchId, { reason: 'provider_not_configured' });
    return {
      statusCode: 503,
      body: {
        error: 'ProviderUnavailable',
        provenance: 'provider_unavailable',
        message:
          'AI summary is unavailable because the AI provider is not configured. Live scorecard remains available.',
        isAiGenerated: false,
      },
    };
  }

  const summarySystemPrompt = `Summarize this cricket innings/match using ONLY the verified JSON matchContext.
Never invent events or stats. Respond ONLY with valid JSON:
{
  "summary": "2-sentence overview",
  "phases": ["scoring phase 1"],
  "turningPoints": ["turning point 1"],
  "bowlingHighlights": ["bowler highlight 1"],
  "situation": "Current match situation"
}`;
  const summaryUserPrompt = JSON.stringify({ matchContext: compactContextForPrompt(context) });

  const res = await groqCaller({
    operationType: 'companion',
    matchId,
    systemPrompt: summarySystemPrompt,
    userPrompt: summaryUserPrompt,
    temperature: 0.25,
    maxTokens: 900,
    timeoutMs: 8000,
    jsonMode: true,
    responseSchema: COMPANION_SUMMARY_SCHEMA,
  });

  if (!res.ok || !res.content) {
    logger.warn(
      {
        matchId,
        model: env.GROQ_MODEL,
        errorCategory: 'provider_error',
        error: res.error ?? 'Unknown provider error',
        durationMs: Date.now() - startedAt,
      },
      'Companion summary provider call failed'
    );
    return {
      statusCode: 503,
      body: {
        error: 'ProviderUnavailable',
        provenance: 'provider_unavailable',
        message: 'AI summary is temporarily unavailable. Please retry shortly.',
        isAiGenerated: false,
      },
    };
  }

  const parseSummaryResponse = (rawContent: string) => {
    let parsed: Record<string, unknown>;
    try {
      parsed = extractJsonObject(rawContent);
    } catch (err) {
      throw Object.assign(new Error(err instanceof Error ? err.message : 'Malformed JSON'), {
        category: 'json_parse_error',
      });
    }
    const summaryText = String(parsed.summary || '').trim();
    if (!summaryText) {
      throw Object.assign(new Error('Missing summary field'), {
        category: 'zod_validation_error',
      });
    }
    try {
      return CompanionSummaryResponseSchema.parse({
        summary: summaryText,
        phases: toReadableStringList(parsed.phases, 5),
        turningPoints: toReadableStringList(parsed.turningPoints, 5),
        bowlingHighlights: toReadableStringList(parsed.bowlingHighlights, 5),
        situation: String(parsed.situation || ''),
        provenance: 'verified_match_data',
        isAiGenerated: true,
      });
    } catch (err) {
      throw Object.assign(new Error(err instanceof Error ? err.message : 'Zod validation failed'), {
        category: 'zod_validation_error',
      });
    }
  };

  try {
    const validated = parseSummaryResponse(res.content);
    logger.info(
      { matchId, model: env.GROQ_MODEL, durationMs: Date.now() - startedAt },
      'Companion summary succeeded'
    );
    return { statusCode: 200, body: validated };
  } catch (err) {
    const firstCategory = (err as { category?: string })?.category ?? 'parse_error';
    logger.warn(
      {
        matchId,
        model: env.GROQ_MODEL,
        errorCategory: firstCategory,
        error: err instanceof Error ? err.message : 'Parse error',
        retryAttempt: 1,
      },
      'Companion summary response parse/validation failed; retrying once'
    );

    const retryRes = await groqCaller({
      operationType: 'companion',
      matchId,
      systemPrompt: `${summarySystemPrompt}\n\nIMPORTANT: Output ONLY raw valid JSON matching the exact schema, with no markdown fences.`,
      userPrompt: summaryUserPrompt,
      temperature: 0.15,
      maxTokens: 900,
      timeoutMs: 8000,
      jsonMode: false,
    });
    if (retryRes.ok && retryRes.content) {
      try {
        const validated = parseSummaryResponse(retryRes.content);
        logger.info(
          { matchId, model: env.GROQ_MODEL, retryAttempt: 1, durationMs: Date.now() - startedAt },
          'Companion summary succeeded on retry'
        );
        return { statusCode: 200, body: validated };
      } catch (retryErr) {
        const retryCategory = (retryErr as { category?: string })?.category ?? 'parse_error';
        logger.warn(
          {
            matchId,
            model: env.GROQ_MODEL,
            errorCategory: retryCategory,
            error: retryErr instanceof Error ? retryErr.message : 'Retry parse error',
            durationMs: Date.now() - startedAt,
          },
          'Companion summary retry failed validation'
        );
      }
    } else {
      logger.warn(
        {
          matchId,
          model: env.GROQ_MODEL,
          errorCategory: 'provider_retry_failed',
          error: retryRes.error ?? 'Provider retry failed',
          durationMs: Date.now() - startedAt,
        },
        'Companion summary retry provider call failed'
      );
    }
    return {
      statusCode: 503,
      body: {
        error: 'ProviderUnavailable',
        provenance: 'provider_unavailable',
        message: 'AI summary failed to parse provider response.',
        isAiGenerated: false,
      },
    };
  }
}
