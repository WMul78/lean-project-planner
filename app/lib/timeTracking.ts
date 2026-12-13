export type Period = 'day' | 'week' | 'month' | 'quarter' | 'year';

export const periodLabels: Record<Period, string> = {
  day: 'Dag', week: 'Week', month: 'Maand', quarter: 'Kwartaal', year: 'Jaar',
};

export function amsterdamDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function iso(date: Date) { return date.toISOString().slice(0, 10); }

// UTC is used only for calendar arithmetic; actual timestamps are split in SQL.
export function periodRange(anchor: string, period: Period) {
  const start = new Date(`${anchor}T00:00:00Z`);
  if (period === 'week') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (period === 'month' || period === 'quarter' || period === 'year') start.setUTCDate(1);
  if (period === 'quarter') start.setUTCMonth(Math.floor(start.getUTCMonth() / 3) * 3);
  if (period === 'year') start.setUTCMonth(0);
  const end = new Date(start);
  if (period === 'day' || period === 'week') end.setUTCDate(end.getUTCDate() + (period === 'day' ? 1 : 7));
  else end.setUTCMonth(end.getUTCMonth() + ({ month: 1, quarter: 3, year: 12 }[period]));
  const last = new Date(end);
  last.setUTCDate(last.getUTCDate() - 1);
  return { from: iso(start), to: iso(end), last: iso(last) };
}

export function shiftPeriod(anchor: string, period: Period, direction: number) {
  const range = periodRange(anchor, period);
  if (direction > 0) return range.to;
  const date = new Date(`${range.from}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return periodRange(iso(date), period).from;
}

export function durationText(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(total / 3600)).padStart(2, '0')}:${String(Math.floor(total / 60) % 60).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
