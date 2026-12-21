import { Radio, RefreshCw, WifiOff, ArrowDownToLine } from 'lucide-react';
import { useMatchStore } from '../stores/matchStore';

export function ConnectionBadge() {
  const connectionState = useMatchStore((s) => s.connectionState);
  const lastAppliedSeq = useMatchStore((s) => s.lastAppliedSeq);

  if (connectionState === 'LIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-400">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        LIVE
        <span className="text-[10px] text-emerald-300/70">#{lastAppliedSeq}</span>
      </span>
    );
  }

  if (connectionState === 'CATCHING_UP') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-lime-400/30 bg-lime-400/10 px-2.5 py-1 text-xs font-semibold text-lime-300">
        <ArrowDownToLine className="h-3.5 w-3.5 animate-bounce" />
        CATCHING UP
      </span>
    );
  }

  if (connectionState === 'RECONNECTING') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-300">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        RECONNECTING
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-300">
      <WifiOff className="h-3.5 w-3.5" />
      OFFLINE
    </span>
  );
}

export function OfflineBanner() {
  const connectionState = useMatchStore((s) => s.connectionState);
  const lastSyncAt = useMatchStore((s) => s.lastSyncAt);

  if (connectionState !== 'OFFLINE') return null;

  return (
    <div className="border-b border-rose-500/30 bg-rose-950/50 px-4 py-2 text-xs text-rose-200">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <Radio className="h-3.5 w-3.5 text-rose-400" />
          Offline Mode — Displaying cached scorecard (not live).
        </span>
        {lastSyncAt && (
          <span className="text-rose-300/80">
            Last synced: {new Date(lastSyncAt).toLocaleTimeString()}
          </span>
        )}
      </div>
    </div>
  );
}
