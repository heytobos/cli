import { describe, expect, it } from 'vitest';
import { formatProblems, type Problem } from '../src/index.ts';

describe('formatProblems', () => {
  const problems: Problem[] = Array.from({ length: 5 }, (_, i) => ({
    file: 'lib/a.js',
    line: i + 1,
    column: 1,
    rule: 'network',
    message: 'From another site.',
    severity: 'error',
  }));

  it('lists every problem, one to a line', () => {
    expect(formatProblems(problems).split('\n')).toHaveLength(5);
    expect(formatProblems(problems)).toContain('lib/a.js:5:1 error network: From another site.');
  });

  it('lists the first few and says how many more there are', () => {
    expect(formatProblems(problems, 2).split('\n')).toEqual([
      'lib/a.js:1:1 error network: From another site.',
      'lib/a.js:2:1 error network: From another site.',
      '… and 3 more: `tobos check` lists them all.',
    ]);
    expect(formatProblems(problems, 5)).not.toContain('more');
  });
});
