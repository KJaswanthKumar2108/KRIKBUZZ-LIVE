import type { ReactNode } from 'react';
import { type CachedBall } from '../lib/offlineDb';

export function Panel({
  children,
  className = '',
  variant = 'card',
}: {
  children: ReactNode;
  className?: string;
  variant?: 'card' | 'elevated' | 'pitch';
}) {
  const bg =
    variant === 'pitch'
      ? 'bg-pitch'
      : variant === 'elevated'
        ? 'bg-elevated shadow-card'
        : 'bg-card shadow-card';

  return <div className={`rounded-xl border border-edge ${bg} ${className}`}>{children}</div>;
}

export function StatusPill({
  tone,
  children,
  className = '',
}: {
  tone: 'green' | 'teal' | 'amber' | 'red' | 'neutral';
  children: ReactNode;
  className?: string;
}) {
  const styles: Record<typeof tone, string> = {
    green: 'border-green/30 bg-green/10 text-green',
    teal: 'border-teal/30 bg-teal/10 text-teal',
    amber: 'border-amber/30 bg-amber/10 text-amber',
    red: 'border-red/30 bg-red/10 text-red',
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
      className={`animate-pulse rounded-xl border border-edge bg-pitch ${className}`}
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
    <div className="flex flex-col items-center justify-center rounded-xl border border-edge bg-card px-6 py-10 text-center shadow-card">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-edge bg-pitch text-ink-secondary">
        {icon}
      </div>
      <h3 className="mt-3 font-display text-base font-bold text-ink-primary">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-secondary">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function getBallChipStyle(ball: CachedBall): { label: string; cls: string; srText: string } {
  if (ball.wicket) {
    return {
      label: 'W',
      cls: 'bg-red text-white dark:text-[#0C1511] font-extrabold',
      srText: 'Wicket',
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: `${ball.totalRuns}wd`,
      cls: 'border border-amber/40 bg-amber/12 text-amber font-bold',
      srText: `${ball.totalRuns} wide`,
    };
  }
  if (ball.extraType === 'no_ball') {
    return {
      label: `${ball.totalRuns}nb`,
      cls: 'border border-amber/40 bg-amber/12 text-amber font-bold',
      srText: `${ball.totalRuns} no ball`,
    };
  }
  if (ball.extraType === 'bye') {
    return {
      label: `${ball.totalRuns}b`,
      cls: 'border border-edge bg-pitch text-ink-primary font-semibold',
      srText: `${ball.totalRuns} bye`,
    };
  }
  if (ball.extraType === 'leg_bye') {
    return {
      label: `${ball.totalRuns}lb`,
      cls: 'border border-edge bg-pitch text-ink-primary font-semibold',
      srText: `${ball.totalRuns} leg bye`,
    };
  }
  if (ball.runsBat === 6) {
    return {
      label: '6',
      cls: 'bg-green text-green-fg font-extrabold',
      srText: 'Six runs',
    };
  }
  if (ball.runsBat === 4) {
    return {
      label: '4',
      cls: 'bg-teal text-teal-fg font-extrabold',
      srText: 'Four runs',
    };
  }
  return {
    label: String(ball.totalRuns),
    cls: 'border border-edge bg-pitch text-ink-primary font-semibold',
    srText: `${ball.totalRuns} runs`,
  };
}
