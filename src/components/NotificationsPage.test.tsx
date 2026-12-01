import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPage } from './NotificationsPage';
import type { Phase1Api } from '../lib/phase1-api';
import { defaultNotificationSettings, type NotificationState } from '../lib/notifications';
const basic: NotificationState = { canManage: false, deviceEnabled: false, configured: true, publicKey: '', settings: null, subscribedMembers: 0, events: [], inbox: [] };
function mockApi(state = basic) {
  return { getNotifications: vi.fn().mockResolvedValue(state), saveNotificationSettings: vi.fn().mockResolvedValue(undefined), previewAnnouncement: vi.fn().mockResolvedValue({ recipients: 2 }), sendAnnouncement: vi.fn().mockResolvedValue({ recipients: 2 }), sendTestNotification: vi.fn(), savePushSubscription: vi.fn(), disablePushSubscription: vi.fn() };
}
function show(api: ReturnType<typeof mockApi>) {
  return render(<MemoryRouter><NotificationsPage api={api as unknown as Phase1Api} memberId="self" /></MemoryRouter>);
}
beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
describe('notification controls', () => {
  it('does not request permission on load and hides Admin controls from members', async () => {
    const api = mockApi(); show(api);
    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Team controls' })).not.toBeInTheDocument();
    expect(screen.queryByText('In-app message')).not.toBeInTheDocument();
    expect(api.savePushSubscription).not.toHaveBeenCalled();
  });
  it('keeps all automations off until an Admin saves changes', async () => {
    const api = mockApi({ ...basic, canManage: true, settings: defaultNotificationSettings }); const user = userEvent.setup(); show(api);
    await user.click(await screen.findByRole('tab', { name: 'Team controls' }));
    for (const label of ['New events','Event changes and cancellations','RSVP reminders','Unpaid Practice reminders']) expect(screen.getByLabelText(label)).not.toBeChecked();
    await user.click(screen.getByLabelText('RSVP reminders'));
    await user.click(screen.getByRole('button', { name: 'Save notification rules' }));
    expect(await screen.findByText('Notification rules saved.')).toBeInTheDocument();
    expect(api.saveNotificationSettings).toHaveBeenCalledWith({ ...defaultNotificationSettings, rsvp_enabled: true });
  });
  it('requires a fresh preview after edits and sends an idempotency key', async () => {
    const api = mockApi({ ...basic, canManage: true, settings: defaultNotificationSettings }); const user = userEvent.setup(); show(api);
    await user.click(await screen.findByRole('tab', { name: 'Team controls' }));
    await user.type(screen.getByLabelText('In-app message'), 'Team dinner on Saturday');
    expect(screen.queryByRole('button', { name: 'Send notification' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Preview notification' }));
    expect(await screen.findByText('2 recipients')).toBeInTheDocument();
    expect(screen.getByText('A new team announcement is available.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('In-app message'), '!');
    expect(screen.queryByRole('button', { name: 'Send notification' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Preview notification' }));
    await user.click(await screen.findByRole('button', { name: 'Send notification' }));
    expect(await screen.findByText('Notification queued for 2 members.')).toBeInTheDocument();
    expect(api.sendAnnouncement).toHaveBeenCalledWith({ audience: 'all', eventId: null, message: 'Team dinner on Saturday!' }, expect.any(String));
  });
  it('shows a load error with retry and clears private messages on profile change', async () => {
    const api = mockApi({ ...basic, inbox: [{ id: 'private', message: 'Private reminder', kind: 'unpaid', eventId: null, createdAt: '2026-11-28T09:00:00Z' }] });
    api.getNotifications.mockRejectedValueOnce(new Error('Offline'));
    const view = show(api);
    expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry notifications' }));
    await screen.findByText('Private reminder');
    api.getNotifications.mockImplementation(() => new Promise(() => {}));
    view.rerender(<MemoryRouter><NotificationsPage api={api as unknown as Phase1Api} memberId="other" /></MemoryRouter>);
    expect(screen.queryByText('Private reminder')).not.toBeInTheDocument();
  });
});
