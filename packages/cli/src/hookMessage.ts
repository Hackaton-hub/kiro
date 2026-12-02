import type { Action, Diagnosis, Strength, Verdict } from '@phantom/core';

// Design-theme palette as truecolor escapes.
const ACTION_STYLE: Record<Action, { icon: string; rgb: string }> = {
  ALLOW: { icon: '✓', rgb: '110;231;168' },
  REVIEW: { icon: '⚠', rgb: '242;193;78' },
  BLOCK: { icon: '✗', rgb: '255;92;108' },
};
const DIAGNOSIS_RGB: Record<Diagnosis, string> = {
  LIVING: '110;231;168',
  GHOST: '255;92;108',
  POSSESSED: '232;119;46',
  CURSED: '255;92;108',
  FOG: '242;193;78',
};
const STRENGTH_RANK: Record<Strength, number> = { weak: 0, strong: 1, decisive: 2 };

/** Icon of an action, from the design-theme verdict table. */
export function actionIcon(action: Action): string {
  return ACTION_STYLE[action].icon;
}

/** Drops control characters so package text cannot inject terminal escapes. */
export function clean(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
}

function paint(text: string, rgb: string, color: boolean): string {
  return color ? `\u001b[38;2;${rgb}m${text}\u001b[0m` : text;
}

function evidenceLine(verdict: Verdict): string | undefined {
  let best = verdict.signals[0];
  for (const signal of verdict.signals) {
    if (best === undefined || STRENGTH_RANK[signal.strength] > STRENGTH_RANK[best.strength]) best = signal;
  }
  const item = best?.evidence[0];
  if (item === undefined) return undefined;
  const label = clean(item.label);
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${clean(item.value)} (${clean(item.source)})`;
}

/** Hook message from the design-theme steering: at most 5 lines, colors optional. */
export function formatHookMessage(verdict: Verdict, color: boolean): string {
  const style = ACTION_STYLE[verdict.action];
  const diagnosis = `${verdict.diagnosis.charAt(0)}${verdict.diagnosis.slice(1).toLowerCase()}`;
  const name = clean(verdict.package.name);
  const lines = [
    `PHANTOM IMPORTS · ${paint(`${style.icon} ${verdict.action}`, style.rgb, color)} · ${paint(diagnosis, DIAGNOSIS_RGB[verdict.diagnosis], color)}`,
    clean(verdict.reasons[0] ?? verdict.headline),
  ];
  const evidence = evidenceLine(verdict);
  // On ALLOW the evidence is a leftover weak signal; label it so it does not contradict the verdict.
  if (evidence !== undefined) {
    lines.push(verdict.action === 'ALLOW' ? `For information, did not affect the verdict: ${evidence}` : evidence);
  }
  const suggestion = verdict.suggestion;
  if (suggestion !== undefined) lines.push(`Did you mean: ${clean(suggestion.name)} ?`);

  if (verdict.action === 'BLOCK') {
    lines.push(
      suggestion !== undefined
        ? `Fix: replace ${name} with ${clean(suggestion.name)}, then retry.`
        : `Fix: do not install ${name}; ask the user for a verified package.`,
    );
  } else if (verdict.action === 'REVIEW') {
    lines.push('Ask the user before installing. To allow: add it to .phantom/allowlist.json.');
  }
  return lines.slice(0, 5).join('\n');
}
