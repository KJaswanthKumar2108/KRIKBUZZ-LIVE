import { and, eq, gt, gte, sql } from 'drizzle-orm';
import type { AskMatchResponse } from '@krikbuzz/shared';
import { formatOvers, getActiveInnings, type MatchEngineState } from '@krikbuzz/cricket-engine';
import { db } from '../../database/client.js';
import { balls, matchState } from '../../database/schema.js';
import { callGroq, isGroqConfigured, logAiAudit } from '../../services/groq.js';

export type QuestionIntent =
  | 'top_scorer'
  | 'current_batter'
  | 'wickets'
  | 'run_rate'
  | 'boundaries'
  | 'previous_over'
  | 'current_bowler'
  | 'partnership'
  | 'last_five_overs'
  | 'score'
  | 'unsupported';

export function classifyQuestion(question: string): QuestionIntent {
  const q = question.toLowerCase().trim();

  if (/\b(top\s*scorer|most\s*runs|leading\s*scorer|highest\s*scorer)\b/.test(q)) {
    return 'top_scorer';
  }
  if (/\b(previous\s*over|last\s*over)\b/.test(q)) {
    return 'previous_over';
  }
  if (/\b(last\s*(5|five)\s*overs)\b/.test(q)) {
    return 'last_five_overs';
  }
  if (/\b(partnership|stand)\b/.test(q)) {
    return 'partnership';
  }
  if (/\b(current\s*bowler|who\s*is\s*bowling|bowler)\b/.test(q)) {
    return 'current_bowler';
  }
  if (/\b(current\s*batter|striker|non[- ]striker|how\s*many\s*runs\s*has\s*(the\s*)?(current\s*)?batter)\b/.test(q)) {
    return 'current_batter';
  }
  if (/\b(boundar\w*|fours|sixes|4s|6s)\b/.test(q)) {
    return 'boundaries';
  }
  if (/\b(run\s*rate|crr|scoring\s*rate)\b/.test(q)) {
    return 'run_rate';
  }
  if (/\b(wicket|wickets|out)\b/.test(q)) {
    return 'wickets';
  }
  if (/\b(score|total\s*runs|target|overs|how\s*many\s*runs)\b/.test(q)) {
    return 'score';
  }

  return 'unsupported';
}

