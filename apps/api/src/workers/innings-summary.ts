import { formatOvers, type InningsState } from '@krikbuzz/cricket-engine';
import { db } from '../database/client.js';
import { inningsSummaries } from '../database/schema.js';
import { callGroq, isGroqConfigured, logAiAudit } from '../services/groq.js';
import { logger } from '../utils/logger.js';

export async function generateInningsSummary(
  matchId: string,
  inningsState: InningsState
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

    if (isGroqConfigured()) {
      const res = await callGroq({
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
        maxTokens: 120,
        timeoutMs: 5000,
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

    await db
      .insert(inningsSummaries)
      .values({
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
      })
      .onConflictDoNothing();
  } catch (err) {
    logger.error({ err, matchId, innings: inningsState.innings }, 'Failed to generate innings summary');
  }
}
