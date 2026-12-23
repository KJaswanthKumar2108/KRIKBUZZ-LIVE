import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  HelpCircle,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CompanionAskResponse,
  CompanionContext,
  CompanionSummaryResponse,
} from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { EmptyState, Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface MatchListItem {
  id: string;
  name: string;
}

interface CompanionTurn {
  id: number;
  question: string;
  response?: CompanionAskResponse;
  error?: string;
}

const MAX_HISTORY_TURNS = 20;

export function CompanionPage() {
  const token = useAuthStore((s) => s.token);
  const lastAppliedSeq = useMatchStore((s) => s.lastAppliedSeq);

  const [matchId, setMatchId] = useState('demo');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<CompanionTurn[]>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [summaryData, setSummaryData] = useState<CompanionSummaryResponse | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const { data: matchesData } = useQuery({
    queryKey: ['matches-list'],
    queryFn: () => apiFetch<{ matches: MatchListItem[] }>('/api/matches'),
  });

  const {
    data: ctxData,
    isLoading: ctxLoading,
    refetch: refetchCtx,
  } = useQuery({
    queryKey: ['companion-context', matchId],
    queryFn: () =>
      apiFetch<{ context: CompanionContext; aiAvailable: boolean }>(
        `/api/matches/${matchId}/companion/context`
      ),
    staleTime: 3000,
  });

  useEffect(() => {
    if (matchId === 'demo' && lastAppliedSeq > 0) {
      void refetchCtx();
    }
  }, [lastAppliedSeq, matchId, refetchCtx]);

  const askMutation = useMutation({
    mutationFn: (q: string) => {
      const historyPayload = turns
        .slice(-3)
        .flatMap((t) =>
          t.response
            ? [
                { role: 'user' as const, content: t.question },
                { role: 'assistant' as const, content: t.response.answer.slice(0, 800) },
              ]
            : []
        );
      return apiFetch<CompanionAskResponse>(`/api/matches/${matchId}/companion/ask`, {
        method: 'POST',
        token,
        body: JSON.stringify({ question: q, history: historyPayload }),
      });
    },
    onSuccess: (response, q) => {
      setTurns((prev) =>
        [...prev, { id: Date.now(), question: q, response }].slice(-MAX_HISTORY_TURNS)
      );
      setQuestion('');
    },
    onError: (err, q) => {
      setTurns((prev) =>
        [
          ...prev,
          {
            id: Date.now(),
            question: q,
            error: err instanceof ApiError ? err.message : 'Unable to reach AI Match Companion.',
          },
        ].slice(-MAX_HISTORY_TURNS)
      );
    },
  });

  const summaryMutation = useMutation({
    mutationFn: () =>
      apiFetch<CompanionSummaryResponse>(`/api/matches/${matchId}/companion/summary`, {
        method: 'POST',
        token,
      }),
    onSuccess: (res) => {
      setSummaryData(res);
      setSummaryError(null);
    },
    onError: (err) => {
      setSummaryError(
        err instanceof ApiError ? err.message : 'Unable to generate match summary.'
      );
    },
  });

  const handleSubmit = (q: string) => {
    const trimmed = q.trim();
    if (!token || trimmed.length < 3 || askMutation.isPending) return;
    askMutation.mutate(trimmed);
  };

  const handleCopy = async (id: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const ctx = ctxData?.context;

  return (
    <div className="space-y-5">
      {/* Header & Live Match Context */}
      <Panel className="border-t-2 border-t-teal p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-teal">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            <div>
              <h1 className="font-display text-xl font-bold text-ink-primary">
                Krikbuzz AI Match Companion
              </h1>
              <p className="text-xs text-ink-secondary">
                Grounded tactical & statistical insights from live committed match data
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="companion-match-select" className="sr-only">
              Select match
            </label>
            <select
              id="companion-match-select"
              value={matchId}
              onChange={(e) => {
                setMatchId(e.target.value);
                setTurns([]);
                setSummaryData(null);
              }}
              className="rounded-lg border border-edge bg-pitch px-3 py-1.5 text-xs font-semibold text-ink-primary outline-none focus:border-teal"
            >
              {(matchesData?.matches ?? [{ id: 'demo', name: 'Demo T20' }]).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>

            <Link
              to="/ask"
              className="rounded-lg border border-edge bg-pitch px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary"
            >
              Quick Fact Lookup
            </Link>
          </div>
        </div>

        {/* Live Match Context Strip */}
        {ctxLoading ? (
          <div className="mt-4">
            <SkeletonBlock className="h-16" />
          </div>
        ) : ctx ? (
          <Panel variant="pitch" className="mt-4 flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-3">
              <StatusPill tone="green">
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                Inn {ctx.innings}: {ctx.battingTeam} {ctx.totalRuns}/{ctx.wickets} ({ctx.overs} ov)
              </StatusPill>
              <span className="text-ink-secondary">
                CRR <strong className="text-teal">{ctx.currentRunRate.toFixed(2)}</strong>
              </span>
              {ctx.requiredRunRate !== null && (
                <span className="text-ink-secondary">
                  RRR <strong className="text-amber">{ctx.requiredRunRate.toFixed(2)}</strong>
                </span>
              )}
              <span className="text-ink-secondary">
                Win Prob:{' '}
                <strong className="text-green">
                  {ctx.matchPulse.winProbability.battingTeam} {ctx.matchPulse.winProbability.battingTeamPct}%
                </strong>
              </span>
            </div>

            <Link to={`/match/${ctx.matchId}`} className="font-semibold text-green hover:underline">
              Live Scorecard →
            </Link>
          </Panel>
        ) : null}

        {ctxData && !ctxData.aiAvailable && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-xl border border-amber/35 bg-amber/10 p-3 text-xs text-amber"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <strong>AI provider not configured:</strong> Set <code>GROQ_API_KEY</code> on the
              server to enable generative Companion answers. Live scorecard context above remains
              fully available, and{' '}
              <Link to="/ask" className="underline font-semibold">
                Quick Fact Lookup
              </Link>{' '}
              works deterministically.
            </div>
          </div>
        )}
      </Panel>

      {/* Main Grid: Conversation + Summary */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <Panel className="p-5">
            {ctx && ctx.suggestedQuestions.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-semibold text-ink-secondary">
                  Contextual Questions ({ctx.target !== null ? 'Chase Context' : '1st Innings'})
                </div>
                <div className="flex flex-wrap gap-2">
                  {ctx.suggestedQuestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={!token || askMutation.isPending}
                      onClick={() => handleSubmit(q)}
                      className="rounded-full border border-edge bg-pitch px-3 py-1.5 text-xs font-medium text-ink-primary transition hover:border-teal/50 hover:bg-selected focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal disabled:cursor-not-allowed disabled:text-ink-secondary disabled:hover:border-edge disabled:hover:bg-pitch"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!token ? (
              <div className="mt-4 rounded-xl border border-edge bg-pitch p-4 text-sm text-ink-secondary">
                <Link to="/login" className="font-bold text-green hover:underline">
                  Sign in
                </Link>{' '}
                or{' '}
                <Link to="/signup" className="font-bold text-green hover:underline">
                  create a fan account
                </Link>{' '}
                to chat with Krikbuzz AI Match Companion.
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSubmit(question);
                }}
                className="mt-4 flex gap-2"
              >
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  maxLength={400}
                  aria-label="Ask AI Match Companion"
                  placeholder="Ask about pressure, momentum shifts, batting/bowling impact..."
                  className="flex-1 rounded-xl border border-edge bg-pitch px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-secondary/70 outline-none focus:border-teal"
                />
                <button
                  type="submit"
                  disabled={askMutation.isPending || question.trim().length < 3}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal px-4 py-2.5 text-sm font-bold text-teal-fg transition hover:opacity-90 active:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border disabled:border-edge disabled:bg-pitch disabled:text-ink-secondary disabled:opacity-100"
                >
                  {askMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Ask</span>
                </button>
                {turns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTurns([])}
                    title="Clear conversation"
                    aria-label="Clear conversation"
                    className="inline-flex items-center justify-center rounded-xl border border-edge bg-pitch px-3 py-2.5 text-xs font-semibold text-ink-secondary hover:text-red"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </form>
            )}
          </Panel>

          {/* Conversation History */}
          {turns.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="h-5 w-5 text-teal" />}
              title="Ask your AI Match Companion"
              description="Select a contextual question above or ask about pressure, momentum, batters, or bowlers."
            />
          ) : (
            <div className="space-y-3">
              {[...turns].reverse().map((turn) => (
                <Panel key={turn.id} className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink-secondary">Q: {turn.question}</span>
                    {turn.response && (
                      <button
                        type="button"
                        onClick={() => handleCopy(turn.id, turn.response!.answer)}
                        aria-label="Copy response"
                        className="inline-flex items-center gap-1 rounded-md border border-edge bg-pitch px-2 py-1 text-[11px] font-semibold text-ink-secondary hover:text-ink-primary"
                      >
                        {copiedId === turn.id ? (
                          <>
                            <Check className="h-3 w-3 text-green" aria-hidden="true" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            Copy
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {turn.error ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red/35 bg-red/10 p-3 text-xs text-red">
                      <span className="flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {turn.error}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSubmit(turn.question)}
                        className="inline-flex items-center gap-1 rounded-md border border-red/35 bg-card px-2.5 py-1 font-semibold text-red"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Retry
                      </button>
                    </div>
                  ) : (
                    turn.response && (
                      <div className="space-y-2.5">
                        {turn.response.sections ? (
                          <>
                            <p className="text-sm leading-relaxed text-ink-primary">
                              {turn.response.sections.explanation}
                            </p>
                            {turn.response.sections.supportingFacts.length > 0 && (
                              <div className="rounded-lg border border-edge bg-pitch p-3 text-xs">
                                <div className="font-bold text-teal">Supporting Facts</div>
                                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-secondary">
                                  {turn.response.sections.supportingFacts.map((f, i) => (
                                    <li key={i}>{f}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {turn.response.sections.outlook && (
                              <p className="text-xs italic text-ink-secondary">
                                {turn.response.sections.outlook}
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-sm leading-relaxed text-ink-primary">
                            {turn.response.answer}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill
                            tone={
                              turn.response.provenance === 'verified_match_data'
                                ? 'teal'
                                : turn.response.provenance === 'insufficient_data'
                                  ? 'amber'
                                  : 'neutral'
                            }
                          >
                            {turn.response.provenance === 'verified_match_data' ? (
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <HelpCircle className="h-3 w-3" aria-hidden="true" />
                            )}
                            {turn.response.provenance.replace(/_/g, ' ')}
                          </StatusPill>
                          <span className="text-[11px] text-ink-secondary">
                            {turn.response.disclaimer}
                          </span>
                        </div>
                      </div>
                    )
                  )}
                </Panel>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Innings/Match Summary Generator */}
        <div className="space-y-4 lg:col-span-4">
          <Panel className="p-5">
            <div className="flex items-center gap-2 text-green">
              <FileText className="h-4 w-4" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-ink-primary">
                AI Match Summary
              </h2>
            </div>
            <p className="mt-1 text-xs text-ink-secondary">
              Generate a grounded summary of scoring phases, turning points, and bowling highlights.
            </p>

            <button
              type="button"
              disabled={!token || summaryMutation.isPending}
              onClick={() => summaryMutation.mutate()}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-green px-4 py-2.5 text-xs font-bold text-green-fg transition hover:opacity-90 active:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:border disabled:border-edge disabled:bg-pitch disabled:text-ink-secondary disabled:opacity-100"
            >
              {summaryMutation.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              <span>Generate Match Summary</span>
            </button>

            {summaryError && (
              <div className="mt-3 rounded-xl border border-red/35 bg-red/10 p-3 text-xs text-red">
                {summaryError}
              </div>
            )}

            {summaryData && (
              <div className="mt-4 space-y-3 border-t border-edge pt-3 text-xs">
                <p className="leading-relaxed text-ink-primary">{summaryData.summary}</p>
                {summaryData.turningPoints.length > 0 && (
                  <div>
                    <div className="font-bold text-teal">Turning Points</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-secondary">
                      {summaryData.turningPoints.map((tp, i) => (
                        <li key={i}>{tp}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {summaryData.bowlingHighlights.length > 0 && (
                  <div>
                    <div className="font-bold text-green">Bowling Highlights</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-secondary">
                      {summaryData.bowlingHighlights.map((bh, i) => (
                        <li key={i}>{bh}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
