import type {
  MatchPulseMoment,
  MatchPulseSnapshot,
  MatchPulseTimelinePoint,
} from '@krikbuzz/shared';
import { calculateRunRate, formatOvers, getActiveInnings } from './engine.js';
import type { MatchEngineState } from './types.js';

export interface PulseBallRecord {
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
}

const MODEL_LABEL = 'Experimental heuristic estimate (not a trained ML or bookmaker model)';

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function logistic(z: number): number {
  if (!Number.isFinite(z)) return 0.5;
  return 1 / (1 + Math.exp(-clamp(z, -12, 12)));
}

export function computeWinProbability(params: {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  maxOvers: number;
  target: number | null;
  momentumScore: number;
  status: 'live' | 'completed';
}): {
  battingTeam: string;
  bowlingTeam: string;
  battingTeamPct: number;
  bowlingTeamPct: number;
  favouredTeam: string | null;
  isTied: boolean;
  modelLabel: string;
} {
  const maxLegalBalls = Math.max(6, (Number.isFinite(params.maxOvers) ? params.maxOvers : 20) * 6);
  const legalBalls = clamp(Math.floor(params.legalBalls || 0), 0, maxLegalBalls);
  const wickets = clamp(Math.floor(params.wickets || 0), 0, 10);
  const totalRuns = Math.max(0, Math.floor(params.totalRuns || 0));
  const wicketsRemaining = 10 - wickets;
  const ballsRemaining = Math.max(0, maxLegalBalls - legalBalls);
  const crr = calculateRunRate(totalRuns, legalBalls);
  const momentumAdj = clamp(params.momentumScore || 0, -100, 100) / 100;

  let battingTeamPct = 50;
  let isTied = false;

  if (params.innings === 1) {
    if (legalBalls === 0 && totalRuns === 0) {
      battingTeamPct = 50;
    } else {
      const parTotal = 165 * (maxLegalBalls / 120);
      const oversRemaining = ballsRemaining / 6;
      const wicketFactor = 0.52 + 0.48 * (wicketsRemaining / 10);
      const projected =
        ballsRemaining === 0 || wickets >= 10
          ? totalRuns
          : totalRuns + Math.max(crr, 6.5) * oversRemaining * wicketFactor;

      const z = (projected - parTotal) / 22 + momentumAdj * 0.25;
      battingTeamPct = Math.round(clamp(logistic(z) * 100, 10, 90));
    }
  } else {
    // 2nd Innings Chase
    const target = Math.max(1, Math.floor(params.target ?? totalRuns + 1));
    const runsRequired = Math.max(0, target - totalRuns);

    if (totalRuns >= target) {
      battingTeamPct = 100;
    } else if (wickets >= 10 || ballsRemaining === 0) {
      if (totalRuns === target - 1) {
        battingTeamPct = 50;
        isTied = true;
      } else {
        battingTeamPct = 0;
      }
    } else {
      const rrr = (runsRequired / ballsRemaining) * 6;
      const rateDiff = crr - rrr;
      const ballsFraction = ballsRemaining / maxLegalBalls;
      // More wickets and lower required rate favour chasing team
      const z =
        rateDiff * 0.26 +
        (wicketsRemaining - 5) * 0.28 +
        (ballsFraction > 0.5 ? 0 : (8.5 - rrr) * 0.12) +
        momentumAdj * 0.35;

      battingTeamPct = Math.round(clamp(logistic(z) * 100, 2, 98));
    }
  }

  const bowlingTeamPct = 100 - battingTeamPct;
  const favouredTeam = isTied
    ? null
    : battingTeamPct > bowlingTeamPct
      ? params.battingTeam
      : bowlingTeamPct > battingTeamPct
        ? params.bowlingTeam
        : null;

  return {
    battingTeam: params.battingTeam,
    bowlingTeam: params.bowlingTeam,
    battingTeamPct,
    bowlingTeamPct,
    favouredTeam,
    isTied,
    modelLabel: MODEL_LABEL,
  };
}

