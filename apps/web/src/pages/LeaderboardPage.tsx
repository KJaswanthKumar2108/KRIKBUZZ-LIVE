import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';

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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
        <div className="flex items-center gap-2.5">
          <Trophy className="h-5 w-5 text-lime-400" />
          <div>
            <h1 className="font-display text-xl font-bold text-white">Prediction Leaderboard</h1>
            <p className="text-xs text-slate-400">
              Live rankings updated automatically after every completed over.
            </p>
          </div>
        </div>
        {myEntry && (
          <div className="rounded-xl border border-lime-400/30 bg-lime-400/10 px-4 py-2 text-xs">
            Your Rank: <strong className="text-lime-300">#{myEntry.rank}</strong> •{' '}
            <strong className="text-white">{myEntry.totalPoints} pts</strong>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0E1525]">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-slate-400">Loading leaderboard...</div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400">
            No predictions scored yet. Make an over prediction to claim the #1 spot!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-[#070B14] text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Fan</th>
                  <th className="px-4 py-3 text-right">Points</th>
                  <th className="px-4 py-3 text-right">Exact</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {entries.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  return (
                    <tr key={entry.userId} className={isMe ? 'bg-lime-400/10' : 'hover:bg-slate-900/40'}>
                      <td className="px-4 py-3 font-display font-bold text-lime-400">
                        #{entry.rank}
                      </td>
                      <td className="px-4 py-3 font-medium text-white">
                        {entry.userName}
                        {isMe && (
                          <span className="ml-2 rounded bg-lime-400/20 px-1.5 py-0.5 text-[10px] text-lime-300">
                            YOU
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-white">
                        {entry.totalPoints}
                      </td>
                      <td className="px-4 py-3 text-right text-emerald-400">
                        {entry.correctPredictions}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300">
                        {entry.predictionCount}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300">
                        {entry.accuracyPercentage}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
