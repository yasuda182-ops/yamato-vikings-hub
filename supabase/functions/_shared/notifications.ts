export function validPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    const host = url.hostname;
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
      && (host === 'fcm.googleapis.com' || host === 'web.push.apple.com' || host.endsWith('.push.apple.com') || host === 'updates.push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') || host.endsWith('.notify.windows.com'));
  } catch { return false; }
}

export function notificationRequest(body: Record<string, unknown>) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof body.teamId !== 'string' || !uuid.test(body.teamId)) throw new Error('Team is required');
  const args = { target_team_id: body.teamId };
  switch (body.action) {
    case 'state':
    case 'unsubscribe': {
      const endpoint = body.endpoint ?? null;
      if (endpoint !== null && (typeof endpoint !== 'string' || !validPushEndpoint(endpoint))) throw new Error('Invalid push endpoint');
      if (body.action === 'unsubscribe' && !endpoint) throw new Error('Device subscription is required');
      return { rpc: body.action === 'state' ? 'notification_state' : 'disable_device_push', args: { ...args, p_endpoint: endpoint } };
    }
    case 'test': return { rpc: 'queue_test_push', args };
    case 'subscribe': {
      const sub = body.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
      if (!sub || typeof sub.endpoint !== 'string' || sub.endpoint.length > 4096 || !validPushEndpoint(sub.endpoint)
        || typeof sub.keys?.p256dh !== 'string' || !/^[A-Za-z0-9_-]{87}=?$/.test(sub.keys.p256dh)
        || typeof sub.keys.auth !== 'string' || !/^[A-Za-z0-9_-]{22}={0,2}$/.test(sub.keys.auth)) throw new Error('Invalid push subscription');
      return { rpc: 'save_device_push', args: { ...args, p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth } };
    }
    case 'settings': {
      const settings = body.settings as Record<string, unknown> | undefined;
      if (!settings) throw new Error('Settings are required');
      for (const key of ['new_event_enabled', 'changes_enabled', 'rsvp_enabled', 'unpaid_enabled']) if (typeof settings[key] !== 'boolean') throw new Error('Invalid notification setting');
      for (const [key, min, max] of [['rsvp_hours', 1, 168], ['unpaid_after_days', 1, 90], ['unpaid_repeat_days', 1, 30], ['unpaid_hour', 0, 23]] as const) {
        if (!Number.isInteger(settings[key]) || Number(settings[key]) < min || Number(settings[key]) > max) throw new Error('Invalid notification timing');
      }
      if (!['all', 'going_maybe'].includes(String(settings.changes_audience)) || !['all', 'going_maybe', 'unanswered'].includes(String(settings.rsvp_audience))) throw new Error('Invalid notification audience');
      return { rpc: 'save_notification_settings', args: { ...args, p_settings: settings } };
    }
    case 'preview':
    case 'send': {
      if (!['all', 'unanswered', 'going_maybe', 'unpaid'].includes(String(body.audience))) throw new Error('Audience is required');
      if (body.eventId !== null && (typeof body.eventId !== 'string' || !uuid.test(body.eventId))) throw new Error('Invalid event');
      if (['unanswered', 'going_maybe'].includes(String(body.audience)) && !body.eventId) throw new Error('Select an event');
      if (typeof body.message !== 'string' || !body.message.trim() || [...body.message.trim()].length > 500) throw new Error('Message must be between 1 and 500 characters');
      if (body.action === 'send' && (typeof body.requestId !== 'string' || !uuid.test(body.requestId))) throw new Error('Request ID is required');
      return { rpc: 'queue_team_announcement', args: { ...args, p_audience: body.audience, p_event_id: body.eventId, p_message: body.message.trim(), p_request_id: body.action === 'send' ? body.requestId : null, p_preview: body.action === 'preview' } };
    }
    default: throw new Error('Invalid notification action');
  }
}
