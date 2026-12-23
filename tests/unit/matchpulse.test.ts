import { describe, it, expect } from 'vitest';
import {
  applyDelivery,
  computeMatchPulseSnapshot,
  computeMomentumFromWindow,
  computeWinProbability,
  createInitialMatchState,
  type PulseBallRecord,
} from '../../packages/cricket-engine/src/index.js';

describe('MatchPulse AI — Win Probability Engine', () => {
  it('returns 50/50 at match start and always totals 100% across innings', () => {
    const start = computeWinProbability({
      innings: 1,
      battingTeam: 'Mumbai Mavericks',
      bowlingTeam: 'Bengaluru Blasters',
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      maxOvers: 20,
      target: null,
      momentumScore: 0,
      status: 'live',
    });
    expect(start.battingTeamPct).toBe(50);
    expect(start.bowlingTeamPct).toBe(50);
    expect(start.battingTeamPct + start.bowlingTeamPct).toBe(100);

    // Late 1st innings strong total (195/3 in 19 overs) favours batting team
    const lateStrong = computeWinProbability({
      innings: 1,
      battingTeam: 'Mumbai Mavericks',
      bowlingTeam: 'Bengaluru Blasters',
      totalRuns: 195,
      wickets: 3,
      legalBalls: 114,
      maxOvers: 20,
      target: null,
      momentumScore: 30,
      status: 'live',
    });
    expect(lateStrong.battingTeamPct).toBeGreaterThan(70);
    expect(lateStrong.battingTeamPct + lateStrong.bowlingTeamPct).toBe(100);
  });

  it('handles 2nd innings chases, target chased, all-out, and tied matches', () => {
    // Chasing team ahead of RRR with 8 wickets left
    const chaseAhead = computeWinProbability({
      innings: 2,
      battingTeam: 'Bengaluru Blasters',
      bowlingTeam: 'Mumbai Mavericks',
      totalRuns: 120,
      wickets: 2,
      legalBalls: 72,
      maxOvers: 20,
      target: 150,
      momentumScore: 25,
      status: 'live',
    });
    expect(chaseAhead.battingTeamPct).toBeGreaterThan(60);
    expect(chaseAhead.favouredTeam).toBe('Bengaluru Blasters');
    expect(chaseAhead.battingTeamPct + chaseAhead.bowlingTeamPct).toBe(100);

    // Target chased -> 100/0
    const won = computeWinProbability({
      innings: 2,
      battingTeam: 'Bengaluru Blasters',
      bowlingTeam: 'Mumbai Mavericks',
      totalRuns: 152,
      wickets: 4,
      legalBalls: 96,
      maxOvers: 20,
      target: 150,
      momentumScore: 40,
      status: 'completed',
    });
    expect(won.battingTeamPct).toBe(100);
    expect(won.bowlingTeamPct).toBe(0);

    // All out short -> 0/100
    const allOut = computeWinProbability({
      innings: 2,
      battingTeam: 'Bengaluru Blasters',
      bowlingTeam: 'Mumbai Mavericks',
      totalRuns: 130,
      wickets: 10,
      legalBalls: 98,
      maxOvers: 20,
      target: 150,
      momentumScore: -40,
      status: 'completed',
    });
    expect(allOut.battingTeamPct).toBe(0);
    expect(allOut.bowlingTeamPct).toBe(100);

    // Tied match -> 50/50, isTied = true
    const tied = computeWinProbability({
      innings: 2,
      battingTeam: 'Bengaluru Blasters',
      bowlingTeam: 'Mumbai Mavericks',
      totalRuns: 149,
      wickets: 10,
      legalBalls: 120,
      maxOvers: 20,
      target: 150,
      momentumScore: 0,
      status: 'completed',
    });
    expect(tied.battingTeamPct).toBe(50);
    expect(tied.bowlingTeamPct).toBe(50);
    expect(tied.isTied).toBe(true);
    expect(tied.favouredTeam).toBeNull();
  });

  it('guards against NaN, Infinity, and out-of-range inputs', () => {
    const safe = computeWinProbability({
      innings: 2,
      battingTeam: 'A',
      bowlingTeam: 'B',
      totalRuns: Number.NaN,
      wickets: 99,
      legalBalls: -5,
      maxOvers: 0,
      target: Number.POSITIVE_INFINITY,
      momentumScore: Number.NaN,
      status: 'live',
    });
    expect(Number.isFinite(safe.battingTeamPct)).toBe(true);
    expect(Number.isFinite(safe.bowlingTeamPct)).toBe(true);
    expect(safe.battingTeamPct + safe.bowlingTeamPct).toBe(100);
  });
});

describe('MatchPulse AI — Momentum & Snapshot', () => {
  it('detects consecutive boundaries and wicket-driven momentum shifts', () => {
    const twoBoundaries: PulseBallRecord[] = [
      {
        seq: 1,
        innings: 1,
        overNumber: 0,
        ballInOver: 1,
        batter: 'Aarav Sharma',
        bowler: 'Anirudh Acharya',
        runsBat: 4,
        extras: 0,
        totalRuns: 4,
        isLegal: true,
        isWicket: false,
      },
      {
        seq: 2,
        innings: 1,
        overNumber: 0,
        ballInOver: 2,
        batter: 'Aarav Sharma',
        bowler: 'Anirudh Acharya',
        runsBat: 6,
        extras: 0,
        totalRuns: 6,
        isLegal: true,
        isWicket: false,
      },
    ];
    const surge = computeMomentumFromWindow(twoBoundaries, 'Mumbai Mavericks', 'Bengaluru Blasters');
    expect(surge.score).toBeGreaterThan(20);
    expect(surge.trend).toBe('batting');
    expect(surge.explanation).toContain('two consecutive boundaries');

    const wicketBall: PulseBallRecord[] = [
      ...twoBoundaries,
      {
        seq: 3,
        innings: 1,
        overNumber: 0,
        ballInOver: 3,
        batter: 'Aarav Sharma',
        bowler: 'Anirudh Acharya',
        runsBat: 0,
        extras: 0,
        totalRuns: 0,
        isLegal: true,
        isWicket: true,
      },
    ];
    const wicketShift = computeMomentumFromWindow(wicketBall, 'Mumbai Mavericks', 'Bengaluru Blasters');
    expect(wicketShift.explanation).toContain('Bengaluru Blasters');
    expect(wicketShift.explanation).toContain('dismissed');
  });

  it('builds a progressive timeline without future lookahead', () => {
    let state = createInitialMatchState('demo', 0, 20);
    const balls: PulseBallRecord[] = [];
    for (let i = 0; i < 7; i++) {
      const res = applyDelivery(state, {
        runsBat: i === 6 ? 0 : 4,
        extras: 0,
        extraType: 'none',
        wicket: i === 6,
        wicketType: i === 6 ? 'bowled' : 'none',
      });
      state = res.nextState;
      balls.push({
        seq: res.seq,
        innings: res.innings,
        overNumber: res.overNumber,
        ballInOver: res.ballInOver,
        batter: res.batter,
        bowler: res.bowler,
        runsBat: res.runsBat,
        extras: res.extras,
        totalRuns: res.totalRuns,
        isLegal: res.isLegal,
        isWicket: res.isWicket,
      });
    }

    const snap = computeMatchPulseSnapshot(state, balls);
    expect(snap.winProbability.battingTeamPct + snap.winProbability.bowlingTeamPct).toBe(100);
    expect(snap.timeline.length).toBeGreaterThanOrEqual(2);
    expect(snap.keyMoments.some((m) => m.type === 'wicket')).toBe(true);
    expect(snap.highestSwing).not.toBeNull();
  });
});
