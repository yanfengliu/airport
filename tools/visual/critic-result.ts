export type Verdict = 'fail'|'warn'|'unavailable'|'pass';

export interface Finding {
  check: string;
  location: string;
  severity: Verdict;
  value: number | string | number[] | boolean;
  tolerance: string;
  suggestion: string;
}

export function results(findings: Finding[], coverage: string[], limits: string[]) {
  const summary = { fail: 0, warn: 0, unavailable: 0, pass: 0 };
  for (const f of findings) summary[f.severity]++;
  return { summary, findings, coverage, limits };
}
