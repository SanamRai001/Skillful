import { describe, expect, it } from 'vite-plus/test';
import {
  normalizeRelativeWorkspacePath,
  parseAgentSlug,
  validateAgentProfileDraft,
  validateBrowserUrl,
} from './agent-profile.ts';

describe('agents domain', () => {
  it('validates kebab-case agent slugs', () => {
    expect(parseAgentSlug('fullstack-builder')).toEqual({ ok: true, value: 'fullstack-builder' });
    expect(parseAgentSlug('  qa-1  ')).toEqual({ ok: true, value: 'qa-1' });
    expect(parseAgentSlug('')).toMatchObject({ ok: false, error: { code: 'invalid_slug' } });
    expect(parseAgentSlug('Bad_Slug')).toMatchObject({
      ok: false,
      error: { code: 'invalid_slug' },
    });
    expect(parseAgentSlug('a'.repeat(65))).toMatchObject({
      ok: false,
      error: { code: 'invalid_slug' },
    });
  });

  it('confines workspace paths to relative subdirectories', () => {
    expect(normalizeRelativeWorkspacePath('')).toEqual({ ok: true, value: '.' });
    expect(normalizeRelativeWorkspacePath('.')).toEqual({ ok: true, value: '.' });
    expect(normalizeRelativeWorkspacePath('./apps/web/')).toEqual({ ok: true, value: 'apps/web' });
    expect(normalizeRelativeWorkspacePath('/etc/passwd')).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace_path' },
    });
    expect(normalizeRelativeWorkspacePath('C:\\Users')).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace_path' },
    });
    expect(normalizeRelativeWorkspacePath('apps\\web')).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace_path' },
    });
    expect(normalizeRelativeWorkspacePath('../outside')).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace_path' },
    });
    expect(normalizeRelativeWorkspacePath('a'.repeat(241))).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace_path' },
    });
  });

  it('validates browser URLs and blocks unsafe schemes and metadata hosts', () => {
    expect(validateBrowserUrl('http://localhost:3000/skills')).toEqual({
      ok: true,
      value: 'http://localhost:3000/skills',
    });
    expect(validateBrowserUrl('https://example.com')).toEqual({
      ok: true,
      value: 'https://example.com/',
    });
    expect(validateBrowserUrl('')).toMatchObject({ ok: false, error: { code: 'invalid_url' } });
    expect(validateBrowserUrl('not a url')).toMatchObject({
      ok: false,
      error: { code: 'invalid_url' },
    });
    expect(validateBrowserUrl('file:///etc/passwd')).toMatchObject({
      ok: false,
      error: { code: 'invalid_url' },
    });
    expect(validateBrowserUrl('javascript:alert(1)')).toMatchObject({
      ok: false,
      error: { code: 'invalid_url' },
    });
    expect(validateBrowserUrl('http://169.254.169.254/latest/meta-data')).toMatchObject({
      ok: false,
      error: { code: 'invalid_url' },
    });
    expect(validateBrowserUrl('http://metadata.google.internal/computeMetadata')).toMatchObject({
      ok: false,
      error: { code: 'invalid_url' },
    });
  });

  it('validates agent profile drafts and deduplicates linked slugs', () => {
    const valid = validateAgentProfileDraft({
      slug: 'web-agent',
      name: '  Web Agent ',
      description: '  Builds UI ',
      workspacePath: './apps/web',
      capabilities: { terminal: true, processes: false, browser: true },
      defaultTimeoutSec: 45,
      skills: ['code-review', 'code-review', 'api-design'],
      subagents: ['pr-reviewer', 'pr-reviewer'],
    });
    expect(valid).toEqual({
      ok: true,
      value: {
        slug: 'web-agent',
        name: 'Web Agent',
        description: 'Builds UI',
        workspacePath: 'apps/web',
        capabilities: { terminal: true, processes: false, browser: true },
        defaultTimeoutSec: 45,
        skills: ['code-review', 'api-design'],
        subagents: ['pr-reviewer'],
      },
    });

    expect(
      validateAgentProfileDraft({
        slug: 'bad slug',
        name: 'x',
        description: '',
        workspacePath: '.',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: [],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_slug' } });

    expect(
      validateAgentProfileDraft({
        slug: 'empty-name',
        name: '   ',
        description: '',
        workspacePath: '.',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: [],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_agent' } });

    expect(
      validateAgentProfileDraft({
        slug: 'long-desc',
        name: 'A',
        description: 'x'.repeat(501),
        workspacePath: '.',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: [],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_agent' } });

    expect(
      validateAgentProfileDraft({
        slug: 'bad-path',
        name: 'A',
        description: '',
        workspacePath: '../etc',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: [],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_workspace_path' } });

    expect(
      validateAgentProfileDraft({
        slug: 'bad-timeout',
        name: 'A',
        description: '',
        workspacePath: '.',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 2,
        skills: [],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_agent' } });

    expect(
      validateAgentProfileDraft({
        slug: 'no-caps',
        name: 'A',
        description: '',
        workspacePath: '.',
        capabilities: { terminal: false, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: [],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_agent' } });

    expect(
      validateAgentProfileDraft({
        slug: 'bad-skill',
        name: 'A',
        description: '',
        workspacePath: '.',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: ['INVALID'],
        subagents: [],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_slug' } });

    expect(
      validateAgentProfileDraft({
        slug: 'bad-subagent',
        name: 'A',
        description: '',
        workspacePath: '.',
        capabilities: { terminal: true, processes: false, browser: false },
        defaultTimeoutSec: 30,
        skills: [],
        subagents: ['INVALID'],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_slug' } });
  });
});