export function computeMomentumFromWindow(
  windowBalls: PulseBallRecord[],
  battingTeam: string,
  bowlingTeam: string
): {
  score: number;
  trend: 'batting' | 'bowling' | 'balanced';
  shiftLabel: string;
  recentRuns: number;
  recentWickets: number;
  recentBoundaries: number;
  recentRunRate: number;
  explanation: string;
} {
  if (windowBalls.length === 0) {
    return {
      score: 0,
      trend: 'balanced',
      shiftLabel: 'Balanced start',
      recentRuns: 0,
      recentWickets: 0,
      recentBoundaries: 0,
      recentRunRate: 0,
      explanation: 'Awaiting initial deliveries to establish match momentum.',
    };
  }

  const recentRuns = windowBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const recentWickets = windowBalls.filter((b) => b.isWicket).length;
  const recentBoundaries = windowBalls.filter((b) => b.runsBat === 4 || b.runsBat === 6).length;
  const dotBalls = windowBalls.filter((b) => b.isLegal && b.totalRuns === 0 && !b.isWicket).length;
  const recentRunRate = Number(((recentRuns / windowBalls.length) * 6).toFixed(2));

  const rawScore =
    (recentRunRate - 8) * 5.5 +
    recentBoundaries * 7.5 -
    recentWickets * 26 -
    dotBalls * 2;
  const score = Math.round(clamp(rawScore, -100, 100));

  const trend: 'batting' | 'bowling' | 'balanced' =
    score >= 15 ? 'batting' : score <= -15 ? 'bowling' : 'balanced';

  const latest = windowBalls[windowBalls.length - 1];
  const prev = windowBalls.length >= 2 ? windowBalls[windowBalls.length - 2] : null;
  const consecutiveBoundaries =
    (latest.runsBat === 4 || latest.runsBat === 6) &&
    prev !== null &&
    (prev.runsBat === 4 || prev.runsBat === 6);

  let shiftLabel = 'Balanced contest';
  let explanation = `Steady scoring at ${recentRunRate.toFixed(2)} RPO across the last ${windowBalls.length} deliveries.`;

  if (latest.isWicket) {
    shiftLabel = `Wicket swing to ${bowlingTeam}`;
    explanation = `Momentum shifted towards ${bowlingTeam} after ${latest.bowler} dismissed ${latest.batter}.`;
  } else if (consecutiveBoundaries) {
    shiftLabel = `Boundary surge for ${battingTeam}`;
    explanation = `Momentum shifted towards ${battingTeam} after two consecutive boundaries by ${latest.batter}.`;
  } else if (recentWickets >= 2) {
    shiftLabel = `Pressure from ${bowlingTeam}`;
    explanation = `${bowlingTeam} seized control with ${recentWickets} wickets in the last ${windowBalls.length} deliveries.`;
  } else if (recentBoundaries >= 3) {
    shiftLabel = `${battingTeam} accelerating`;
    explanation = `${battingTeam} built momentum with ${recentBoundaries} boundaries at ${recentRunRate.toFixed(2)} RPO.`;
  } else if (recentRunRate <= 5 && windowBalls.length >= 6) {
    shiftLabel = `Tight spell by ${bowlingTeam}`;
    explanation = `${bowlingTeam} squeezed scoring to ${recentRunRate.toFixed(2)} RPO over the last ${windowBalls.length} deliveries.`;
  }

  return {
    score,
    trend,
    shiftLabel,
    recentRuns,
    recentWickets,
    recentBoundaries,
    recentRunRate,
    explanation,
  };
}

