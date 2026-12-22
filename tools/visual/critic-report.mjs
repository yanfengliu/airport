// The static report works from file://. Captured strings are text, never markup.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { results } from './critic-result.ts';

const labels = { fail:'Failed', warn:'Review', unavailable:'Unmeasured', pass:'Passed' };
const order = Object.keys(labels);
const rank = s => order.indexOf(s);
const print = v => Array.isArray(v) ? v.join(' / ') : typeof v==='object' ? JSON.stringify(v) : String(v ?? '—');
const esc = v => print(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');

export function issue(location,severity,value,suggestion) {
  return results([{ check:'Evidence',location,severity,value,tolerance:'Complete measurement',suggestion }],[],[]);
}

export function section(id,title,report) {
  if (!/^[a-z][a-z-]*$/.test(id) || !report?.findings?.length || !Array.isArray(report.coverage) ||
    !Array.isArray(report.limits)) throw Error('Incomplete critic output for '+title);
  for (const f of report.findings) {
    if (rank(f.severity)<0 || !f.check || !f.location || !f.tolerance || f.value==null ||
      typeof f.value==='number' && !Number.isFinite(f.value)) throw Error('Malformed observation in '+title+' · '+f.check);
  }
  const { summary } = results(report.findings,[],[]);
  if (order.some(s=>summary[s]!==report.summary?.[s])) throw Error('Inconsistent critic totals in '+title);
  return { ...report,id,title,summary,verdict:order.find(s=>summary[s]>0) };
}

export function aggregate(run,sections) {
  if (!sections.length || new Set(sections.map(s=>s.id)).size!==sections.length) throw Error('Missing or duplicate critic');
  const {summary} = results(sections.flatMap(s=>s.findings),[],[]);
  const verdict = summary.fail ? 'fail' : summary.unavailable ? 'unavailable' : summary.warn ? 'warn' : 'pass';
  return { ...run,finished:new Date().toISOString(),verdict,summary,sections };
}

// Only link local, known media types in directories the operator supplied.
// Never interpret a captured URL or tag as a path or HTML.
function recording(dir,inputs,id) {
  const key=({pictures:'replay',collection:'arrival',airport:'sweep'})[id] ?? id;
  if (!dir || !['replay','arrival','sweep','controls','studio'].includes(key) || !inputs[key]) return ()=>'';
  return (name,label) => {
    if (!/^[a-zA-Z0-9_-]+\.(?:png|webm)$/.test(name)) return '';
    const file=join(inputs[key],name), local=relative(dir,file);
    if (isAbsolute(local) || !existsSync(file)) return '';
    const href='./'+local.split(sep).map(encodeURIComponent).join('/');
    return '<a href="'+esc(href)+'">'+esc(label)+'</a>';
  };
}

export function renderReport(report,dir,inputs={}) {
  const { sections, summary, mode, source, finished } = report;
  const ordered = [...sections].sort((a,b)=>rank(a.verdict)-rank(b.verdict));
  const time = new Date(finished).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'medium',timeZone:'America/Los_Angeles'});
  const tally = ({summary:s}) => order.filter(k=>s[k]).map(k=>`<b class="${k}">${s[k]} ${labels[k].toLowerCase()}</b>`).join(' ');
  const result = link => f => `<div class="row" data-kind="${f.severity}"><b class="${f.severity}">${labels[f.severity]}</b>
    <div><strong>${esc(f.check)}</strong><small>${link(f.location.split(/\s/)[0],f.location) || esc(f.location)}</small></div>
    <div class="measurement">${esc(f.value)}</div>
    <div class="detail">${esc(f.tolerance)}${f.severity!=='pass' && f.suggestion ? '<p>'+esc(f.suggestion)+'</p>':''}
    ${f.severity!=='pass' && f.peaks?.length ? '<small>'+esc(f.peaks.slice(0,3).map(p=>p.part+' · '+p.time+' s').join(' / '))+'</small>':''}</div></div>`;
  const content = s=>{
    const link=recording(dir,inputs,s.id);
    const movies=inputs.video && ['replay','arrival','pictures','collection'].includes(s.id)
      ? ['wide','seat','oblique'].map(view=>link(view+'.webm',view[0].toUpperCase()+view.slice(1))).filter(Boolean) : [];
    const row=result(link);
    return `<section id="${s.id}">
    <header><h2>${esc(s.title)}</h2><span>${tally(s)}</span></header>
    ${s.coverage.length?'<div class="coverage">'+s.coverage.map(line=>'<div>'+esc(line)+'</div>').join('')+'</div>':''}
    ${movies.length?'<div class="movies">Films &nbsp; '+movies.join(' · ')+'</div>':''}
    ${s.gpu?'<div class="coverage">'+esc(s.gpu)+'</div>':''}
    ${[...s.findings].filter(f=>f.severity!=='pass').sort((a,b)=>rank(a.severity)-rank(b.severity)).map(row).join('')}
    ${s.summary.pass?`<details class="checks"><summary>Inspect ${s.summary.pass} passed ${s.summary.pass===1?'check':'checks'}</summary>${s.findings.filter(f=>f.severity==='pass').map(row).join('')}</details>`:''}
    ${s.limits.length?'<details><summary>Scope and limits</summary>'+s.limits.map(line=>'<p>'+esc(line)+'</p>').join('')+'</details>':''}
    <a class="top" href="#report">Back to summary ↑</a>
  </section>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark">
<title>SFO · Simulation checks</title>
<style>
*{box-sizing:border-box}html{background:#09141e;color:#edf5fb;font:16px/1.5 "Segoe UI",sans-serif;scroll-padding:14px}
body{margin:0 auto;max-width:1380px;padding:clamp(20px,4vw,64px)}a,summary{color:#84e5da;text-underline-offset:4px;cursor:pointer}
a:focus-visible,summary:focus-visible{outline:3px solid #f5cd65;outline-offset:4px}
.eyebrow{font-weight:700;letter-spacing:.12em;color:#f9ca49;text-transform:uppercase;font-size:.8rem}
h1{font-size:clamp(2rem,4.2vw,3.6rem);line-height:1.03;letter-spacing:-.045em;margin:18px 0 12px}
p{margin:.3em 0 .8em}header,.sub{display:flex;align-items:baseline;gap:.55em 1em;flex-wrap:wrap;justify-content:space-between}
.sub{color:#b9cddd;font-size:.92rem}h2{letter-spacing:-.025em;margin:12px 0;font-size:1.45rem}small,.detail{display:block;font-size:.87rem;color:#acbfd0}
.totals{display:grid;grid-template-columns:repeat(4,1fr);gap:1.35rem;margin:35px 0 20px}
.total{border-top:2px solid;padding:12px 0 0;font-weight:600}.total strong{display:block;font:2rem/1.3 Consolas,monospace}
nav{display:grid;grid-template-columns:repeat(2,1fr);gap:1px;background:#2a3b4a;border:1px solid #2a3b4a;margin:1.8em 0 2.2em}
nav a{background:#101f2a;color:#edf5fb;padding:12px 16px;text-decoration:none;display:flex;gap:8px;justify-content:space-between;align-items:baseline}
nav a:hover{background:#203441}b{white-space:nowrap;font-size:.84rem;font-weight:600}b+b{margin-left:.65rem}
.fail{color:#ff9288}.warn{color:#ffcc58}.pass{color:#7ee2be}.unavailable{color:#b7c7db}
section{border-top:1px solid #577084;margin:2.2rem 0;padding-top:.35em}
.movies{margin-bottom:.8rem;color:#d0e1ee}.movies a{padding:.4em .16em}
.coverage{font-size:.9rem;color:#c5d7e4;margin-bottom:.85rem;overflow-wrap:anywhere}
.row{display:grid;grid-template-columns:100px minmax(0,1fr) minmax(0,.67fr) minmax(0,1.15fr);gap:1rem;
padding:13px 0;border-top:1px solid #24394a;overflow-wrap:anywhere}
.row strong{font-size:.98rem;font-weight:600}.row p{color:#e8f2fb;margin:.38em 0 0}
.measurement{font: .93rem/1.5 Consolas,monospace;white-space:pre-line}details{margin:.5rem 0;color:#c6d4e0}summary{padding:.3rem 0}
.top{display:inline-block;font-size:.86rem;color:#adc2d6;margin:.45em 0}
@media(max-width:840px){nav{grid-template-columns:1fr}.row{grid-template-columns:98px 1fr}.row .measurement,.row .detail{grid-column:2}.totals{grid-template-columns:repeat(2,1fr)}}
</style></head><body id="report"><div class="eyebrow">San Francisco · SFO</div>
<h1>Simulation checks</h1>
<div class="sub"><span>${esc(mode)} · ${esc(time)} Pacific</span><span>${esc(source)} &nbsp; <a href="report.json">Raw measurements ↗</a></span></div>
<div class="totals">${order.map(k=>`<div class="total ${k}"><strong>${summary[k]}</strong>${labels[k]}</div>`).join('')}</div>
<p>Each check has its own tolerance. An unmeasured item has no usable evidence in this run. Visual judgment and comparison with photographs remain separate.</p>
<nav aria-label="Jump to a group">${ordered.map(s=>`<a href="#${s.id}"><span>${esc(s.title)}</span><span>${tally(s)}</span></a>`).join('')}</nav>
${ordered.map(content).join('')}<footer class="sub">Reproduce the full check with <code>npm run critique -- --full</code></footer></body></html>\n`;
}

export function writeReport(dir,report,inputs) {
  mkdirSync(dir,{recursive:true});
  for (const [name,body] of [['report.json',JSON.stringify(report,null,2)+'\n'],['index.html',renderReport(report,dir,inputs)]]) {
    const file=join(dir,name), next=file+'.'+process.pid+'.tmp';
    writeFileSync(next,body);
    renameSync(next,file);
  }
}
