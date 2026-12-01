import type { Phase1Api, SessionState } from './phase1-api';
import { defaultNotificationSettings, type NotificationSettings, type NotificationState } from './notifications';

export function createDemoNotifications(session: () => SessionState): Pick<Phase1Api, 'getNotifications' | 'savePushSubscription' | 'disablePushSubscription' | 'saveNotificationSettings' | 'previewAnnouncement' | 'sendAnnouncement' | 'sendTestNotification'> {
  let settings = { ...defaultNotificationSettings };
  const enabled = new Set<string>();
  const inbox = new Map<string, NotificationState['inbox']>();
  const requests = new Set<string>();
  function member(admin = false) {
    const state = session();
    if (!state.hasAccess || !state.selectedMember || state.selectedMember.membership_status !== 'Active') throw new Error('Approved active member profile required');
    if (admin && state.selectedMember.application_role !== 'Admin') throw new Error('Admin permission required');
    return state.selectedMember;
  }
  return {
    async getNotifications() {
      const selected = member();
      return { canManage: selected.application_role === 'Admin', deviceEnabled: enabled.has(selected.id), publicKey: 'B' + 'a'.repeat(86), configured: true,
        settings: selected.application_role === 'Admin' ? settings : null, subscribedMembers: enabled.size, events: [], inbox: inbox.get(selected.id) ?? [] };
    },
    async savePushSubscription() { enabled.add(member().id); },
    async disablePushSubscription() { enabled.delete(member().id); },
    async saveNotificationSettings(next: NotificationSettings) { member(true); settings = { ...next }; },
    async previewAnnouncement(draft) { member(true); return { recipients: draft.audience === 'all' ? enabled.size : 0 }; },
    async sendAnnouncement(draft, requestId) {
      member(true);
      const recipients = draft.audience === 'all' ? [...enabled] : [];
      if (!requests.has(requestId)) {
        requests.add(requestId);
        for (const id of recipients) inbox.set(id, [{ id: crypto.randomUUID(), message: draft.message, kind: 'announcement', eventId: null, createdAt: new Date().toISOString() }, ...inbox.get(id) ?? []]);
      }
      return { recipients: recipients.length };
    },
    async sendTestNotification() { const selected = member(); if (!enabled.has(selected.id)) throw new Error('Enable notifications on this device first'); },
  };
}
