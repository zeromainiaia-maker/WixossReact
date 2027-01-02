// 集めた公式FAQ（scratch/faq/faq.jsonl＝scripts/cards/fetchCardFaq.mjs）を、同文をまとめて並べる（FAQ 照合＝docs/PLAN.md §5.8）。
//   node scripts/cards/listCardFaq.mjs [カード番号の頭…] [--from N --count M]   まとめた一覧（頭を省くと全部）
//     --unseen＝読んだ記録（docs/cards/_faq_read.txt・1問ごと）のある問いを省く ／ --mark＝表示した問いを読んだと記録
//   node scripts/cards/listCardFaq.mjs --card <番号>                             その1枚の Q&A を全部
// 文が同じ Q&A だけを1件にまとめる（＋N＝ほかに N 枚）。
//   🔴2026-12-30 まで＝カード名・数字だけ違う問いもまとめて最初の1枚しか出さず（183問が隠れた）、用語の説明に見える808問を省く --brief があった。
//     どちらも「読んでいない問いが既読になる」ので廃止した＝一覧から問いを省く・まとめる機能を足さない。
import crypto from 'crypto';
import fs from 'fs';
const a = process.argv.slice(2);
const opt = k => { const i = a.indexOf(k); return i < 0 ? undefined : a.splice(i, 2)[1]; };
const from = Number(opt('--from') ?? 0), count = Number(opt('--count') ?? 1e9), card = opt('--card');
const unseen = a.includes('--unseen'); if (unseen) a.splice(a.indexOf('--unseen'), 1);
const mark = a.includes('--mark'); if (mark) a.splice(a.indexOf('--mark'), 1);
const rows = fs.readFileSync('scratch/faq/faq.jsonl', 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const sq = s => s.replace(/\s+/g, '');
if (card) { for (const r of rows.filter(r => r.num === card)) { console.log(r.skill.join('\n')); for (const f of r.faq) console.log(`Q ${sq(f.q)}\nA ${sq(f.a)}`); } process.exit(0); }
const key = s => sq(s).normalize('NFKC').replace(/[、。,.!?]/g, '');
const groups = new Map();
for (const r of rows) for (const f of r.faq) {
  const k = key(f.q + '|' + f.a);
  if (!groups.has(k)) groups.set(k, { ...f, nums: new Set() });
  groups.get(k).nums.add(r.num);
}
const hit = [...groups.values()].map(g => ({ ...g, nums: [...g.nums] })).filter(g => !a.length || a.some(p => g.nums[0].startsWith(p)));
// 🆕2026-12-30＝「読んだ」は**1問ごと**に `docs/cards/_faq_read.txt`（問いと答えの短い指紋）で数える。--unseen は記録のある問いだけを省く。
//   🔴旧＝カード番号が golden・BUGFIXES・CARD_REVIEW などの「FAQ」と同じ行にあれば、そのカードの**全部の Q&A** を読んだ扱いにしていた
//     ＝《クマムス》（WX10-024）の「既に【チャーム】がついているシグニを選べますか」を読み飛ばした。
//   --mark ＝いま表示した問いを読んだと記録する（原文・コードと突き合わせてから付ける）。
const READ = 'docs/cards/_faq_read.txt';
const idOf = g => crypto.createHash('sha1').update(key(g.q + '|' + g.a)).digest('hex').slice(0, 10);
const seen = new Set(fs.existsSync(READ) ? fs.readFileSync(READ, 'utf8').split(/\r?\n/).filter(Boolean) : []);
if (unseen) for (let i = hit.length - 1; i >= 0; i--) if (seen.has(idOf(hit[i]))) hit.splice(i, 1);
let last = '';
for (const g of hit.slice(from, from + count)) {
  const h = g.nums[0] + (g.nums.length > 1 ? ` ＋${g.nums.length - 1}` : '');
  console.log(`${h === last ? '' : `## ${h}\n`}${seen.has(idOf(g)) ? '✓' : ''}Q ${sq(g.q)}\nA ${sq(g.a)}`);
  last = h;
}
console.log(`計 ${hit.length}件（表示 ${from}〜${Math.min(hit.length, from + count)}）`);
if (mark) { for (const g of hit.slice(from, from + count)) seen.add(idOf(g)); fs.writeFileSync(READ, [...seen].sort().join('\n') + '\n'); console.log(`読んだ記録 ${seen.size}件`); }
