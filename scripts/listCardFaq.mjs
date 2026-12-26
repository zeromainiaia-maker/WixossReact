// 集めた公式FAQ（scratchpad-faq/faq.jsonl＝scripts/fetchCardFaq.mjs）を、同文をまとめて並べる（FAQ 照合＝docs/PLAN.md §5.8）。
//   node scripts/listCardFaq.mjs [カード番号の頭…] [--from N --count M]   まとめた一覧（頭を省くと全部）
//   node scripts/listCardFaq.mjs --card <番号>                             その1枚の Q&A を全部
// カード名《…》・数字だけが違う Q&A は1件にまとめ、最初の1枚の文で出す（＋N＝ほかに N 枚）。
import fs from 'fs';
const a = process.argv.slice(2);
const opt = k => { const i = a.indexOf(k); return i < 0 ? undefined : a.splice(i, 2)[1]; };
const from = Number(opt('--from') ?? 0), count = Number(opt('--count') ?? 1e9), card = opt('--card');
const unseen = a.includes('--unseen'); if (unseen) a.splice(a.indexOf('--unseen'), 1);
const brief = a.includes('--brief'); if (brief) a.splice(a.indexOf('--brief'), 1);
const rows = fs.readFileSync('scratchpad-faq/faq.jsonl', 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const sq = s => s.replace(/\s+/g, '');
if (card) { for (const r of rows.filter(r => r.num === card)) { console.log(r.skill.join('\n')); for (const f of r.faq) console.log(`Q ${sq(f.q)}\nA ${sq(f.a)}`); } process.exit(0); }
const key = s => sq(s).normalize('NFKC').replace(/《[^》]{3,}》/g, '《》').replace(/[0-9]+/g, '#').replace(/[、。,.!?]/g, '');
const groups = new Map();
for (const r of rows) for (const f of r.faq) {
  const k = key(f.q + '|' + f.a);
  if (!groups.has(k)) groups.set(k, { ...f, nums: new Set() });
  groups.get(k).nums.add(r.num);
}
const hit = [...groups.values()].map(g => ({ ...g, nums: [...g.nums] })).filter(g => !a.length || a.some(p => g.nums[0].startsWith(p)));
// 「公式FAQ」と同じ行にカード番号が書いてあれば、その番号は FAQ を見た記録あり（題に ✓ を付ける・--unseen で省く）。
const seen = new Set();
for (const p of ['scripts/goldenTest.ts', 'docs/BUGFIXES.md', 'docs/RULES.md', 'docs/CARD_REVIEW.md', 'docs/PLAN_DETAIL.md', ...['src/engine', 'src/data', 'src/screens/battle', 'src/screens/battle/controller'].flatMap(d => fs.readdirSync(d).filter(f => /\.tsx?$/.test(f)).map(f => `${d}/${f}`))])
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) if (/FAQ|Q&A/.test(l)) for (const m of l.matchAll(/\b(?:WX|WD|PR|SP)[A-Za-z0-9]*(?:-[A-Za-z0-9]+)+/g)) seen.add(m[0].replace(/-E\d+\w*$/, ''));
if (unseen) for (let i = hit.length - 1; i >= 0; i--) if (seen.has(hit[i].nums[0])) hit.splice(i, 1);
// --brief＝用語の説明・共通ルールの繰り返し（どのカードでも同じ答えになる問い）を省く。
const GENERIC = [/^(「|『|【|\[|《ターン)[^」』】\]]{1,14}(」|』|】|\]|回》アイコン)(とは|は)(何|どう)/, /とはどういう(意味|こと|カード|能力)ですか/, /デッキが(残り)?[0-9０-９一二三四]+枚(以下|しか|の)/, /メインデッキの枚数が/,
  /(出現時能力|自動能力|発動)[^。]{0,12}(強制|必ず発動)/, /探した結果、目的の/, /どちらが先に解決/, /(いつ|どのタイミング)で?対象と/, /対象とするのはどのタイミング/, /凍結状態となったシグニは/, /アクセ】にするとは/, /順番を対戦相手に伝える/, /感染状態ではなくなった/, /ガードアイコン》?(とは|を持つ)/, /打ち消されたスペルは/];
if (brief) for (let i = hit.length - 1; i >= 0; i--) if (GENERIC.some(r => r.test(sq(hit[i].q)))) hit.splice(i, 1);
let last = '';
for (const g of hit.slice(from, from + count)) {
  const h = g.nums[0] + (g.nums.length > 1 ? ` ＋${g.nums.length - 1}` : '');
  console.log(`${h === last ? '' : `## ${seen.has(g.nums[0]) ? '✓' : ''}${h}\n`}Q ${sq(g.q)}\nA ${sq(g.a)}`);
  last = h;
}
console.log(`計 ${hit.length}件（表示 ${from}〜${Math.min(hit.length, from + count)}）`);
