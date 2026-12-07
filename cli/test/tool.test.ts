import { describe, expect, it } from 'vitest';
import { toolName } from '../src/tool.ts';

describe('the coding tool the CLI runs in', () => {
  it('is Claude Code or Codex by what each sets, and Codex inside Claude Code is Codex', () => {
    expect(toolName({ CLAUDECODE: '1' })).toBe('Claude Code');
    expect(toolName({ CODEX_THREAD_ID: 'thread' })).toBe('Codex');
    expect(toolName({ CLAUDECODE: '1', CODEX_THREAD_ID: 'thread' })).toBe('Codex');
  });

  it('is a coding tool where it can’t tell', () => {
    expect(toolName({})).toBe('a coding tool');
    expect(toolName({ CLAUDECODE: '0' })).toBe('a coding tool');
  });
});
