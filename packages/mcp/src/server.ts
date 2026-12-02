import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { check } from '@phantom/core';
import { z } from 'zod';
import { buildContext } from './config.js';
import { createHandlers, type Handlers } from './tools.js';

// Input shapes are loose on purpose (plain strings): a wrong value such as
// ecosystem "yarn" reaches our handler and comes back as a clear isError result.
// The handlers validate strictly.
export function createServer(handlers: Handlers): McpServer {
  const server = new McpServer({ name: 'phantom-imports', version: '0.0.0' });

  server.registerTool(
    'check_package',
    {
      description:
        'Check one package before installing it. Returns a Verdict (ALLOW, REVIEW or BLOCK) as JSON. Never installs anything.',
      inputSchema: {
        ecosystem: z.string().describe('"npm" or "pypi"'),
        name: z.string().describe('Package name, as the agent wrote it'),
        version: z.string().optional().describe('Exact version or range'),
        intent: z.string().optional().describe('What the agent wants to do with the package'),
      },
    },
    (args) => handlers.checkPackage(args),
  );

  server.registerTool(
    'check_manifest',
    {
      description:
        'Check every dependency of a manifest. Give { path } or { content, kind }. Returns a JSON array of Verdicts, one per dependency.',
      inputSchema: {
        path: z.string().optional().describe('Path of a package.json, requirements.txt or pyproject.toml'),
        content: z.string().optional().describe('Manifest text, used with kind'),
        kind: z
          .string()
          .optional()
          .describe('"package.json", "requirements.txt" or "pyproject.toml"'),
      },
    },
    (args) => handlers.checkManifest(args),
  );

  server.registerTool(
    'explain_verdict',
    {
      description:
        'Explain the verdict for one package as a Markdown autopsy: reasons, evidence with sources, suggestion and seams.',
      inputSchema: {
        ecosystem: z.string().describe('"npm" or "pypi"'),
        name: z.string().describe('Package name'),
      },
    },
    (args) => handlers.explainVerdict(args),
  );

  return server;
}

export async function main(): Promise<void> {
  const handlers = createHandlers({
    check,
    getContext: () => buildContext(process.env),
  });
  const server = createServer(handlers);
  await server.connect(new StdioServerTransport());
  // stdout carries the protocol: logs go to stderr only.
  console.error('phantom-imports MCP server ready (stdio)');
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    console.error('phantom-imports MCP server failed to start:', error instanceof Error ? error.message : 'unknown error');
    process.exit(1);
  });
}
