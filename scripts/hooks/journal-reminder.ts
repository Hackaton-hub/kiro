import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PASS, isEntry, runMain, type HookResult } from './lib.js';

const JOURNAL = 'docs/journal-kiro.md';

/** Local date as YYYY-MM-DD, the format of the journal headings. */
export function todayString(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** True when a heading such as "## 2026-12-02 · Name · [tag]" exists for that date. */
export function hasEntryFor(journal: string, date: string): boolean {
  return new RegExp(`^##\\s+${date}(?![0-9])`, 'm').test(journal);
}

// Exit 1 is a visible warning, never exit 2 (block). The stdin payload is not needed.
export function runJournalReminder(now = new Date(), cwd = process.cwd()): HookResult {
  const date = todayString(now);
  const file = resolve(cwd, JOURNAL);
  const journal = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (hasEntryFor(journal, date)) return PASS;
  return {
    exitCode: 1,
    stderr: `JOURNAL REMINDER · no entry dated ${date} in ${JOURNAL}. Add today's entry (template at the top of the file).`,
  };
}

if (isEntry(import.meta.url)) {
  void runMain(() => runJournalReminder(), PASS);
}
