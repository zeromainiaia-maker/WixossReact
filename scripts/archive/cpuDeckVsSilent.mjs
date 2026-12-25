import fs from 'fs';const m=new Map();
for(const d of process.argv.slice(2))for(const f of fs.readdirSync(d)){const L=fs.readFileSync(d+'/'+f,'utf8').split(/\r?\n/);
 for(let i=0;i<L.length;i++){const h=/^\[(自分|相手)\] (.+?)(を使用$| ?の?(任意)?【.*効果.*$|【.*$)/.exec(L[i]);if(!h)continue;
  const n=L[i+1]??'';const k=h[2]+h[3];const s=m.get(k)??m.set(k,{t:0,s:0,ex:''}).get(k);s.t++;
  if(n===''||/^\[(自分|相手)\]|^\[CPU\] (?!選択|対象)|^━━|がアタック$/.test(n)){s.s++;if(!s.ex)s.ex=`${f}:${i+1} → ${n}`}}}
const r=[...m].filter(([,v])=>v.s).sort((a,b)=>b[1].s/b[1].t-a[1].s/a[1].t||b[1].s-a[1].s);
console.log('発動の種類',m.size,'無言あり',r.length);for(const[k,v]of r)console.log(`${v.s}/${v.t} ${k} | ${v.ex}`.slice(0,230));
