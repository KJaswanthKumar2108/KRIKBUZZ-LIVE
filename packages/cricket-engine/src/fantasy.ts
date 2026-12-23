import {
  FANTASY_RULES_DEFAULT,
  type FantasyRole,
  type FantasyRulesConfig,
} from '@krikbuzz/shared';
import { formatOvers } from './engine.js';
import type { PulseBallRecord } from './matchpulse.js';
import { getDemoPlayerPool, type DemoPlayerProfile } from './rosters.js';
import type { MatchEngineState } from './types.js';

export interface FantasyPlayerIntelligence {
  id: string;
  name: string;
  role: FantasyRole;
  teamName: string;
  teamShortName: string;
  dataProvenance: 'demo_simulated';
  matchInvolvement: boolean;
  trend: 'rising' | 'steady' | 'quiet' | 'unavailable';
  batting: {
    hasData: boolean;
    runs: number;
    balls: number;
    strikeRate: number | null;
    fours: number;
    sixes: number;
    recentRuns: number;
  };
  bowling: {
    hasData: boolean;
    legalBalls: number;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number | null;
    recentWickets: number;
  };
}

export interface FantasyTeamValidationResult {
  valid: boolean;
  errors: string[];
  counts: {
    total: number;
    byRole: Record<FantasyRole, number>;
    byTeam: Record<string, number>;
  };
}

export interface RecommendedPlayerItem {
  playerId: string;
  name: string;
  role: FantasyRole;
  teamShortName: string;
  reason: string;
  score: number;
}

export interface FantasyRecommendationResult {
  dataSufficiency: 'sufficient' | 'insufficient';
  disclaimer: string;
  recommendedXI: RecommendedPlayerItem[];
  alternativeXI: RecommendedPlayerItem[];
  captain: { playerId: string; name: string; teamShortName: string; reason: string };
  viceCaptain: { playerId: string; name: string; teamShortName: string; reason: string };
  balanceAnalysis: {
    byRole: Record<FantasyRole, number>;
    byTeam: Record<string, number>;
    summary: string;
  };
}

export function validateFantasyTeam(
  input: {
    playerIds: string[];
    captainId: string;
    viceCaptainId: string;
  },
  playerPool: DemoPlayerProfile[],
  rules: FantasyRulesConfig = FANTASY_RULES_DEFAULT
): FantasyTeamValidationResult {
  const errors: string[] = [];
  const poolMap = new Map(playerPool.map((p) => [p.id, p]));

  const uniqueIds = Array.from(new Set(input.playerIds));
  if (uniqueIds.length !== input.playerIds.length) {
    errors.push('Duplicate players are not allowed in the same XI.');
  }

  const resolvedPlayers: DemoPlayerProfile[] = [];
  for (const id of uniqueIds) {
    const found = poolMap.get(id);
    if (!found) {
      errors.push(`Unknown or ineligible player ID: ${id}`);
    } else {
      resolvedPlayers.push(found);
    }
  }

  if (input.playerIds.length !== rules.teamSize) {
    errors.push(`Select exactly ${rules.teamSize} players (currently ${input.playerIds.length}).`);
  }

  const byRole: Record<FantasyRole, number> = {
    wicketkeeper: 0,
    batter: 0,
    all_rounder: 0,
    bowler: 0,
  };
  const byTeam: Record<string, number> = {};

  for (const p of resolvedPlayers) {
    byRole[p.role] += 1;
    byTeam[p.teamShortName] = (byTeam[p.teamShortName] ?? 0) + 1;
  }

  const poolTeams = Array.from(new Set(playerPool.map((p) => p.teamShortName)));
  for (const team of poolTeams) {
    const count = byTeam[team] ?? 0;
    if (count > rules.maxPerTeam) {
      errors.push(`Maximum ${rules.maxPerTeam} players allowed from ${team} (currently ${count}).`);
    }
    if (resolvedPlayers.length === rules.teamSize && count === 0) {
      errors.push(`Select at least 1 player from ${team}.`);
    }
  }

  if (byRole.wicketkeeper < rules.minWicketkeepers) {
    errors.push(`Select at least ${rules.minWicketkeepers} wicketkeeper.`);
  }
  if (byRole.batter < rules.minBatters) {
    errors.push(`Select at least ${rules.minBatters} batters.`);
  }
  if (byRole.all_rounder < rules.minAllRounders) {
    errors.push(`Select at least ${rules.minAllRounders} all-rounder.`);
  }
  if (byRole.bowler < rules.minBowlers) {
    errors.push(`Select at least ${rules.minBowlers} bowlers.`);
  }

  if (!uniqueIds.includes(input.captainId)) {
    errors.push('Captain must be one of the 11 selected players.');
  }
  if (!uniqueIds.includes(input.viceCaptainId)) {
    errors.push('Vice-captain must be one of the 11 selected players.');
  }
  if (input.captainId && input.viceCaptainId && input.captainId === input.viceCaptainId) {
    errors.push('Captain and vice-captain must be different players.');
  }

  return {
    valid: errors.length === 0,
    errors,
    counts: {
      total: resolvedPlayers.length,
      byRole,
      byTeam,
    },
  };
}

