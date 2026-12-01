import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableDevicePush, pushSupport } from './notifications';
afterEach(() => vi.unstubAllGlobals());
describe('push permission', () => {
  it('requests permission only through the enable action and registers the real subscription', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    const sub = { toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/test', keys: { p256dh: 'key', auth: 'auth' } }) };
    const subscribe = vi.fn().mockResolvedValue(sub);
    const registration = { pushManager: { getSubscription: vi.fn().mockResolvedValue(null), subscribe } };
    const register = vi.fn().mockResolvedValue(registration);
    vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve(registration) } });
    const api = { savePushSubscription: vi.fn().mockResolvedValue(undefined) };
    await enableDevicePush(api, 'B'.repeat(87));
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledOnce();
    expect(api.savePushSubscription).toHaveBeenCalledWith(sub.toJSON());
  });
  it('does not subscribe when permission is denied', async () => {
    vi.stubGlobal('Notification', { permission: 'denied' });
    const api = { savePushSubscription: vi.fn() };
    await expect(enableDevicePush(api, '')).rejects.toThrow('blocked');
    expect(api.savePushSubscription).not.toHaveBeenCalled();
  });
  it('requires the iPhone Home Screen app', () => {
    vi.stubGlobal('navigator', { userAgent: 'iPhone', platform: 'iPhone', maxTouchPoints: 1 });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(pushSupport()).toBe('install');
  });
});
