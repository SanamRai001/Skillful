import type { PluginTemplateDef } from './plugin.ts';

/**
 * Curated starter templates spanning all three plugin kinds:
 * - Zero-config local custom tool plugins (ready immediately on localhost)
 * - Popular community stdio & HTTP MCP servers
 * - Reusable Claude Code / coding-agent plugin bundles
 */
export const PLUGIN_TEMPLATES: readonly PluginTemplateDef[] = [
  {
    id: 'workspace-git',
    slug: 'workspace-git',
    name: 'Workspace Git Tools',
    description:
      'Inspect repository status, recent commits, and working tree diffs directly inside your local workspace.',
    kind: 'custom-tools',
    category: 'Local Workspace',
    tags: ['git', 'workspace', 'cli', 'starter'],
    requiresConfig: false,
    envHints: [],
    mcpConfig: null,
    customTools: [
      {
        name: 'git_status',
        description: 'Show concise git branch and working tree status.',
        runner: 'cli',
        params: [],
        command: 'git',
        args: ['status', '--short', '--branch'],
        cwd: '.',
        headers: {},
        timeoutSec: 15,
      },
      {
        name: 'git_log',
        description: 'List recent git commits with short hashes and subjects.',
        runner: 'cli',
        params: [
          {
            name: 'limit',
            type: 'number',
            description: 'Maximum number of commits to show (default 10).',
            required: false,
            defaultValue: 10,
          },
        ],
        command: 'git',
        args: ['log', '-n', '{{limit}}', '--oneline'],
        cwd: '.',
        headers: {},
        timeoutSec: 15,
      },
      {
        name: 'git_diff_stat',
        description: 'Summarize unstaged file changes with insertion and deletion counts.',
        runner: 'cli',
        params: [],
        command: 'git',
        args: ['diff', '--stat'],
        cwd: '.',
        headers: {},
        timeoutSec: 15,
      },
    ],
    bundle: null,
  },
  {
    id: 'local-http-probe',
    slug: 'local-http-probe',
    name: 'Local HTTP API Probe',
    description:
      'Check local dev server health endpoints and inspect JSON API responses from any coding agent.',
    kind: 'custom-tools',
    category: 'Local Workspace',
    tags: ['http', 'api', 'testing', 'starter'],
    requiresConfig: false,
    envHints: [
      {
        key: 'BASE_URL',
        description: 'Default base URL of your local app or API server.',
        isSecret: false,
        defaultValue: 'http://localhost:3000',
      },
    ],
    mcpConfig: null,
    customTools: [
      {
        name: 'health_check',
        description: 'Request the /healthz endpoint on the configured local server.',
        runner: 'http',
        params: [],
        args: [],
        method: 'GET',
        url: '{{env.BASE_URL}}/healthz',
        headers: {},
        timeoutSec: 10,
      },
      {
        name: 'http_get',
        description: 'Send a GET request to a path on the configured base URL.',
        runner: 'http',
        params: [
          {
            name: 'path',
            type: 'string',
            description: 'Relative URL path starting with / (e.g. /api/skills).',
            required: true,
            defaultValue: '/api/auth/config',
          },
        ],
        args: [],
        method: 'GET',
        url: '{{env.BASE_URL}}{{path}}',
        headers: { Accept: 'application/json' },
        timeoutSec: 15,
      },
    ],
    bundle: null,
  },
  {
    id: 'fullstack-qa-bundle',
    slug: 'fullstack-qa-bundle',
    name: 'Full-Stack QA Bundle',
    description:
      'Reusable agent bundle combining code-review and API design skills, PR reviewer subagent, slash commands, and verification hooks.',
    kind: 'bundle',
    category: 'Agent Bundles',
    tags: ['bundle', 'qa', 'commands', 'hooks', 'starter'],
    requiresConfig: false,
    envHints: [],
    mcpConfig: null,
    customTools: [],
    bundle: {
      commands: [
        {
          name: 'audit-pr',
          description: 'Run a structured security, test, and maintainability review on current changes.',
          argumentHint: 'optional focus area (e.g. auth, performance)',
          prompt:
            'Inspect the current repository diff using workspace git tools, apply the `code-review` skill checklist, and report blocking defects before suggestions. Focus area: {{arguments}}',
        },
        {
          name: 'verify-release',
          description: 'Verify build, lint, tests, and local endpoint health before shipping.',
          argumentHint: 'optional target URL',
          prompt:
            'Run project verification checks in a persistent terminal session, confirm zero lint/type errors, and verify the running app in headless browser automation. Target: {{arguments}}',
        },
      ],
      hooks: [
        {
          event: 'pre-commit',
          matcher: '*.ts,*.tsx',
          command: 'npm run lint',
          description: 'Verify lint cleanliness before committing TypeScript changes.',
        },
        {
          event: 'on-test',
          matcher: '*',
          command: 'npm test',
          description: 'Run automated test suite after feature changes.',
        },
      ],
      skillSlugs: ['code-review', 'api-design'],
      subagentSlugs: ['pr-reviewer'],
      mcpServers: {},
    },
  },
  {
    id: 'mcp-filesystem',
    slug: 'mcp-filesystem',
    name: 'Filesystem MCP Server',
    description:
      'Official stdio MCP server granting controlled file read, write, search, and directory tree tools.',
    kind: 'mcp-server',
    category: 'MCP Servers',
    tags: ['mcp', 'stdio', 'filesystem'],
    requiresConfig: false,
    envHints: [],
    mcpConfig: {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
      cwd: '.',
      headers: {},
    },
    customTools: [],
    bundle: null,
  },
  {
    id: 'mcp-github',
    slug: 'mcp-github',
    name: 'GitHub MCP Server',
    description:
      'Connect coding agents to GitHub issues, pull requests, branches, and repository search over MCP.',
    kind: 'mcp-server',
    category: 'MCP Servers',
    tags: ['mcp', 'stdio', 'github'],
    requiresConfig: true,
    envHints: [
      {
        key: 'GITHUB_PERSONAL_ACCESS_TOKEN',
        description: 'GitHub fine-grained or classic personal access token (stored masked locally).',
        isSecret: true,
      },
    ],
    mcpConfig: {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      cwd: '.',
      headers: {},
    },
    customTools: [],
    bundle: null,
  },
  {
    id: 'mcp-context7',
    slug: 'mcp-context7',
    name: 'Context7 Docs MCP',
    description:
      'Remote Streamable HTTP MCP server providing up-to-date framework and library documentation.',
    kind: 'mcp-server',
    category: 'MCP Servers',
    tags: ['mcp', 'http', 'docs'],
    requiresConfig: false,
    envHints: [
      {
        key: 'CONTEXT7_API_KEY',
        description: 'Optional Context7 API key for higher rate limits.',
        isSecret: true,
      },
    ],
    mcpConfig: {
      transport: 'http',
      url: 'https://mcp.context7.com/mcp',
      args: [],
      headers: {},
    },
    customTools: [],
    bundle: null,
  },
  {
    id: 'mcp-postgres',
    slug: 'mcp-postgres',
    name: 'PostgreSQL MCP Server',
    description:
      'Inspect database schemas and run read-only SQL queries against a local or staging PostgreSQL instance.',
    kind: 'mcp-server',
    category: 'MCP Servers',
    tags: ['mcp', 'stdio', 'postgres', 'sql'],
    requiresConfig: true,
    envHints: [
      {
        key: 'POSTGRES_URL',
        description: 'PostgreSQL connection URI (masked in UI and exports).',
        isSecret: true,
      },
    ],
    mcpConfig: {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-postgres', '${POSTGRES_URL}'],
      cwd: '.',
      headers: {},
    },
    customTools: [],
    bundle: null,
  },
  {
    id: 'mcp-fetch',
    slug: 'mcp-fetch',
    name: 'Fetch & Web Reader MCP',
    description:
      'Lightweight MCP server for fetching web pages and converting documentation into clean markdown.',
    kind: 'mcp-server',
    category: 'MCP Servers',
    tags: ['mcp', 'stdio', 'web', 'fetch'],
    requiresConfig: false,
    envHints: [],
    mcpConfig: {
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-fetch'],
      cwd: '.',
      headers: {},
    },
    customTools: [],
    bundle: null,
  },
];
