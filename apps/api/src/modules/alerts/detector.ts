import type { AlertEventType, AlertPushPayload, NotificationPreferences } from '@krikbuzz/shared';
import {
  formatOvers,
  getActiveInnings,
  type AppliedDeliveryResult,
  type MatchEngineState,
} from '@krikbuzz/cricket-engine';

export type PreferenceCategoryKey = keyof Omit<NotificationPreferences, 'enabled'>;

export interface DetectedAlert {
  eventKey: string;
  eventType: AlertEventType;
  preferenceKey: PreferenceCategoryKey;
  matchId: string;
  ballSeq: number;
  payload: AlertPushPayload;
}

export function detectMatchAlerts(
  prevState: MatchEngineState,
  applied: AppliedDeliveryResult
): DetectedAlert[] {
  const alerts: DetectedAlert[] = [];
  const nextState = applied.nextState;
  const matchId = nextState.matchId;
  const cycleStartSeq = nextState.cycleStartSeq ?? 0;

  // Determine the innings state that was just bowled into
  const prevInnings =
    applied.innings === 2 && prevState.innings2 ? prevState.innings2 : prevState.innings1;
  const nextInnings =
    applied.innings === 2 && nextState.innings2 ? nextState.innings2 : nextState.innings1;

  const scoreStr = `${nextInnings.battingTeam} ${nextInnings.totalRuns}/${nextInnings.wickets} (${formatOvers(nextInnings.legalBalls)} ov)`;
  const timestamp = new Date().toISOString();
  const url = `/match/${matchId}`;

  const pushAlert = (
    eventType: AlertEventType,
    preferenceKey: PreferenceCategoryKey,
    title: string,
    body: string,
    customKey?: string
  ) => {
    const eventKey = customKey ?? `${matchId}:inn${applied.innings}:seq${applied.seq}:${eventType}`;
    alerts.push({
      eventKey,
      eventType,
      preferenceKey,
      matchId,
      ballSeq: applied.seq,
      payload: {
        eventId: eventKey,
        eventType,
        matchId,
        title,
        body,
        url,
        tag: eventKey,
        timestamp,
      },
    });
  };

  // 1. Wicket
  if (applied.isWicket) {
    const dismissed = applied.dismissedPlayer ?? applied.batter;
    const wicketLabel = applied.wicketType !== 'none' ? ` (${applied.wicketType.replace('_', ' ')})` : '';
    pushAlert(
      'wicket',
      'wickets',
      'Krikbuzz Live — WICKET!',
      `${scoreStr}. ${dismissed} dismissed${wicketLabel} by ${applied.bowler}.`
    );
  }

  // 2. Boundaries (strictly from actual bat runs, never from extras)
  if (applied.runsBat === 6) {
    pushAlert(
      'six',
      'sixes',
      'Krikbuzz Live — MAXIMUM SIX!',
      `${applied.batter} launches ${applied.bowler} for 6! ${scoreStr}.`
    );
  } else if (applied.runsBat === 4) {
    pushAlert(
      'four',
      'fours',
      'Krikbuzz Live — FOUR!',
      `${applied.batter} finds the boundary off ${applied.bowler}. ${scoreStr}.`
    );
  }

  // 3. Player milestones (50 and 100 cumulative innings runs)
  const prevBatterRuns = prevInnings.batters[applied.batter]?.runs ?? 0;
  const nextBatterRuns = nextInnings.batters[applied.batter]?.runs ?? 0;
  const batterStats = nextInnings.batters[applied.batter];

  if (prevBatterRuns < 100 && nextBatterRuns >= 100) {
    pushAlert(
      'hundred',
      'milestones',
      `Krikbuzz Live — CENTURY! ${applied.batter}`,
      `${applied.batter} reaches ${nextBatterRuns} (${batterStats?.balls ?? 0}b)! ${scoreStr}.`,
      `${matchId}:cycle${cycleStartSeq}:inn${applied.innings}:milestone_${applied.batter}_100`
    );
  } else if (prevBatterRuns < 50 && nextBatterRuns >= 50) {
    pushAlert(
      'fifty',
      'milestones',
      `Krikbuzz Live — FIFTY! ${applied.batter}`,
      `${applied.batter} brings up ${nextBatterRuns} (${batterStats?.balls ?? 0}b). ${scoreStr}.`,
      `${matchId}:cycle${cycleStartSeq}:inn${applied.innings}:milestone_${applied.batter}_50`
    );
  }

  // 4. Over completion (only legal 6th ball)
  if (applied.overCompleted && applied.completedOverNumber !== null) {
    pushAlert(
      'over_complete',
      'overs',
      `Krikbuzz Live — End of Over ${applied.completedOverNumber + 1}`,
      `${scoreStr}. ${applied.completedOverRuns ?? 0} runs in the over.`
    );
  }

  // 5. Innings break (innings 1 completed, match continues)
  if (applied.inningsCompleted && !applied.matchCompleted) {
    const activeAfter = getActiveInnings(nextState);
    pushAlert(
      'innings_break',
      'inningsBreaks',
      'Krikbuzz Live — Innings Break',
      `${nextInnings.battingTeam} finish on ${nextInnings.totalRuns}/${nextInnings.wickets} (${formatOvers(nextInnings.legalBalls)} ov). Target: ${activeAfter.target ?? nextInnings.totalRuns + 1}.`
    );
  }

  // 6. Match completion & result
  if (applied.matchCompleted) {
    pushAlert(
      'match_complete',
      'matchResults',
      'Krikbuzz Live — Match Result',
      `${nextState.winnerText ?? 'Match completed.'} Final: ${scoreStr}.`
    );
  }

  return alerts;
}
