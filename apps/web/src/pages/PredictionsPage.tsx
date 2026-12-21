import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, Lock, Target, Trophy } from 'lucide-react';
import { PREDICTION_BUCKETS, type PredictionBucket } from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { EmptyState, Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface PredictionItem {
  id: string;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  status: string;
  points: number;
  createdAt: string;
}

interface LeaderboardEntry {
  rank: number;
  userId: string;
  totalPoints: number;
}

export function PredictionsPage() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const queryClient = useQueryClient();
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const currentInnings = scoreboard?.innings ?? 1;
  const legalBalls = scoreboard?.legalBalls ?? 0;
  const currentOver = Math.floor(legalBalls / 6);
  const ballsIntoCurrentOver = legalBalls % 6;
  const targetOver = ballsIntoCurrentOver === 0 ? currentOver : currentOver + 1;
  const ballsUntilTargetOver = ballsIntoCurrentOver === 0 ? 0 : 6 - ballsIntoCurrentOver;

  const { data: myPredictions, isLoading } = useQuery({
    queryKey: ['my-predictions', 'demo'],
    queryFn: () =>
      apiFetch<{ predictions: PredictionItem[] }>('/api/matches/demo/predictions/me', { token }),
    enabled: Boolean(token),
  });

  const { data: lbData } = useQuery({
    queryKey: ['leaderboard', 'demo'],
    queryFn: () => apiFetch<{ leaderboard: LeaderboardEntry[] }>('/api/matches/demo/leaderboard'),
    staleTime: 5000,
  });

  const myRank = user ? lbData?.leaderboard.find((e) => e.userId === user.id) : null;

  const existingForTarget = myPredictions?.predictions.find(
    (p) => p.innings === currentInnings && p.overNumber === targetOver
  );

  const submitMutation = useMutation({
    mutationFn: (bucket: PredictionBucket) =>
      apiFetch('/api/matches/demo/predictions', {
        method: 'POST',
        token,
        body: JSON.stringify({
          innings: currentInnings,
          over: targetOver,
          bucket,
        }),
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: `Prediction locked in for Over ${targetOver + 1}.` });
      void queryClient.invalidateQueries({ queryKey: ['my-predictions', 'demo'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to submit prediction.',
      });
    },
  });

  return (
    <div className="space-y-6">
      <Panel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Target className="h-5 w-5 text-green" aria-hidden="true" />
            <h1 className="font-display text-xl font-bold text-ink-primary">Over Predictions</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {myRank && (
              <StatusPill tone="teal" className="tabular-nums">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                Rank #{myRank.rank} • {myRank.totalPoints} pts
              </StatusPill>
            )}
            <StatusPill tone="amber" className="tabular-nums">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Inn {currentInnings} • Over {targetOver + 1}
              {ballsUntilTargetOver > 0 && ` (${ballsUntilTargetOver}b left)`}
            </StatusPill>
          </div>
        </div>

        <p className="mt-2.5 text-xs leading-relaxed text-ink-secondary">
          Predict total runs scored in Over {targetOver + 1}. Exact bucket earns{' '}
          <strong className="text-green">10 pts</strong>, adjacent bucket earns{' '}
          <strong className="text-teal">3 pts</strong>, non-adjacent earns{' '}
          <strong className="text-ink-primary">0 pts</strong>. Locks transactionally when the
          first delivery of the target over begins.
        </p>

        {!token ? (
          <div className="mt-5 rounded-xl border border-edge bg-pitch p-4 text-sm text-ink-secondary">
            <Link to="/login" className="font-bold text-green hover:underline">
              Sign in
            </Link>{' '}
            or{' '}
            <Link to="/signup" className="font-bold text-green hover:underline">
              create a fan account
            </Link>{' '}
            to submit over predictions and compete on the leaderboard.
          </div>
        ) : existingForTarget ? (
          <div className="mt-5 flex items-center gap-3 rounded-xl border border-amber/35 bg-amber/10 p-4 text-sm text-ink-primary">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-amber" aria-hidden="true" />
            <div>
              Submitted <strong className="text-green">{existingForTarget.bucket} runs</strong> for
              Over {targetOver + 1}{' '}
              <span className="text-xs text-ink-secondary">({existingForTarget.status})</span>
            </div>
          </div>
        ) : targetOver >= 20 ? (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-amber/35 bg-amber/10 p-4 text-sm font-medium text-amber">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            Innings complete — predictions locked until next innings begins.
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Run buckets">
              {PREDICTION_BUCKETS.map((bucket) => {
                const selected = selectedBucket === bucket;
                return (
                  <button
                    key={bucket}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setSelectedBucket(bucket)}
                    className={`rounded-xl border p-4 text-center transition ${
                      selected
                        ? 'border-green bg-selected text-green'
                        : 'border-edge bg-pitch text-ink-primary hover:bg-selected/60'
                    }`}
                  >
                    <div className="font-display text-lg font-extrabold tabular-nums">{bucket}</div>
                    <div className="mt-0.5 text-[11px] text-ink-secondary">runs</div>
                  </button>
                );
              })}
            </div>

            {feedback && (
              <div
                role="status"
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  feedback.type === 'ok'
                    ? 'border-teal/35 bg-teal/10 text-teal'
                    : 'border-red/35 bg-red/10 text-red'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="button"
              disabled={submitMutation.isPending}
              onClick={() => submitMutation.mutate(selectedBucket)}
              className="w-full rounded-xl bg-green px-5 py-2.5 text-sm font-bold text-green-fg transition hover:opacity-90 disabled:opacity-60 sm:w-auto"
            >
              {submitMutation.isPending
                ? 'Locking prediction...'
                : `Lock Prediction (${selectedBucket} runs)`}
            </button>
          </div>
        )}
      </Panel>

      {token && (
        <Panel className="p-5">
          <h2 className="font-display text-base font-bold text-ink-primary">
            Your Prediction History
          </h2>
          {isLoading ? (
            <div className="mt-4">
              <SkeletonBlock className="h-24" />
            </div>
          ) : !myPredictions?.predictions.length ? (
            <div className="mt-4">
              <EmptyState
                icon={<Target className="h-5 w-5" />}
                title="No predictions yet"
                description="Select a run bucket above to lock in your first over prediction."
              />
            </div>
          ) : (
            <div className="mt-3 divide-y divide-edge">
              {myPredictions.predictions.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between py-3 text-sm tabular-nums"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-semibold text-ink-primary">
                      Inn {p.innings} • Over {p.overNumber + 1}
                    </span>
                    <StatusPill tone="neutral">{p.bucket}</StatusPill>
                  </div>
                  <div>
                    {p.status === 'scored' ? (
                      <span
                        className={`font-bold ${
                          p.points === 10
                            ? 'text-green'
                            : p.points === 3
                              ? 'text-teal'
                              : 'text-ink-secondary'
                        }`}
                      >
                        +{p.points} pts
                      </span>
                    ) : (
                      <StatusPill tone="amber">Pending</StatusPill>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
