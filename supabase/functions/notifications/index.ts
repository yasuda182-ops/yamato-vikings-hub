import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { requireUser } from '../_shared/supabase.ts';
import { notificationRequest } from '../_shared/notifications.ts';

Deno.serve(async (req) => {
  const cors = handleCors(req); if (cors) return cors;
  if (req.method !== 'POST') return jsonResponse({ ok: false, error: 'POST is required' }, 405);
  try {
    const { supabase } = await requireUser(req);
    const body = await req.json();
    const plan = notificationRequest(body);
    const { data, error } = await supabase.rpc(plan.rpc, plan.args);
    if (error) throw new Error(error.message);
    const publicKey = Deno.env.get('PUSH_VAPID_PUBLIC_KEY') ?? '';
    const configured = Boolean(publicKey && Deno.env.get('PUSH_VAPID_PRIVATE_KEY') && Deno.env.get('PUSH_WORKER_SECRET'));
    return jsonResponse({ ok: true, result: body.action === 'state' ? { ...data, publicKey, configured } : data });
  } catch (reason) {
    return jsonResponse({ ok: false, error: reason instanceof Error ? reason.message : 'Could not process notifications' }, 400);
  }
});
