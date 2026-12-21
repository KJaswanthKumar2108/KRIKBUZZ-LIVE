import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';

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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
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
      setErrorMsg(null);
      void refetch();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setErrorMsg(
            `Slow down! Rate limit reached (5 messages / 10s). Try again in ${err.retryAfterSeconds ?? 5}s.`
          );
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg('Failed to send message.');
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
    <div className="flex h-[calc(100vh-11rem)] flex-col rounded-2xl border border-slate-800 bg-[#0E1525]">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-lime-400" />
          <h1 className="font-display text-lg font-bold text-white">Live Fan Chat</h1>
        </div>
        <span className="text-[11px] text-slate-400">AI Moderated • 5 msgs / 10s</span>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {isLoading ? (
          <div className="text-center text-sm text-slate-400">Loading chat...</div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            No messages yet. Start the match conversation!
          </div>
        ) : (
          messages.map((m) => {
            const isMe = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-300">{m.userName}</span>
                  <span>{new Date(m.createdAt).toLocaleTimeString()}</span>
                </div>
                <div
                  className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${
                    isMe
                      ? 'bg-lime-400/15 text-lime-100 border border-lime-400/30'
                      : 'bg-[#070B14] text-slate-200 border border-slate-800'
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

      <div className="border-t border-slate-800 p-3">
        {errorMsg && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!token ? (
          <div className="py-2 text-center text-xs text-slate-400">
            <Link to="/login" className="font-semibold text-lime-400 hover:underline">
              Sign in
            </Link>{' '}
            to join the live fan chat.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={280}
              placeholder="Cheer for your team..."
              className="flex-1 rounded-xl border border-slate-700 bg-[#070B14] px-3.5 py-2.5 text-sm text-white outline-none focus:border-lime-400"
            />
            <button
              type="submit"
              disabled={sendMutation.isPending || !text.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-lime-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-lime-300 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