export function computeMatchPulseSnapshot(
  engine: MatchEngineState,
  cycleBalls: PulseBallRecord[]
): MatchPulseSnapshot {
  const active = getActiveInnings(engine);
  const maxLegalBalls = Math.max(6, engine.maxOvers * 6);
  const ballsRemaining = Math.max(0, maxLegalBalls - active.legalBalls);
  const wicketsRemaining = Math.max(0, 10 - active.wickets);
  const currentRunRate = calculateRunRate(active.totalRuns, active.legalBalls);
  const runsRequired =
    active.target !== null ? Math.max(0, active.target - active.totalRuns) : null;
  const requiredRunRate =
    runsRequired !== null && ballsRemaining > 0
      ? Number(((runsRequired / ballsRemaining) * 6).toFixed(2))
      : null;

  const oversCompleted = Math.floor(active.legalBalls / 6);
  const stage: 'powerplay' | 'middle' | 'death' | 'completed' =
    engine.status === 'completed' || active.isCompleted
      ? 'completed'
      : oversCompleted < 6
        ? 'powerplay'
        : oversCompleted >= 15
          ? 'death'
          : 'middle';

  // Filter balls belonging to active innings for rolling momentum
  const activeInningsBalls = cycleBalls.filter((b) => b.innings === active.innings);
  const last12 = activeInningsBalls.slice(-12);
  const momentum = computeMomentumFromWindow(last12, active.battingTeam, active.bowlingTeam);

  const winProbability = computeWinProbability({
    innings: active.innings,
    battingTeam: active.battingTeam,
    bowlingTeam: active.bowlingTeam,
    totalRuns: active.totalRuns,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    maxOvers: engine.maxOvers,
    target: active.target,
    momentumScore: momentum.score,
    status: engine.status,
  });

  // Build progressive timeline & key moments from committed cycleBalls (no future lookahead)
  const timeline: MatchPulseTimelinePoint[] = [];
  const keyMoments: MatchPulseMoment[] = [];
  let highestSwing: MatchPulseSnapshot['highestSwing'] = null;

  const inn1Target = engine.innings2?.target ?? null;
  let runningRunsInn1 = 0;
  let runningWicketsInn1 = 0;
  let runningLegalInn1 = 0;
  let runningRunsInn2 = 0;
  let runningWicketsInn2 = 0;
  let runningLegalInn2 = 0;
  let prevProbInn1 = 50;
  let prevProbInn2 = 50;

  for (let i = 0; i < cycleBalls.length; i += 1) {
    const b = cycleBalls[i];
    const isInn2 = b.innings === 2;
    if (isInn2) {
      runningRunsInn2 += b.totalRuns;
      if (b.isWicket) runningWicketsInn2 += 1;
      if (b.isLegal) runningLegalInn2 += 1;
    } else {
      runningRunsInn1 += b.totalRuns;
      if (b.isWicket) runningWicketsInn1 += 1;
      if (b.isLegal) runningLegalInn1 += 1;
    }

    const rRuns = isInn2 ? runningRunsInn2 : runningRunsInn1;
    const rWickets = isInn2 ? runningWicketsInn2 : runningWicketsInn1;
    const rLegal = isInn2 ? runningLegalInn2 : runningLegalInn1;
    const overLabel = `${b.innings === 2 ? 'I2 ' : 'I1 '}${formatOvers(rLegal)}`;

    const winWindow = cycleBalls
      .slice(Math.max(0, i - 11), i + 1)
      .filter((x) => x.innings === b.innings);
    const bTeam = isInn2 ? (engine.innings2?.battingTeam ?? active.battingTeam) : engine.innings1.battingTeam;
    const bowlTeam = isInn2 ? (engine.innings2?.bowlingTeam ?? active.bowlingTeam) : engine.innings1.bowlingTeam;
    const momAtBall = computeMomentumFromWindow(winWindow, bTeam, bowlTeam);

    const probAtBall = computeWinProbability({
      innings: b.innings === 2 ? 2 : 1,
      battingTeam: bTeam,
      bowlingTeam: bowlTeam,
      totalRuns: rRuns,
      wickets: rWickets,
      legalBalls: rLegal,
      maxOvers: engine.maxOvers,
      target: isInn2 ? inn1Target : null,
      momentumScore: momAtBall.score,
      status: 'live',
    });

    const prevProb = isInn2 ? prevProbInn2 : prevProbInn1;
    const delta = probAtBall.battingTeamPct - prevProb;
    if (isInn2) prevProbInn2 = probAtBall.battingTeamPct;
    else prevProbInn1 = probAtBall.battingTeamPct;

    if (
      !highestSwing ||
      Math.abs(delta) > Math.abs(highestSwing.delta)
    ) {
      highestSwing = {
        seq: b.seq,
        overLabel,
        delta,
        description: `${b.bowler} to ${b.batter}: ${delta >= 0 ? '+' : ''}${delta}% shift for ${bTeam}`,
      };
    }

    const isOverEnd = b.isLegal && rLegal > 0 && rLegal % 6 === 0;
    const isLatest = i === cycleBalls.length - 1;

    if (isOverEnd || b.isWicket || isLatest) {
      timeline.push({
        seq: b.seq,
        innings: b.innings,
        overLabel,
        legalBalls: rLegal,
        battingTeamPct: probAtBall.battingTeamPct,
        bowlingTeamPct: probAtBall.bowlingTeamPct,
        momentumScore: momAtBall.score,
        totalRuns: rRuns,
        wickets: rWickets,
      });
    }

    if (b.isWicket) {
      keyMoments.push({
        seq: b.seq,
        innings: b.innings,
        over: b.overNumber,
        ballInOver: b.ballInOver,
        type: 'wicket',
        title: `Wicket: ${b.batter} dismissed by ${b.bowler}`,
        impact: 'bowling',
      });
    } else if (b.runsBat === 6 || b.runsBat === 4) {
      keyMoments.push({
        seq: b.seq,
        innings: b.innings,
        over: b.overNumber,
        ballInOver: b.ballInOver,
        type: 'boundary',
        title: `${b.runsBat === 6 ? 'Six' : 'Four'} by ${b.batter} off ${b.bowler}`,
        impact: 'batting',
      });
    } else if (isOverEnd) {
      keyMoments.push({
        seq: b.seq,
        innings: b.innings,
        over: b.overNumber,
        ballInOver: b.ballInOver,
        type: 'over_complete',
        title: `End of Over ${b.overNumber + 1} (${rRuns}/${rWickets})`,
        impact: 'neutral',
      });
    }
  }

  let explanation = momentum.explanation;
  if (engine.status === 'completed' && engine.winnerText) {
    explanation = `Match complete: ${engine.winnerText}.`;
  } else if (requiredRunRate !== null && ballsRemaining > 0) {
    explanation = `${momentum.explanation} Need ${runsRequired} off ${ballsRemaining} balls (RRR ${requiredRunRate.toFixed(2)}).`;
  }

  const observations: string[] = [explanation];
  if (momentum.recentWickets >= 2) {
    observations.push(`${momentum.recentWickets} wickets fell in the last ${last12.length} deliveries.`);
  }
  if (momentum.recentBoundaries >= 3) {
    observations.push(`High boundary frequency (${momentum.recentBoundaries} boundaries recently).`);
  }

  return {
    seq: engine.lastSeq,
    innings: active.innings,
    winProbability,
    momentum: {
      score: momentum.score,
      trend: momentum.trend,
      shiftLabel: momentum.shiftLabel,
      recentRuns: momentum.recentRuns,
      recentWickets: momentum.recentWickets,
      recentBoundaries: momentum.recentBoundaries,
      recentRunRate: momentum.recentRunRate,
    },
    pressure: {
      currentRunRate,
      requiredRunRate,
      wicketsRemaining,
      ballsRemaining,
      runsRequired,
      recentScoringRate: momentum.recentRunRate,
      stage,
    },
    explanation,
    keyMoments: keyMoments.slice(-10).reverse(),
    timeline: timeline.slice(-30),
    highestSwing,
    recentRuns: momentum.recentRuns,
    recentWickets: momentum.recentWickets,
    recentBoundaries: momentum.recentBoundaries,
    recentRunRate: momentum.recentRunRate,
    currentRunRate,
    requiredRunRate,
    ballsRemaining,
    observations,
    winProbabilityEstimate: {
      battingTeamPct: winProbability.battingTeamPct,
      bowlingTeamPct: winProbability.bowlingTeamPct,
      label: winProbability.modelLabel,
    },
  };
}
