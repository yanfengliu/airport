import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('refuses absent or inconsistent evidence and escapes page and browser messages', () => {
  const result = execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import { section, issue, aggregate, renderReport } from './tools/visual/critic-report.mjs';
    assert.throws(()=>section('a','Invalid',{}));
    const r=issue('Bad view','fail','<a href="wrong">bad</a>','<script>alert(1)</script>');
    const a=section('camera','Camera',r);
    assert.throws(()=>aggregate({},[a,a]));
    const report=aggregate({mode:'Test',source:'Local'},[a]);
    const html=renderReport(report);
    assert(!html.includes('<script>'));
    assert(!html.includes('href="wrong"'));
    assert(html.includes('&lt;script&gt;'));
    r.summary.fail=0;
    assert.throws(()=>section('b','Wrong',r));
    console.log(report.verdict);
  `],{encoding:'utf8',windowsHide:true});
  expect(result.trim()).toBe('fail');
});
