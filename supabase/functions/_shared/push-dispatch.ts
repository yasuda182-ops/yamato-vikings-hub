import webpush from 'npm:web-push@3.6.7';
import { validPushEndpoint } from './notifications.ts';

export function deliveryOutcome(status: number) {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'gone';
  if (status === 429 || status >= 500) return 'retry';
  return 'failed';
}

export function notificationPayload(target: { kind: string; eventId: string | null; jobId: string }) {
  const event = target.eventId && ['new_event', 'event_change', 'rsvp'].includes(target.kind);
  const bodies: Record<string, string> = {
    new_event: 'A new team event is open.', event_change: 'A team event has changed. Open Team Hub for details.',
    rsvp: 'Please check your RSVP before the deadline.', unpaid: 'Please check your Practice payments in Team Hub.',
    announcement: 'A new team announcement is available.', test: 'Your team notifications are ready.',
  };
  return { title: 'Yamato Vikings', body: bodies[target.kind] ?? 'Open Team Hub for an update.', tag: target.jobId, path: event ? `#/events/${target.eventId}` : target.kind === 'unpaid' ? '#/' : '#/notifications' };
}

type RpcClient = { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
export async function dispatchPush(client: RpcClient, env: { publicKey: string; privateKey: string; subject: string }) {
  const { data, error } = await client.rpc('claim_push_deliveries');
  if (error) throw new Error('Could not claim notifications');
  let sent = 0;
  for (const delivery of data as { id: string; lease_token: string }[] ?? []) {
    const args = { p_delivery_id: delivery.id, p_lease_token: delivery.lease_token };
    const targetResult = await client.rpc('push_delivery_target', args);
    if (targetResult.error) continue;
    const target = targetResult.data as { endpoint: string; keys: { p256dh: string; auth: string }; kind: string; eventId: string | null; jobId: string } | null;
    let outcome = 'cancelled'; let status = 0;
    if (target && validPushEndpoint(target.endpoint)) {
      try {
        const request = webpush.generateRequestDetails(target, JSON.stringify(notificationPayload(target)), {
          vapidDetails: { subject: env.subject, publicKey: env.publicKey, privateKey: env.privateKey }, TTL: 3600, urgency: 'normal', topic: target.jobId.replaceAll('-', ''),
        });
        const response = await fetch(request.endpoint, { method: 'POST', headers: request.headers as HeadersInit, body: request.body, redirect: 'error', signal: AbortSignal.timeout(5000) });
        status = response.status; outcome = deliveryOutcome(status);
        await response.body?.cancel();
        if (outcome === 'sent') sent++;
      } catch { outcome = 'retry'; }
    }
    const finished = await client.rpc('finish_push_delivery', { ...args, p_outcome: outcome, p_status_code: status });
    if (finished.error) throw new Error('Could not record delivery outcome');
  }
  return { sent };
}

export async function validWorkerSecret(provided: string | null, expected: string | undefined) {
  if (!provided || !expected || expected.length < 32) return false;
  const encode = new TextEncoder();
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256', encode.encode(provided)));
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', encode.encode(expected)));
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}
