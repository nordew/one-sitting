import { MAX_MINUTES, dayKey, formatClock, minutes, parseClock, timeOfDay, toMarkdown } from './core.js';

const BACKUP_VERSION = 1;
const validDate = (value) => Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
const validDuration = (value) => Number.isSafeInteger(value) && value >= 1000 && value <= MAX_MINUTES * 60000;
const validText = (value, limit) => typeof value === 'string' && value.length <= limit;
const optionalText = (value, limit) => value === undefined || validText(value, limit);

export function validSessionId(value) {
  return validDate(value) || (typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value));
}

function validSession(s) {
  return s && validSessionId(s.id) && validDate(s.start) && validDate(s.end)
    && validText(s.label, 120) && Number.isSafeInteger(s.focusedMs) && s.focusedMs >= 0
    && (s.duration === undefined || validDuration(s.duration))
    && (s.cancelled === undefined || typeof s.cancelled === 'boolean')
    && optionalText(s.outcome, 500) && optionalText(s.nextStep, 500)
    && optionalText(s.startedWith, 500);
}

function validNote(n) {
  return n && validDate(n.at) && validText(n.text, 500);
}

export function encodeBackup(history) {
  return JSON.stringify({ version: BACKUP_VERSION, sessions: history.sessions, notes: history.notes });
}

export function decodeBackup(text) {
  const data = JSON.parse(text);
  if (data?.version !== BACKUP_VERSION
      || !Array.isArray(data.sessions) || !data.sessions.every(validSession)
      || !Array.isArray(data.notes) || !data.notes.every(validNote)) {
    throw new Error('Invalid One Sitting backup.');
  }
  return { sessions: data.sessions, notes: data.notes };
}

function mergeEntries(current, incoming, key) {
  const seen = new Set(current.map(key));
  return [...current, ...incoming.filter((entry) => {
    const id = key(entry);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  })];
}

const noteKey = (n) => JSON.stringify([n.at, n.text]);

export function mergeHistory(current, incoming) {
  const sessions = new Map(current.sessions.map((s) => [s.id, s]));
  for (const entry of incoming.sessions) {
    const existing = sessions.get(entry.id);
    if (!existing) {
      sessions.set(entry.id, entry);
      continue;
    }
    const missing = ['duration', 'outcome', 'nextStep', 'startedWith']
      .filter((key) => existing[key] === undefined && entry[key] !== undefined);
    if (missing.length) {
      const fields = Object.fromEntries(missing.map((key) => [key, entry[key]]));
      sessions.set(entry.id, { ...existing, ...fields });
    }
  }
  return {
    sessions: [...sessions.values()],
    notes: mergeEntries(current.notes, incoming.notes, noteKey),
  };
}

export function overlayHistory(base, changes) {
  const sessions = new Map(base.sessions.map((s) => [s.id, s]));
  for (const entry of changes.sessions) sessions.set(entry.id, { ...sessions.get(entry.id), ...entry });
  return {
    sessions: [...sessions.values()],
    notes: mergeEntries(base.notes, changes.notes, noteKey),
  };
}

export function historyChanges(base, history) {
  const sessions = new Map(base.sessions.map((s) => [s.id, s]));
  return {
    sessions: history.sessions.flatMap((entry) => {
      const original = sessions.get(entry.id);
      if (!original) return [entry];
      const changed = Object.entries(entry).filter(([key, value]) => original[key] !== value);
      return changed.length ? [{ id: entry.id, ...Object.fromEntries(changed) }] : [];
    }),
    notes: mergeEntries(base.notes, history.notes, noteKey).slice(base.notes.length),
  };
}

export function readPreset(url) {
  const params = new URLSearchParams(url.hash.slice(1));
  const duration = parseClock(params.get('minutes') ?? '');
  return duration === null ? null : { duration, label: (params.get('label') ?? '').trim().slice(0, 120) };
}

export function presetLink(url, duration, label) {
  const link = new URL(url);
  const params = new URLSearchParams({ minutes: formatClock(duration) });
  if (label) params.set('label', label);
  link.search = '';
  link.hash = params.toString();
  return link.href;
}

export function weeklyMarkdown(sessions, now = new Date()) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const nextMonday = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 1);
  const groups = new Map();
  for (const session of sessions.filter((s) => s.start >= +monday && s.start < +nextMonday).sort((a, b) => a.start - b.start)) {
    const project = session.label.trim();
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(session);
  }
  if (!groups.size) return '';
  const out = [`# Focus week ${dayKey(monday)} to ${dayKey(sunday)}`, ''];
  for (const [project, entries] of groups) {
    const total = minutes(entries.reduce((sum, s) => sum + s.focusedMs, 0));
    out.push(project ? `## Project: ${project}` : '## Unlabeled sessions', '', `${total} min focused`, '');
    for (const s of entries) {
      out.push(`- ${dayKey(s.start)} ${timeOfDay(s.start)}: ${minutes(s.focusedMs)} min${s.cancelled ? ' (cancelled)' : ''}`);
      if (s.outcome) out.push(`  - Outcome: ${s.outcome}`);
      if (s.nextStep) out.push(`  - Next: ${s.nextStep}`);
    }
    out.push('');
  }
  return out.join('\n');
}

export function obsidianLink(markdown, vault, { clipboard = false } = {}) {
  const params = new URLSearchParams({ append: 'true' });
  if (clipboard) params.set('clipboard', 'true');
  else params.set('content', markdown);
  if (vault) params.set('vault', vault);
  const query = params.toString().replaceAll('+', '%20');
  return `obsidian://daily?${query}`;
}
