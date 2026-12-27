import { formatOvers, type InningsState } from '@krikbuzz/cricket-engine';
import { db } from '../database/client.js';
import { inningsSummaries } from '../database/schema.js';
import { logAiAudit, type GroqCompletionOptions, type GroqCompletionResult } from '../services/groq.js';
import { callAi, isAnyAiProviderConfigured } from '../services/ai.js';
import { logger } from '../utils/logger.js';

export interface InningsSummaryDeps {
  groqCaller?: (opts: GroqCompletionOptions) => Promise<GroqCompletionResult>;
  isConfigured?: () => boolean;
  persistSummary?: (row: {
    matchId: string;
    innings: number;
    battingTeam: string;
    totalRuns: number;
    wickets: number;
    overs: string;
    summaryText: string;
    highlights: string[];
    battingStats: unknown;
    bowlingStats: unknown;
    source: 'llm' | 'fallback';
  }) => Promise<void>;
}

export async function generateInningsSummary(
  matchId: string,
  inningsState: InningsState,
  deps: InningsSummaryDeps = {}
): Promise<void> {
  try {
    const batters = Object.values(inningsState.batters)
      .sort((a, b) => b.runs - a.runs)
      .slice(0, 6);
    const bowlers = Object.values(inningsState.bowlers)
      .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
      .slice(0, 5);

    const topBatter = batters[0];
    const topBowler = bowlers[0];
    const overs = formatOvers(inningsState.legalBalls);

    const highlights: string[] = [
      `${inningsState.battingTeam} posted ${inningsState.totalRuns}/${inningsState.wickets} in ${overs} overs.`,
    ];
    if (topBatter) {
      highlights.push(
        `Top scorer: ${topBatter.name} with ${topBatter.runs} runs off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
      );
    }
    if (topBowler) {
      highlights.push(
        `Pick of the bowlers: ${topBowler.name} with ${topBowler.wickets}/${topBowler.runsConceded} in ${formatOvers(topBowler.legalBalls)} overs.`
      );
    }

    let summaryText = highlights.join(' ');
    let source: 'llm' | 'fallback' = 'fallback';

    const configured = (deps.isConfigured ?? isAnyAiProviderConfigured)();
    const aiCaller = deps.groqCaller ?? callAi;

    if (configured) {
      const res = await aiCaller({
        operationType: 'innings_summary',
        matchId,
        systemPrompt:
          'Summarize this completed cricket innings in 2 concise sentences using ONLY the provided statistics. Never invent any numbers or events.',
        userPrompt: JSON.stringify({
          battingTeam: inningsState.battingTeam,
          bowlingTeam: inningsState.bowlingTeam,
          totalRuns: inningsState.totalRuns,
          wickets: inningsState.wickets,
          overs,
          topBatters: batters.slice(0, 3),
          topBowlers: bowlers.slice(0, 3),
        }),
        temperature: 0.3,
        maxTokens: 250,
        timeoutMs: 6000,
      });

      if (res.ok && res.content) {
        summaryText = res.content;
        source = 'llm';
      }
    } else {
      await logAiAudit('innings_summary', 'fallback', 0, true, matchId, {
        innings: inningsState.innings,
      });
    }

    const record = {
      matchId,
      innings: inningsState.innings,
      battingTeam: inningsState.battingTeam,
      totalRuns: inningsState.totalRuns,
      wickets: inningsState.wickets,
      overs,
      summaryText,
      highlights,
      battingStats: batters,
      bowlingStats: bowlers,
      source,
    };

    if (deps.persistSummary) {
      await deps.persistSummary(record);
    } else {
      await db
        .insert(inningsSummaries)
        .values(record)
        .onConflictDoNothing();
    }
  } catch (err) {
    logger.error({ err, matchId, innings: inningsState.innings }, 'Failed to generate innings summary');
  }
}
