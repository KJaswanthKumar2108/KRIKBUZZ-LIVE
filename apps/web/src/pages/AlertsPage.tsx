import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Loader2,
  Smartphone,
} from 'lucide-react';
import type { NotificationPreferences } from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { urlBase64ToUint8Array } from '../lib/pushHelpers';
import { useAuthStore } from '../stores/authStore';
import { Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface CapabilityResponse {
  pushAvailable: boolean;
  vapidPublicKey: string | null;
  reason?: string;
}

interface PreferencesResponse {
  preferences: NotificationPreferences;
  subscribedMatchIds: string[];
  subscriptionCount: number;
}

const CATEGORY_ITEMS: Array<{
  key: keyof Omit<NotificationPreferences, 'enabled'>;
  label: string;
  description: string;
}> = [
  { key: 'wickets', label: 'Wickets', description: 'Dismissals, bowler credit, and updated team score.' },
  { key: 'sixes', label: 'Sixes', description: 'Maximum hits over the boundary rope.' },
  { key: 'fours', label: 'Fours', description: 'Crisp boundaries along the ground or over the ring.' },
  {
    key: 'milestones',
    label: 'Player Milestones (50 & 100)',
    description: 'Half-centuries and centuries reached in the innings.',
  },
  { key: 'overs', label: 'End of Overs', description: 'Over-by-over score summary after 6 legal balls.' },
  { key: 'inningsBreaks', label: 'Innings Breaks', description: 'Innings total and chase target.' },
  { key: 'matchResults', label: 'Match Results', description: 'Final result and winning margin.' },
];

export function AlertsPage() {
  const token = useAuthStore((s) => s.token);
  const queryClient = useQueryClient();

  const browserSupported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    browserSupported ? Notification.permission : 'unsupported'
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'teal' | 'amber' | 'red'; text: string } | null>(
    null
  );

  const { data: capability } = useQuery({
    queryKey: ['alerts-capability'],
    queryFn: () => apiFetch<CapabilityResponse>('/api/alerts/capability'),
    staleTime: 60000,
  });

  const { data: prefsData, isLoading } = useQuery({
    queryKey: ['alerts-preferences'],
    queryFn: () => apiFetch<PreferencesResponse>('/api/alerts/preferences', { token }),
    enabled: Boolean(token),
  });

  const updatePrefsMutation = useMutation({
    mutationFn: (patch: Partial<NotificationPreferences>) =>
      apiFetch<{ preferences: NotificationPreferences }>('/api/alerts/preferences', {
        method: 'PUT',
        token,
        body: JSON.stringify(patch),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts-preferences'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Failed to update preferences.',
      });
    },
  });

  const matchSubMutation = useMutation({
    mutationFn: (subscribe: boolean) =>
      apiFetch('/api/matches/demo/alerts/subscribe', {
        method: subscribe ? 'POST' : 'DELETE',
        token,
      }),
    onSuccess: (_data, subscribe) => {
      setFeedback({
        tone: 'teal',
        text: subscribe
          ? 'Subscribed to Smart Match Alerts for Demo T20.'
          : 'Unsubscribed from Demo T20 alerts.',
      });
      void queryClient.invalidateQueries({ queryKey: ['alerts-preferences'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Failed to update match subscription.',
      });
    },
  });

  const handleEnableBrowserPush = async () => {
    if (!browserSupported) {
      setFeedback({ tone: 'amber', text: 'This browser does not support Web Push notifications.' });
      return;
    }
    if (!capability?.pushAvailable || !capability.vapidPublicKey) {
      setFeedback({
        tone: 'amber',
        text: capability?.reason ?? 'Server VAPID keys are not configured for Web Push.',
      });
      return;
    }

    setPushBusy(true);
    setFeedback(null);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') {
        setFeedback({
          tone: 'amber',
          text:
            result === 'denied'
              ? 'Browser notifications are blocked. Enable them in your browser site settings.'
              : 'Notification permission was dismissed.',
        });
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const existingSub = await reg.pushManager.getSubscription();
      const sub =
        existingSub ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(capability.vapidPublicKey) as BufferSource,
        }));

      const json = sub.toJSON();
      await apiFetch('/api/alerts/subscriptions', {
        method: 'POST',
        token,
        body: JSON.stringify({
          endpoint: sub.endpoint,
          expirationTime: json.expirationTime ?? null,
          keys: {
            p256dh: json.keys?.p256dh ?? '',
            auth: json.keys?.auth ?? '',
          },
          userAgent: navigator.userAgent.slice(0, 200),
        }),
      });

      setFeedback({
        tone: 'teal',
        text: 'This device is now registered for background Smart Match Alerts.',
      });
      void queryClient.invalidateQueries({ queryKey: ['alerts-preferences'] });
    } catch (err) {
      setFeedback({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Unable to register push subscription.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableBrowserPush = async () => {
    if (!browserSupported) return;
    setPushBusy(true);
    setFeedback(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await apiFetch('/api/alerts/subscriptions', {
          method: 'DELETE',
          token,
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setFeedback({ tone: 'teal', text: 'Push notifications disabled on this device.' });
      void queryClient.invalidateQueries({ queryKey: ['alerts-preferences'] });
    } catch (err) {
      setFeedback({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Unable to remove push subscription.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const prefs = prefsData?.preferences;
  const isDemoSubscribed = prefsData?.subscribedMatchIds.includes('demo') ?? false;

  return (
    <div className="space-y-6">
      {/* Header & Permission Status */}
      <Panel className="border-t-2 border-t-green p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BellRing className="h-5 w-5 text-green" aria-hidden="true" />
            <h1 className="font-display text-xl font-bold text-ink-primary">Smart Match Alerts</h1>
          </div>

          <StatusPill
            tone={
              permission === 'granted' ? 'teal' : permission === 'denied' ? 'red' : 'amber'
            }
          >
            {permission === 'granted'
              ? 'Permission Granted'
              : permission === 'denied'
                ? 'Permission Denied'
                : permission === 'default'
                  ? 'Permission Not Requested'
                  : 'Browser Unsupported'}
          </StatusPill>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Receive real-time Web Push notifications for wickets, boundaries, player milestones, and
          match results — even when Krikbuzz Live is closed. On iOS/mobile, install Krikbuzz Live
          as a PWA to enable background push notifications.
        </p>

        {capability && !capability.pushAvailable && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber/35 bg-amber/10 p-3.5 text-xs text-amber">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <strong>Push delivery unavailable:</strong> {capability.reason} Your preferences and
              match subscriptions are still saved in PostgreSQL.
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              feedback.tone === 'teal'
                ? 'border-teal/35 bg-teal/10 text-teal'
                : feedback.tone === 'amber'
                  ? 'border-amber/35 bg-amber/10 text-amber'
                  : 'border-red/35 bg-red/10 text-red'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback.text}</span>
          </div>
        )}

        {!token ? (
          <div className="mt-5 rounded-xl border border-edge bg-pitch p-4 text-sm text-ink-secondary">
            <Link to="/login" className="font-bold text-green hover:underline">
              Sign in
            </Link>{' '}
            or{' '}
            <Link to="/signup" className="font-bold text-green hover:underline">
              create a fan account
            </Link>{' '}
            to save your Smart Match Alerts preferences and register this device.
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={pushBusy || !capability?.pushAvailable || permission === 'denied'}
              onClick={handleEnableBrowserPush}
              className="inline-flex items-center gap-2 rounded-xl bg-green px-4 py-2.5 text-xs font-bold text-green-fg transition hover:opacity-90 disabled:opacity-50"
            >
              {pushBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Bell className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Enable Browser Notifications</span>
            </button>

            {(prefsData?.subscriptionCount ?? 0) > 0 && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={handleDisableBrowserPush}
                className="inline-flex items-center gap-2 rounded-xl border border-edge bg-pitch px-4 py-2.5 text-xs font-semibold text-ink-primary transition hover:bg-selected disabled:opacity-50"
              >
                <BellOff className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                <span>Disable This Device</span>
              </button>
            )}

            <span className="inline-flex items-center gap-1.5 text-xs text-ink-secondary tabular-nums">
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              {prefsData?.subscriptionCount ?? 0} registered device(s)
            </span>
          </div>
        )}
      </Panel>

      {/* Match Subscription & Category Preferences */}
      {token && (
        <>
          {isLoading || !prefs ? (
            <SkeletonBlock className="h-64" />
          ) : (
            <div className="grid gap-5 lg:grid-cols-12">
              <Panel className="p-5 lg:col-span-5">
                <h2 className="font-display text-base font-bold text-ink-primary">
                  Match Subscriptions
                </h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Choose which live fixtures send alerts to your registered devices.
                </p>

                <Panel variant="pitch" className="mt-4 flex items-center justify-between gap-3 p-4">
                  <div>
                    <div className="text-sm font-bold text-ink-primary">Demo T20 (ID: demo)</div>
                    <div className="text-xs text-ink-secondary">
                      Mumbai Mavericks vs Bengaluru Blasters
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={matchSubMutation.isPending}
                    onClick={() => matchSubMutation.mutate(!isDemoSubscribed)}
                    aria-pressed={isDemoSubscribed}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      isDemoSubscribed
                        ? 'border border-green/40 bg-selected text-green'
                        : 'bg-green text-green-fg hover:opacity-90'
                    }`}
                  >
                    {isDemoSubscribed ? 'Subscribed' : 'Subscribe'}
                  </button>
                </Panel>

                <div className="mt-5 flex items-center justify-between border-t border-edge pt-4">
                  <div>
                    <div className="text-sm font-semibold text-ink-primary">
                      Master Alerts Toggle
                    </div>
                    <div className="text-xs text-ink-secondary">
                      Pause all push alerts without losing your category settings.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.enabled}
                    aria-label="Enable Smart Match Alerts"
                    onClick={() => updatePrefsMutation.mutate({ enabled: !prefs.enabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-edge transition ${
                      prefs.enabled ? 'bg-green' : 'bg-pitch'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-card transition ${
                        prefs.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </Panel>

              <Panel className="p-5 lg:col-span-7">
                <h2 className="font-display text-base font-bold text-ink-primary">
                  Alert Categories
                </h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Synced to PostgreSQL for your account across all devices.
                </p>

                <div className="mt-4 divide-y divide-edge">
                  {CATEGORY_ITEMS.map((item) => {
                    const checked = prefs[item.key];
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-4 py-3 first:pt-1 last:pb-0"
                      >
                        <div>
                          <div className="text-sm font-semibold text-ink-primary">{item.label}</div>
                          <div className="text-xs text-ink-secondary">{item.description}</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={item.label}
                          disabled={!prefs.enabled || updatePrefsMutation.isPending}
                          onClick={() =>
                            updatePrefsMutation.mutate({ [item.key]: !checked })
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-edge transition disabled:opacity-45 ${
                            checked ? 'bg-green' : 'bg-pitch'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-card transition ${
                              checked ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </Panel>
            </div>
          )}
        </>
      )}
    </div>
  );
}
