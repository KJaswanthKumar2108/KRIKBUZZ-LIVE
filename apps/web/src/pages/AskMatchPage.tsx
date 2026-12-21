import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, HelpCircle, Loader2, Send, Sparkles } from 'lucide-react';
import type { AskMatchResponse } from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';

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
      <div className="rounded-2xl border border-purple-500/25 bg-[#0E1525] p-5">
        <div className="flex items-center gap-2 text-purple-400">
          <Sparkles className="h-5 w-5" />
          <h1 className="font-display text-xl font-bold text-white">Ask the Match</h1>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Grounded AI assistant backed by parameterised PostgreSQL queries. Unsupported or
          unverified questions are honestly refused.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {EXAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => submitQuestion(q)}
              disabled={askMutation.isPending}
              className="rounded-full border border-slate-700/80 bg-[#070B14] px-3 py-1.5 text-xs text-slate-300 transition hover:border-purple-400/50 hover:text-white disabled:opacity-50"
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
            placeholder="Ask a question about the live match..."
            className="flex-1 rounded-xl border border-slate-700 bg-[#070B14] px-3.5 py-2.5 text-sm text-white outline-none focus:border-purple-400"
          />
          <button
            type="submit"
            disabled={askMutation.isPending || question.trim().length < 3}
            className="inline-flex items-center gap-1.5 rounded-xl bg-purple-500 px-4 py-2.5 text-sm font-bold text-white hover:bg-purple-400 disabled:opacity-50"
          >
            {askMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            Ask
          </button>
        </form>
      </div>

      {/* Conversation History */}
      <div className="space-y-3">
        {history.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-[#0E1525] p-8 text-center text-sm text-slate-400">
            Click a suggested question above or type your own to query verified match facts.
          </div>
        ) : (
          [...history].reverse().map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-slate-800 bg-[#0E1525] p-4 space-y-2.5"
            >
              <div className="text-xs font-semibold text-slate-400">Q: {item.question}</div>
              {item.error ? (
                <div className="flex items-center gap-2 text-sm text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {item.error}
                </div>
              ) : (
                item.response && (
                  <>
                    <p className="text-sm leading-relaxed text-white">{item.response.answer}</p>
                    <div className="flex items-center gap-2">
                      {item.response.provenance === 'verified_match_data' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Verified Match Data
                        </span>
                      ) : item.response.provenance === 'insufficient_data' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                          <HelpCircle className="h-3 w-3" />
                          Insufficient Data
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-700/60 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
                          <HelpCircle className="h-3 w-3" />
                          Unsupported Question
                        </span>
                      )}
                    </div>
                  </>
                )
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
