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
        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-green/30 bg-green/10 px-2 py-1 text-[11px] font-semibold text-green tabular-nums sm:px-2.5 sm:text-xs"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-green" aria-hidden="true" />
        <span>LIVE</span>
        <span className="hidden text-[11px] opacity-80 sm:inline">#{lastAppliedSeq}</span>
      </span>
    );
  }

  if (connectionState === 'CATCHING_UP') {
    return (
      <span
        role="status"
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-teal/30 bg-teal/10 px-2 py-1 text-[11px] font-semibold text-teal sm:gap-1.5 sm:px-2.5 sm:text-xs"
      >
        <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>CATCHING UP</span>
      </span>
    );
  }

  if (connectionState === 'RECONNECTING') {
    return (
      <span
        role="status"
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber/30 bg-amber/10 px-2 py-1 text-[11px] font-semibold text-amber sm:gap-1.5 sm:px-2.5 sm:text-xs"
      >
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        <span className="hidden sm:inline">RECONNECTING</span>
        <span className="sm:hidden">SYNCING</span>
      </span>
    );
  }

  return (
    <span
      role="status"
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-red/30 bg-red/10 px-2 py-1 text-[11px] font-semibold text-red sm:gap-1.5 sm:px-2.5 sm:text-xs"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
      className="border-b border-red/25 bg-red/10 px-4 py-2 text-xs text-ink-primary"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-semibold text-red">
          <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Offline Mode — Displaying cached scorecard from IndexedDB (not live).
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
