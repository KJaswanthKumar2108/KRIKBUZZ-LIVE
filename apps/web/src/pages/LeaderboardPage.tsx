import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Medal, Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { EmptyState, Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  correctPredictions: number;
  predictionCount: number;
  accuracyPercentage: number;
}

export function LeaderboardPage() {
  const user = useAuthStore((s) => s.user);
  const leaderboardTick = useMatchStore((s) => s.leaderboardTick);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['leaderboard', 'demo'],
    queryFn: () => apiFetch<{ leaderboard: LeaderboardEntry[] }>('/api/matches/demo/leaderboard'),
    staleTime: 5000,
  });

  useEffect(() => {
    if (leaderboardTick > 0) {
      void refetch();
    }
  }, [leaderboardTick, refetch]);

  const entries = data?.leaderboard ?? [];
  const myEntry = user ? entries.find((e) => e.userId === user.id) : null;

  return (
    <div className="space-y-5">
      <Panel className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-edge bg-pitch text-amber">
            <Trophy className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-ink-primary">
              Tournament Leaderboard
            </h1>
            <p className="text-xs text-ink-secondary">
              Standings updated automatically after every completed over.
            </p>
          </div>
        </div>

        {myEntry && (
          <StatusPill tone="lime" className="px-3 py-1 tabular-nums">
            Your Rank #{myEntry.rank} • {myEntry.totalPoints} pts
          </StatusPill>
        )}
      </Panel>

      {isLoading ? (
        <SkeletonBlock className="h-64" />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<Trophy className="h-5 w-5" />}
          title="No scored predictions yet"
          description="Submit an over prediction before the next over begins to claim the #1 spot."
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="border-b border-edge bg-pitch text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Fan</th>
                  <th className="px-4 py-3 text-right">Points</th>
                  <th className="px-4 py-3 text-right">Exact</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {entries.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  const isTopThree = entry.rank <= 3;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? 'bg-boundary/10' : 'transition-colors hover:bg-pitch/60'}
                    >
                      <td className="px-4 py-3 font-display font-extrabold">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            isTopThree ? 'text-amber' : 'text-ink-secondary'
                          }`}
                        >
                          {entry.rank === 1 && <Medal className="h-3.5 w-3.5" aria-hidden="true" />}
                          #{entry.rank}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-ink-primary">
                        {entry.userName}
                        {isMe && (
                          <span className="ml-2 rounded border border-boundary/35 bg-boundary/15 px-1.5 py-0.5 text-[10px] font-bold text-boundary">
                            YOU
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-boundary">
                        {entry.totalPoints}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-teal">
                        {entry.correctPredictions}
                      </td>
                      <td className="px-4 py-3 text-right text-ink-secondary">
                        {entry.predictionCount}
                      </td>
                      <td className="px-4 py-3 text-right text-ink-secondary">
                        {entry.accuracyPercentage}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
