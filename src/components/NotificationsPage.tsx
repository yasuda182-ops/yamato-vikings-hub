import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Phase1Api } from '../lib/phase1-api';
import { audiences, audienceLabels, enableDevicePush, pushSupport, type AnnouncementDraft, type NotificationSettings, type NotificationState } from '../lib/notifications';
import { FootballLoader } from './FootballLoader';

const fieldClass = 'mt-2 min-h-12 w-full rounded-md border border-navy/20 bg-white px-3 text-base text-navy';
const commandClass = 'min-h-12 rounded-md bg-footballBlue px-4 font-bold text-white disabled:bg-navy/40';

export function NotificationsPage({ api, memberId }: { api: Phase1Api; memberId: string }) {
  return <NotificationsContent key={memberId} api={api} />;
}
function NotificationsContent({ api }: { api: Phase1Api }) {
  const [state, setState] = useState<NotificationState | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [view, setView] = useState<'device' | 'team'>('device');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const support = pushSupport();

  const load = useCallback(async () => {
    let nextEndpoint: string | null = null;
    try {
      const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL) : undefined;
      nextEndpoint = (await registration?.pushManager?.getSubscription())?.endpoint ?? null;
    } catch { /* Team controls and the inbox remain available without browser push. */ }
    const result = await api.getNotifications(nextEndpoint);
    return { result, nextEndpoint };
  }, [api]);
  useEffect(() => {
    let active = true;
    setError(null);
    void load().then(({ result, nextEndpoint }) => { if (active) { setState(result); setEndpoint(nextEndpoint); } }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load notifications.');
    });
    return () => { active = false; };
  }, [load, attempt]);

  async function action(run: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(true); setError(null); setSuccess(null);
    try {
      await run();
      const next = await load(); setState(next.result); setEndpoint(next.nextEndpoint); setSuccess(message);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update notifications.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-5">
    <Link to="/" className="inline-flex min-h-11 items-center font-bold text-footballBlue">Back to Home</Link>
    <h2 className="text-xl font-bold text-navy">Notifications</h2>
    {!state && !error ? <div role="status" aria-label="Loading notifications"><FootballLoader /></div> : null}
    {error ? <div><p role="alert" className="text-sm font-semibold text-red-800">{error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)} className="mt-3 min-h-12 rounded-md border border-navy/20 bg-white px-4 font-bold text-navy">Retry notifications</button></div> : null}
    {success ? <p role="status" className="text-sm font-semibold text-footballBlue">{success}</p> : null}
    {state?.canManage ? <div role="tablist" aria-label="Notification settings" className="grid grid-cols-2 border-b border-navy/20">
      {(['device', 'team'] as const).map((tab) => <button key={tab} type="button" role="tab" aria-selected={view === tab} onClick={() => { setView(tab); setSuccess(null); }} className={`min-h-12 border-b-2 font-bold ${view === tab ? 'border-footballBlue text-footballBlue' : 'border-transparent text-navy/65'}`}>{tab === 'device' ? 'This device' : 'Team controls'}</button>)}
    </div> : null}
    {state && view === 'device' ? <>
      <section className="border-b border-navy/10 pb-5">
        <div className="flex items-center justify-between gap-3"><h3 className="font-bold text-navy">Push notifications</h3><span className="text-sm font-semibold text-navy/70">{state.deviceEnabled ? 'On' : 'Off'}</span></div>
        {!state.configured ? <p className="mt-3 text-sm text-navy/70">Push delivery is not configured yet.</p> : null}
        {support === 'install' ? <p className="mt-3 text-sm text-navy/70">Add Team Hub to your Home Screen, then open it there to enable iPhone notifications.</p> : null}
        {support === 'unsupported' ? <p className="mt-3 text-sm text-navy/70">This browser does not support push notifications.</p> : null}
        {support === 'supported' && Notification.permission === 'denied' ? <p className="mt-3 text-sm text-red-800">Notifications are blocked in your device settings.</p> : null}
        <button type="button" disabled={busy || !state.configured || (support !== 'supported' && !state.deviceEnabled)} className={`${commandClass} mt-4 w-full`} onClick={() => void action(async () => {
          if (state.deviceEnabled && endpoint) {
            await api.disablePushSubscription(endpoint);
            const registration = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
            await (await registration?.pushManager.getSubscription())?.unsubscribe();
          } else await enableDevicePush(api, state.publicKey);
        }, state.deviceEnabled ? 'Notifications disabled on this device.' : 'Notifications enabled on this device.')}>{busy ? 'Saving...' : state.deviceEnabled ? 'Disable notifications' : 'Enable notifications'}</button>
        {state.deviceEnabled ? <button type="button" disabled={busy} onClick={() => void action(() => api.sendTestNotification(), 'Test notification queued.')} className="mt-3 min-h-12 w-full rounded-md border border-navy/20 bg-white px-4 font-bold text-navy disabled:opacity-50">Send test notification</button> : null}
      </section>
      <section><h3 className="font-bold text-navy">Your updates</h3>
        {!state.inbox.length ? <p className="mt-3 text-sm text-navy/70">No notifications yet.</p> : <ul className="mt-3 divide-y divide-navy/10">{state.inbox.map((item) => <li key={item.id} className="py-4">
          <p className="text-xs text-navy/65">{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Copenhagen' }).format(new Date(item.createdAt))}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-navy">{item.message}</p>
          {item.eventId && ['new_event','event_change','rsvp'].includes(item.kind) ? <Link to={`/events/${item.eventId}`} className="mt-2 inline-flex min-h-11 items-center font-bold text-footballBlue">Open event</Link> : item.kind === 'unpaid' ? <Link to="/" className="mt-2 inline-flex min-h-11 items-center font-bold text-footballBlue">Open payments</Link> : null}
        </li>)}</ul>}
      </section>
    </> : null}
    {state?.canManage && state.settings && view === 'team' ? <TeamNotifications key={JSON.stringify(state.settings)} api={api} state={state} /> : null}
  </section>;
}

function TeamNotifications({ api, state }: { api: Phase1Api; state: NotificationState }) {
  const [settings, setSettings] = useState(state.settings!);
  const [draft, setDraft] = useState<AnnouncementDraft>({ audience: 'all', eventId: null, message: '' });
  const [preview, setPreview] = useState<{ recipients: number; requestId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  function updateDraft(next: Partial<AnnouncementDraft>) { setDraft((old) => ({ ...old, ...next })); setPreview(null); setSuccess(null); }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setSuccess(null);
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save notifications.'); }
    finally { setBusy(false); }
  }
  function save(event: FormEvent) { event.preventDefault(); void run(async () => { await api.saveNotificationSettings(settings); setSuccess('Notification rules saved.'); }); }
  return <div className="space-y-6">
    <p className="text-sm font-semibold text-navy/70">{state.subscribedMembers} {state.subscribedMembers === 1 ? 'member' : 'members'} with notifications enabled</p>
    {error ? <p role="alert" className="text-sm font-semibold text-red-800">{error}</p> : null}
    {success ? <p role="status" className="text-sm font-semibold text-footballBlue">{success}</p> : null}
    <form onSubmit={save} className="border-b border-navy/10 pb-6"><h3 className="font-bold text-navy">Automatic notifications</h3>
      <fieldset disabled={busy} className="mt-3 space-y-4">
        <Toggle label="New events" checked={settings.new_event_enabled} onChange={(value) => setSettings((old) => ({ ...old, new_event_enabled: value }))} />
        <Toggle label="Event changes and cancellations" checked={settings.changes_enabled} onChange={(value) => setSettings((old) => ({ ...old, changes_enabled: value }))} />
        <label className="block text-sm font-semibold text-navy">Event update audience<select className={fieldClass} value={settings.changes_audience} onChange={(event) => setSettings((old) => ({ ...old, changes_audience: event.target.value as NotificationSettings['changes_audience'] }))}>{(['all','going_maybe'] as const).map((value) => <option key={value} value={value}>{audienceLabels[value]}</option>)}</select></label>
        <Toggle label="RSVP reminders" checked={settings.rsvp_enabled} onChange={(value) => setSettings((old) => ({ ...old, rsvp_enabled: value }))} />
        <NumberField label="Hours before RSVP deadline" value={settings.rsvp_hours} min={1} max={168} onChange={(value) => setSettings((old) => ({ ...old, rsvp_hours: value }))} />
        <label className="block text-sm font-semibold text-navy">RSVP reminder audience<select className={fieldClass} value={settings.rsvp_audience} onChange={(event) => setSettings((old) => ({ ...old, rsvp_audience: event.target.value as NotificationSettings['rsvp_audience'] }))}>{(['unanswered','all','going_maybe'] as const).map((value) => <option key={value} value={value}>{audienceLabels[value]}</option>)}</select></label>
        <Toggle label="Unpaid Practice reminders" checked={settings.unpaid_enabled} onChange={(value) => setSettings((old) => ({ ...old, unpaid_enabled: value }))} />
        <NumberField label="Days after Practice" value={settings.unpaid_after_days} min={1} max={90} onChange={(value) => setSettings((old) => ({ ...old, unpaid_after_days: value }))} />
        <NumberField label="Repeat every (days)" value={settings.unpaid_repeat_days} min={1} max={30} onChange={(value) => setSettings((old) => ({ ...old, unpaid_repeat_days: value }))} />
        <NumberField label="Send hour (Copenhagen, 0–23)" value={settings.unpaid_hour} min={0} max={23} onChange={(value) => setSettings((old) => ({ ...old, unpaid_hour: value }))} />
        <button type="submit" className={`${commandClass} w-full`}>{busy ? 'Saving...' : 'Save notification rules'}</button>
      </fieldset>
    </form>
    <section><h3 className="font-bold text-navy">Team announcement</h3>
      <fieldset disabled={busy} className="mt-4 space-y-4">
        <label className="block text-sm font-semibold text-navy">Audience<select className={fieldClass} value={draft.audience} onChange={(event) => updateDraft({ audience: event.target.value as AnnouncementDraft['audience'], eventId: null })}>{audiences.map((value) => <option key={value} value={value}>{audienceLabels[value]}</option>)}</select></label>
        {['unanswered','going_maybe'].includes(draft.audience) ? <label className="block text-sm font-semibold text-navy">Event<select className={fieldClass} value={draft.eventId ?? ''} onChange={(event) => updateDraft({ eventId: event.target.value || null })}><option value="">Choose an event</option>{state.events.map((event) => <option key={event.id} value={event.id}>{event.event_date} · {event.title}</option>)}</select></label> : null}
        <label className="block text-sm font-semibold text-navy">In-app message<textarea value={draft.message} maxLength={500} rows={4} className={`${fieldClass} py-3`} onChange={(event) => updateDraft({ message: event.target.value })} /></label>
        <button type="button" disabled={!draft.message.trim() || (['unanswered','going_maybe'].includes(draft.audience) && !draft.eventId) || !state.configured} className={`${commandClass} w-full`} onClick={() => void run(async () => { const result = await api.previewAnnouncement(draft); setPreview({ ...result, requestId: crypto.randomUUID() }); })}>Preview notification</button>
        {preview ? <div className="border-y border-navy/20 py-4">
          <p className="text-sm font-bold text-navy">{preview.recipients} {preview.recipients === 1 ? 'recipient' : 'recipients'}</p>
          <p className="mt-4 text-xs font-semibold text-navy/65">Lock screen</p>
          <div className="mt-2 flex items-start gap-3"><img src={`${import.meta.env.BASE_URL}icons/yamato-vikings-192.png`} alt="" className="h-10 w-10 shrink-0" /><div><p className="font-bold text-navy">Yamato Vikings</p><p className="mt-1 text-sm text-navy/70">A new team announcement is available.</p></div></div>
          <button type="button" disabled={!preview.recipients} className={`${commandClass} mt-4 w-full`} onClick={() => void run(async () => { const result = await api.sendAnnouncement(draft, preview.requestId); setPreview(null); setSuccess(`Notification queued for ${result.recipients} ${result.recipients === 1 ? 'member' : 'members'}.`); })}>Send notification</button>
        </div> : null}
      </fieldset>
    </section>
  </div>;
}
function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex min-h-12 items-center justify-between gap-4 text-sm font-semibold text-navy"><span>{label}</span><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-5 w-5 shrink-0 accent-footballBlue" /></label>;
}
function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return <label className="block text-sm font-semibold text-navy">{label}<input type="number" required min={min} max={max} step={1} value={value} onChange={(event) => onChange(Number(event.target.value))} className={fieldClass} /></label>;
}