export function computeFantasyPlayerIntelligence(
  engine: MatchEngineState | null,
  cycleBalls: PulseBallRecord[],
  playerPool: DemoPlayerProfile[] = getDemoPlayerPool()
): FantasyPlayerIntelligence[] {
  const recentWindow = cycleBalls.slice(-18);

  return playerPool.map((p) => {
    let runs = 0;
    let balls = 0;
    let fours = 0;
    let sixes = 0;
    let legalBallsBowled = 0;
    let runsConceded = 0;
    let wickets = 0;

    if (engine) {
      const inningsList = [engine.innings1, ...(engine.innings2 ? [engine.innings2] : [])];
      for (const inn of inningsList) {
        const bStats = inn.batters[p.name];
        if (bStats) {
          runs += bStats.runs;
          balls += bStats.balls;
          fours += bStats.fours;
          sixes += bStats.sixes;
        }
        const bowlStats = inn.bowlers[p.name];
        if (bowlStats) {
          legalBallsBowled += bowlStats.legalBalls;
          runsConceded += bowlStats.runsConceded;
          wickets += bowlStats.wickets;
        }
      }
    }

    const recentRuns = recentWindow
      .filter((b) => b.batter === p.name)
      .reduce((sum, b) => sum + b.runsBat, 0);
    const recentWickets = recentWindow.filter((b) => b.bowler === p.name && b.isWicket).length;

    const hasBatting = balls > 0;
    const hasBowling = legalBallsBowled > 0;
    const strikeRate =
      hasBatting && Number.isFinite(runs / balls)
        ? Number(((runs / balls) * 100).toFixed(1))
        : null;
    const economy =
      hasBowling && Number.isFinite(runsConceded / (legalBallsBowled / 6))
        ? Number((runsConceded / (legalBallsBowled / 6)).toFixed(2))
        : null;

    const matchInvolvement = hasBatting || hasBowling;
    let trend: FantasyPlayerIntelligence['trend'] = 'unavailable';
    if (matchInvolvement) {
      if (recentRuns >= 14 || recentWickets >= 1 || wickets >= 2 || runs >= 30) {
        trend = 'rising';
      } else if (runs >= 10 || wickets >= 1 || balls >= 6 || legalBallsBowled >= 6) {
        trend = 'steady';
      } else {
        trend = 'quiet';
      }
    }

    return {
      id: p.id,
      name: p.name,
      role: p.role,
      teamName: p.teamName,
      teamShortName: p.teamShortName,
      dataProvenance: 'demo_simulated',
      matchInvolvement,
      trend,
      batting: {
        hasData: hasBatting,
        runs,
        balls,
        strikeRate,
        fours,
        sixes,
        recentRuns,
      },
      bowling: {
        hasData: hasBowling,
        legalBalls: legalBallsBowled,
        overs: formatOvers(legalBallsBowled),
        runsConceded,
        wickets,
        economy,
        recentWickets,
      },
    };
  });
}

function scorePlayerDeterministically(
  p: FantasyPlayerIntelligence,
  hasSufficientData: boolean
): { score: number; reason: string } {
  if (!hasSufficientData) {
    const roleBase: Record<FantasyRole, number> = {
      all_rounder: 14,
      wicketkeeper: 12,
      batter: 11,
      bowler: 11,
    };
    return {
      score: roleBase[p.role],
      reason: `Selected for balanced ${p.role.replace('_', ' ')} coverage (insufficient live deliveries for form ranking).`,
    };
  }

  const batScore =
    p.batting.runs * 1.0 +
    p.batting.fours * 1.5 +
    p.batting.sixes * 2.5 +
    p.batting.recentRuns * 0.4;
  const bowlScore =
    p.bowling.wickets * 22 +
    p.bowling.recentWickets * 6 +
    (p.bowling.economy !== null && p.bowling.legalBalls >= 6
      ? Math.max(0, 9 - p.bowling.economy) * 2
      : 0);

  const total = Number((batScore + bowlScore + (p.matchInvolvement ? 3 : 0)).toFixed(2));

  let reason = `Selected for balanced ${p.role.replace('_', ' ')} depth.`;
  if (p.role === 'all_rounder' && p.batting.hasData && p.bowling.hasData) {
    reason = 'Selected for all-round contribution with both bat and ball.';
  } else if (p.bowling.wickets >= 1) {
    reason = `Selected for recorded bowling impact (${p.bowling.wickets} wkt${p.bowling.wickets > 1 ? 's' : ''}).`;
  } else if (p.batting.runs >= 20) {
    reason = `Selected for recorded batting consistency (${p.batting.runs} runs off ${p.batting.balls}b).`;
  } else if (p.role === 'bowler') {
    reason = 'Selected to balance the bowling attack.';
  }

  return { score: total, reason };
}

