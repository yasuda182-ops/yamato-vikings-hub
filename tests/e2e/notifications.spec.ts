import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });
for (const width of [320,390,430]) {
  test(`notification consent and Admin controls at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date('2026-11-28T10:00:00Z'));
    await page.addInitScript(() => {
      let subscription: unknown = null;
      const value = { endpoint: 'https://fcm.googleapis.com/browser-test', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/browser-test', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }), unsubscribe: async () => { subscription = null; return true; } };
      const registration = { pushManager: { getSubscription: async () => subscription, subscribe: async () => { subscription = value; return value; } } };
      Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
      Object.defineProperty(window, 'PushManager', { value: function () {}, configurable: true });
      Object.defineProperty(window, 'Notification', { value: { permission: 'default', requestPermission: async () => 'granted' }, configurable: true });
      Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration) }, configurable: true });
    });
    await page.goto('./');
    await page.getByLabel('Team password').fill('demo'); await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('First name').fill('Admin'); await page.getByRole('button', { name: 'Create profile' }).click();
    await page.getByRole('link', { name: 'Notifications', exact: true }).click();
    await expect(page.getByText('No notifications yet.')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`notifications-device-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Enable notifications', exact: true }).click();
    await expect(page.getByText('Notifications enabled on this device.')).toBeVisible();
    await page.getByRole('button', { name: 'Send test notification' }).click();
    await expect(page.getByText('Test notification queued.')).toBeVisible();
    await page.getByRole('tab', { name: 'Team controls' }).click();
    await expect(page.getByLabel('New events')).not.toBeChecked();
    await page.getByLabel('RSVP reminders', { exact: true }).check();
    await page.getByLabel('Hours before RSVP deadline').fill('12');
    await page.getByRole('button', { name: 'Save notification rules' }).click();
    await expect(page.getByText('Notification rules saved.')).toBeVisible();
    await page.getByLabel('In-app message').fill('Team dinner on Saturday. See you there!');
    await page.getByRole('button', { name: 'Preview notification' }).click();
    await expect(page.getByText('1 recipient', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`notifications-admin-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.getByRole('button', { name: 'Send notification', exact: true }).click();
    await expect(page.getByText('Notification queued for 1 member.')).toBeVisible();
    await page.getByRole('link', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Switch profile' }).click(); await page.getByRole('button', { name: /new/ }).click();
    await page.getByLabel('First name').fill('Member'); await page.getByRole('button', { name: 'Create profile' }).click();
    await page.getByRole('link', { name: 'Notifications', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Team controls' })).toHaveCount(0);
    await expect(page.getByText('Team dinner on Saturday. See you there!')).toHaveCount(0);
    await expect(page.getByText('No notifications yet.')).toBeVisible();
  });
}
