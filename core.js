export const MAX_MINUTES = 999;

const pad = (n) => String(n).padStart(2, '0');

export function formatClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

// "25" is minutes, "1:30" is minutes and seconds, "1:30:00" is hours, minutes and seconds.
export function parseClock(text) {
  const t = text.trim().replace(',', '.');
  let ms;
  if (/^\d+(\.\d+)?$/.test(t)) ms = Math.round(Number(t) * 60) * 1000;
  else if (/^\d+(:[0-5]?\d){1,2}$/.test(t)) ms = t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;
  else return null;
  return ms >= 1000 && ms <= MAX_MINUTES * 60000 ? ms : null;
}

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeOfDay(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const minutes = (ms) => Number((ms / 60000).toFixed(1));

// Newest day first, entries inside a day in the order they happened.
export function groupByDay(sessions, notes) {
  const days = new Map();
  const add = (kind, ts, item) => {
    const key = dayKey(ts);
    if (!days.has(key)) days.set(key, { key, sessions: [], notes: [] });
    days.get(key)[kind].push(item);
  };
  for (const s of sessions) add('sessions', s.start, s);
  for (const n of notes) add('notes', n.at, n);
  for (const d of days.values()) {
    d.sessions.sort((a, b) => a.start - b.start);
    d.notes.sort((a, b) => a.at - b.at);
  }
  return [...days.values()].sort((a, b) => b.key.localeCompare(a.key));
}

export function toMarkdown({ key, sessions, notes }) {
  const out = [`# Focus ${key}`, ''];
  if (sessions.length) {
    const total = minutes(sessions.reduce((sum, s) => sum + s.focusedMs, 0));
    const cancelled = sessions.filter((s) => s.cancelled).length;
    out.push(`${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}${cancelled ? ` (${cancelled} cancelled)` : ''}, ${total} focused ${total === 1 ? 'minute' : 'minutes'}`, '');
    out.push('| Date | Start | End | Minutes | Status | Label |', '| --- | --- | --- | ---: | --- | --- |');
    for (const s of sessions) {
      const label = s.label.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
      out.push(`| ${key} | ${timeOfDay(s.start)} | ${timeOfDay(s.end)} | ${minutes(s.focusedMs)} | ${s.cancelled ? 'Cancelled' : 'Completed'} | ${label} |`);
    }
    out.push('');
    const wrapUps = sessions.filter((s) => s.outcome || s.nextStep);
    if (wrapUps.length) {
      out.push('## Wrap-ups', '');
      for (const s of wrapUps) {
        out.push(`- ${timeOfDay(s.start)} ${s.label}`.trimEnd());
        if (s.outcome) out.push(`  - Outcome: ${s.outcome}`);
        if (s.nextStep) out.push(`  - Next: ${s.nextStep}`);
      }
      out.push('');
    }
  }
  if (notes.length) {
    out.push('## Notes', '');
    for (const n of notes) out.push(`- ${timeOfDay(n.at)} ${n.text}`);
    out.push('');
  }
  return out.join('\n');
}
