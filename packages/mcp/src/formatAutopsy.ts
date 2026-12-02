import type { Verdict } from '@phantom/core';

const ORGAN_NAMES: Record<string, string> = {
  registry: 'Registry',
  osv: 'OSV',
  name: 'Name',
  grimoire: 'Grimoire',
  ledger: 'Ledger',
  clock: 'Clock',
  medium: 'Medium',
  eye: 'Eye',
};

const ICONS: Record<string, string> = { ALLOW: '✓', REVIEW: '⚠', BLOCK: '✗' };

// Untrusted text (names, evidence from registries or packages) is shown as plain
// one-line text: no backticks, no line breaks, no table breaks, no HTML.
function plain(text: unknown): string {
  return String(text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[`|<>]/g, (c) => `\\${c}`)
    .trim();
}

function code(text: unknown): string {
  const clean = String(text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/`/g, "'")
    .trim();
  return `\`${clean}\``;
}

function cell(text: unknown): string {
  return plain(text).replace(/\\?\|/g, '\\|');
}

/** Renders a Verdict as a readable Markdown autopsy. Pure. */
export function formatAutopsy(verdict: Verdict): string {
  const ref = verdict.package;
  const version = ref.version ? `@${ref.version}` : '';
  const lines: string[] = [];
  lines.push(`# Autopsy: ${code(`${ref.name}${version}`)} (${plain(ref.ecosystem)})`);
  lines.push('');
  lines.push(
    `**${ICONS[verdict.action] ?? ''} ${plain(verdict.action)}** · Diagnosis: **${plain(verdict.diagnosis)}**`,
  );
  lines.push('');
  lines.push(plain(verdict.headline));
  lines.push('');
  lines.push('## Reasons');
  lines.push('');
  if (verdict.reasons.length === 0) lines.push('- No reason was recorded.');
  for (const reason of verdict.reasons) lines.push(`- ${plain(reason)}`);

  lines.push('');
  lines.push('## Evidence');
  lines.push('');
  if (verdict.signals.length === 0) {
    lines.push('No signal was raised.');
  }
  for (const signal of verdict.signals) {
    lines.push(`### ${code(signal.id)} (${plain(signal.strength)})`);
    lines.push('');
    lines.push(plain(signal.summary));
    lines.push('');
    lines.push('| What | Value | Source | Observed |');
    lines.push('|---|---|---|---|');
    for (const item of signal.evidence) {
      lines.push(
        `| ${cell(item.label)} | ${cell(item.value)} | ${cell(item.source)} | ${cell(item.observedAt)} |`,
      );
    }
    lines.push('');
  }

  if (verdict.suggestion) {
    lines.push('## Suggestion');
    lines.push('');
    lines.push(`Did you mean: ${code(verdict.suggestion.name)} ?`);
    lines.push('');
    lines.push(`${plain(verdict.suggestion.reason)} (from ${plain(verdict.suggestion.from)})`);
    lines.push('');
  }

  lines.push('## Seams');
  lines.push('');
  if (verdict.seams.length === 0) lines.push('No seam.');
  for (const seam of verdict.seams) {
    const organ = ORGAN_NAMES[seam.organ] ?? plain(seam.organ);
    lines.push(`- ${organ}: ${plain(seam.worlds[0])} × ${plain(seam.worlds[1])}`);
  }
  lines.push('');
  lines.push(
    `Checked at ${plain(verdict.checkedAt)} · policy ${plain(verdict.policyVersion)}${verdict.demo ? ' · demo data' : ''}`,
  );
  return lines.join('\n');
}
