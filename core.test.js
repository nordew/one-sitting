import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClock, parseClock, groupByDay, toMarkdown } from './core.js';

test('parseClock accepts minutes, m:ss and h:mm:ss', () => {
  assert.equal(parseClock('25'), 25 * 60000);
  assert.equal(parseClock('1,5'), 90000);
  assert.equal(parseClock('0:10'), 10000);
  assert.equal(parseClock('1:30:00'), 90 * 60000);
  for (const bad of ['', '0', '0:00', 'abc', '1:75', '-5', '1000']) assert.equal(parseClock(bad), null, bad);
});

test('formatClock rounds up so a running second is never shown as gone', () => {
  assert.equal(formatClock(25 * 60000), '25:00');
  assert.equal(formatClock(1), '0:01');
  assert.equal(formatClock(-5), '0:00');
  assert.equal(formatClock(90 * 60000), '90:00');
});

test('a session that crosses midnight belongs to the day it started', () => {
  const start = new Date(2026, 11, 15, 23, 50).getTime();
  const days = groupByDay([{ start, end: start + 25 * 60000, focusedMs: 25 * 60000, label: '' }], []);
  assert.deepEqual(days.map((d) => d.key), ['2026-12-15']);
});

test('markdown export', () => {
  const at = (h, m) => new Date(2026, 11, 16, h, m).getTime();
  const [day] = groupByDay(
    [
      { start: at(14, 0), end: at(14, 32), focusedMs: 25 * 60000, label: 'a | b' },
      { start: at(9, 5), end: at(9, 55), focusedMs: 50 * 60000, label: '' },
      { start: at(16, 0), end: at(16, 10), focusedMs: 10 * 60000, label: 'c', cancelled: true },
    ],
    [{ at: at(9, 30), text: 'call back' }],
  );
  assert.equal(toMarkdown(day), `# Focus 2026-12-16

3 sessions (1 cancelled), 85 focused minutes

| Date | Start | End | Minutes | Status | Label |
| --- | --- | --- | ---: | --- | --- |
| 2026-12-16 | 09:05 | 09:55 | 50 | Completed |  |
| 2026-12-16 | 14:00 | 14:32 | 25 | Completed | a \\| b |
| 2026-12-16 | 16:00 | 16:10 | 10 | Cancelled | c |

## Notes

- 09:30 call back
`);
});
