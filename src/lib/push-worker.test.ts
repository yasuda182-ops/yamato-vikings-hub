import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
const source = readFileSync('public/sw.js', 'utf8');
function worker() {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const openWindow = vi.fn().mockResolvedValue(undefined);
  runInNewContext(source, { URL, self: { addEventListener: (name: string, handler: (event: unknown) => void) => { handlers[name] = handler; }, registration: { scope: 'https://example.com/yamato-vikings-hub/', showNotification }, clients: { matchAll: async () => [], openWindow } } });
  return { handlers, showNotification, openWindow };
}
describe('push service worker', () => {
  it('shows a visible fallback for malformed pushes', async () => {
    const test = worker(); let done = Promise.resolve();
    test.handlers.push({ data: { json: () => { throw new Error('Bad payload'); } }, waitUntil: (promise: Promise<void>) => { done = promise; } });
    await done;
    expect(test.showNotification).toHaveBeenCalledWith('Yamato Vikings', expect.objectContaining({ body: 'Open Team Hub for an update.', data: { path: '#/notifications' } }));
  });
  it('never opens an external URL supplied in notification data', async () => {
    const test = worker(); let done = Promise.resolve();
    const close = vi.fn();
    test.handlers.notificationclick({ notification: { close, data: { path: 'https://evil.example/' } }, waitUntil: (promise: Promise<void>) => { done = promise; } });
    await done;
    expect(close).toHaveBeenCalledOnce();
    expect(test.openWindow).toHaveBeenCalledWith('https://example.com/yamato-vikings-hub/#/notifications');
  });
});
