import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';

interface DiagnosticsResponse {
  timestamp: string;
  currentSeq: number;
  lastEventTimestamp: string | null;
  simulator: {
    enabled: boolean;
    running: boolean;
    hasAdvisoryLock: boolean;
    intervalMs: number;
    lastTickAt: string | null;
    lastError: string | null;
  };
  websocket: { activeConnections: number };
  outbox: { pendingEvents: number };
  commentaryWorker: {
    running: boolean;
    queueDepth: number;
    processedCount: number;
    fallbackCount: number;
    groqConfigured: boolean;
  };
  redis: { configured: boolean; connected: boolean; mode: string; latencyMs?: number; error: string | null };
  database: { ok: boolean; latencyMs?: number; error?: string };
  ai: { groqConfigured: boolean; model: string };
  uptimeSeconds: number;
}

export function DiagnosticsPage() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const lastLatencyMs = useMatchStore((s) => s.lastLatencyMs);

  const { data, error, isLoading } = useQuery({
    queryKey: ['admin-diagnostics'],
    queryFn: () => apiFetch<DiagnosticsResponse>('/api/admin/diagnostics', { token }),
    enabled: Boolean(token && user?.role === 'admin'),
    refetchInterval: 3000,
  });

  if (!token || user?.role !== 'admin') {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6 text-sm text-rose-200">
        Administrator authentication required to view system diagnostics.
      </div>
    );
  }

  if (isLoading) {
    return <div className="h-48 animate-pulse rounded-2xl border border-slate-800 bg-[#0E1525]" />;
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6 text-sm text-rose-200">
        {error instanceof ApiError ? error.message : 'Failed to load diagnostics.'}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5 rounded-2xl border border-purple-500/25 bg-[#0E1525] p-5">
        <ShieldCheck className="h-5 w-5 text-purple-400" />
        <div>
          <h1 className="font-display text-xl font-bold text-white">Admin System Diagnostics</h1>
          <p className="text-xs text-slate-400">
            Live backend telemetry • Snapshot at {new Date(data.timestamp).toLocaleTimeString()}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
          <div className="text-xs text-slate-400">Current Match Sequence</div>
          <div className="mt-1 font-display text-2xl font-bold text-lime-400">
            #{data.currentSeq}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Last event:{' '}
            {data.lastEventTimestamp ? new Date(data.lastEventTimestamp).toLocaleTimeString() : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
          <div className="text-xs text-slate-400">WebSocket & Delivery</div>
          <div className="mt-1 font-display text-2xl font-bold text-white">
            {data.websocket.activeConnections} clients
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Client measured latency: {lastLatencyMs !== null ? `${lastLatencyMs} ms` : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
          <div className="text-xs text-slate-400">Demo Simulator</div>
          <div className="mt-1 font-display text-lg font-bold text-emerald-400">
            {data.simulator.running ? 'Running (Advisory Lock)' : 'Stopped / Standby'}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Interval: {data.simulator.intervalMs} ms
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
          <div className="text-xs text-slate-400">PostgreSQL Health</div>
          <div className="mt-1 font-display text-lg font-bold text-white">
            {data.database.ok ? `Healthy (${data.database.latencyMs} ms)` : 'Unhealthy'}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Pending outbox events: {data.outbox.pendingEvents}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
          <div className="text-xs text-slate-400">Redis Pub/Sub</div>
          <div className="mt-1 font-display text-lg font-bold text-white">
            {data.redis.connected ? `Connected (${data.redis.latencyMs} ms)` : 'Fallback Mode'}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {data.redis.error ?? 'Active'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
          <div className="text-xs text-slate-400">AI & Commentary Worker</div>
          <div className="mt-1 font-display text-lg font-bold text-purple-300">
            {data.ai.groqConfigured ? `Groq (${data.ai.model})` : 'Deterministic Fallback'}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Queue: {data.commentaryWorker.queueDepth} • Processed: {data.commentaryWorker.processedCount}
          </div>
        </div>
      </div>
    </div>
  );
}
