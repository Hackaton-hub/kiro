import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasEntryFor, runJournalReminder, todayString } from '../journal-reminder.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'journal-reminder-'));
  mkdirSync(join(dir, 'docs'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date(2026, 11, 2, 21, 0, 0);

describe('journal-reminder', () => {
  it('formats the local date as YYYY-MM-DD', () => {
    expect(todayString(NOW)).toBe('2026-12-02');
    expect(todayString(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('finds a dated heading and ignores the template and other dates', () => {
    const journal = '## YYYY-MM-DD · <Name>\n## 2026-12-01 · Ana · [spec]\n';
    expect(hasEntryFor(journal, '2026-12-02')).toBe(false);
    expect(hasEntryFor(`${journal}## 2026-12-02 · Juste · [hook]\n`, '2026-12-02')).toBe(true);
    expect(hasEntryFor('text 2026-12-02 in a sentence', '2026-12-02')).toBe(false);
  });

  it('is silent when today has an entry', () => {
    writeFileSync(join(dir, 'docs', 'journal-kiro.md'), '## 2026-12-02 · Juste · [hook]\n');
    expect(runJournalReminder(NOW, dir)).toEqual({ exitCode: 0, stderr: '' });
  });

  it('reminds with exit 1 (never a block) when there is no entry for today', () => {
    writeFileSync(join(dir, 'docs', 'journal-kiro.md'), '## 2026-12-01 · Ana · [spec]\n');
    const res = runJournalReminder(NOW, dir);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('2026-12-02');
  });

  it('reminds when the journal file does not exist', () => {
    expect(runJournalReminder(NOW, dir).exitCode).toBe(1);
  });
});
