"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Button from '@/app/components/Button';
import { getActiveWorkspace, requireUser, type WorkspaceListItem } from '@/app/lib/appContext';
import { amsterdamDate, durationText, periodLabels, periodRange, shiftPeriod, type Period } from '@/app/lib/timeTracking';
import { supabase } from '@/lib/supabaseClient';

type Session = {
  id: string; workspace_id: string; started_at: string; stopped_at: string | null; note: string;
};
type DailyTotal = { day: string; seconds: number };

const timestamp = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam', dateStyle: 'short', timeStyle: 'medium',
}).format(new Date(value));

// Older Supabase installations return these messages in Dutch.
const workSessionErrors = new Map([
  ['Log eerst in.', 'Sign in first.'],
  ['Je bent geen lid van deze werkruimte.', 'You are not a member of this workspace.'],
  ['De omschrijving is te lang.', 'The description is too long.'],
  ['Registratie niet gevonden.', 'Time entry not found.'],
]);

function errorText(error: unknown) {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
  if (/schema cache|does not exist|could not find.*function/i.test(message)) {
    return 'Time tracking has not been set up in Supabase. Run the SQL migration first (see docs/tijdregistratie-live-zetten.md).';
  }
  return workSessionErrors.get(message) ?? `Could not save or load time entries. Check your connection and try again. ${message}`;
}