function buildValidXI(
  ranked: Array<{ player: FantasyPlayerIntelligence; score: number; reason: string }>,
  rules: FantasyRulesConfig,
  skipTopInEachRole = false
): RecommendedPlayerItem[] {
  const selected: RecommendedPlayerItem[] = [];
  const selectedIds = new Set<string>();
  const teamCounts: Record<string, number> = {};

  const canAdd = (p: FantasyPlayerIntelligence) =>
    !selectedIds.has(p.id) &&
    selected.length < rules.teamSize &&
    (teamCounts[p.teamShortName] ?? 0) < rules.maxPerTeam;

  const addPlayer = (item: { player: FantasyPlayerIntelligence; score: number; reason: string }) => {
    selected.push({
      playerId: item.player.id,
      name: item.player.name,
      role: item.player.role,
      teamShortName: item.player.teamShortName,
      reason: item.reason,
      score: item.score,
    });
    selectedIds.add(item.player.id);
    teamCounts[item.player.teamShortName] = (teamCounts[item.player.teamShortName] ?? 0) + 1;
  };

  const roleMinimums: Array<[FantasyRole, number]> = [
    ['wicketkeeper', rules.minWicketkeepers],
    ['batter', rules.minBatters],
    ['all_rounder', rules.minAllRounders],
    ['bowler', rules.minBowlers],
  ];

  // Phase 1: Satisfy minimum role requirements
  for (const [role, minCount] of roleMinimums) {
    const candidates = ranked.filter((r) => r.player.role === role);
    const ordered =
      skipTopInEachRole && candidates.length > minCount
        ? [...candidates.slice(1), candidates[0]]
        : candidates;

    let added = 0;
    for (const cand of ordered) {
      if (added >= minCount) break;
      if (canAdd(cand.player)) {
        addPlayer(cand);
        added += 1;
      }
    }
  }

  // Phase 2: Fill remaining slots up to teamSize ensuring both teams are represented
  const fillCandidates = skipTopInEachRole
    ? [...ranked.slice(2), ...ranked.slice(0, 2)]
    : ranked;

  for (const cand of fillCandidates) {
    if (selected.length >= rules.teamSize) break;
    if (canAdd(cand.player)) {
      addPlayer(cand);
    }
  }

  return selected;
}

export function generateFantasyRecommendations(
  players: FantasyPlayerIntelligence[],
  totalRecordedBalls: number,
  rules: FantasyRulesConfig = FANTASY_RULES_DEFAULT
): FantasyRecommendationResult {
  const hasSufficientData = totalRecordedBalls >= 6;

  const ranked = players
    .map((player) => {
      const { score, reason } = scorePlayerDeterministically(player, hasSufficientData);
      return { player, score, reason };
    })
    .sort((a, b) => b.score - a.score || a.player.id.localeCompare(b.player.id));

  const recommendedXI = buildValidXI(ranked, rules, false);
  const alternativeXI = buildValidXI(ranked, rules, true);

  const cap = recommendedXI[0];
  const vc = recommendedXI[1] ?? recommendedXI[0];

  const byRole: Record<FantasyRole, number> = {
    wicketkeeper: 0,
    batter: 0,
    all_rounder: 0,
    bowler: 0,
  };
  const byTeam: Record<string, number> = {};
  for (const p of recommendedXI) {
    byRole[p.role] += 1;
    byTeam[p.teamShortName] = (byTeam[p.teamShortName] ?? 0) + 1;
  }

  return {
    dataSufficiency: hasSufficientData ? 'sufficient' : 'insufficient',
    disclaimer:
      'Experimental heuristic recommendation grounded in demo match data. Not a trained ML model and does not guarantee fantasy points.',
    recommendedXI,
    alternativeXI,
    captain: {
      playerId: cap.playerId,
      name: cap.name,
      teamShortName: cap.teamShortName,
      reason: hasSufficientData
        ? `Captain recommendation based on leading recorded match impact (${cap.score} pts index).`
        : 'Captain recommendation based on primary all-round/top-order role.',
    },
    viceCaptain: {
      playerId: vc.playerId,
      name: vc.name,
      teamShortName: vc.teamShortName,
      reason: hasSufficientData
        ? `Vice-captain recommendation for strong secondary contribution (${vc.score} pts index).`
        : 'Vice-captain recommendation for balanced leadership coverage.',
    },
    balanceAnalysis: {
      byRole,
      byTeam,
      summary: hasSufficientData
        ? `Balanced ${recommendedXI.length}-player XI built from ${totalRecordedBalls} recorded demo deliveries.`
        : `Insufficient live deliveries (${totalRecordedBalls} < 6); using deterministic role-balanced selection.`,
    },
  };
}
