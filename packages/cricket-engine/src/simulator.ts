import type { WicketType } from '@krikbuzz/shared';
import type { DeliveryInput, MatchEngineState } from './types.js';
import { getActiveInnings } from './engine.js';

/**
 * Generates a realistic, contextual T20 delivery based on match phase and batter/bowler state.
 */
export function generateWeightedDelivery(
  state: MatchEngineState,
  rng: () => number = Math.random
): DeliveryInput {
  const active = getActiveInnings(state);
  const oversCompleted = Math.floor(active.legalBalls / 6);
  const isPowerplay = oversCompleted < 6;
  const isDeathOvers = oversCompleted >= 15;

  // Chasing pressure adjusts aggression
  let aggressionBoost = 0;
  if (active.target !== null) {
    const ballsLeft = Math.max(1, state.maxOvers * 6 - active.legalBalls);
    const runsNeeded = Math.max(0, active.target - active.totalRuns);
    const reqRate = (runsNeeded / ballsLeft) * 6;
    if (reqRate > 10) aggressionBoost = 0.06;
  }

  const roll = rng();

  // Extras: ~5.5% (3.5% wide, 1% no_ball, 0.5% bye, 0.5% leg_bye)
  if (roll < 0.035) {
    return {
      runsBat: 0,
      extras: rng() < 0.15 ? 2 : 1,
      extraType: 'wide',
      wicket: false,
      wicketType: 'none',
    };
  }
  if (roll < 0.045) {
    const batRuns = rng() < 0.35 ? 4 : rng() < 0.6 ? 1 : 0;
    return {
      runsBat: batRuns,
      extras: 1,
      extraType: 'no_ball',
      wicket: false,
      wicketType: 'none',
    };
  }
  if (roll < 0.055) {
    return {
      runsBat: 0,
      extras: 1,
      extraType: rng() < 0.5 ? 'bye' : 'leg_bye',
      wicket: false,
      wicketType: 'none',
    };
  }

  // Wicket probability: ~4.5% normally, slightly higher in death overs
  const wicketThreshold = 0.055 + (isDeathOvers ? 0.062 : 0.042) + aggressionBoost * 0.3;
  if (roll < wicketThreshold) {
    const wicketTypes: WicketType[] = ['caught', 'bowled', 'lbw', 'run_out', 'stumped'];
    const wtRoll = rng();
    const wicketType: WicketType =
      wtRoll < 0.52
        ? 'caught'
        : wtRoll < 0.74
          ? 'bowled'
          : wtRoll < 0.88
            ? 'lbw'
            : wtRoll < 0.96
              ? 'run_out'
              : 'stumped';
    void wicketTypes;
    return {
      runsBat: 0,
      extras: 0,
      extraType: 'none',
      wicket: true,
      wicketType,
    };
  }

  // Scoring distribution (remaining ~90% of deliveries)
  const scoreRoll = rng();
  const boundaryBonus = (isPowerplay ? 0.04 : 0) + (isDeathOvers ? 0.07 : 0) + aggressionBoost;

  if (scoreRoll < 0.34 - boundaryBonus * 0.5) {
    return { runsBat: 0, extras: 0, extraType: 'none', wicket: false, wicketType: 'none' };
  }
  if (scoreRoll < 0.72 - boundaryBonus * 0.3) {
    return { runsBat: 1, extras: 0, extraType: 'none', wicket: false, wicketType: 'none' };
  }
  if (scoreRoll < 0.82) {
    return { runsBat: 2, extras: 0, extraType: 'none', wicket: false, wicketType: 'none' };
  }
  if (scoreRoll < 0.84) {
    return { runsBat: 3, extras: 0, extraType: 'none', wicket: false, wicketType: 'none' };
  }
  if (scoreRoll < 0.94 - boundaryBonus * 0.3) {
    return { runsBat: 4, extras: 0, extraType: 'none', wicket: false, wicketType: 'none' };
  }
  return { runsBat: 6, extras: 0, extraType: 'none', wicket: false, wicketType: 'none' };
}
