/* Retirement: turns statement text (PDF text, OCR of a screenshot, pasted Live Text or CSV)
   into raw rows. Runs entirely on the device. Categorising happens in the app.
   Row: {d:"YYYY-MM-DD", amt:Number>0, dir:"in"|"out", desc, kind?, skip?, bal?, why?} */
(function(root){
"use strict";
const MON={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,sept:9,oct:10,nov:11,dec:12,
  januari:1,februari:2,mac:3,april:4,mei:5,jun:6,julai:7,ogos:8,september:9,oktober:10,november:11,disember:12};
const pad=n=>String(n).padStart(2,"0");
const iso=(y,m,d)=>`${y}-${pad(m)}-${pad(d)}`;
const valid=(y,m,d)=>m>=1&&m<=12&&d>=1&&d<=31&&y>=2000&&y<=2100;
const r2=n=>Math.round(n*100)/100;
function money(s){ return +String(s).replace(/[^\d.]/g,""); }

/* ---------- dates ---------- */
const MONRX="(jan(?:uari)?|feb(?:ruari)?|mar|mac|apr(?:il)?|may|mei|jun|jul(?:ai)?|aug|ogos|sept?|oct|okt(?:ober)?|nov(?:ember)?|dec|dis(?:ember)?)[a-z]*";
const D_NUM=/(?:^|[^\d])(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?(?![\d.]*\d\.\d{2}\b)(?=$|[^\d])/;
const D_TXT=new RegExp("(?:^|[^a-z\\d])(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-]+"+MONRX+"\\.?,?(?:[\\s\\-]+(\\d{2,4}))?(?![a-z])","i");
const D_TXT2=new RegExp("(?:^|[^a-z\\d])"+MONRX+"\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?(?:\\s+(\\d{4}))?(?![a-z\\d])","i");
function monNum(w){ w=w.toLowerCase(); if(MON[w]) return MON[w]; const k=Object.keys(MON).find(k=>w.startsWith(k.slice(0,3))); return k?MON[k]:0; }
function yearFix(y,ctx){ if(!y) return null; y=+y; if(y<100) y+=2000; return y; }
/* find a date anywhere in s. ctx={year, today}. returns {d, idx, len} */
function findDate(s,ctx,{atStart}={}){
  const cands=[];
  let m=s.match(D_TXT); if(m){ const d=+m[1], mo=monNum(m[2]); cands.push({i:m.index+(m[0].length-m[0].trimStart().length), len:m[0].length, d, mo, y:yearFix(m[3])}); }
  m=s.match(D_TXT2); if(m){ const mo=monNum(m[1]), d=+m[2]; cands.push({i:m.index, len:m[0].length, d, mo, y:yearFix(m[3])}); }
  m=s.match(D_NUM); if(m){ const a=+m[1], b=+m[2]; // DD/MM (Malaysia)
    cands.push({i:m.index+(m[0].match(/^\D/)?1:0), len:m[0].length, d:a, mo:b, y:yearFix(m[3]), num:1}); }
  const ok=cands.filter(c=>c.mo>=1&&c.mo<=12&&c.d>=1&&c.d<=31).sort((a,b)=>a.i-b.i);
  if(!ok.length) return null;
  const c=ok[0]; if(atStart&&c.i>2) return null;
  let y=c.y; if(!y) y=inferYear(c.mo,c.d,ctx);
  if(!valid(y,c.mo,c.d)) return null;
  return {d:iso(y,c.mo,c.d), idx:c.i, len:c.len, hadYear:!!c.y};
}
function inferYear(mo,d,ctx){
  const y=ctx.year||+ctx.today.slice(0,4);
  if(ctx.year) { // statement year; Dec rows in a Jan statement belong to the previous year
    if(ctx.endMonth&&mo>ctx.endMonth+1) return y-1; return y; }
  const t=ctx.today; return iso(y,mo,d)>t?y-1:y;
}
function relDate(s,ctx){ const l=s.trim().toLowerCase();
  if(/^today\b|^hari ini\b/.test(l)) return ctx.today;
  if(/^yesterday\b|^semalam\b/.test(l)){ const x=new Date(ctx.today+"T12:00:00"); x.setDate(x.getDate()-1); return x.toISOString().slice(0,10); }
  return null; }

/* ---------- money ---------- */
// 1,234.56  -RM12.50  RM 12.50  +12.50  12.50-  12.50 CR  (12.50)
const AMT=/(\(?)([+\-−–]\s?)?(RM\s?|MYR\s?)?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(?!\d)(\)?)(\s?(?:[+\-−–](?![\d])|CR\b|DR\b|Cr\b|Dr\b))?/g;
function amounts(s){
  const out=[]; let m; AMT.lastIndex=0;
  while((m=AMT.exec(s))){
    const pre=s[m.index-1]; if(pre&&/[\d\/]/.test(pre)) continue; // part of a reference or date
    const v=money(m[4]+"."+m[5]); let sign=0;
    const lead=(m[2]||"").trim(), trail=(m[7]||"").trim().toUpperCase();
    if(lead==="+") sign=1; else if(lead) sign=-1;
    if(trail==="+"||trail==="CR") sign=1; else if(trail&&trail!=="") sign=-1;
    if(m[1]==="("&&m[6]===")") sign=-1;
    out.push({v, sign, rm:!!m[3], i:m.index, len:m[0].length, raw:m[0]});
  }
  return out;
}

/* ---------- helpers ---------- */
const NOISE=/^(success(ful)?|completed|berjaya|pending|failed|unsuccessful|status|details?|view|more|see all|transaction(s| history)?|history|amount|balance|date|description|reference|ref\.?|page \d+.*|\d+:\d{2}\s?(am|pm)?|[\d\s:.\/\-]+)$/i;
function cleanDesc(s){
  return String(s||"").replace(/\b\d{8,}\b|\bMMF\d+\b/g," ").replace(/\s{2,}/g," ").replace(/^[\s\-–:*•|]+|[\s\-–:*•|]+$/g,"").trim().slice(0,90);
}
function isTextLine(s){ const t=s.trim(); return t.length>=2&&/[a-z]{2}/i.test(t)&&!NOISE.test(t)&&!amounts(t).length; }
const IN_WORDS=/\b(salary|gaji|payroll|credit(ed)?|received?|receive from|deposit|refund|cashback|rebate|interest|profit|dividend|hibah|earnings|incoming|transfer from|trf from|fr a\/c|from a\/c|duitnow.?receive|inward|reversal)\b/i;
const OUT_WORDS=/\b(payment|purchase|paid|debit|withdraw(al)?|transfer to|trf to|to a\/c|sent|duitnow qr|qr pay|bill|fee|charges?|reload|top.?up|atm)\b/i;

function guessYear(text){
  const m=text.match(/(?:statement date|tarikh penyata|statement period|period|date)\s*[:\-]?\s*[^\n]{0,40}?(20\d{2}|\b\d{2}\b)(?!\d)/i);
  const all=[...text.matchAll(/\b(20\d{2})\b/g)].map(x=>+x[1]).filter(y=>y>=2015&&y<=2100);
  if(!all.length) return null;
  const freq={}; all.forEach(y=>freq[y]=(freq[y]||0)+1);
  return +Object.entries(freq).sort((a,b)=>b[1]-a[1]||b[0]-a[0])[0][0];
}
function detect(text){
  const t=text.slice(0,6000);
  if(/TNG WALLET TRANSACTION|GO\+ TRANSACTION|Touch ?'?n ?Go eWallet/i.test(t)&&/\d{1,2}\/\d{1,2}\/20\d{2}\s+(Success|Failed|Pending)/i.test(text)) return "tng";
  if(/maybank|malayan banking/i.test(t)) return "maybank";
  if(/\bcimb\b/i.test(t)) return "cimb";
  if(/\buob\b|united overseas bank/i.test(t)) return "uob";
  if(/touch ?'?n ?go|tng ?ewallet|\bgo\+/i.test(t)) return "tngapp";
  return "";
}

/* ---------- Touch 'n Go eWallet PDF statement ---------- */
function parseTng(text){
  const lines=text.replace(/\f/g,"\n").split(/\n/); let sec="W";
  const rows=[], earn={}, notes=[];
  const RX=/^\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})\s+(Success|Failed|Pending|Reversed|Refunded)\s+(.*)$/i;
  let lastW=null, lastG=null;
  for(const ln of lines){
    if(/^\s*TNG WALLET TRANSACTION\s*$/i.test(ln)){ sec="W"; continue; }
    if(/^\s*GO\+ TRANSACTION\s*$/i.test(ln)){ sec="G"; continue; }
    const m=ln.match(RX); if(!m) continue;
    const d=iso(+m[3],+m[2],+m[1]), status=m[4], rest=m[5];
    const am=[...rest.matchAll(/RM\s?([\d,]+\.\d+)/g)].map(x=>money(x[1]));
    if(!am.length) continue;
    const amt=r2(am[0]), bal=am.length>1?am[am.length-1]:null;
    const tm=rest.match(/^(.*?)\s*((?:MMF)?\d{8,})\s*(.*)$/);
    const type=(tm?tm[1]:rest).replace(/\s+/g," ").trim();
    let desc=tm?tm[3]:"";
    desc=desc.split(/\s{2,}|\s\d{12,}|\s\d+\/\d+\/20\d{2}|\s?RM\s?[\d,]+\.\d/)[0].trim();
    if(/^\d+$/.test(desc)) desc="";
    if(sec==="G"){ if(bal!=null) lastG={d,bal};
      if(!/^success/i.test(status)) continue;
      if(/earning|interest|profit/i.test(type+" "+desc)){ const k=d.slice(0,7); const e=earn[k]=earn[k]||{amt:0,d}; e.amt+=am[0]; if(d>e.d) e.d=d; }
      continue; }
    if(bal!=null) lastW={d,bal};
    if(!/^success/i.test(status)) continue;
    const T=type.toLowerCase(), base={d,amt,bal,raw:type+" "+desc};
    if(T==="reload"&&/go\+/i.test(desc)){ continue; }                 // GO+ → wallet: internal
    if(/^ewallet cash out/i.test(type)&&/go\+/i.test(desc)) continue;  // wallet → GO+: internal
    if(T==="reload"){ rows.push(Object.assign(base,{dir:"in",desc:desc||"Reload",kind:"reload"})); continue; }
    if(/^receive|^duitnow.?recei|^request/i.test(type)){ rows.push(Object.assign(base,{dir:"in",desc:desc||"Received",kind:"person"})); continue; }
    if(/^transfer to wallet|^duitnow transfer|^transfer/i.test(type)){ rows.push(Object.assign(base,{dir:"out",desc:desc&&!/^fund transfer$/i.test(desc)?desc:"TnG transfer",kind:"sent"})); continue; }
    if(/refund|cashback|reversal/i.test(type)){ rows.push(Object.assign(base,{dir:"in",desc:desc||type,kind:"refund"})); continue; }
    if(/cash out/i.test(type)){ rows.push(Object.assign(base,{dir:"out",desc:desc||"Cash out",kind:"cashout"})); continue; }
    rows.push(Object.assign(base,{dir:"out",desc:desc||type,kind:"spend"}));
  }
  for(const k in earn){ const e=earn[k]; rows.push({d:e.d,amt:r2(e.amt),dir:"in",desc:"GO+ Daily Earnings",kind:"interest",note:"GO+ interest, month total"}); }
  // money received then sent straight on (same amount, same day) — flag as pass-through
  for(const a of rows) if(a.kind==="person"&&!a.skip){ const b=rows.find(x=>x.kind==="sent"&&!x.skip&&x.d===a.d&&Math.abs(x.amt-a.amt)<0.005&&a.amt>=50); if(b){ a.skip=b.skip="Looks passed straight on"; } }
  const balances=[]; if(lastW||lastG){ const d=[lastW&&lastW.d,lastG&&lastG.d].filter(Boolean).sort().pop(); balances.push({date:d,amount:r2((lastW?lastW.bal:0)+(lastG?lastG.bal:0)),note:"Wallet + GO+"}); }
  return {rows,balances,notes,bank:"tng"};
}

/* ---------- bank statements (Maybank, CIMB, UOB, others) ---------- */
const OPEN_RX=/\b(beginning|opening|previous|brought forward|b\/f|baki (?:awal|bawa))\b.*\bbal|\bbalance (?:b\/f|brought forward|from previous)|^\s*opening balance/i;
const CLOSE_RX=/\b(ending|closing|carried forward|c\/f|baki akhir)\b.*\bbal|\bbalance c\/f|^\s*closing balance|ending balance/i;
const SKIP_RX=/\b(total (debit|credit|withdrawal|deposit)s?|jumlah|sub ?total|page \d|halaman|statement summary|account summary)\b/i;
function parseBank(text,ctx,bank){
  const lines=text.replace(/\f/g,"\n").split(/\n/).map(s=>s.replace(/\s+$/,""));
  const rows=[]; let cur=null, open=null, close=null;
  for(let i=0;i<lines.length;i++){
    const ln=lines[i]; if(!ln.trim()) { cur=null; continue; }
    if(OPEN_RX.test(ln)){ const a=amounts(ln); if(a.length){ open=a[a.length-1].v*(a[a.length-1].sign<0&&bank!=="uob"?-1:1); } cur=null; continue; }
    if(CLOSE_RX.test(ln)){ const a=amounts(ln); if(a.length) close={v:a[a.length-1].v, date:(findDate(ln,ctx)||{}).d}; cur=null; continue; }
    if(SKIP_RX.test(ln)){ cur=null; continue; }
    const dt=findDate(ln,ctx,{atStart:true});
    const am=amounts(ln);
    if(dt){
      let rest=ln.slice(dt.idx+dt.len);
      const d2=findDate(rest,ctx,{atStart:true}); if(d2) rest=rest.slice(d2.idx+d2.len); // posting + transaction date columns
      const firstAmt=am.length?ln.indexOf(am[0].raw, dt.idx+dt.len):-1;
      let desc=firstAmt>0?ln.slice(dt.idx+dt.len,firstAmt):rest;
      if(d2) desc=desc.replace(/^\s*\d{1,2}[\/\-.]\d{1,2}([\/\-.]\d{2,4})?/,"");
      const after=firstAmt>0?ln.slice(firstAmt):"";
      const tail=am.length?ln.slice(ln.lastIndexOf(am[am.length-1].raw)+am[am.length-1].raw.length):"";
      cur={d:dt.d, am, desc:cleanDesc(desc+" "+tail.replace(/[^a-z ]/gi," ")), extra:[], col:am.length?am.map(a=>a.i):[]};
      rows.push(cur);
    } else if(cur){
      if(am.length&&!cur.am.length){ cur.am=am; const t=ln.slice(0,am[0].i); if(t.trim()) cur.extra.push(t); }
      else if(!am.length&&cur.extra.length<3&&/[a-z]/i.test(ln)) cur.extra.push(ln.trim());
      else cur=null;
    }
  }
  // decide amount, balance and direction
  const R=rows.filter(r=>r.am.length);
  let prev=open, fwd=0, bwd=0;
  for(const r of R){ r.amt=r.am[0].v; r.bal=r.am.length>1?r.am[r.am.length-1].v:null; if(r.am.length>1&&r.am[r.am.length-1].sign<0&&bank!=="uob") r.bal=-r.bal; }
  for(let i=0;i<R.length;i++){ const r=R[i];
    if(r.bal!=null&&prev!=null&&Math.abs(Math.abs(r.bal-prev)-r.amt)<0.011) fwd++;
    const n=R[i+1]; if(r.bal!=null&&n&&n.bal!=null&&Math.abs(Math.abs(r.bal-n.bal)-n.amt)<0.011) bwd++;
    if(r.bal!=null) prev=r.bal; }
  const reverse=bwd>fwd*1.5&&bwd>2;
  const seq=reverse?R.slice().reverse():R; prev=reverse?null:open;
  for(const r of seq){
    let dir=null, why="";
    if(r.bal!=null&&prev!=null){ const diff=r2(r.bal-prev); if(Math.abs(Math.abs(diff)-r.amt)<0.011) dir=diff>0?"in":"out"; }
    if(!dir&&r.am[0].sign) dir=r.am[0].sign>0?"in":"out";
    const desc=cleanDesc(r.desc+" "+r.extra.join(" "));
    if(!dir){ dir=IN_WORDS.test(desc)&&!OUT_WORDS.test(desc)?"in":"out"; why="Check whether this was money in or out"; }
    if(bank==="uob") dir=dir==="in"?"out":"in"; // card statement: a charge raises what's owed
    if(r.bal!=null) prev=r.bal;
    r.dir=dir; r.why=why; r.desc=desc;
  }
  const out=R.map(r=>({d:r.d,amt:r2(r.amt),dir:r.dir,desc:r.desc||"Transaction",bal:r.bal,why:r.why,raw:r.desc}));
  const balances=[];
  const lastBal=close?close.v:(reverse?(R[0]||{}).bal:(R[R.length-1]||{}).bal);
  if(lastBal!=null&&out.length){ const date=(close&&close.date)||out.map(r=>r.d).sort().pop(); balances.push({date,amount:r2(lastBal)}); }
  return {rows:out,balances,notes:[],bank};
}

/* ---------- screenshots / pasted app lists ---------- */
function parseList(text,ctx,bank){
  const L=text.replace(/\r/g,"").split(/\n/).map(s=>s.replace(/[|·•]+/g," ").replace(/\s+/g," ").trim()).filter(Boolean);
  const rows=[]; let secDate=null; const used=new Set();
  const dateOf=i=>{ const s=L[i]; return relDate(s,ctx)||((findDate(s,ctx)||{}).d)||null; };
  for(let i=0;i<L.length;i++){
    const s=L[i];
    const am=amounts(s).filter(a=>a.rm||a.sign||/^[+\-−–]?\s?(RM|MYR)?\s?[\d,]+\.\d{2}\s*(CR|DR)?$/i.test(s));
    const onlyDate=!am.length&&(relDate(s,ctx)||(findDate(s,ctx)&&s.replace(/[\d\/\-.,:]|am|pm|\b[a-z]{3,9}\b/gi,"").trim().length<3&&!isTextLine(s.replace(new RegExp(MONRX,"ig"),""))));
    if(onlyDate){ secDate=dateOf(i); continue; }
    if(!am.length) continue;
    const a=am[am.length>1&&am[0].sign===0&&am[1].sign!==0?1:0];
    // description: text before the amount on the same line, else the nearest text line above (not used yet)
    let desc=cleanDesc(s.slice(0,a.i).replace(/\d{1,2}:\d{2}\s?(am|pm)?/ig,""));
    const dHere=findDate(desc,ctx); if(dHere) desc=cleanDesc(desc.slice(0,dHere.idx)+" "+desc.slice(dHere.idx+dHere.len));
    if(!desc||desc.length<2){ for(let k=i-1;k>=Math.max(0,i-3);k--){ if(used.has(k)) break; if(isTextLine(L[k])&&!findDate(L[k],ctx)){ desc=cleanDesc(L[k]); used.add(k); break; } } }
    let d=findDate(s,ctx); d=d&&d.d;
    // a date on the line(s) just above belongs to this item; one just below only if it also shows a time (otherwise it's the next section's header)
    if(!d) for(const k of [i-1,i-2,i+1]){ if(k<0||k>=L.length) continue; const x=L[k]; if(amounts(x).some(z=>z.rm||z.sign)) break; if(k>i&&!/\d{1,2}:\d{2}/.test(x)) continue; const v=(findDate(x,ctx)||{}).d; if(v&&!(k<i&&relDate(x,ctx))){ d=v; break; } }
    d=d||secDate||ctx.today;
    let dir=a.sign>0?"in":a.sign<0?"out":null, why="";
    if(!dir){ dir=IN_WORDS.test(desc)&&!OUT_WORDS.test(desc)?"in":"out"; why="Check whether this was money in or out"; }
    if(/\bbalance\b|\bbaki\b|available|total/i.test(desc)) continue;
    used.add(i); rows.push({d,amt:r2(a.v),dir,desc:desc||"Transaction",why,raw:desc});
  }
  return {rows,balances:[],notes:[],bank};
}

/* ---------- CSV ---------- */
function splitCSV(line,sep){ const out=[]; let cur="",q=false; for(let i=0;i<line.length;i++){ const c=line[i]; if(q){ if(c==='"'&&line[i+1]==='"'){cur+='"';i++;} else if(c==='"') q=false; else cur+=c; } else if(c==='"') q=true; else if(c===sep){ out.push(cur); cur=""; } else cur+=c; } out.push(cur); return out.map(s=>s.trim()); }
function parseCSV(text,ctx,bank){
  const lines=text.replace(/\r/g,"").split("\n").filter(l=>l.trim());
  const sep=[",",";","\t"].map(s=>[s,(lines[0]||"").split(s).length]).sort((a,b)=>b[1]-a[1])[0][0];
  let hi=lines.findIndex(l=>/date|tarikh/i.test(l)&&/(amount|debit|credit|withdraw|deposit|jumlah)/i.test(l));
  if(hi<0) return null;
  const H=splitCSV(lines[hi],sep).map(h=>h.toLowerCase());
  const col=rx=>H.findIndex(h=>rx.test(h));
  const cD=col(/date|tarikh/), cDesc=col(/desc|detail|particular|narrat|merchant|transaction|keterangan|remark/), cA=col(/^amount|amount \(|jumlah/), cDr=col(/debit|withdraw|money out|keluar/), cCr=col(/credit|deposit|money in|masuk/), cB=col(/balance|baki/);
  const rows=[];
  for(const l of lines.slice(hi+1)){
    const c=splitCSV(l,sep); const dt=findDate(c[cD]||"",ctx); if(!dt) continue;
    let v=0,dir=null;
    if(cDr>=0||cCr>=0){ const dr=money(c[cDr]||""), cr=money(c[cCr]||""); if(cr>0){v=cr;dir="in";} else if(dr>0){v=dr;dir="out";} }
    if(!dir&&cA>=0){ const a=amounts(c[cA]||"")[0]||{v:money(c[cA]||""),sign:/^\s*-/.test(c[cA]||"")?-1:0}; v=a.v; dir=a.sign>0?"in":a.sign<0?"out":(/cr/i.test(c[cA]||"")?"in":"out"); }
    if(!(v>0)) continue;
    const desc=cleanDesc(cDesc>=0?c[cDesc]:c.filter((_,i)=>i!==cD&&i!==cA&&i!==cDr&&i!==cCr&&i!==cB).join(" "));
    rows.push({d:dt.d,amt:r2(v),dir,desc:desc||"Transaction",bal:cB>=0?money(c[cB]):null,raw:desc});
  }
  const balances=[]; const lb=rows.filter(r=>r.bal!=null&&!isNaN(r.bal)); if(lb.length){ const last=lb.slice().sort((a,b)=>a.d.localeCompare(b.d)).pop(); balances.push({date:last.d,amount:last.bal}); }
  return {rows,balances,notes:[],bank};
}

/* ---------- entry ---------- */
function parse(text,opts){
  opts=opts||{}; const today=opts.today||new Date().toISOString().slice(0,10);
  text=String(text||"").replace(/ /g," ").replace(/[−–]/g,"-");
  const bank=opts.bank||detect(text);
  if(bank==="tng") { const r=parseTng(text); if(r.rows.length) return r; }
  const kind=opts.kind||"";
  if(kind==="csv"||/\.(csv|tsv)$/i.test(opts.name||"")){ const r=parseCSV(text,{today},bank); if(r&&r.rows.length) return r; }
  const year=kind==="pdf"?guessYear(text):null;
  const ctx={today,year,endMonth:null};
  if(year){ const sd=text.match(/(?:statement date|tarikh penyata)[^\n]{0,30}?(\d{1,2})[\/\-. ](\d{1,2}|[a-z]{3,9})[\/\-. ](\d{2,4})/i); if(sd){ ctx.endMonth=/\d/.test(sd[2])?+sd[2]:monNum(sd[2]); ctx.year=yearFix(sd[3]); } }
  // statement-style if many lines start with a date and carry an amount
  const lines=text.split("\n"); let dated=0;
  for(const l of lines){ const d=findDate(l,ctx,{atStart:true}); if(d&&amounts(l).length) dated++; }
  if(dated>=3||(kind==="pdf"&&dated>=1)){ const r=parseBank(text,ctx,bank); if(r.rows.length) return r; }
  return parseList(text,ctx,bank);
}

const api={parse,detect,amounts,findDate,cleanDesc,parseTng,parseBank,parseList,parseCSV};
if(typeof module!=="undefined"&&module.exports) module.exports=api; else root.RTParse=api;
})(typeof self!=="undefined"?self:this);
