import fs from 'fs';
const D='scratchpad-cpudecks-vs/';
const rd=f=>JSON.parse(fs.readFileSync(D+f,'utf-8'));
const L=rd('decks_all.json').map(r=>[r,'legacy']);
const K=['key','keylegacy'].flatMap(f=>rd(`t_${f}/decks_all.json`).filter(r=>r.name!=='テスト用タマ').map(r=>[r,f]));
const used=new Set(), out=[], by={};
for(const [r,f] of [...L,...K]){let n=r.name; if(used.has(n)) n+=`［${f}］`; if(used.has(n)) throw n; used.add(n); out.push({...r,name:n}); (by[f]??=[]).push(n);}
fs.mkdirSync(D+'d',{recursive:true}); fs.writeFileSync(D+'d/decks_all.json',JSON.stringify(out));
let t=20261225; const rnd=()=>{t=(t+0x6D2B79F5)|0;let x=Math.imul(t^(t>>>15),1|t);x=(x+Math.imul(x^(x>>>7),61|x))^x;return((x^(x>>>14))>>>0)/4294967296};
const sh=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const rounds=[[],[],[]];
for(const f in by){const a=sh(by[f].filter(n=>n!=='テスト用タマ'));for(let q=0;q<3;q++)a.forEach((x,i)=>rounds[q].push([x,a[(i+q+1)%a.length]]));}
rounds.forEach((p,i)=>fs.writeFileSync(D+`pairs${i+1}.json`,JSON.stringify(sh(p))));
console.log(Object.entries(by).map(([k,v])=>k+v.length),rounds.map(r=>r.length));
