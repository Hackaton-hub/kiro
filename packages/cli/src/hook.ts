import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { check } from '@phantom/core';
import { runGate } from './gate.js';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const stdinText = await readStdin();
  const demo = process.env.PHANTOM_DEMO === '1';
  const { exitCode, stderr } = await runGate(stdinText, { check, demo });
  if (stderr !== '') process.stderr.write(`${stderr}\n`);
  process.exitCode = exitCode;
}

// Run only when launched directly, so importing this module never reads stdin.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    // Fail-safe: an unexpected error must never look like ALLOW.
    process.stderr.write('Phantom could not check this install, so it was stopped. Retry, or ask the user.\n');
    process.exitCode = 2;
  });
}
