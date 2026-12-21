import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, Lock, Target } from 'lucide-react';
import { PREDICTION_BUCKETS, type PredictionBucket } from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';

interface PredictionItem {
  id: string;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  status: string;
  points: number;
  createdAt: string;
}

export function PredictionsPage() {
  const token = useAuthStore((s) => s.token);
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const queryClient = useQueryClient();
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const currentInnings = scoreboard?.innings ?? 1;
  const legalBalls = scoreboard?.legalBalls ?? 0;
  const currentOver = Math.floor(legalBalls / 6);
  const ballsIntoCurrentOver = legalBalls % 6;
  // Target the next unstarted over
  const targetOver = ballsIntoCurrentOver === 0 ? currentOver : currentOver + 1;
  const ballsUntilTargetOver = ballsIntoCurrentOver === 0 ? 0 : 6 - ballsIntoCurrentOver;

  const { data: myPredictions, isLoading } = useQuery({
    queryKey: ['my-predictions', 'demo'],
    queryFn: () => apiFetch<{ predictions: PredictionItem[] }>('/api/matches/demo/predictions/me', { token }),
    enabled: Boolean(token),
  });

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
      setFeedback({ type: 'ok', text: `Prediction locked in for Over ${targetOver + 1}!` });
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
      <div className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-5 w-5 text-lime-400" />
            <h1 className="font-display text-xl font-bold text-white">Over Predictions</h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300">
            <Clock className="h-3.5 w-3.5 text-lime-400" />
            Innings {currentInnings} • Target Over {targetOver + 1}
            {ballsUntilTargetOver > 0 && ` (opens/locks in ${ballsUntilTargetOver} balls)`}
          </span>
        </div>

        <p className="mt-2 text-xs text-slate-400">
          Predict total runs scored in Over {targetOver + 1}. Exact bucket ={' '}
          <strong className="text-lime-400">10 pts</strong>, adjacent ={' '}
          <strong className="text-emerald-400">3 pts</strong>. Locks as soon as the first ball of
          the over is bowled.
        </p>

        {!token ? (
          <div className="mt-5 rounded-xl border border-slate-800 bg-[#070B14] p-4 text-sm text-slate-300">
            <Link to="/login" className="font-bold text-lime-400 hover:underline">
              Sign in
            </Link>{' '}
            or{' '}
            <Link to="/signup" className="font-bold text-lime-400 hover:underline">
              create an account
            </Link>{' '}
            to submit over predictions and earn leaderboard points.
          </div>
        ) : existingForTarget ? (
          <div className="mt-5 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            <div>
              Submitted <strong className="text-white">{existingForTarget.bucket} runs</strong> for
              Over {targetOver + 1} ({existingForTarget.status}).
            </div>
          </div>
        ) : targetOver >= 20 ? (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm text-slate-400">
            <Lock className="h-4 w-4" />
            Innings complete — awaiting next innings.
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-3 gap-3">
              {PREDICTION_BUCKETS.map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  onClick={() => setSelectedBucket(bucket)}
                  className={`rounded-xl border p-4 text-center transition ${
                    selectedBucket === bucket
                      ? 'border-lime-400 bg-lime-400/15 text-lime-300'
                      : 'border-slate-800 bg-[#070B14] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="font-display text-lg font-extrabold">{bucket}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">runs</div>
                </button>
              ))}
            </div>

            {feedback && (
              <div
                className={`rounded-lg px-3 py-2 text-xs ${
                  feedback.type === 'ok'
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="button"
              disabled={submitMutation.isPending}
              onClick={() => submitMutation.mutate(selectedBucket)}
              className="w-full rounded-xl bg-lime-400 px-4 py-3 text-sm font-bold text-slate-950 hover:bg-lime-300 disabled:opacity-60 sm:w-auto"
            >
              {submitMutation.isPending
                ? 'Locking prediction...'
                : `Lock Prediction (${selectedBucket} runs)`}
            </button>
          </div>
        )}
      </div>

      {/* Personal History */}
      {token && (
        <div className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
          <h2 className="font-display text-base font-bold text-white">Your Prediction History</h2>
          {isLoading ? (
            <div className="mt-4 h-24 animate-pulse rounded-xl bg-slate-900" />
          ) : !myPredictions?.predictions.length ? (
            <p className="mt-3 text-xs text-slate-400">No predictions submitted yet for this match.</p>
          ) : (
            <div className="mt-3 divide-y divide-slate-800/70">
              {myPredictions.predictions.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <span className="font-medium text-white">
                      Innings {p.innings} • Over {p.overNumber + 1}
                    </span>
                    <span className="ml-2 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                      {p.bucket}
                    </span>
                  </div>
                  <div className="text-right">
                    {p.status === 'scored' ? (
                      <span
                        className={`font-bold ${
                          p.points === 10
                            ? 'text-lime-400'
                            : p.points === 3
                              ? 'text-emerald-400'
                              : 'text-slate-400'
                        }`}
                      >
                        +{p.points} pts
                      </span>
                    ) : (
                      <span className="text-xs text-amber-300">Pending</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
