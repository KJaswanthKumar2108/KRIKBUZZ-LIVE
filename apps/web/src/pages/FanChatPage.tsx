import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { EmptyState, Panel, StatusPill } from '../components/ui';

interface ChatMsg {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export function FanChatPage() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const chatTick = useMatchStore((s) => s.chatTick);
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'red' | 'amber'; text: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['chat', 'demo'],
    queryFn: () => apiFetch<{ messages: ChatMsg[] }>('/api/matches/demo/chat'),
  });

  useEffect(() => {
    if (chatTick > 0) {
      void refetch();
    }
  }, [chatTick, refetch]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [data?.messages.length]);

  const sendMutation = useMutation({
    mutationFn: (messageText: string) =>
      apiFetch('/api/matches/demo/chat', {
        method: 'POST',
        token,
        body: JSON.stringify({ text: messageText }),
      }),
    onSuccess: () => {
      setText('');
      setFeedback(null);
      void refetch();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setFeedback({
            tone: 'amber',
            text: `Rate limit reached (5 messages / 10s). Try again in ${err.retryAfterSeconds ?? 5}s.`,
          });
        } else {
          setFeedback({ tone: 'red', text: err.message });
        }
      } else {
        setFeedback({ tone: 'red', text: 'Failed to send message.' });
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sendMutation.isPending) return;
    sendMutation.mutate(text.trim());
  };

  const messages = data?.messages ?? [];

  return (
    <Panel className="flex h-[calc(100vh-11.5rem)] flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-edge bg-pitch px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <MessageSquare className="h-5 w-5 shrink-0 text-green" aria-hidden="true" />
          <h1 className="truncate font-display text-base font-bold text-ink-primary sm:text-lg">
            Match-Day Fan Chat
          </h1>
        </div>
        <StatusPill tone="teal" className="shrink-0 whitespace-nowrap">
          Moderated • 5 / 10s
        </StatusPill>
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
        {isLoading ? (
          <div className="py-10 text-center text-sm text-ink-secondary">Loading fan chat...</div>
        ) : messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquare className="h-5 w-5" />}
            title="Pavilion chat is quiet"
            description="Start the match-day conversation with fellow fans."
          />
        ) : (
          messages.map((m) => {
            const isMe = user?.id === m.userId;
            return (
              <div key={m.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                <div className="mb-1 flex items-center gap-2 text-[11px] text-ink-secondary tabular-nums">
                  <span className="font-semibold text-ink-primary">{m.userName}</span>
                  <span>{new Date(m.createdAt).toLocaleTimeString()}</span>
                </div>
                <div
                  className={`max-w-[82%] rounded-2xl border px-3.5 py-2.5 text-sm leading-relaxed ${
                    isMe
                      ? 'border-green/35 bg-selected text-ink-primary'
                      : 'border-edge bg-pitch text-ink-primary'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-edge bg-pitch p-3.5">
        {feedback && (
          <div
            role="alert"
            className={`mb-2.5 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
              feedback.tone === 'red'
                ? 'border-red/35 bg-red/10 text-red'
                : 'border-amber/35 bg-amber/10 text-amber'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback.text}</span>
          </div>
        )}

        {!token ? (
          <div className="py-2 text-center text-xs text-ink-secondary">
            <Link to="/login" className="font-bold text-green hover:underline">
              Sign in
            </Link>{' '}
            to join the live fan conversation.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={280}
              aria-label="Fan chat message"
              placeholder="Share your reaction to the delivery..."
              className="flex-1 rounded-xl border border-edge bg-card px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-secondary/70 outline-none focus:border-green"
            />
            <button
              type="submit"
              disabled={sendMutation.isPending || !text.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-green px-4 py-2.5 text-sm font-bold text-green-fg transition hover:opacity-90 disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        )}
      </div>
    </Panel>
  );
}
