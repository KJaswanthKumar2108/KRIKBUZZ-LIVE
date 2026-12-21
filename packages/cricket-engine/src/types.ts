import type { ExtraType, WicketType } from '@krikbuzz/shared';

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  wicketType?: WicketType;
  dismissedBy?: string;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface PartnershipState {
  runs: number;
  balls: number;
  batter1: string;
  batter2: string;
}

export interface InningsState {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  striker: string;
  nonStriker: string;
  currentBowler: string;
  nextBatterIndex: number;
  bowlerIndex: number;
  battingLineup: string[];
  bowlingLineup: string[];
  batters: Record<string, BatterStats>;
  bowlers: Record<string, BowlerStats>;
  partnership: PartnershipState;
  isCompleted: boolean;
  completionReason?: 'all_out' | 'overs_completed' | 'target_chased';
}

export interface MatchEngineState {
  matchId: string;
  matchName: string;
  maxOvers: number;
  lastSeq: number;
  cycleStartSeq?: number;
  status: 'live' | 'completed';
  currentInnings: 1 | 2;
  innings1: InningsState;
  innings2: InningsState | null;
  winnerText: string | null;
}

export interface DeliveryInput {
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  wicket: boolean;
  wicketType: WicketType;
}

export interface AppliedDeliveryResult {
  nextState: MatchEngineState;
  seq: number;
  innings: 1 | 2;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedPlayer: string | null;
  overCompleted: boolean;
  completedOverNumber: number | null;
  completedOverRuns: number | null;
  inningsCompleted: boolean;
  completedInningsNumber: 1 | 2 | null;
  matchCompleted: boolean;
  runRate: number;
}
