/* Retirement: data store. Same shape as the old claude.ai db (doc/collection, get/set/delete/onSnapshot),
   kept on this device in localStorage and synced to a private GitHub repo with a fine-grained token.
   Files in the data repo: config/main.json, months/YYYY-MM.json, meta/imports.json */
(function(root){
"use strict";
const LS="rt-store-v1", GH="rt-github-v1";
const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const isObj=o=>o&&typeof o==="object"&&!Array.isArray(o);
let S={docs:{},base:{},sha:{},dirty:{},ver:{},synced:null,etag:null};
try{ const x=JSON.parse(localStorage.getItem(LS)||"null"); if(x&&x.docs) S=Object.assign(S,x); }catch(e){}
let G=null; try{ G=JSON.parse(localStorage.getItem(GH)||"null"); }catch(e){}
let persistT=null;
function persist(now){ clearTimeout(persistT); const w=()=>{ try{ localStorage.setItem(LS,JSON.stringify(S)); }catch(e){ status("error","This device's storage is full."); } }; if(now) w(); else persistT=setTimeout(w,150); }
addEventListener("pagehide",()=>persist(true));

/* three-way merge: keep what this device changed since the last sync, take everything else from GitHub */
function merge3(base,local,remote){
  if(eq(local,base)) return clone(remote);
  if(eq(remote,base)||eq(remote,local)) return clone(local);
  if(isObj(local)&&isObj(remote)){ const b=isObj(base)?base:{}, out={};
    for(const k of new Set([...Object.keys(b),...Object.keys(local),...Object.keys(remote)])){ const v=merge3(b[k],local[k],remote[k]); if(v!==undefined) out[k]=v; }
    return out; }
  return clone(local);
}

/* ---------- listeners ---------- */
const docL={}, colL={};
function colOf(p){ const i=p.indexOf("/"); return i>0?p.slice(0,i):""; }
function snapDoc(p){ const d=S.docs[p]; return {id:p.slice(p.lastIndexOf("/")+1),exists:d!=null,data:()=>clone(d)}; }
function snapCol(c){ return {docs:Object.keys(S.docs).filter(p=>colOf(p)===c&&S.docs[p]!=null).sort().map(p=>snapDoc(p))}; }
function emit(paths){
  const cols=new Set();
  for(const p of paths){ (docL[p]||[]).forEach(f=>{ try{ f(snapDoc(p)); }catch(e){ console.error(e); } }); cols.add(colOf(p)); }
  for(const c of cols) (colL[c]||[]).forEach(f=>{ try{ f(snapCol(c)); }catch(e){ console.error(e); } });
}
function write(p,body){
  S.docs[p]=body==null?null:clone(body); S.dirty[p]=1; S.ver[p]=(S.ver[p]||0)+1; persist();
  setTimeout(()=>emit([p]),0); schedulePush(); return Promise.resolve();
}
const db={
  doc(p){ return {
    get:async()=>snapDoc(p),
    set:async b=>write(p,b),
    delete:async()=>write(p,null),
    onSnapshot(cb){ (docL[p]=docL[p]||[]).push(cb); setTimeout(()=>cb(snapDoc(p)),0); return ()=>{ docL[p]=docL[p].filter(f=>f!==cb); }; }
  }; },
  collection(c){ return { onSnapshot(cb){ (colL[c]=colL[c]||[]).push(cb); setTimeout(()=>cb(snapCol(c)),0); return ()=>{ colL[c]=colL[c].filter(f=>f!==cb); }; } }; }
};

/* ---------- status ---------- */
let ST={state:G?"idle":"off",msg:""}; const stL=[];
function status(state,msg){ ST={state,msg:msg||""}; stL.forEach(f=>{ try{ f(ST); }catch(e){} }); }

/* ---------- GitHub ---------- */
const API="https://api.github.com";
const b64e=s=>btoa(unescape(encodeURIComponent(s)));
const b64d=s=>decodeURIComponent(escape(atob(String(s).replace(/\s/g,""))));
async function gh(path,opt={}){
  const h={"Accept":"application/vnd.github+json","Authorization":"Bearer "+G.token,"X-GitHub-Api-Version":"2022-11-28"};
  if(opt.body) h["Content-Type"]="application/json";
  Object.assign(h,opt.headers||{});
  const r=await fetch(API+path,{method:opt.method||"GET",headers:h,body:opt.body?JSON.stringify(opt.body):undefined,cache:"no-store"});
  return r;
}
function ghErr(r,j){ const e=new Error((j&&j.message)||("GitHub error "+r.status)); e.status=r.status; return e; }
const repoPath=()=>`/repos/${G.repo}`;
const fileOf=p=>p+".json", pathOf=f=>f.replace(/\.json$/,"");
let busy=null, again=false;
async function pull(){
  let r=await gh(`${repoPath()}/git/trees/${encodeURIComponent(G.branch||"main")}?recursive=1`,{headers:S.etag?{"If-None-Match":S.etag}:{}});
  if(r.status===304) return [];
  if(r.status===409||r.status===404){ // empty repo or branch not made yet
    const rr=await gh(repoPath()); if(!rr.ok) throw ghErr(rr,await rr.json().catch(()=>null)); return []; }
  const j=await r.json().catch(()=>null); if(!r.ok) throw ghErr(r,j);
  S.etag=r.headers.get("ETag")||null;
  const remote={}; for(const it of j.tree||[]) if(it.type==="blob"&&/^(config|months|meta)\/[^/]+\.json$/.test(it.path)) remote[pathOf(it.path)]=it.sha;
  const changed=[];
  for(const p in remote){ if(remote[p]===S.sha[p]) continue;
    const br=await gh(`${repoPath()}/git/blobs/${remote[p]}`); const bj=await br.json().catch(()=>null); if(!br.ok) throw ghErr(br,bj);
    let body; try{ body=JSON.parse(b64d(bj.content)); }catch(e){ continue; }
    if(S.dirty[p]&&S.base[p]===undefined&&colOf(p)!=="months"){ S.docs[p]=body; delete S.dirty[p]; } // a new device's starter settings never overwrite the real ones
    else if(S.dirty[p]){ const m=merge3(S.base[p],S.docs[p],body); S.docs[p]=m; }
    else S.docs[p]=body;
    S.base[p]=body; S.sha[p]=remote[p]; changed.push(p);
  }
  for(const p of Object.keys(S.sha)) if(!(p in remote)&&S.sha[p]){ delete S.sha[p]; S.base[p]=null; if(!S.dirty[p]){ S.docs[p]=null; changed.push(p); } }
  persist(); if(changed.length) emit(changed); return changed;
}
async function pushOne(p){
  const ver=S.ver[p], body=S.docs[p], sha=S.sha[p];
  let r;
  if(body==null){
    if(!sha){ if(S.ver[p]===ver) delete S.dirty[p]; return; }
    r=await gh(`${repoPath()}/contents/${fileOf(p)}`,{method:"DELETE",body:{message:"Delete "+p,sha,branch:G.branch||"main"}});
  } else {
    r=await gh(`${repoPath()}/contents/${fileOf(p)}`,{method:"PUT",body:{message:"Update "+p+" from "+(G.device||"app"),content:b64e(JSON.stringify(body,null,1)),sha:sha||undefined,branch:G.branch||"main"}});
  }
  const j=await r.json().catch(()=>null);
  if(r.status===409||r.status===422||(r.status===404&&body==null)){ const e=ghErr(r,j); e.conflict=true; throw e; }
  if(!r.ok) throw ghErr(r,j);
  if(body==null){ delete S.sha[p]; S.base[p]=null; } else { S.sha[p]=j.content.sha; S.base[p]=clone(body); }
  S.etag=null; if(S.ver[p]===ver) delete S.dirty[p]; persist();
}
async function syncNow(){
  if(!G) { status("off"); return; }
  if(busy){ again=true; return busy; }
  if(!navigator.onLine){ status("offline","Offline. Changes are saved on this device and will sync later."); return; }
  status("syncing");
  busy=(async()=>{
    try{
      await pull();
      for(let tries=0;tries<3&&Object.keys(S.dirty).length;tries++){
        let conflict=false;
        for(const p of Object.keys(S.dirty)){ try{ await pushOne(p); }catch(e){ if(e.conflict){ conflict=true; break; } throw e; } }
        if(conflict){ S.etag=null; await pull(); } else break;
      }
      S.synced=new Date().toISOString(); persist(true);
      status(Object.keys(S.dirty).length?"error":"synced",Object.keys(S.dirty).length?"Some changes couldn't be synced yet.":"");
    }catch(e){
      status("error",e.status===401?"The GitHub token isn't valid any more. Paste a new one in Settings → Sync.":e.status===403?"The token can't write to the data repo. Give it Contents: Read and write.":e.status===404?"Couldn't find the data repo. Check its name and the token's repository access.":/fetch|network/i.test(e.message)?"Couldn't reach GitHub. Changes are saved on this device.":e.message);
    }finally{ busy=null; if(again){ again=false; setTimeout(syncNow,300); } }
  })();
  return busy;
}
let pushT=null;
function schedulePush(){ if(!G) return; clearTimeout(pushT); pushT=setTimeout(syncNow,1500); }
addEventListener("online",()=>syncNow());
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") syncNow(); else if(Object.keys(S.dirty).length) syncNow(); });
setInterval(()=>{ if(document.visibilityState==="visible") syncNow(); },60000);

async function connect(repo,token,device){
  repo=String(repo||"").trim().replace(/^https?:\/\/github\.com\//,"").replace(/\.git$/,"").replace(/\/+$/,"");
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Enter the repo as owner/name.");
  const prev=G; G={repo,token:String(token||"").trim(),branch:"main",device:device||""};
  const r=await gh(repoPath()); const j=await r.json().catch(()=>null);
  if(!r.ok){ G=prev; throw new Error(r.status===401?"GitHub didn't accept that token.":r.status===404?"Couldn't find that repo with this token. Check the name and that the token can access it.":((j&&j.message)||"GitHub error")); }
  if(j.permissions&&!j.permissions.push){ G=prev; throw new Error("This token can read the repo but not write to it. Give it Contents: Read and write."); }
  if(!j.private){ G=prev; throw new Error("That repo is public. Keep your data in a private repo."); }
  G.branch=j.default_branch||"main";
  // first connection: keep both what's on GitHub and what's on this device
  for(const p in S.docs) if(S.docs[p]!=null&&!S.sha[p]) S.dirty[p]=1;
  S.etag=null; S.sha={}; S.base={};
  try{ localStorage.setItem(GH,JSON.stringify(G)); }catch(e){}
  await syncNow(); return ST;
}
function disconnect(){ G=null; try{ localStorage.removeItem(GH); }catch(e){} status("off"); }
function exportAll(){ const out={}; for(const p in S.docs) if(S.docs[p]!=null) out[p]=clone(S.docs[p]); return {app:"retirement",at:new Date().toISOString(),docs:out}; }
function importAll(data){ if(!data||!data.docs) throw new Error("That isn't a Retirement backup file."); const ps=[]; for(const p in data.docs) if(/^(config|months|meta)\/[^/]+$/.test(p)){ S.docs[p]=clone(data.docs[p]); S.dirty[p]=1; S.ver[p]=(S.ver[p]||0)+1; ps.push(p); } persist(true); emit(ps); schedulePush(); return ps.length; }

root.RTStore={db,syncNow,connect,disconnect,exportAll,importAll,merge3,
  info:()=>({connected:!!G,repo:G&&G.repo,synced:S.synced,pending:Object.keys(S.dirty).length,status:ST,hasData:Object.values(S.docs).some(d=>d!=null)}),
  onStatus(f){ stL.push(f); f(ST); }};
if(G) setTimeout(syncNow,50);
})(self);
