import { describe, it, expect } from 'vitest';
import {
  applyDelivery,
  computeFantasyPlayerIntelligence,
  createInitialMatchState,
  generateFantasyRecommendations,
  getDemoPlayerPool,
  validateFantasyTeam,
  type PulseBallRecord,
} from '../../packages/cricket-engine/src/index.js';

describe('XI Studio — Team Validation', () => {
  const pool = getDemoPlayerPool();
  const mum = pool.filter((p) => p.teamShortName === 'MUM');
  const blr = pool.filter((p) => p.teamShortName === 'BLR');

  // Valid 11: 6 MUM + 5 BLR with >=1 WK, >=3 BAT, >=1 AR, >=3 BOWL
  const validXI = [
    ...mum.slice(0, 6).map((p) => p.id), // 4 BAT + 2 WK
    ...blr.slice(6, 11).map((p) => p.id), // 2 AR + 3 BOWL
  ];

  it('accepts a valid 11-player XI with distinct C and VC', () => {
    const res = validateFantasyTeam(
      { playerIds: validXI, captainId: validXI[0], viceCaptainId: validXI[6] },
      pool
    );
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rejects too few, too many, duplicate, and unknown players', () => {
    expect(
      validateFantasyTeam(
        { playerIds: validXI.slice(0, 10), captainId: validXI[0], viceCaptainId: validXI[1] },
        pool
      ).valid
    ).toBe(false);

    expect(
      validateFantasyTeam(
        {
          playerIds: [...validXI, blr[0].id],
          captainId: validXI[0],
          viceCaptainId: validXI[1],
        },
        pool
      ).valid
    ).toBe(false);

    expect(
      validateFantasyTeam(
        {
          playerIds: [...validXI.slice(0, 10), validXI[0]],
          captainId: validXI[0],
          viceCaptainId: validXI[1],
        },
        pool
      ).valid
    ).toBe(false);

    expect(
      validateFantasyTeam(
        {
          playerIds: [...validXI.slice(0, 10), 'fake-player-id'],
          captainId: validXI[0],
          viceCaptainId: validXI[1],
        },
        pool
      ).valid
    ).toBe(false);
  });

  it('enforces max 7 per team and minimum role counts (WK, BAT, AR, BOWL)', () => {
    // 8 MUM + 3 BLR -> violates max 7 per team
    const eightFromMum = [
      ...mum.slice(0, 8).map((p) => p.id),
      ...blr.slice(8, 11).map((p) => p.id),
    ];
    const maxTeamRes = validateFantasyTeam(
      { playerIds: eightFromMum, captainId: eightFromMum[0], viceCaptainId: eightFromMum[1] },
      pool
    );
    expect(maxTeamRes.valid).toBe(false);
    expect(maxTeamRes.errors.some((e) => e.includes('Maximum 7'))).toBe(true);

    // Missing wicketkeeper (4 BAT + 2 AR + 3 BOWL from MUM/BLR without WK -> use 4 BAT + 4 AR + 3 BOWL)
    const noWk = [
      ...pool.filter((p) => p.role === 'batter').slice(0, 4).map((p) => p.id),
      ...pool.filter((p) => p.role === 'all_rounder').slice(0, 4).map((p) => p.id),
      ...pool.filter((p) => p.role === 'bowler').slice(0, 3).map((p) => p.id),
    ];
    const noWkRes = validateFantasyTeam(
      { playerIds: noWk, captainId: noWk[0], viceCaptainId: noWk[1] },
      pool
    );
    expect(noWkRes.valid).toBe(false);
    expect(noWkRes.errors.some((e) => e.includes('wicketkeeper'))).toBe(true);
  });

  it('rejects invalid or identical captain and vice-captain', () => {
    const sameCVC = validateFantasyTeam(
      { playerIds: validXI, captainId: validXI[0], viceCaptainId: validXI[0] },
      pool
    );
    expect(sameCVC.valid).toBe(false);
    expect(sameCVC.errors.some((e) => e.includes('different'))).toBe(true);

    const outsideCap = validateFantasyTeam(
      { playerIds: validXI, captainId: blr[0].id, viceCaptainId: validXI[1] },
      pool
    );
    expect(outsideCap.valid).toBe(false);
  });
});

describe('XI Studio — Player Intelligence & Recommendations', () => {
  it('handles zero-ball state safely and computes accurate batting/bowling stats', () => {
    const state0 = createInitialMatchState('demo', 0, 20);
    const emptyIntel = computeFantasyPlayerIntelligence(state0, []);
    expect(emptyIntel).toHaveLength(22);
    expect(emptyIntel[0].batting.strikeRate).toBeNull();
    expect(emptyIntel[0].bowling.economy).toBeNull();

    // Bowl 6 balls
    let state = state0;
    const balls: PulseBallRecord[] = [];
    for (let i = 0; i < 6; i++) {
      const res = applyDelivery(state, {
        runsBat: i === 0 ? 4 : 1,
        extras: 0,
        extraType: 'none',
        wicket: false,
        wicketType: 'none',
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

    const intel = computeFantasyPlayerIntelligence(state, balls);
    const opener = intel.find((p) => p.name === state0.innings1.striker)!;
    expect(opener.batting.hasData).toBe(true);
    expect(opener.batting.runs).toBeGreaterThan(0);
    expect(opener.batting.strikeRate).not.toBeNull();
  });

  it('produces deterministic, constraint-valid recommended and alternative XIs', () => {
    const pool = getDemoPlayerPool();
    const state0 = createInitialMatchState('demo', 0, 20);
    const intelEmpty = computeFantasyPlayerIntelligence(state0, []);

    const rec1 = generateFantasyRecommendations(intelEmpty, 0);
    const rec2 = generateFantasyRecommendations(intelEmpty, 0);

    expect(rec1).toEqual(rec2);
    expect(rec1.dataSufficiency).toBe('insufficient');

    const v1 = validateFantasyTeam(
      {
        playerIds: rec1.recommendedXI.map((p) => p.playerId),
        captainId: rec1.captain.playerId,
        viceCaptainId: rec1.viceCaptain.playerId,
      },
      pool
    );
    expect(v1.valid).toBe(true);

    const vAlt = validateFantasyTeam(
      {
        playerIds: rec1.alternativeXI.map((p) => p.playerId),
        captainId: rec1.alternativeXI[0].playerId,
        viceCaptainId: rec1.alternativeXI[1].playerId,
      },
      pool
    );
    expect(vAlt.valid).toBe(true);
  });
});
