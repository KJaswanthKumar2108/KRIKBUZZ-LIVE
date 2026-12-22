import { AlertPushPayloadSchema, type AlertPushPayload } from '@krikbuzz/shared';

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function parsePushPayload(rawText: string | null | undefined): AlertPushPayload | null {
  if (!rawText) return null;
  try {
    const parsed = AlertPushPayloadSchema.safeParse(JSON.parse(rawText));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function resolveNotificationTargetUrl(
  data: { url?: unknown } | null | undefined,
  origin: string
): string {
  const rawUrl = typeof data?.url === 'string' && data.url.startsWith('/') ? data.url : '/match/demo';
  return new URL(rawUrl, origin).toString();
}
