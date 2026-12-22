import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('refuses absent or inconsistent evidence and escapes page and browser messages', () => {
  const result = execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import { section, issue, aggregate, renderReport } from './tools/visual/critic-report.mjs';
    assert.throws(()=>section('a','Invalid',{}));
    import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { tmpdir } from 'node:os';
    const dir=mkdtempSync(join(tmpdir(),'sfo critic #'));
    const wide=join(dir,'wide.webm'), still=join(dir,'wide-00120.png');
    try {
      writeFileSync(wide,'test'); writeFileSync(still,'test');
      const item=section('collection','Example',issue('wide-00120.png','warn','Test','Check this frame'));
      const report=aggregate({},[item]);
      const html=renderReport(report,dir,{arrival:dir,video:true});
      assert(html.includes('href="./wide.webm"'));
      assert(html.includes('href="./wide-00120.png"'));
      assert(!html.includes('seat.webm'));
      item.findings[0].location='../wide-00120.png';
      assert(!renderReport(report,dir,{arrival:dir}).includes('href="./../'));
      assert(!renderReport(report,dir,{replay:dir,video:true}).includes('href="./wide.webm"'));
    } finally {
      for (const file of [wide,still]) { try { unlinkSync(file); } catch {} }
      rmdirSync(dir);
    }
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
