export const audiences = ['all', 'unanswered', 'going_maybe', 'unpaid'] as const;
export type NotificationAudience = (typeof audiences)[number];
export const audienceLabels: Record<NotificationAudience, string> = { all: 'All members', unanswered: 'No RSVP yet', going_maybe: 'Going or Maybe', unpaid: 'Unpaid Practices' };
export type NotificationSettings = {
  new_event_enabled: boolean;
  changes_enabled: boolean;
  changes_audience: 'all' | 'going_maybe';
  rsvp_enabled: boolean;
  rsvp_hours: number;
  rsvp_audience: 'all' | 'unanswered' | 'going_maybe';
  unpaid_enabled: boolean;
  unpaid_after_days: number;
  unpaid_repeat_days: number;
  unpaid_hour: number;
};
export const defaultNotificationSettings: NotificationSettings = {
  new_event_enabled: false, changes_enabled: false, changes_audience: 'going_maybe',
  rsvp_enabled: false, rsvp_hours: 24, rsvp_audience: 'unanswered',
  unpaid_enabled: false, unpaid_after_days: 7, unpaid_repeat_days: 7, unpaid_hour: 9,
};
export type NotificationState = {
  canManage: boolean;
  deviceEnabled: boolean;
  publicKey: string;
  configured: boolean;
  settings: NotificationSettings | null;
  subscribedMembers: number;
  events: { id: string; title: string; event_date: string }[];
  inbox: { id: string; message: string; kind: string; eventId: string | null; createdAt: string }[];
};
export type AnnouncementDraft = { audience: NotificationAudience; eventId: string | null; message: string };
export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

export function pushSupport() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  if (ios && !standalone) return 'install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'supported' : 'unsupported';
}

export async function enableDevicePush(api: { savePushSubscription: (input: PushSubscriptionInput) => Promise<void> }, publicKey: string) {
  if (Notification.permission === 'denied') throw new Error('Notifications are blocked in your device settings.');
  // Request permission directly from the tap, before awaiting worker registration.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');
  await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  const registration = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (value) => value.charCodeAt(0));
  const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error('Could not register this device.');
  await api.savePushSubscription({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
}
