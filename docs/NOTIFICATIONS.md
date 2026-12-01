# Web Push Notifications

## User Flow

- Home > Notifications loads on demand. This device controls OS consent and the current profile's device subscription. Team controls is available only to server-authorized Active Admins.
- iPhone/iPad needs an installed Home Screen web app (iOS/iPadOS 16.4+). Permission is requested only after Enable notifications is tapped. Android uses a compatible browser's push permission.
- The member can disable a device or queue a self-test. Profile unlink/switch disables subscriptions; the newly selected profile must enable notifications again.
- Push subscriptions are device-specific. Active Admins choose automatic categories, event-update audiences, RSVP audiences/lead hours, and unpaid reminder age/repeat interval/Copenhagen hour. New events target all subscribed Active members.
- All automatic categories default OFF. Enabling reminders can include existing upcoming events or outstanding past Practices.
- Manual announcements support All members, No RSVP yet, Going or Maybe, and Unpaid Practices. Preview shows currently reachable member count and generic lock-screen copy. Editing any field invalidates the preview; a request UUID makes retries idempotent.
- Announcement text is available only in each recipient's in-app inbox. Names, amounts and manual message content are never included in the push payload.

## Delivery And Privacy

- Four RLS-enabled private tables hold settings, subscriptions, jobs and per-device delivery leases. No authenticated role can directly read endpoints or encryption keys. Exposed RPCs validate approved devices, current Active profiles, team ownership and Admin privileges.
- Authenticated endpoints use the existing Supabase user client. Only the worker's service-role client can claim/resolve/ack delivery leases.
- The worker is a separate JWT-verification-disabled endpoint protected by a random 256-bit worker secret. It cannot be invoked with a public publishable key or a normal member JWT alone.
- A per-minute pg_cron job invokes it via pg_net. Credentials are stored in Vault and Edge Function secrets, never in source or browser configuration. The Vault worker secret is scoped to dispatch, not a project service key.
- Jobs are deduplicated, expire after 24 hours (RSVP at its deadline), and acquire at most 20 delivery leases per run. Failed transient requests retry at most three times. Expired subscriptions (404/410) are disabled. Push endpoints use a provider hostname allowlist; redirects are refused.
- Immediately before send, recheck subscription enablement, current profile link, approved device/access version, active membership, current RSVP/payment status and automatic-rule enablement. Unpaid reminders are aggregated to one message per member, not one per debt.
- Web Push is best effort, not a guaranteed alarm. OS Focus/battery/network settings can delay or suppress presentation. Send test notification is the physical-device acceptance check.
- New event/change jobs come from database event triggers, not frontend fan-out. Draft and past-event edits do not trigger notifications. RSVP reminders exclude Draft/Cancelled/Completed events and expire at the deadline. Practice debt follows the existing Going/current-payment-rule logic, excluding Draft/Cancelled/future events.

## Deployment

1. Apply controlled_web_push_notifications, notification_worker_schedule, and revalidate_notification_rules_before_delivery migrations.
2. Deploy notifications with normal JWT verification; deploy push-dispatch with --no-verify-jwt (its custom secret guard remains mandatory).
3. Run scripts/configure-push.mjs using an authenticated Supabase CLI (SUPABASE_CLI can point to its binary). It creates/reuses VAPID credentials in Vault and sets Edge secrets without printing them. Reuse the same keys; rotation invalidates existing subscriptions.
4. Run it with --check-worker to validate authenticated dispatch; an empty queue sends nothing. Verify the yamato-push-minute Cron job and security advisors.
5. Publish the frontend and service worker. Keep automatic rules OFF until an Admin configures them.

Never copy Vault values, endpoints, auth encryption keys or private VAPID keys into logs, git, screenshots or frontend environment variables. Store no production subscriptions in fixtures.

## Verification

- npm run lint, typecheck, test, test:functions, test:e2e and build.
- Deno tests use a pinned Web Push library and synthetic encryption keys with mocked HTTP, not real pushes.
- Database tests: annual-awards.sql creates synthetic fixtures; notifications.sql runs in the same BEGIN/ROLLBACK transaction. No real notification is sent.
- Browser tests mock browser permission/subscription APIs only in demo mode and cover portrait 320/390/430, Admin settings, preview/send and member isolation. Physical iPhone/Android delivery requires member consent and a real device.
