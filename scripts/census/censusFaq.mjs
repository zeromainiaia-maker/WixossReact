// 公式FAQ の場面（「デッキが2枚以下のとき」「相手の場にシグニがいないとき」…）を盤面にして、その札の効果を engine で動かす。
//   結果は `scratch/faq/census_faq.txt`＝1問ごとに「盤面｜質問｜答え」と、動かしたログ。**答えとログを目で見比べる**（判定はしない）。
//
//   使い方: node scripts/census/censusFaq.mjs [--card <番号の頭>] [--full]
//     --card … 番号の頭が一致するカードだけ ／ --full … 似た質問をまとめない（既定は言い回しが同じ質問を1問に）
//   入力: `scratch/faq/all.txt`（`node scripts/cards/fetchCardFaq.mjs` が作る・git 管理外）
//   ⚠質問文から枚数を読むだけ＝「○○を使ったあとに」のような手順のある場面は作れない。条件が違うせいで何も起きないだけの行もある。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const cardHead = args.includes('--card') ? args[args.indexOf('--card') + 1] : '';
const full = args.includes('--full');
const SRC = 'scratch/faq/all.txt';
if (!existsSync(SRC)) { console.error(`${SRC} が無い＝先に node scripts/cards/fetchCardFaq.mjs を実行してください`); process.exit(1); }

const qs = [];
let card = '', q = '';
for (const line of readFileSync(SRC, 'utf8').split(/\r?\n/)) {
  if (line.startsWith('## ')) card = line.slice(3).trim();
  else if (line.startsWith('Q ')) q = line.slice(2);
  else if (line.startsWith('A ') && q) { qs.push({ card, q, a: line.slice(2) }); q = ''; }
}

const half = s => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const ZONE = { デッキ: 'deck', 手札: 'hand', ライフクロス: 'life', エナゾーン: 'ena', エナ: 'ena', トラッシュ: 'trash', 場: 'signi' };
const NONE = '(?:が|も|は)?(?:1(?:枚|体|つ)も)?(?:いない|ない|存在しない|いなかった|なかった|なくなった|0枚|0体|が?空)';
const sideOf = s => (/相手/.test(s) ? 'opp' : 'my');
/** 質問文の「〈どこ〉が N 枚以下」「〈どこ〉に〜がない」を盤面の枚数にする。 */
function boardOf(text) {
  const b = {};
  const t = half(text);
  const counted = /([^。、]{0,14}?)(デッキ|手札|ライフクロス|エナゾーン|エナ|トラッシュ|場)(?:の(?:カード|シグニ|枚数)|に(?:ある)?(?:カード|シグニ|(?:他の)?＜[^＞]*＞のシグニ|対象[^。、]{0,12})?)?(?:の合計)?(?:の残り)?(?:の?残り枚数|の?枚数)?(?:が|も|は|に|の)?(?:残り)?(?:ちょうど)?(\d+)(?:枚|体)(以下|しか|のみ|だけ|未満|で|の|に|だ)?/g;
  for (const m of t.matchAll(counted)) {
    const n = Number(m[3]), k = ZONE[m[2]];
    if ((!m[4] || m[4] === 'の' || m[4] === 'に') && k !== 'deck' && n > 0) continue;
    b[`${sideOf(m[1])}.${k}`] = n - (m[4] === '未満' ? 1 : 0);
  }
  for (const m of t.matchAll(new RegExp(`([^。、]{0,16}?)(デッキ|手札|ライフクロス|エナゾーン|トラッシュ|場)(?:の|に|が|も|は)?([^。、]{0,26}?)${NONE}`, 'g'))) {
    if (m[3].includes('しか')) continue;
    b[`${sideOf(m[1])}.${ZONE[m[2]]}`] ??= 0;
  }
  if (!Object.keys(b).length && new RegExp(`対象(?:に(?:でき|と)る|となる|にとれる)?[^。、]{0,10}(?:シグニ)?${NONE}`).test(t)) b['opp.signi'] = 0;
  return b;
}

const norm = s => s.replace(/《[^》]*》|＜[^＞]*＞|[0-9０-９一二三四五]+/g, 'N');
const picked = new Map();
for (const x of qs) {
  if (cardHead && !x.card.startsWith(cardHead)) continue;
  if (/とは(何|なん|どう)|デッキに(入れ|何枚)/.test(x.q)) continue;
  const board = boardOf(x.q);
  if (!Object.keys(board).length) continue;
  const key = full ? `${x.card}|${x.q}` : `${norm(x.q)}|${norm(x.a).slice(0, 50)}`;
  if (!picked.has(key)) picked.set(key, { ...x, board });
}
if (!picked.size) { console.log('盤面にできる質問が無い'); process.exit(0); }

mkdirSync('node_modules/.tmp', { recursive: true });
const IN = 'node_modules/.tmp/census_faq.json';
writeFileSync(IN, JSON.stringify([...picked.values()]));
console.log(`公式FAQ ${qs.length}問のうち ${picked.size}問を盤面にして動かす…`);
const r = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--faq', IN],
  { encoding: 'utf8', maxBuffer: 1 << 29 });
if (r.status !== 0) { console.error(r.stderr?.slice(-2000)); process.exit(1); }

const out = [];
for (const block of r.stdout.trim().split(/\n?■ /).filter(b => b.includes('\nQ '))) {
  const [head, qLine, aLine, ...rest] = block.split('\n');
  if (rest.join('').includes('（該当する能力なし）')) continue;
  out.push(`■ ${head}`, qLine, aLine, ...rest.filter(l => /^\s+[使断]＝/.test(l) || /^ {2}\S/.test(l)), '');
}
writeFileSync('scratch/faq/census_faq.txt', out.join('\n'));
console.log(`scratch/faq/census_faq.txt に ${out.filter(l => l.startsWith('■ ')).length}問を書いた（答えとログを見比べる＝判定はしない）`);
