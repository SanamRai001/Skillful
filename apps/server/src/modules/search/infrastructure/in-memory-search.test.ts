import { describe, expect, it } from 'vite-plus/test';
import { createInMemorySearch } from './in-memory-search.ts';

async function seeded() {
  const { index } = createInMemorySearch();
  await index.upsert({
    kind: 'skill',
    slug: 'code-review',
    name: 'Code Review',
    description: 'Review pull requests for correctness, security, and maintainability.',
    body: 'Always inspect diff hunks, verify error handling, and check test coverage.',
    folder: 'engineering',
    version: 1,
    embedding: null,
  });
  await index.upsert({
    kind: 'skill',
    slug: 'pdf-extract',
    name: 'PDF Text Extractor',
    description: 'Extract text and tables from PDF documents.',
    body: 'Use pdfplumber when tables are present.',
    folder: 'general',
    version: 1,
    embedding: null,
  });
  await index.upsert({
    kind: 'skill',
    slug: 'ru-review',
    name: 'Ревью кода',
    description: 'Проводит ревью кода перед мержем.',
    body: 'Проверяйте тесты и читаемость.',
    folder: 'engineering',
    version: 1,
    embedding: null,
  });
  await index.upsert({
    kind: 'subagent',
    slug: 'security-auditor',
    name: 'Security Auditor',
    description: 'Audits API endpoints and authentication flows for vulnerabilities.',
    body: 'Check CSRF, SQL injection, and token rotation.',
    folder: 'engineering',
    version: 1,
    embedding: null,
  });
  return index;
}

describe('in-memory search ranking', () => {
  it('matches natural multi-word queries with stop words and inflections (stemming)', async () => {
    const index = await seeded();
    const hits = await index.ftsCandidates('skill', 'reviewing pull requests for bugs', 10, null);
    expect(hits[0]).toBe('code-review');
  });

  it('matches pluralized terms and prefixes', async () => {
    const index = await seeded();
    const hits = await index.ftsCandidates('skill', 'extracting tables from pdfs', 10, null);
    expect(hits[0]).toBe('pdf-extract');
  });

  it('tolerates single-character typos on longer words', async () => {
    const index = await seeded();
    const hits = await index.ftsCandidates('skill', 'code reveiw', 10, null);
    expect(hits).toContain('code-review');
  });

  it('supports Unicode / non-Latin queries', async () => {
    const index = await seeded();
    const hits = await index.ftsCandidates('skill', 'ревью кода', 10, null);
    expect(hits[0]).toBe('ru-review');
  });

  it('separates skills and subagents and respects folder filters', async () => {
    const index = await seeded();
    expect(await index.ftsCandidates('skill', 'security', 10, ['general'])).toEqual([]);
    expect(await index.ftsCandidates('skill', 'security', 10, ['engineering'])).toEqual([
      'code-review',
    ]);
    expect(await index.ftsCandidates('subagent', 'auditing authentication', 10, null)).toEqual([
      'security-auditor',
    ]);
  });

  it('returns empty array when nothing matches', async () => {
    const index = await seeded();
    expect(await index.ftsCandidates('skill', 'quantum astrophysics', 10, null)).toEqual([]);
  });
});
