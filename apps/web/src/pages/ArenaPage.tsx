import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  Award,
  BarChart2,
  Flame,
  Flag,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  Trophy,
  Users,
} from 'lucide-react';
import { FAN_REACTIONS, type ReactionType } from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { EmptyState, Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface ArenaPoll {
  id: string;
  createdBy: string;
  question: string;
  allowVoteChange: boolean;
  status: 'open' | 'closed';
  closesAt: string | null;
  totalVotes: number;
  options: Array<{ id: string; label: string; votes: number }>;
  myVoteOptionId: string | null;
}

interface ArenaOverview {
  matchId: string;
  onlineFans: number;
  matchReactionCounts: Record<string, number>;
  myMatchReaction: ReactionType | null;
  myMomentReactions: Record<string, ReactionType>;
  polls: ArenaPoll[];
  trendingMoments: Array<{
    seq: number;
    innings: number;
    over: number;
    ballInOver: number;
    type: string;
    title: string;
    impact: string;
    targetId: string;
    reactionCount: number;
  }>;
  activity: Array<{
    id: string;
    activityType: string;
    summary: string;
    createdAt: string;
  }>;
  myEngagement: {
    totalPoints: number;
    badges: Array<{ key: string; name: string; awardedAt: string }>;
  } | null;
}

interface ChatMsg {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export function ArenaPage() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const arenaTick = useMatchStore((s) => s.arenaTick);
  const chatTick = useMatchStore((s) => s.chatTick);
  const queryClient = useQueryClient();

  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['Mumbai Mavericks', 'Bengaluru Blasters']);
  const [allowVoteChange, setAllowVoteChange] = useState(true);
  const [chatText, setChatText] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(
    null
  );

  const { data: arena, isLoading, refetch: refetchArena } = useQuery({
    queryKey: ['arena-overview', 'demo', Boolean(token)],
    queryFn: () => apiFetch<ArenaOverview>('/api/arena/matches/demo', { token }),
  });

  const { data: chatData, refetch: refetchChat } = useQuery({
    queryKey: ['chat', 'demo'],
    queryFn: () => apiFetch<{ messages: ChatMsg[] }>('/api/matches/demo/chat'),
  });

  useEffect(() => {
    if (arenaTick > 0) void refetchArena();
  }, [arenaTick, refetchArena]);

  useEffect(() => {
    if (chatTick > 0) void refetchChat();
  }, [chatTick, refetchChat]);

  const reactMutation = useMutation({
    mutationFn: (vars: {
      targetType: 'match' | 'moment';
      targetId: string;
      reaction: ReactionType | null;
    }) =>
      apiFetch('/api/arena/matches/demo/reactions', {
        method: 'POST',
        token,
        body: JSON.stringify(vars),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['arena-overview'] });
    },
    onError: (err) => {
      setFeedback({
        tone: err instanceof ApiError && err.status === 429 ? 'amber' : 'red',
        text: err instanceof ApiError ? err.message : 'Unable to save reaction.',
      });
    },
  });

  const createPollMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/arena/matches/demo/polls', {
        method: 'POST',
        token,
        body: JSON.stringify({
          question: pollQuestion.trim(),
          options: pollOptions.map((o) => o.trim()).filter(Boolean),
          allowVoteChange,
        }),
      }),
    onSuccess: () => {
      setPollQuestion('');
      setPollOptions(['', '']);
      setShowPollForm(false);
      setFeedback({ tone: 'green', text: 'Poll created (+5 engagement pts).' });
      void refetchArena();
    },
    onError: (err) => {
      setFeedback({
        tone: err instanceof ApiError && err.status === 429 ? 'amber' : 'red',
        text: err instanceof ApiError ? err.message : 'Unable to create poll.',
      });
    },
  });

  const voteMutation = useMutation({
    mutationFn: (vars: { pollId: string; optionId: string }) =>
      apiFetch(`/api/arena/polls/${vars.pollId}/vote`, {
        method: 'POST',
        token,
        body: JSON.stringify({ optionId: vars.optionId }),
      }),
    onSuccess: () => {
      setFeedback(null);
      void refetchArena();
    },
    onError: (err) => {
      setFeedback({
        tone: err instanceof ApiError && err.status === 429 ? 'amber' : 'red',
        text: err instanceof ApiError ? err.message : 'Unable to submit vote.',
      });
    },
  });

  const closePollMutation = useMutation({
    mutationFn: (pollId: string) =>
      apiFetch(`/api/arena/polls/${pollId}/close`, { method: 'POST', token }),
    onSuccess: () => void refetchArena(),
  });

  const chatMutation = useMutation({
    mutationFn: (text: string) =>
      apiFetch('/api/matches/demo/chat', {
        method: 'POST',
        token,
        body: JSON.stringify({ text }),
      }),
    onSuccess: () => {
      setChatText('');
      setFeedback(null);
      void refetchChat();
      void refetchArena();
    },
    onError: (err) => {
      setFeedback({
        tone: err instanceof ApiError && err.status === 429 ? 'amber' : 'red',
        text: err instanceof ApiError ? err.message : 'Unable to send message.',
      });
    },
  });

  const reportMutation = useMutation({
    mutationFn: (vars: { targetType: 'chat_message' | 'poll'; targetId: string; reason: string }) =>
      apiFetch('/api/arena/matches/demo/reports', {
        method: 'POST',
        token,
        body: JSON.stringify(vars),
      }),
    onSuccess: () => {
      setFeedback({ tone: 'green', text: 'Report submitted for moderator review.' });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Unable to submit report.',
      });
    },
  });

  if (isLoading || !arena) {
    return (
      <div className="space-y-5">
        <SkeletonBlock className="h-32" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  const messages = (chatData?.messages ?? []).slice(-12);

  return (
    <div className="space-y-5">
      {/* Live Match Room Header */}
      <Panel className="border-t-2 border-t-green p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-green" aria-hidden="true" />
            <div>
              <h1 className="font-display text-xl font-bold text-ink-primary">
                Krikbuzz Fan Arena
              </h1>
              <p className="text-xs text-ink-secondary">
                Match Room: Demo T20 • Real-time reactions, polls & community points
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <StatusPill tone="green">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              {arena.onlineFans} Online
            </StatusPill>
            {scoreboard && (
              <Link to="/match/demo">
                <StatusPill tone="teal">
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  {scoreboard.totalRuns}/{scoreboard.wickets} ({scoreboard.overs} ov)
                </StatusPill>
              </Link>
            )}
          </div>
        </div>

        {/* Live Match Reactions */}
        <div className="mt-4 border-t border-edge pt-4">
          <div className="mb-2 text-xs font-semibold text-ink-secondary">
            Live Match Reactions
          </div>
          <div className="flex flex-wrap gap-2">
            {FAN_REACTIONS.map((r) => {
              const count = arena.matchReactionCounts[r.key] ?? 0;
              const isMine = arena.myMatchReaction === r.key;
              return (
                <button
                  key={r.key}
                  type="button"
                  disabled={!token || reactMutation.isPending}
                  onClick={() =>
                    reactMutation.mutate({
                      targetType: 'match',
                      targetId: 'match',
                      reaction: isMine ? null : r.key,
                    })
                  }
                  aria-label={`${r.label} reaction (${count})`}
                  aria-pressed={isMine}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                    isMine
                      ? 'border-green bg-selected text-green'
                      : 'border-edge bg-pitch text-ink-primary hover:border-green/40'
                  }`}
                >
                  <span aria-hidden="true">{r.emoji}</span>
                  <span>{r.label}</span>
                  <span className="rounded bg-card px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          {!token && (
            <p className="mt-2 text-[11px] text-ink-secondary">
              <Link to="/login" className="font-bold text-green hover:underline">
                Sign in
              </Link>{' '}
              to react, vote in polls, and earn engagement badges.
            </p>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
              feedback.tone === 'green'
                ? 'border-green/35 bg-green/10 text-green'
                : feedback.tone === 'amber'
                  ? 'border-amber/35 bg-amber/10 text-amber'
                  : 'border-red/35 bg-red/10 text-red'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback.text}</span>
          </div>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left Column: Polls + Trending Moments */}
        <div className="space-y-5 lg:col-span-7">
          {/* Interactive Match Polls */}
          <Panel className="p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart2 className="h-4 w-4 text-green" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-ink-primary">
                  Interactive Match Polls
                </h2>
              </div>
              {token && (
                <button
                  type="button"
                  onClick={() => setShowPollForm(!showPollForm)}
                  className="inline-flex items-center gap-1 rounded-lg bg-green px-3 py-1.5 text-xs font-bold text-green-fg hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Poll
                </button>
              )}
            </div>

            {showPollForm && (
              <Panel variant="pitch" className="mt-4 space-y-3 p-4">
                <input
                  type="text"
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  maxLength={140}
                  aria-label="Poll question"
                  placeholder="Ask fans (e.g., Who will win this match?)"
                  className="w-full rounded-lg border border-edge bg-card px-3 py-2 text-xs text-ink-primary outline-none focus:border-green"
                />
                <div className="space-y-2">
                  {pollOptions.map((opt, idx) => (
                    <input
                      key={idx}
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const next = [...pollOptions];
                        next[idx] = e.target.value;
                        setPollOptions(next);
                      }}
                      maxLength={60}
                      placeholder={`Option ${idx + 1}`}
                      className="w-full rounded-lg border border-edge bg-card px-3 py-1.5 text-xs text-ink-primary outline-none focus:border-green"
                    />
                  ))}
                  {pollOptions.length < 5 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions([...pollOptions, ''])}
                      className="text-xs font-semibold text-teal hover:underline"
                    >
                      + Add option
                    </button>
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={allowVoteChange}
                    onChange={(e) => setAllowVoteChange(e.target.checked)}
                  />
                  Allow fans to change their vote while open
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={createPollMutation.isPending || pollQuestion.trim().length < 5}
                    onClick={() => createPollMutation.mutate()}
                    className="rounded-lg bg-green px-3.5 py-2 text-xs font-bold text-green-fg disabled:opacity-50"
                  >
                    {createPollMutation.isPending ? 'Publishing...' : 'Publish Poll'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPollForm(false)}
                    className="rounded-lg border border-edge bg-card px-3 py-2 text-xs font-semibold text-ink-secondary"
                  >
                    Cancel
                  </button>
                </div>
              </Panel>
            )}

            <div className="mt-4 space-y-4">
              {arena.polls.length === 0 ? (
                <EmptyState
                  icon={<BarChart2 className="h-5 w-5" />}
                  title="No polls yet"
                  description="Start a match-day poll to gather predictions from fellow fans."
                />
              ) : (
                arena.polls.map((poll) => (
                  <Panel key={poll.id} variant="pitch" className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-display text-sm font-bold text-ink-primary">
                        {poll.question}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <StatusPill tone={poll.status === 'open' ? 'green' : 'neutral'}>
                          {poll.status === 'open' ? 'Open' : 'Closed'}
                        </StatusPill>
                        {token && (
                          <button
                            type="button"
                            title="Report poll"
                            aria-label="Report poll"
                            onClick={() =>
                              reportMutation.mutate({
                                targetType: 'poll',
                                targetId: poll.id,
                                reason: 'Inappropriate poll content',
                              })
                            }
                            className="p-1 text-ink-secondary hover:text-red"
                          >
                            <Flag className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 space-y-2">
                      {poll.options.map((opt) => {
                        const pct =
                          poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
                        const isVoted = poll.myVoteOptionId === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={
                              !token || poll.status !== 'open' || voteMutation.isPending
                            }
                            onClick={() =>
                              voteMutation.mutate({ pollId: poll.id, optionId: opt.id })
                            }
                            className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-xs transition ${
                              isVoted
                                ? 'border-green bg-selected font-bold text-ink-primary'
                                : 'border-edge bg-card text-ink-primary hover:border-green/40'
                            }`}
                          >
                            <div
                              className="absolute inset-y-0 left-0 bg-green/12 transition-all"
                              style={{ width: `${pct}%` }}
                              aria-hidden="true"
                            />
                            <div className="relative flex items-center justify-between gap-2 tabular-nums">
                              <span>
                                {opt.label} {isVoted && '✓'}
                              </span>
                              <span className="font-semibold text-ink-secondary">
                                {pct}% ({opt.votes})
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-ink-secondary tabular-nums">
                      <span>
                        {poll.totalVotes} vote{poll.totalVotes === 1 ? '' : 's'}
                        {!poll.allowVoteChange && ' • Final vote'}
                      </span>
                      {poll.status === 'open' &&
                        user &&
                        (poll.createdBy === user.id || user.role === 'admin') && (
                          <button
                            type="button"
                            onClick={() => closePollMutation.mutate(poll.id)}
                            className="font-semibold text-amber hover:underline"
                          >
                            Close Poll
                          </button>
                        )}
                    </div>
                  </Panel>
                ))
              )}
            </div>
          </Panel>

          {/* Trending Match Moments (from MatchPulse) */}
          <Panel className="p-5">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-ink-primary">
                Trending Match Moments
              </h2>
            </div>

            {arena.trendingMoments.length === 0 ? (
              <p className="mt-3 text-xs text-ink-secondary">
                Waiting for boundaries, wickets, or over completions from the live match.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {arena.trendingMoments.map((m) => {
                  const myMomentReact = arena.myMomentReactions[m.targetId];
                  return (
                    <Panel
                      key={m.targetId}
                      variant="pitch"
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-ink-primary">{m.title}</div>
                        <div className="text-[11px] text-ink-secondary tabular-nums">
                          Inn {m.innings} • Over {m.over}.{m.ballInOver} • seq #{m.seq}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!token || reactMutation.isPending}
                        onClick={() =>
                          reactMutation.mutate({
                            targetType: 'moment',
                            targetId: m.targetId,
                            reaction: myMomentReact ? null : 'cricket',
                          })
                        }
                        aria-label={`React to ${m.title} (${m.reactionCount})`}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold tabular-nums ${
                          myMomentReact
                            ? 'border-green bg-selected text-green'
                            : 'border-edge bg-card text-ink-primary hover:border-green/40'
                        }`}
                      >
                        <span aria-hidden="true">🏏</span>
                        <span>{m.reactionCount}</span>
                      </button>
                    </Panel>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>

        {/* Right Column: Engagement Profile + Activity Feed + Embedded Room Chat */}
        <div className="space-y-5 lg:col-span-5">
          {/* Fan Engagement Score & Badges */}
          <Panel className="border-t-2 border-t-teal p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-teal">
                <Award className="h-4 w-4" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-ink-primary">
                  Your Fan Engagement
                </h2>
              </div>
              <Link
                to="/leaderboard"
                className="inline-flex items-center gap-1 text-xs font-semibold text-green hover:underline"
              >
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                Leaderboard
              </Link>
            </div>

            {arena.myEngagement ? (
              <div className="mt-3 space-y-3">
                <div className="font-display text-3xl font-extrabold text-green tabular-nums">
                  {arena.myEngagement.totalPoints}{' '}
                  <span className="text-xs font-semibold text-ink-secondary">
                    engagement pts
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {arena.myEngagement.badges.length === 0 ? (
                    <span className="text-xs text-ink-secondary">
                      No badges unlocked yet — vote in polls, react, or chat!
                    </span>
                  ) : (
                    arena.myEngagement.badges.map((b) => (
                      <StatusPill key={b.key} tone="amber">
                        <Award className="h-3 w-3" aria-hidden="true" />
                        {b.name}
                      </StatusPill>
                    ))
                  )}
                </div>
                <p className="text-[11px] text-ink-secondary">
                  Earn points: Poll Vote (+5), Create Poll (+5), Chat (+2 / 15s cooldown), Match
                  Reaction (+1). Combined with prediction points on the Leaderboard.
                </p>
              </div>
            ) : (
              <p className="mt-2 text-xs text-ink-secondary">
                Sign in to track your engagement score and unlock match-day badges.
              </p>
            )}
          </Panel>

          {/* Fan Activity Feed */}
          <Panel className="p-5">
            <h2 className="font-display text-base font-bold text-ink-primary">
              Community Activity Feed
            </h2>
            {arena.activity.length === 0 ? (
              <p className="mt-3 text-xs text-ink-secondary">No community activity yet.</p>
            ) : (
              <div className="mt-3 max-h-48 space-y-2 overflow-y-auto pr-1">
                {arena.activity.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-start justify-between gap-2 border-b border-edge pb-2 text-xs last:border-b-0"
                  >
                    <span className="text-ink-primary">{a.summary}</span>
                    <span className="shrink-0 text-[10px] text-ink-secondary tabular-nums">
                      {new Date(a.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {/* Room Chat (reuses /api/matches/:id/chat) */}
          <Panel className="p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-green" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-ink-primary">Room Chat</h2>
              </div>
              <Link to="/chat" className="text-xs font-semibold text-teal hover:underline">
                Full Chat →
              </Link>
            </div>

            <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
              {messages.length === 0 ? (
                <p className="text-xs text-ink-secondary">No messages yet.</p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-edge bg-pitch px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-green">{m.userName}: </span>
                      <span className="text-ink-primary">{m.text}</span>
                    </div>
                    {token && (
                      <button
                        type="button"
                        title="Report message"
                        aria-label={`Report message from ${m.userName}`}
                        onClick={() =>
                          reportMutation.mutate({
                            targetType: 'chat_message',
                            targetId: m.id,
                            reason: 'Inappropriate chat message',
                          })
                        }
                        className="shrink-0 p-0.5 text-ink-secondary hover:text-red"
                      >
                        <Flag className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {token && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (chatText.trim()) chatMutation.mutate(chatText.trim());
                }}
                className="mt-3 flex gap-2"
              >
                <input
                  type="text"
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  maxLength={280}
                  aria-label="Send message to Fan Arena room"
                  placeholder="Join the room discussion..."
                  className="flex-1 rounded-lg border border-edge bg-pitch px-3 py-2 text-xs text-ink-primary outline-none focus:border-green"
                />
                <button
                  type="submit"
                  disabled={chatMutation.isPending || !chatText.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-green px-3 py-2 text-xs font-bold text-green-fg disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
