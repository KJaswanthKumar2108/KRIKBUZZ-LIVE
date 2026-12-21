import { ArrowDownToLine, Radio, RefreshCw, WifiOff } from 'lucide-react';
import { useMatchStore } from '../stores/matchStore';

export function ConnectionBadge() {
  const connectionState = useMatchStore((s) => s.connectionState);
  const lastAppliedSeq = useMatchStore((s) => s.lastAppliedSeq);

  if (connectionState === 'LIVE') {
    return (
      <span
        role="status"
        aria-label={`Live stream connected, sequence ${lastAppliedSeq}`}
        className="inline-flex items-center gap-1.5 rounded-full border border-teal/35 bg-teal/12 px-2.5 py-1 text-xs font-semibold text-teal tabular-nums"
      >
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-teal" />
        </span>
        <span>LIVE</span>
        <span className="text-[11px] text-teal/80">#{lastAppliedSeq}</span>
      </span>
    );
  }

  if (connectionState === 'CATCHING_UP') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 rounded-full border border-boundary/35 bg-boundary/12 px-2.5 py-1 text-xs font-semibold text-boundary"
      >
        <ArrowDownToLine className="h-3.5 w-3.5 animate-bounce" aria-hidden="true" />
        <span>CATCHING UP</span>
      </span>
    );
  }

  if (connectionState === 'RECONNECTING') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber/35 bg-amber/12 px-2.5 py-1 text-xs font-semibold text-amber"
      >
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>RECONNECTING</span>
      </span>
    );
  }

  return (
    <span
      role="status"
      className="inline-flex items-center gap-1.5 rounded-full border border-coral/35 bg-coral/12 px-2.5 py-1 text-xs font-semibold text-coral"
    >
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      <span>OFFLINE</span>
    </span>
  );
}

export function OfflineBanner() {
  const connectionState = useMatchStore((s) => s.connectionState);
  const lastSyncAt = useMatchStore((s) => s.lastSyncAt);

  if (connectionState !== 'OFFLINE') return null;

  return (
    <div
      role="alert"
      className="border-b border-coral/30 bg-coral/10 px-4 py-2 text-xs text-ink-primary"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium text-coral">
          <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Offline Mode — Showing last cached scorecard from IndexedDB (not live).
        </span>
        {lastSyncAt && (
          <span className="text-ink-secondary tabular-nums">
            Last synced: {new Date(lastSyncAt).toLocaleTimeString()}
          </span>
        )}
      </div>
    </div>
  );
}