export default function TimeTrackingPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<WorkspaceListItem | null>(null);
  const [active, setActive] = useState<Session | null>(null);
  const [note, setNote] = useState('');
  const [period, setPeriod] = useState<Period>('week');
  const [anchor, setAnchor] = useState(() => amsterdamDate());
  const [days, setDays] = useState<DailyTotal[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const sequence = useRef(0);
  const mutation = useRef(false);
  const range = periodRange(anchor, period);

  const load = useCallback(async () => {
    const seq = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const user = await requireUser(router);
      if (!user || seq !== sequence.current) return;
      const ws = await getActiveWorkspace();
      if (seq !== sequence.current) return;
      setWorkspace(ws);
      if (!ws) throw new Error('Create or select a workspace in Projects to get started.');
      const [running, totals, history] = await Promise.all([
        supabase.from('work_sessions').select('id,workspace_id,started_at,stopped_at,note').eq('user_id', user.id).is('stopped_at', null).maybeSingle(),
        supabase.rpc('work_session_daily_totals', { p_workspace_id: ws.workspaceId, p_from: range.from, p_to: range.to }),
        supabase.rpc('work_session_history', { p_workspace_id: ws.workspaceId, p_from: range.from, p_to: range.to, p_offset: offset }),
      ]);
      if (seq !== sequence.current) return;
      if (running.error) throw running.error;
      setActive(running.data as Session | null);
      if (totals.error) throw totals.error;
      if (history.error) throw history.error;
      setDays((totals.data ?? []).map((d: DailyTotal) => ({ ...d, seconds: Number(d.seconds) })));
      setSessions((history.data ?? []).slice(0, 20));
      setHasMore((history.data ?? []).length > 20);
      setNow(Date.now());
    } catch (e) {
      if (seq === sequence.current) { setError(errorText(e)); setDays([]); setSessions([]); }
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }, [router, range.from, range.to, offset]);

  useEffect(() => {
    void load();
    const refresh = () => { if (!mutation.current) void load(); };
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 30000);
    window.addEventListener('focus', refresh);
    window.addEventListener('workspace-changed', refresh);
    return () => {
      // Invalidate the latest async request, rather than a captured render's counter.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      sequence.current++;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('workspace-changed', refresh);
    };
  }, [load]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  async function toggleTimer() {
    if (!workspace || mutation.current || loading) return;
    mutation.current = true;
    ++sequence.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error: saveError } = active
        ? await supabase.rpc('stop_work_session', { p_session_id: active.id })
        : await supabase.rpc('start_work_session', { p_workspace_id: workspace.workspaceId, p_note: note.trim() });
      if (saveError) throw saveError;
      if (!data) throw new Error('No time entry was returned. Refresh the page to check the timer status.');
      setActive(data.stopped_at ? null : data as Session);
      setNotice(data.stopped_at ? 'Time entry saved.' : 'The timer is running. You can close this page.');
      if (data.stopped_at) setNote('');
      await load();
    } catch (e) {
      setError(errorText(e));
      // Keep the last known state: retrying start/stop is safe on the server.
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  const elapsed = active ? Math.max(0, (now - Date.parse(active.started_at)) / 1000) : 0;
  const total = days.reduce((sum, d) => sum + d.seconds, 0);

  return (
    <main className="mx-auto max-w-5xl p-4 text-gray-900 sm:p-6">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Time Tracking</h1>
        <p className="mt-1 text-sm text-gray-500">Your work time · {workspace?.name ?? 'Loading workspace…'} · Amsterdam time</p>
      </header>

      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<div className="mt-2"><Button onClick={() => void load()} disabled={busy || loading}>Reload</Button></div></div>}
      <p role="status" className="mb-3 text-sm text-green-800">{notice}</p>

      <section aria-label="Timer" className="rounded-xl border bg-white p-5 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="text-sm font-medium text-gray-500">{active ? 'Timer running' : 'Ready to start'}</p>
            <p className="my-2 font-mono text-5xl tabular-nums sm:text-6xl" aria-label="Elapsed time">{durationText(elapsed)}</p>
            {active && <p className="text-sm text-gray-500">Started: {timestamp(active.started_at)}</p>}
          </div>
          <Button variant={active ? 'danger' : 'cta'} className="min-h-12 min-w-32 text-lg" disabled={busy || loading || !workspace} onClick={() => void toggleTimer()}>
            {busy ? 'Saving…' : active ? 'Stop' : 'Start'}
          </Button>
        </div>
        {active ? <div className="mt-4 text-sm">
          {active.note && <p className="break-words">{active.note}</p>}
          {active.workspace_id !== workspace?.workspaceId && <p className="mt-2 text-amber-800">This timer is running in another workspace. You can stop it here and the time will be saved in the original workspace.</p>}
        </div> : <div className="mt-5">
          <label htmlFor="time-note" className="mb-1 block text-sm font-medium">What are you working on? (optional)</label>
          <input id="time-note" value={note} maxLength={500} disabled={busy || loading} onChange={e => setNote(e.target.value)} placeholder="For example, preparing for a meeting" className="w-full rounded-md border px-3 py-2" />
        </div>}
        <p className="mt-4 text-sm text-gray-500">The timer keeps running when you close the app. You can run one timer at a time across all devices.</p>
      </section>

      <section aria-label="Period overview" className="mt-6 rounded-xl border bg-white p-5">
        <h2 className="text-lg font-semibold">Overview</h2>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div><label htmlFor="time-period" className="mb-1 block text-sm">Period</label>
            <select id="time-period" value={period} disabled={busy} onChange={e => { setPeriod(e.target.value as Period); setOffset(0); }} className="rounded-md border px-3 py-2">
              {Object.entries(periodLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
          <div><label htmlFor="time-date" className="mb-1 block text-sm">Date within the period</label>
            <input id="time-date" type="date" value={anchor} min="2000-01-01" max="2100-12-31" disabled={busy} onChange={e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { setAnchor(e.target.value); setOffset(0); } }} className="rounded-md border px-3 py-2" />
          </div>
          <Button disabled={busy} onClick={() => { setAnchor(shiftPeriod(anchor, period, -1)); setOffset(0); }}>← Previous</Button>
          <Button disabled={busy} onClick={() => { setAnchor(shiftPeriod(anchor, period, 1)); setOffset(0); }}>Next →</Button>
          <Button disabled={busy} onClick={() => { setAnchor(amsterdamDate()); setOffset(0); }}>Today</Button>
        </div>
        <p className="mt-4 text-sm text-gray-500">{range.from} to {range.last} · weeks start on Monday</p>
        <p className="mt-3 text-3xl font-semibold tabular-nums">{loading ? 'Loading…' : error ? '—' : durationText(total)}</p>
        <p className="mt-1 text-sm text-gray-500">Hours:minutes:seconds. Totals include stopped timers. Sessions that cross midnight are split by day.</p>
        {!loading && !error && <>
          {days.length === 0 ? <p className="mt-5 text-gray-500">No time entries in this period yet.</p> :
            <div className="mt-5 max-h-80 overflow-auto"><table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50"><tr><th className="p-3 text-left">Day</th><th className="p-3 text-right">Time spent</th></tr></thead>
              <tbody>{days.map(d => <tr key={d.day} className="border-t"><td className="p-3">{d.day}</td><td className="p-3 text-right font-mono">{durationText(d.seconds)}</td></tr>)}</tbody>
            </table></div>}
          <h3 className="mb-3 mt-6 font-semibold">Time entries</h3>
          <div className="grid gap-3">{sessions.map(s => <article key={s.id} className="rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap justify-between gap-2"><span>{timestamp(s.started_at)} → {timestamp(s.stopped_at!)}</span><strong className="font-mono">{durationText((Date.parse(s.stopped_at!) - Date.parse(s.started_at)) / 1000)}</strong></div>
            {s.note && <p className="mt-2 whitespace-pre-wrap break-words text-gray-600">{s.note}</p>}
          </article>)}</div>
          {sessions.length > 0 && <p className="mt-3 text-xs text-gray-500">Each entry shows its full duration. The period total counts only time within the selected dates.</p>}
          <div className="mt-4 flex gap-2">
            {offset > 0 && <Button onClick={() => setOffset(Math.max(0, offset - 20))}>← Newer entries</Button>}
            {hasMore && <Button onClick={() => setOffset(offset + 20)}>Older entries →</Button>}
          </div>
        </>}
      </section>
    </main>
  );
}