export async function answerMatchQuestion(
  matchId: string,
  question: string
): Promise<AskMatchResponse> {
  const intent = classifyQuestion(question);

  if (intent === 'unsupported') {
    await logAiAudit('ask_match', 'success', 0, false, matchId, {
      intent,
      provenance: 'unsupported_question',
    });
    return {
      answer:
        'I can only answer questions grounded in verified live match data such as top scorer, current batter, wickets, run rate, boundaries, previous over, current bowler, partnership, and last 5 overs.',
      provenance: 'unsupported_question',
    };
  }

  const stateRow = await db.query.matchState.findFirst({
    where: eq(matchState.matchId, matchId),
  });

  if (!stateRow) {
    return {
      answer: "I don't have enough verified match data to answer that yet.",
      provenance: 'insufficient_data',
    };
  }

  const engine = stateRow.engineState as MatchEngineState;
  const active = getActiveInnings(engine);
  const cycleStartSeq = engine.cycleStartSeq ?? 0;

  // Check if any deliveries have been bowled yet
  const [ballCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(balls)
    .where(and(eq(balls.matchId, matchId), gt(balls.seq, cycleStartSeq)));
  const totalMatchBalls = ballCountRow?.count ?? 0;

  if (totalMatchBalls === 0) {
    return {
      answer: "I don't have enough verified match data to answer that yet.",
      provenance: 'insufficient_data',
    };
  }

  let facts: Record<string, unknown> = {};
  let fallbackAnswer = '';

  switch (intent) {
    case 'top_scorer': {
      const batters = Object.values(active.batters).sort((a, b) => b.runs - a.runs);
      const top = batters[0];
      if (!top) {
        return {
          answer: "I don't have enough verified match data to answer that yet.",
          provenance: 'insufficient_data',
        };
      }
      facts = {
        innings: active.innings,
        player: top.name,
        runs: top.runs,
        balls: top.balls,
        fours: top.fours,
        sixes: top.sixes,
      };
      fallbackAnswer = `${top.name} is currently the top scorer in innings ${active.innings} with ${top.runs} runs from ${top.balls} balls.`;
      break;
    }

    case 'current_batter': {
      const striker = active.batters[active.striker];
      const nonStriker = active.batters[active.nonStriker];
      facts = {
        innings: active.innings,
        striker: striker ? { name: striker.name, runs: striker.runs, balls: striker.balls } : { name: active.striker, runs: 0, balls: 0 },
        nonStriker: nonStriker ? { name: nonStriker.name, runs: nonStriker.runs, balls: nonStriker.balls } : { name: active.nonStriker, runs: 0, balls: 0 },
      };
      fallbackAnswer = `${active.striker} is on strike with ${striker?.runs ?? 0} runs off ${striker?.balls ?? 0} balls, alongside ${active.nonStriker} (${nonStriker?.runs ?? 0} off ${nonStriker?.balls ?? 0}).`;
      break;
    }

    case 'wickets': {
      facts = {
        innings: active.innings,
        battingTeam: active.battingTeam,
        wickets: active.wickets,
        overs: formatOvers(active.legalBalls),
      };
      fallbackAnswer = `${active.wickets} wicket${active.wickets === 1 ? ' has' : 's have'} fallen in innings ${active.innings} (${active.battingTeam}: ${active.totalRuns}/${active.wickets} in ${formatOvers(active.legalBalls)} overs).`;
      break;
    }

    case 'run_rate': {
      const crr =
        active.legalBalls > 0 ? Number((active.totalRuns / (active.legalBalls / 6)).toFixed(2)) : 0;
      facts = {
        innings: active.innings,
        currentRunRate: crr,
        totalRuns: active.totalRuns,
        overs: formatOvers(active.legalBalls),
      };
      fallbackAnswer = `The current run rate in innings ${active.innings} is ${crr} runs per over (${active.totalRuns}/${active.wickets} in ${formatOvers(active.legalBalls)} overs).`;
      break;
    }

    case 'boundaries': {
      const [boundaryRow] = await db
        .select({
          fours: sql<number>`count(*) filter (where ${balls.runsBat} = 4)::int`,
          sixes: sql<number>`count(*) filter (where ${balls.runsBat} = 6)::int`,
        })
        .from(balls)
        .where(and(eq(balls.matchId, matchId), eq(balls.innings, active.innings), gt(balls.seq, cycleStartSeq)));

      const fours = boundaryRow?.fours ?? 0;
      const sixes = boundaryRow?.sixes ?? 0;
      facts = {
        innings: active.innings,
        fours,
        sixes,
        totalBoundaries: fours + sixes,
      };
      fallbackAnswer = `${fours + sixes} boundaries have been scored in innings ${active.innings} (${fours} fours and ${sixes} sixes).`;
      break;
    }

    case 'previous_over': {
      const currentOver = Math.floor(active.legalBalls / 6);
      if (currentOver <= 0) {
        return {
          answer: "I don't have enough verified match data to answer that yet.",
          provenance: 'insufficient_data',
        };
      }
      const prevOver = currentOver - 1;
      const [overRow] = await db
        .select({
          runs: sql<number>`coalesce(sum(${balls.totalRuns}), 0)::int`,
          wickets: sql<number>`count(*) filter (where ${balls.isWicket} = true)::int`,
        })
        .from(balls)
        .where(
          and(
            eq(balls.matchId, matchId),
            eq(balls.innings, active.innings),
            eq(balls.overNumber, prevOver),
            gt(balls.seq, cycleStartSeq)
          )
        );
      facts = {
        innings: active.innings,
        overNumber: prevOver + 1,
        runsScored: overRow?.runs ?? 0,
        wickets: overRow?.wickets ?? 0,
      };
      fallbackAnswer = `${overRow?.runs ?? 0} runs were scored in the previous over (over ${prevOver + 1}, with ${overRow?.wickets ?? 0} wicket(s)).`;
      break;
    }

    case 'current_bowler': {
      const bowlerStats = active.bowlers[active.currentBowler];
      facts = {
        innings: active.innings,
        bowler: active.currentBowler,
        overs: formatOvers(bowlerStats?.legalBalls ?? 0),
        runsConceded: bowlerStats?.runsConceded ?? 0,
        wickets: bowlerStats?.wickets ?? 0,
      };
      fallbackAnswer = `${active.currentBowler} is the current bowler with figures of ${bowlerStats?.wickets ?? 0}/${bowlerStats?.runsConceded ?? 0} in ${formatOvers(bowlerStats?.legalBalls ?? 0)} overs.`;
      break;
    }

    case 'partnership': {
      facts = {
        innings: active.innings,
        runs: active.partnership.runs,
        balls: active.partnership.balls,
        batter1: active.partnership.batter1,
        batter2: active.partnership.batter2,
      };
      fallbackAnswer = `The current partnership between ${active.partnership.batter1} and ${active.partnership.batter2} is ${active.partnership.runs} runs off ${active.partnership.balls} balls.`;
      break;
    }

    case 'last_five_overs': {
      const currentOver = Math.floor(active.legalBalls / 6);
      const startOver = Math.max(0, currentOver - 5);
      const [row] = await db
        .select({
          runs: sql<number>`coalesce(sum(${balls.totalRuns}), 0)::int`,
          wickets: sql<number>`count(*) filter (where ${balls.isWicket} = true)::int`,
        })
        .from(balls)
        .where(
          and(
            eq(balls.matchId, matchId),
            eq(balls.innings, active.innings),
            gte(balls.overNumber, startOver),
            gt(balls.seq, cycleStartSeq)
          )
        );
      facts = {
        innings: active.innings,
        fromOver: startOver + 1,
        toOver: currentOver + 1,
        runsScored: row?.runs ?? 0,
        wickets: row?.wickets ?? 0,
      };
      fallbackAnswer = `${row?.runs ?? 0} runs have been scored across the last ${Math.min(5, currentOver + 1)} overs (with ${row?.wickets ?? 0} wicket(s)).`;
      break;
    }

    case 'score': {
      facts = {
        innings: active.innings,
        battingTeam: active.battingTeam,
        totalRuns: active.totalRuns,
        wickets: active.wickets,
        overs: formatOvers(active.legalBalls),
        target: active.target,
      };
      fallbackAnswer = `${active.battingTeam} are ${active.totalRuns}/${active.wickets} after ${formatOvers(active.legalBalls)} overs in innings ${active.innings}${active.target ? ` (target: ${active.target})` : ''}.`;
      break;
    }
  }

  let answer = fallbackAnswer;
  if (isGroqConfigured()) {
    const res = await callGroq({
      operationType: 'ask_match',
      matchId,
      systemPrompt:
        'You are a grounded cricket match assistant. Answer the user question in 1-2 clear sentences using ONLY the verified JSON facts provided. Never invent any numbers, names, or external facts.',
      userPrompt: JSON.stringify({ question, facts }),
      temperature: 0.2,
      maxTokens: 110,
      timeoutMs: 10000,
    });

    if (res.ok && res.content) {
      answer = res.content;
    }
  } else {
    await logAiAudit('ask_match', 'fallback', 0, true, matchId, { intent });
  }

  return {
    answer,
    provenance: 'verified_match_data',
    facts,
  };
}
