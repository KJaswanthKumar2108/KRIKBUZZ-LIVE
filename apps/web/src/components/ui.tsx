import type { ReactNode } from 'react';
import { type CachedBall } from '../lib/offlineDb';

export function Panel({
  children,
  className = '',
  elevated = false,
}: {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border border-edge ${
        elevated ? 'bg-pitch' : 'bg-pavilion'
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function StatusPill({
  tone,
  children,
  className = '',
}: {
  tone: 'lime' | 'teal' | 'amber' | 'coral' | 'neutral';
  children: ReactNode;
  className?: string;
}) {
  const styles: Record<typeof tone, string> = {
    lime: 'border-boundary/35 bg-boundary/12 text-boundary',
    teal: 'border-teal/35 bg-teal/12 text-teal',
    amber: 'border-amber/35 bg-amber/12 text-amber',
    coral: 'border-coral/35 bg-coral/12 text-coral',
    neutral: 'border-edge bg-pitch text-ink-secondary',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function SkeletonBlock({ className = 'h-24' }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-2xl border border-edge bg-pavilion ${className}`}
      aria-hidden="true"
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-edge bg-pavilion px-6 py-10 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-edge bg-pitch text-ink-secondary">
        {icon}
      </div>
      <h3 className="mt-3 font-display text-base font-bold text-ink-primary">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-secondary">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function getBallChipStyle(ball: CachedBall): { label: string; cls: string } {
  if (ball.wicket) {
    return {
      label: 'W',
      cls: 'bg-coral text-ink-onTeal font-extrabold',
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: `${ball.totalRuns}wd`,
      cls: 'border border-amber/40 bg-amber/15 text-amber font-bold',
    };
  }
  if (ball.extraType === 'no_ball') {
    return {
      label: `${ball.totalRuns}nb`,
      cls: 'border border-amber/40 bg-amber/15 text-amber font-bold',
    };
  }
  if (ball.runsBat === 6) {
    return {
      label: '6',
      cls: 'bg-boundary text-ink-onLime font-extrabold',
    };
  }
  if (ball.runsBat === 4) {
    return {
      label: '4',
      cls: 'bg-teal text-ink-onTeal font-extrabold',
    };
  }
  return {
    label: String(ball.totalRuns),
    cls: 'border border-edge bg-pitch text-ink-primary font-semibold',
  };
}
