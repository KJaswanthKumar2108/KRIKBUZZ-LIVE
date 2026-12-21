import { TEAM_A, TEAM_B } from './rosters.js';
import type {
  AppliedDeliveryResult,
  BatterStats,
  BowlerStats,
  DeliveryInput,
  InningsState,
  MatchEngineState,
} from './types.js';

export function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${overs}.${balls}`;
}

export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number((totalRuns / (legalBalls / 6)).toFixed(2));
}

export function isLegalDelivery(extraType: DeliveryInput['extraType']): boolean {
  return extraType !== 'wide' && extraType !== 'no_ball';
}

function createInitialInnings(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  battingLineup: string[],
  bowlingLineup: string[],
  target: number | null
): InningsState {
  const striker = battingLineup[0];
  const nonStriker = battingLineup[1];
  const currentBowler = bowlingLineup[0];

  const batters: Record<string, BatterStats> = {
    [striker]: { name: striker, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false },
    [nonStriker]: { name: nonStriker, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false },
  };

  const bowlers: Record<string, BowlerStats> = {
    [currentBowler]: {
      name: currentBowler,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    },
  };

  return {
    innings,
    battingTeam,
    bowlingTeam,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    striker,
    nonStriker,
    currentBowler,
    nextBatterIndex: 2,
    bowlerIndex: 0,
    battingLineup,
    bowlingLineup,
    batters,
    bowlers,
    partnership: {
      runs: 0,
      balls: 0,
      batter1: striker,
      batter2: nonStriker,
    },
    isCompleted: false,
  };
}

export function createInitialMatchState(
  matchId = 'demo',
  lastSeq = 0,
  maxOvers = 20
): MatchEngineState {
  const innings1 = createInitialInnings(
    1,
    TEAM_A.name,
    TEAM_B.name,
    TEAM_A.players,
    TEAM_B.bowlers,
    null
  );

  return {
    matchId,
    matchName: `${TEAM_A.name} vs ${TEAM_B.name} (Demo T20)`,
    maxOvers,
    lastSeq,
    cycleStartSeq: lastSeq,
    status: 'live',
    currentInnings: 1,
    innings1,
    innings2: null,
    winnerText: null,
  };
}

function cloneInnings(inn: InningsState): InningsState {
  return {
    ...inn,
    battingLineup: [...inn.battingLineup],
    bowlingLineup: [...inn.bowlingLineup],
    batters: Object.fromEntries(
      Object.entries(inn.batters).map(([k, v]) => [k, { ...v }])
    ),
    bowlers: Object.fromEntries(
      Object.entries(inn.bowlers).map(([k, v]) => [k, { ...v }])
    ),
    partnership: { ...inn.partnership },
  };
}

export function getActiveInnings(state: MatchEngineState): InningsState {
  if (state.currentInnings === 2 && state.innings2) {
    return state.innings2;
  }
  return state.innings1;
}

/**
 * Applies a single delivery to the match state deterministically.
 * Does NOT mutate the input state.
 * Note: `overRunsBeforeThisBall` can be passed to compute completedOverRuns accurately
 * when an over completes, or the caller can compute it from the DB.
 */
export function applyDelivery(
  prevState: MatchEngineState,
  input: DeliveryInput,
  currentOverRunsSoFar = 0
): AppliedDeliveryResult {
  const nextState: MatchEngineState = {
    ...prevState,
    innings1: cloneInnings(prevState.innings1),
    innings2: prevState.innings2 ? cloneInnings(prevState.innings2) : null,
  };

  // If the match was already completed, caller should have started a new loop
  // preserving lastSeq, or we auto-reset preserving lastSeq.
  if (nextState.status === 'completed') {
    const fresh = createInitialMatchState(nextState.matchId, nextState.lastSeq, nextState.maxOvers);
    return applyDelivery(fresh, input, 0);
  }

  const active =
    nextState.currentInnings === 2 && nextState.innings2
      ? nextState.innings2
      : nextState.innings1;

  const seq = nextState.lastSeq + 1;
  nextState.lastSeq = seq;

  const isLegal = isLegalDelivery(input.extraType);
  const overNumber = Math.floor(active.legalBalls / 6);
  const ballInOverBefore = active.legalBalls % 6;

  // Record who faced and bowled this ball
  const batterName = active.striker;
  const bowlerName = active.currentBowler;

  const runsBat = input.runsBat;
  const extras = input.extras;
  const totalRuns = runsBat + extras;

  // Ensure batter & bowler entries exist
  if (!active.batters[batterName]) {
    active.batters[batterName] = {
      name: batterName,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
    };
  }
  if (!active.bowlers[bowlerName]) {
    active.bowlers[bowlerName] = {
      name: bowlerName,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
  }

  const batterStats = active.batters[batterName];
  const bowlerStats = active.bowlers[bowlerName];

  // Update team total
  active.totalRuns += totalRuns;

  // Update batter stats (wides do not count as balls faced; no-balls count as balls faced)
  if (input.extraType !== 'wide') {
    batterStats.balls += 1;
  }
  batterStats.runs += runsBat;
  if (runsBat === 4) batterStats.fours += 1;
  if (runsBat === 6) batterStats.sixes += 1;

  // Update bowler stats (byes and leg-byes are not charged to bowler)
  const bowlerChargedRuns =
    input.extraType === 'bye' || input.extraType === 'leg_bye' ? 0 : totalRuns;
  bowlerStats.runsConceded += bowlerChargedRuns;
  if (input.extraType === 'wide') bowlerStats.wides += 1;
  if (input.extraType === 'no_ball') bowlerStats.noBalls += 1;

  // Update legal balls
  let ballInOver = ballInOverBefore;
  if (isLegal) {
    active.legalBalls += 1;
    bowlerStats.legalBalls += 1;
    ballInOver = ((active.legalBalls - 1) % 6) + 1;
  }

  // Partnership updates
  active.partnership.runs += totalRuns;
  if (isLegal) {
    active.partnership.balls += 1;
  }

  // Handle wicket
  let dismissedPlayer: string | null = null;
  if (input.wicket) {
    active.wickets += 1;
    dismissedPlayer = batterName;
    batterStats.isOut = true;
    batterStats.wicketType = input.wicketType;
    if (input.wicketType !== 'run_out') {
      bowlerStats.wickets += 1;
      batterStats.dismissedBy = bowlerName;
    }

    if (active.wickets < 10 && active.nextBatterIndex < active.battingLineup.length) {
      const incoming = active.battingLineup[active.nextBatterIndex];
      active.nextBatterIndex += 1;
      active.striker = incoming;
      active.batters[incoming] = {
        name: incoming,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
      };
      active.partnership = {
        runs: 0,
        balls: 0,
        batter1: incoming,
        batter2: active.nonStriker,
      };
    }
  } else {
    // Strike rotation on runs scored (excluding the 1-run wide/no-ball penalty itself;
    // running 1, 3, or odd byes/leg-byes rotates strike)
    const runsForStrikeRotation =
      input.extraType === 'bye' || input.extraType === 'leg_bye'
        ? runsBat + extras
        : input.extraType === 'wide'
          ? Math.max(0, extras - 1)
          : runsBat;

    if (runsForStrikeRotation % 2 === 1) {
      const tmp = active.striker;
      active.striker = active.nonStriker;
      active.nonStriker = tmp;
    }
  }

  // Check end-of-over (only when a legal delivery completes the 6th ball)
  const overCompleted = isLegal && active.legalBalls > 0 && active.legalBalls % 6 === 0;
  let completedOverNumber: number | null = null;
  let completedOverRuns: number | null = null;

  if (overCompleted) {
    completedOverNumber = overNumber;
    completedOverRuns = currentOverRunsSoFar + totalRuns;

    // Rotate strike at end of over
    const tmp = active.striker;
    active.striker = active.nonStriker;
    active.nonStriker = tmp;

    // Rotate bowler (never bowl consecutive overs)
    active.bowlerIndex = (active.bowlerIndex + 1) % active.bowlingLineup.length;
    const nextBowler = active.bowlingLineup[active.bowlerIndex];
    active.currentBowler = nextBowler;
    if (!active.bowlers[nextBowler]) {
      active.bowlers[nextBowler] = {
        name: nextBowler,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
      };
    }
  }

  // Check innings completion
  const maxLegalBalls = nextState.maxOvers * 6;
  let inningsCompleted = false;
  let completedInningsNumber: 1 | 2 | null = null;
  let matchCompleted = false;

  if (active.target !== null && active.totalRuns >= active.target) {
    active.isCompleted = true;
    active.completionReason = 'target_chased';
    inningsCompleted = true;
    completedInningsNumber = active.innings;
    matchCompleted = true;
    nextState.status = 'completed';
    nextState.winnerText = `${active.battingTeam} won by ${10 - active.wickets} wickets`;
  } else if (active.wickets >= 10) {
    active.isCompleted = true;
    active.completionReason = 'all_out';
    inningsCompleted = true;
    completedInningsNumber = active.innings;
  } else if (active.legalBalls >= maxLegalBalls) {
    active.isCompleted = true;
    active.completionReason = 'overs_completed';
    inningsCompleted = true;
    completedInningsNumber = active.innings;
  }

  // Transition from innings 1 to innings 2
  if (inningsCompleted && active.innings === 1) {
    const target = active.totalRuns + 1;
    nextState.currentInnings = 2;
    nextState.innings2 = createInitialInnings(
      2,
      TEAM_B.name,
      TEAM_A.name,
      TEAM_B.players,
      TEAM_A.bowlers,
      target
    );
  } else if (inningsCompleted && active.innings === 2 && !matchCompleted) {
    matchCompleted = true;
    nextState.status = 'completed';
    const target = active.target ?? 0;
    if (active.totalRuns === target - 1) {
      nextState.winnerText = 'Match Tied';
    } else {
      const margin = target - 1 - active.totalRuns;
      nextState.winnerText = `${active.bowlingTeam} won by ${margin} runs`;
    }
  }

  return {
    nextState,
    seq,
    innings: active.innings,
    overNumber,
    ballInOver,
    batter: batterName,
    bowler: bowlerName,
    runsBat,
    extras,
    totalRuns,
    extraType: input.extraType,
    isLegal,
    isWicket: input.wicket,
    wicketType: input.wicketType,
    dismissedPlayer,
    overCompleted,
    completedOverNumber,
    completedOverRuns,
    inningsCompleted,
    completedInningsNumber,
    matchCompleted,
    runRate: calculateRunRate(active.totalRuns, active.legalBalls),
  };
}
