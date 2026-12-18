import assert from 'node:assert/strict';
import test from 'node:test';
import { dayKey, toMarkdown } from './core.js';
import { decodeBackup, encodeBackup, historyChanges, mergeHistory, obsidianLink, overlayHistory, presetLink, readPreset, weeklyMarkdown } from './worklog.js';

const monday = new Date(2026, 11, 14, 9);
const session = (start, label, extra = {}) => ({
  id: +start, start: +start, end: +start + 60000, focusedMs: 60000, label, ...extra,
});

test('backup round-trips original sessions and new wrap-ups', () => {
  const history = {
    sessions: [session(monday, 'Review'), session(+monday + 60000, 'Review', {
      id: 'c8811952-0c1d-4a0b-bede-7fdf4f089250', duration: 60000, outcome: 'Merged PR', nextStep: 'Watch deploy',
    })],
    notes: [{ at: +monday, text: 'Release' }],
  };
  assert.deepEqual(decodeBackup(encodeBackup(history)), history);
});

test('invalid backup records reject the whole file', () => {
  const invalid = { sessions: [session(monday, 'Review', { focusedMs: -1 })], notes: [] };
  assert.throws(() => decodeBackup(encodeBackup(invalid)), /Invalid One Sitting backup/);
  assert.throws(() => decodeBackup('{"version":2,"sessions":[],"notes":[]}'), /Invalid One Sitting backup/);
});

test('restoring twice keeps local edits and distinct notes with the same timestamp', () => {
  const note = { at: +monday, text: 'Release' };
  const local = { sessions: [session(monday, 'Edited label')], notes: [note] };
  const another = session(+monday + 60000, 'Code');
  const backup = {
    sessions: [session(monday, 'Old label'), another, another],
    notes: [note, { ...note, text: 'Deploy' }],
  };
  const merged = mergeHistory(local, backup);
  assert.deepEqual(merged.sessions, [...local.sessions, another]);
  assert.deepEqual(merged.notes, backup.notes);
  assert.deepEqual(mergeHistory(merged, backup), merged);
});

test('restore fills missing wrap-up fields without replacing local edits', () => {
  const local = { sessions: [session(monday, 'Local project', { outcome: '' })], notes: [] };
  const incoming = { sessions: [session(monday, 'Older label', { outcome: 'Draft', nextStep: 'Review' })], notes: [] };
  const merged = mergeHistory(local, incoming);
  assert.deepEqual(merged.sessions, [{ ...local.sessions[0], nextStep: 'Review' }]);
  assert.equal(mergeHistory(merged, incoming).sessions[0], merged.sessions[0]);
});

test('history writes keep only changed fields and surface later legacy entries', () => {
  const original = session(monday, 'Review');
  const legacy = { sessions: [original], notes: [{ at: +monday, text: 'Original' }] };
  const history = { sessions: [{ ...original, nextStep: 'Follow up' }], notes: [...legacy.notes] };
  const changes = historyChanges(legacy, history);
  assert.deepEqual(changes, { sessions: [{ id: original.id, nextStep: 'Follow up' }], notes: [] });
  const oldTabWrite = {
    sessions: [{ ...original, label: 'Revised' }],
    notes: [...legacy.notes, { at: +monday + 1, text: 'New note' }],
  };
  assert.deepEqual(overlayHistory(oldTabWrite, changes), {
    sessions: [{ ...oldTabWrite.sessions[0], nextStep: 'Follow up' }],
    notes: oldTabWrite.notes,
  });
});

test('timer links round-trip seconds and keep optional labels in the fragment', () => {
  const url = new URL('https://example.com/one-sitting/?old=1#old');
  const link = new URL(presetLink(url, 5432000, 'Go & #Kafka'));
  assert.equal(link.search, '');
  assert.deepEqual(readPreset(link), { duration: 5432000, label: 'Go & #Kafka' });
  assert.deepEqual(readPreset(new URL(presetLink(url, 1000, ''))), { duration: 1000, label: '' });
  assert.equal(readPreset(new URL('#minutes=1000', url)), null);
});

test('weekly report groups local Monday to Sunday and includes wrap-ups', () => {
  const report = weeklyMarkdown([
    session(new Date(2026, 11, 13, 23, 59), 'Prior week'),
    session(monday, 'Review', { outcome: 'Merged PR', nextStep: 'Watch deploy' }),
    session(new Date(2026, 11, 20, 23, 59), 'Review', { cancelled: true }),
    session(new Date(2026, 11, 21), 'Next week'),
  ], monday);
  assert.match(report, /Focus week 2026-12-14 to 2026-12-20/);
  assert.match(report, /## Project: Review\n\n2 min focused/);
  assert.match(report, /Outcome: Merged PR\n  - Next: Watch deploy/);
  assert.match(report, /1 min \(cancelled\)/);
  assert.doesNotMatch(report, /Prior week|Next week/);
});

test('Obsidian link appends Markdown even when the daily note has no headings', () => {
  const day = {
    key: dayKey(monday), notes: [],
    sessions: [session(monday, 'PR #42 & search', { nextStep: 'Read A+B' })],
  };
  const markdown = toMarkdown(day);
  assert.match(markdown, /## Wrap-ups[\s\S]+Next: Read A\+B/);
  const link = new URL(obsidianLink(markdown, 'My vault'));
  assert.equal(link.protocol, 'obsidian:');
  assert.equal(link.host, 'daily');
  assert.equal(link.searchParams.get('append'), 'true');
  assert.equal(link.searchParams.has('heading'), false);
  assert.equal(link.searchParams.get('vault'), 'My vault');
  assert.equal(link.searchParams.get('content'), markdown);
  const clipboard = new URL(obsidianLink(markdown, 'My vault', { clipboard: true }));
  assert.equal(clipboard.searchParams.get('clipboard'), 'true');
  assert.equal(clipboard.searchParams.has('content'), false);
});
