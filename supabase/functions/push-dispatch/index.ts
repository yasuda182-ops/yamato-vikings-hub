import { createServiceClient } from '../_shared/supabase.ts';
import { dispatchPush, validWorkerSecret } from '../_shared/push-dispatch.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST' || !await validWorkerSecret(req.headers.get('x-worker-secret'), Deno.env.get('PUSH_WORKER_SECRET'))) return new Response('Unauthorized', { status: 401 });
  const publicKey = Deno.env.get('PUSH_VAPID_PUBLIC_KEY'); const privateKey = Deno.env.get('PUSH_VAPID_PRIVATE_KEY');
  if (!publicKey || !privateKey) return new Response('Push is not configured', { status: 503 });
  try {
    const result = await dispatchPush(createServiceClient(), { publicKey, privateKey, subject: 'https://yasuda-dk.github.io/yamato-vikings-hub/' });
    return Response.json(result);
  } catch {
    // Do not log push endpoints, encryption keys, or notification content.
    return new Response('Could not process notifications', { status: 500 });
  }
});
