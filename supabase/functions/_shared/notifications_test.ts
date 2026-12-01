import { notificationRequest, validPushEndpoint } from './notifications.ts';
import { deliveryOutcome, dispatchPush, notificationPayload, validWorkerSecret } from './push-dispatch.ts';
import webpush from 'npm:web-push@3.6.7';
import { createECDH, randomBytes } from 'node:crypto';
const teamId = '00000000-0000-0000-0000-000000000001';
Deno.test('push endpoints reject SSRF, credentials, redirects and lookalike domains', () => {
  for (const url of ['http://fcm.googleapis.com/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://fcm.googleapis.com.evil.test/a', 'https://fcm.googleapis.com:444/a', 'https://user:pass@fcm.googleapis.com/a', 'https://example.com/a']) {
    if (validPushEndpoint(url)) throw new Error('Unsafe push endpoint accepted');
  }
  for (const url of ['https://fcm.googleapis.com/fcm/send/token', 'https://web.push.apple.com/Qtoken', 'https://updates.push.services.mozilla.com/wpush/v2/token']) if (!validPushEndpoint(url)) throw new Error('Supported endpoint rejected');
});
Deno.test('notification requests never trust client member IDs or Admin claims', () => {
  const request = notificationRequest({ teamId, action: 'subscribe', memberId: 'spoof', isAdmin: true, subscription: { endpoint: 'https://fcm.googleapis.com/a', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } } });
  if (request.rpc !== 'save_device_push' || 'memberId' in request.args || 'isAdmin' in request.args) throw new Error('Unsafe subscription args');
  let rejected = false;
  try { notificationRequest({ teamId, action: 'send', audience: 'unanswered', eventId: null, message: 'Hi', requestId: teamId }); } catch { rejected = true; }
  if (!rejected) throw new Error('Missing event accepted');
});
Deno.test('lock-screen payloads omit names, amounts and private announcement text', () => {
  for (const kind of ['unpaid','announcement','new_event','event_change','rsvp','test']) {
    const payload = notificationPayload({ kind, jobId: teamId, eventId: teamId, ...{ message: 'PRIVATE 900 kr', first_name: 'PrivateName' } });
    if (JSON.stringify(payload).includes('PRIVATE') || JSON.stringify(payload).includes('900') || JSON.stringify(payload).includes('PrivateName')) throw new Error('Sensitive payload');
  }
  if (notificationPayload({ kind: 'unpaid', jobId: teamId, eventId: teamId }).path !== '#/') throw new Error('Wrong private payment destination');
});
Deno.test('worker authentication and retry classification are explicit', async () => {
  if (await validWorkerSecret('guess', 'x'.repeat(40)) || await validWorkerSecret(null, undefined) || !await validWorkerSecret('x'.repeat(40), 'x'.repeat(40))) throw new Error('Worker auth failed');
  if (deliveryOutcome(201) !== 'sent' || deliveryOutcome(410) !== 'gone' || deliveryOutcome(503) !== 'retry' || deliveryOutcome(403) !== 'failed') throw new Error('Wrong retry behavior');
});
Deno.test('delivery encrypts the payload and acknowledges the leased job without real network traffic', async () => {
  const vapid = webpush.generateVAPIDKeys();
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const target = { endpoint: 'https://fcm.googleapis.com/test', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }, kind: 'unpaid', jobId: teamId, eventId: null };
  let acknowledged = false; let encrypted = false;
  const client = { rpc: async (name: string, args?: Record<string, unknown>) => {
    if (name === 'claim_push_deliveries') return { data: [{ id: teamId, lease_token: teamId }], error: null };
    if (name === 'push_delivery_target') return { data: target, error: null };
    acknowledged = args?.p_outcome === 'sent' && args?.p_lease_token === teamId;
    return { data: null, error: null };
  } };
  const original = globalThis.fetch;
  globalThis.fetch = ((_url: unknown, options: RequestInit) => {
    const body = options.body as Uint8Array;
    encrypted = body.byteLength > 80 && !new TextDecoder().decode(body).includes('Practice payments');
    return Promise.resolve(new Response(null, { status: 201 }));
  }) as typeof fetch;
  try {
    const result = await dispatchPush(client, { publicKey: vapid.publicKey, privateKey: vapid.privateKey, subject: 'https://yasuda-dk.github.io/yamato-vikings-hub/' });
    if (!encrypted || !acknowledged || result.sent !== 1) throw new Error('Encrypted delivery did not complete');
  } finally { globalThis.fetch = original; }
});
