import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { Panel, SkeletonBlock, StatusPill } from '../components/ui';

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
  redis: {
    configured: boolean;
    connected: boolean;
    mode: string;
    latencyMs?: number;
    error: string | null;
  };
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
      <Panel className="border-red/35 p-6 text-sm font-medium text-red">
        Administrator authentication required to access operations & system diagnostics.
      </Panel>
    );
  }

  if (isLoading) return <SkeletonBlock className="h-56" />;

  if (error) {
    return (
      <Panel className="border-red/35 p-6 text-sm font-medium text-red">
        {error instanceof ApiError ? error.message : 'Failed to load diagnostics.'}
      </Panel>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-5">
      <Panel className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-t-teal p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-edge bg-pitch text-teal">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-ink-primary">
              Operations & System Diagnostics
            </h1>
            <p className="text-xs text-ink-secondary tabular-nums">
              Genuine backend telemetry • Snapshot {new Date(data.timestamp).toLocaleTimeString()}
            </p>
          </div>
        </div>
        <StatusPill tone="teal" className="tabular-nums">
          Uptime {data.uptimeSeconds}s
        </StatusPill>
      </Panel>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 tabular-nums">
        <Panel className="p-4">
          <div className="text-xs font-semibold text-ink-secondary">Match Sequence</div>
          <div className="mt-1.5 font-display text-2xl font-extrabold text-green">
            #{data.currentSeq}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            Last event:{' '}
            {data.lastEventTimestamp ? new Date(data.lastEventTimestamp).toLocaleTimeString() : '—'}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs font-semibold text-ink-secondary">WebSocket Connections</div>
          <div className="mt-1.5 font-display text-2xl font-extrabold text-ink-primary">
            {data.websocket.activeConnections} active
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            Client receipt latency: {lastLatencyMs !== null ? `${lastLatencyMs} ms` : '—'}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-secondary">Demo Simulator</span>
            <StatusPill tone={data.simulator.running ? 'green' : 'amber'}>
              {data.simulator.running ? 'Running' : 'Standby'}
            </StatusPill>
          </div>
          <div className="mt-2 text-xs text-ink-secondary">
            Advisory lock: {data.simulator.hasAdvisoryLock ? 'Held' : 'Not held'} •{' '}
            {data.simulator.intervalMs} ms
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-secondary">PostgreSQL</span>
            <StatusPill tone={data.database.ok ? 'green' : 'red'}>
              {data.database.ok ? `Healthy (${data.database.latencyMs} ms)` : 'Unhealthy'}
            </StatusPill>
          </div>
          <div className="mt-2 text-xs text-ink-secondary">
            Pending outbox events: {data.outbox.pendingEvents}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-secondary">Redis Pub/Sub</span>
            <StatusPill tone={data.redis.connected ? 'green' : 'amber'}>
              {data.redis.connected ? `Connected (${data.redis.latencyMs} ms)` : 'Memory Fallback'}
            </StatusPill>
          </div>
          <div className="mt-2 text-xs text-ink-secondary">
            {data.redis.connected ? 'Multi-instance fan-out active' : (data.redis.error ?? 'Not configured')}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-secondary">AI Commentary Worker</span>
            <StatusPill tone={data.ai.groqConfigured ? 'teal' : 'amber'}>
              {data.ai.groqConfigured ? data.ai.model : 'Fallback Mode'}
            </StatusPill>
          </div>
          <div className="mt-2 text-xs text-ink-secondary">
            Queue: {data.commentaryWorker.queueDepth} • Processed:{' '}
            {data.commentaryWorker.processedCount}
          </div>
        </Panel>
      </div>
    </div>
  );
}
