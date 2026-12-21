import { describe, it, expect } from 'vitest';
import {
  applyDelivery,
  calculateRunRate,
  createInitialMatchState,
  formatOvers,
  getActiveInnings,
  isLegalDelivery,
} from '../../packages/cricket-engine/src/index.js';

describe('cricket-engine', () => {
  it('formats overs using legal balls, not decimal arithmetic', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(14 * 6 + 2)).toBe('14.2');
  });

  it('calculates run rate using legal balls', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(60, 36)).toBe(10);
    expect(calculateRunRate(45, 30)).toBe(9);
  });

  it('distinguishes legal and illegal deliveries', () => {
    expect(isLegalDelivery('none')).toBe(true);
    expect(isLegalDelivery('bye')).toBe(true);
    expect(isLegalDelivery('leg_bye')).toBe(true);
    expect(isLegalDelivery('wide')).toBe(false);
    expect(isLegalDelivery('no_ball')).toBe(false);
  });

  it('does not increment legal balls or over on wide and no-ball', () => {
    let state = createInitialMatchState('demo', 0, 20);
    const r1 = applyDelivery(state, {
      runsBat: 0,
      extras: 1,
      extraType: 'wide',
      wicket: false,
      wicketType: 'none',
    });
    expect(r1.isLegal).toBe(false);
    expect(r1.seq).toBe(1);
    expect(getActiveInnings(r1.nextState).legalBalls).toBe(0);
    expect(getActiveInnings(r1.nextState).totalRuns).toBe(1);
    expect(r1.overCompleted).toBe(false);

    const r2 = applyDelivery(r1.nextState, {
      runsBat: 4,
      extras: 1,
      extraType: 'no_ball',
      wicket: false,
      wicketType: 'none',
    });
    expect(r2.isLegal).toBe(false);
    expect(r2.seq).toBe(2);
    expect(getActiveInnings(r2.nextState).legalBalls).toBe(0);
    expect(getActiveInnings(r2.nextState).totalRuns).toBe(6);
  });

  it('counts byes and leg-byes as legal deliveries and rotates strike on odd runs', () => {
    const state = createInitialMatchState('demo', 0, 20);
    const initialStriker = state.innings1.striker;
    const initialNonStriker = state.innings1.nonStriker;

    const r1 = applyDelivery(state, {
      runsBat: 0,
      extras: 1,
      extraType: 'leg_bye',
      wicket: false,
      wicketType: 'none',
    });

    expect(r1.isLegal).toBe(true);
    expect(getActiveInnings(r1.nextState).legalBalls).toBe(1);
    expect(getActiveInnings(r1.nextState).striker).toBe(initialNonStriker);
    expect(getActiveInnings(r1.nextState).nonStriker).toBe(initialStriker);
  });

  it('rotates strike on odd runs and at end of over, and changes bowler', () => {
    let state = createInitialMatchState('demo', 0, 20);
    const openingBowler = state.innings1.currentBowler;

    // 6 dot balls
    for (let i = 0; i < 6; i++) {
      const res = applyDelivery(state, {
        runsBat: 0,
        extras: 0,
        extraType: 'none',
        wicket: false,
        wicketType: 'none',
      });
      state = res.nextState;
      if (i === 5) {
        expect(res.overCompleted).toBe(true);
        expect(res.completedOverNumber).toBe(0);
      } else {
        expect(res.overCompleted).toBe(false);
      }
    }

    expect(state.innings1.legalBalls).toBe(6);
    expect(state.innings1.currentBowler).not.toBe(openingBowler);
    // Strike rotated at end of over
    expect(state.innings1.striker).toBe(state.innings1.battingLineup[1]);
  });

  it('processes wickets and brings in next batter', () => {
    const state = createInitialMatchState('demo', 0, 20);
    const outBatter = state.innings1.striker;
    const res = applyDelivery(state, {
      runsBat: 0,
      extras: 0,
      extraType: 'none',
      wicket: true,
      wicketType: 'bowled',
    });

    expect(res.isWicket).toBe(true);
    expect(res.dismissedPlayer).toBe(outBatter);
    expect(res.nextState.innings1.wickets).toBe(1);
    expect(res.nextState.innings1.batters[outBatter].isOut).toBe(true);
    expect(res.nextState.innings1.striker).toBe(state.innings1.battingLineup[2]);
  });

  it('transitions from innings 1 to innings 2 without resetting seq', () => {
    let state = createInitialMatchState('demo', 100, 1); // 1-over match for fast test
    for (let i = 0; i < 6; i++) {
      const res = applyDelivery(state, {
        runsBat: i === 0 ? 4 : 1,
        extras: 0,
        extraType: 'none',
        wicket: false,
        wicketType: 'none',
      });
      state = res.nextState;
      if (i === 5) {
        expect(res.inningsCompleted).toBe(true);
        expect(res.completedInningsNumber).toBe(1);
      }
    }

    expect(state.lastSeq).toBe(106);
    expect(state.currentInnings).toBe(2);
    expect(state.innings2).not.toBeNull();
    expect(state.innings2?.target).toBe(10); // 4 + 1*5 + 1 = 10
    expect(state.innings2?.legalBalls).toBe(0);
  });

  it('completes match on target chase and preserves seq when looping', () => {
    let state = createInitialMatchState('demo', 50, 1);
    // Finish innings 1 with 6 runs (target 7)
    for (let i = 0; i < 6; i++) {
      state = applyDelivery(state, {
        runsBat: 1,
        extras: 0,
        extraType: 'none',
        wicket: false,
        wicketType: 'none',
      }).nextState;
    }
    expect(state.currentInnings).toBe(2);
    expect(state.innings2?.target).toBe(7);

    // Chase with a 6 and a 1
    state = applyDelivery(state, {
      runsBat: 6,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    }).nextState;
    const winRes = applyDelivery(state, {
      runsBat: 1,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });

    expect(winRes.matchCompleted).toBe(true);
    expect(winRes.nextState.status).toBe('completed');
    expect(winRes.nextState.lastSeq).toBe(58);

    // Next delivery loops into a new match while keeping seq monotonically increasing
    const loopRes = applyDelivery(winRes.nextState, {
      runsBat: 4,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    expect(loopRes.seq).toBe(59);
    expect(loopRes.nextState.status).toBe('live');
    expect(loopRes.nextState.currentInnings).toBe(1);
  });
});
