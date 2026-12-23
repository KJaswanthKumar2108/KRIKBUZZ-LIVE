import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, HelpCircle, Loader2, Send, Sparkles } from 'lucide-react';
import type { AskMatchResponse } from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { EmptyState, Panel, StatusPill } from '../components/ui';

const EXAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'How many runs has the current batter scored?',
  'What is the current run rate?',
  'How many wickets have fallen?',
  'How many boundaries have been scored?',
  'What is the current partnership?',
  'Who is the current bowler?',
  'How many runs were scored in the last five overs?',
];

interface QaEntry {
  id: number;
  question: string;
  response?: AskMatchResponse;
  error?: string;
}

export function AskMatchPage() {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<QaEntry[]>([]);

  const askMutation = useMutation({
    mutationFn: (q: string) =>
      apiFetch<AskMatchResponse>('/api/matches/demo/ask', {
        method: 'POST',
        body: JSON.stringify({ question: q }),
      }),
    onSuccess: (response, q) => {
      setHistory((prev) => [...prev, { id: Date.now(), question: q, response }]);
      setQuestion('');
    },
    onError: (err, q) => {
      setHistory((prev) => [
        ...prev,
        {
          id: Date.now(),
          question: q,
          error: err instanceof ApiError ? err.message : 'Unable to answer right now.',
        },
      ]);
    },
  });

  const submitQuestion = (q: string) => {
    const trimmed = q.trim();
    if (trimmed.length < 3 || askMutation.isPending) return;
    askMutation.mutate(trimmed);
  };

  return (
    <div className="space-y-5">
      <Panel className="border-t-2 border-t-teal p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-teal">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            <h1 className="font-display text-xl font-bold text-ink-primary">
              Ask the Match — Quick Fact Lookup
            </h1>
          </div>
          <Link
            to="/companion"
            className="rounded-lg bg-teal px-3 py-1.5 text-xs font-bold text-teal-fg hover:opacity-90"
          >
            Open AI Match Companion →
          </Link>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
          Grounded AI assistant backed by parameterised PostgreSQL match queries. Out-of-scope or
          unverified questions are honestly refused.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {EXAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => submitQuestion(q)}
              disabled={askMutation.isPending}
              className="rounded-full border border-edge bg-pitch px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-teal/50 hover:text-ink-primary disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(question);
          }}
          className="mt-4 flex gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            aria-label="Ask a question about the match"
            placeholder="Ask about scorers, wickets, run rate, partnerships, or overs..."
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
        </form>
      </Panel>

      <div className="space-y-3">
        {history.length === 0 ? (
          <EmptyState
            icon={<Sparkles className="h-5 w-5 text-teal" />}
            title="Ask a grounded match question"
            description="Select a suggested prompt above or type your own question to query live match facts."
          />
        ) : (
          [...history].reverse().map((item) => (
            <Panel key={item.id} className="space-y-3 p-4">
              <div className="text-xs font-semibold text-ink-secondary">Q: {item.question}</div>
              {item.error ? (
                <div className="flex items-center gap-2 text-sm text-red">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.error}</span>
                </div>
              ) : (
                item.response && (
                  <>
                    <p className="text-sm leading-relaxed text-ink-primary">
                      {item.response.answer}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.response.provenance === 'verified_match_data' ? (
                        <StatusPill tone="teal">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Verified Match Data
                        </StatusPill>
                      ) : item.response.provenance === 'insufficient_data' ? (
                        <StatusPill tone="amber">
                          <HelpCircle className="h-3 w-3" aria-hidden="true" />
                          Insufficient Data
                        </StatusPill>
                      ) : (
                        <StatusPill tone="neutral">
                          <HelpCircle className="h-3 w-3" aria-hidden="true" />
                          Unsupported Question
                        </StatusPill>
                      )}
                    </div>
                  </>
                )
              )}
            </Panel>
          ))
        )}
      </div>
    </div>
  );
}
