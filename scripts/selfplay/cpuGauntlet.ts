/**
 * **基準デッキとの総当たり**（2026-12-24・`docs/cpu/CPU_PLAN.md`）＝ユーザーが作った CPU デッキを、効果の少ない基準デッキ
 * （レガシー＝「テスト用タマ」）と1つずつ戦わせ、勝率の低い順に並べる。
 * 🔑**狙い**＝基準より強く組んだデッキが負け越すなら、カードの処理にバグがあるか CPU の打ち方が弱い、と見て原因を調べる入口にする。
 *
 * 使い方：
 *   ① `node scripts/decks/listDecks.mjs --cpu --export scratch/cpudecks-tama/src`（デッキの書き出し）
 *   ② `npx tsx scripts/selfplay/cpuGauntlet.ts --prepare [--base テスト用タマ] [--format legacy] [--only 名前,名前]` → `decks_all.json`・`pairs.json`
 *   ③ `npm run selfplay:inv -- --deck-dir scratch/cpudecks-tama --pairs-file scratch/cpudecks-tama/pairs.json --seeds 1,2 --jobs 12
 *       --games-out …/games.txt --out …/findings.jsonl --weak-out …/weak.jsonl --logs-out …/logs`
 *      （1デッキ4戦＝席2通り × シード2つ。シードの奇偶で先攻が替わるので、席と先攻の4通りが1回ずつ）
 *   ④ `npx tsx scripts/selfplay/cpuGauntlet.ts --score [--games f1,f2] [--max 0.5]`
 *   ⑤ `npx tsx scripts/selfplay/cpuGauntlet.ts --why [--games f1,f2] [--logs dir1,dir2] [--only 名前,名前] [--max 0.25] [--out x.md]`
 *      ＝**負けた試合だけ**のログから、敗因になったカードをデッキごとに出す（ユーザー要望 2026-12-25）。
 *   ⑥ `npx tsx scripts/selfplay/cpuGauntlet.ts --unused [--logs dir1,dir2] [--use f1,f2]`
 *      ＝**一度も使われなかったスペル・アーツ**（ログにある対戦のデッキだけ）。③に `--use-out …/use.jsonl` を付けて回し `--use use.jsonl` を渡すと、
 *        使わなかった理由（条件／エナ／候補外／解けない／得なし／得あり／脅威なし）と一番高かった得の点数も並べる。
 *
 * ⚠同名のデッキは「名前（ルリグ名）」に付け替える（対戦の道具は名前でデッキを引くため）。
 * ⚠1デッキ4戦の勝率は粗い＝調べる順番を決めるためだけに使い、強さの結論にはしない。
 */
import fs from 'fs';
import { join } from 'path';
import Papa from 'papaparse';
import type { CardData } from '../../src/types';
import { effectiveDeckFormat } from '../../src/utils/deckFormat';
import { buildVariantNumIndex } from '../../src/utils/cardSearch';
import { cardCsvRelPaths, variantsCsvPath } from '../cards/cardDataFiles.mjs';

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const DIR = arg('--dir', 'scratch/cpudecks-tama');
const BASE = arg('--base', 'テスト用タマ');
const FORMAT = arg('--format', 'legacy');
const CPU_ID = '00000000-0000-0000-0000-000000000001';

interface Row { name: string; deck_format?: string | null; main_deck?: string[]; lrig_deck?: string[]; center_lrig?: string | null; [k: string]: unknown }

const readCsv = (f: string): CardData[] =>
  Papa.parse<Record<string, string>>(fs.readFileSync(f, 'utf-8').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true })
    .data.filter(r => r.CardNum?.trim()) as unknown as CardData[];

if (argv.includes('--prepare')) {
  const cardMap = new Map(cardCsvRelPaths().flatMap(f => readCsv(join('public/data', f))).map(c => [c.CardNum, c]));
  const variantIndex = buildVariantNumIndex(readCsv(variantsCsvPath()));
  const src = join(DIR, 'src');
  const all = fs.readdirSync(src).filter(f => /^decks_.*\.json$/.test(f)).flatMap(f => JSON.parse(fs.readFileSync(join(src, f), 'utf-8')) as Row[]);
  const fmtOf = (r: Row) => effectiveDeckFormat({ format: (r.deck_format ?? undefined) as never, mainDeck: r.main_deck ?? [], lrigDeck: r.lrig_deck ?? [] }, cardMap, variantIndex);
  const tally = new Map<string, number>();
  for (const r of all) tally.set(fmtOf(r), (tally.get(fmtOf(r)) ?? 0) + 1);
  console.log('フォーマットの内訳', JSON.stringify(Object.fromEntries(tally)));
  for (const r of all.filter(r => fmtOf(r) === 'allstar')) console.log(`  ⚠推定できない（オールスター扱い＝対象外）: ${r.name}`);
  let rows = all.filter(r => fmtOf(r) === FORMAT || r.name === BASE);
  const lrigName = (r: Row) => (cardMap.get(r.center_lrig ?? '')?.CardName ?? '?').replace(/[\s　]/g, '');
  const dup = new Set(rows.map(r => r.name).filter((n, i, a) => a.indexOf(n) !== i));
  rows = rows.map(r => dup.has(r.name) ? { ...r, name: `${r.name}（${lrigName(r)}）` } : r);
  const names = rows.map(r => r.name);
  const again = names.filter((n, i) => names.indexOf(n) !== i);
  if (again.length) { console.error('付け替えても同名が残る:', again.join('・')); process.exit(1); }
  if (!names.includes(BASE)) { console.error(`基準デッキ「${BASE}」が無い`); process.exit(1); }
  const only = arg('--only', '').split(',').filter(Boolean);
  const targets = names.filter(n => n !== BASE && (only.length === 0 || only.includes(n)));
  fs.writeFileSync(join(DIR, 'decks_all.json'), JSON.stringify(rows), 'utf-8');
  // 並列の各プロセスに長い試合が固まらないよう、席の入れ替えは離して並べる
  const pairs = [...targets.map(n => [n, BASE]), ...targets.map(n => [BASE, n])];
  fs.writeFileSync(join(DIR, 'pairs.json'), JSON.stringify(pairs), 'utf-8');
  console.log(`対象 ${targets.length}デッキ・${pairs.length}組 → ${join(DIR, 'pairs.json')}`);
}

if (argv.includes('--score')) {
  const max = Number(arg('--max', '1'));
  const st = new Map<string, { w: number; l: number; bad: number; turns: number[]; margin: number }>();
  for (const f of arg('--games', join(DIR, 'games.txt')).split(',')) {
    for (const line of fs.readFileSync(f, 'utf-8').split(/\r?\n/)) {
      const m = /^(.*) vs (.*) s\d+: (\w+).* turns=(\d+) life H(\d+)\/G(\d+) winner=(\S+)/.exec(line);
      if (!m) continue;
      const [, a, b, reason, turns, hl, gl, w] = m;
      const host = b === BASE;
      const name = host ? a : b;
      const s = st.get(name) ?? st.set(name, { w: 0, l: 0, bad: 0, turns: [], margin: 0 }).get(name)!;
      if (reason !== 'finished' || w === '-') { s.bad++; continue; }
      if ((w !== CPU_ID) === host) s.w++; else s.l++;
      s.turns.push(Number(turns));
      s.margin += (Number(hl) - Number(gl)) * (host ? 1 : -1);
    }
  }
  const rows = [...st].map(([name, s]) => ({ name, ...s, rate: s.w / Math.max(1, s.w + s.l) })).sort((x, y) => x.rate - y.rate || x.margin - y.margin);
  const W = rows.reduce((n, r) => n + r.w, 0), L = rows.reduce((n, r) => n + r.l, 0);
  console.log(`${rows.length}デッキ・${W}勝${L}敗（対「${BASE}」勝率 ${(100 * W / Math.max(1, W + L)).toFixed(1)}%）・決着しない ${rows.reduce((n, r) => n + r.bad, 0)}`);
  for (const r of rows.filter(r => r.rate <= max || r.bad)) {
    console.log(`  ${r.name}: ${r.w}勝${r.l}敗${r.bad ? `・決着しない${r.bad}` : ''}｜残ライフ差 平均${(r.margin / Math.max(1, r.w + r.l)).toFixed(1)}｜平均${(r.turns.reduce((a, b) => a + b, 0) / Math.max(1, r.turns.length)).toFixed(0)}ターン`);
  }
}

/**
 * 敗因になったカード（2026-12-25・ユーザー要望「デッキ自体が弱いと判断した場合は敗因となったカードも見えるように」）。
 * 負けた試合の `--logs-out` のログ（毎ターンの盤面の見出しつき）だけを数える。勝った試合は数えない。
 * ⚠数えているのは事実（手札に残った回数・倒された回数など）だけ。「CPU が使えていない」と「札が弱い」は区別できない＝ログで確かめる。
 */
if (argv.includes('--why')) {
  const cardMap = new Map(cardCsvRelPaths().flatMap(f => readCsv(join('public/data', f))).map(c => [c.CardNum, c]));
  const variants = new Map(readCsv(variantsCsvPath()).map(c => [c.CardNum, c]));
  const norm = (n: string) => n.replace(/[\s　]/g, '');
  const decks = new Map((JSON.parse(fs.readFileSync(join(DIR, 'decks_all.json'), 'utf-8')) as Row[]).map(d => [d.name, d]));
  const byName = new Map([...cardMap.values()].map(c => [norm(c.CardName), c]));
  const only = arg('--only', '').split(',').filter(Boolean);
  const max = Number(arg('--max', '0.25'));
  const dirs = arg('--logs', join(DIR, 'logs')).split(',');
  const top = (m: Map<string, number>, n: number, min = 1) => [...m].filter(e => e[1] >= min).sort((a, b) => b[1] - a[1]).slice(0, n);
  const add = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
  const tally = new Map<string, { w: number; lost: string[] }>();
  arg('--games', join(DIR, 'games.txt')).split(',').forEach((g, gi) => {
    for (const line of fs.readFileSync(g, 'utf-8').split(/\r?\n/)) {
      const m = /^(.*) vs (.*) s(\d+): finished .* winner=(\S+)/.exec(line);
      if (!m) continue;
      const host = m[2] === BASE, name = host ? m[1] : m[2];
      const t = tally.get(name) ?? tally.set(name, { w: 0, lost: [] }).get(name)!;
      if ((m[4] !== CPU_ID) === host) t.w++; else t.lost.push(join(dirs[gi] ?? dirs[0], `${m[1]}_vs_${m[2]}_s${m[3]}.txt`));
    }
  });
  const out: string[] = [];
  for (const [name, t] of [...tally].sort((a, b) => a[1].w - b[1].w)) {
    const games = t.w + t.lost.length;
    if (only.length ? !only.includes(name) : t.w / games > max) continue;
    const deck = decks.get(name)!;
    const cardsOf = (ids: string[] | undefined) => (ids ?? []).map(id => cardMap.get(id) ?? variants.get(id)).filter((c): c is CardData => !!c);
    const main = cardsOf(deck.main_deck), lrigs = cardsOf(deck.lrig_deck);
    const names = [...new Set(main.map(c => norm(c.CardName)))].sort((a, b) => b.length - a.length);
    /** 「甲×2・乙」＝札の名前に「・」が入るので、デッキの札の名前で前から切り取る。 */
    const parseHand = (raw: string) => {
      const r: [string, number][] = [];
      for (let rest = raw; rest;) {
        const n = names.find(x => rest.startsWith(x));
        if (!n) { rest = rest.includes('・') ? rest.slice(rest.indexOf('・') + 1) : ''; continue; }
        const k = /^×(\d+)/.exec(rest.slice(n.length));
        r.push([n, k ? Number(k[1]) : 1]);
        rest = rest.slice(n.length + (k?.[0].length ?? 0)).replace(/^・/, '');
      }
      return r;
    };
    const high = new Map<string, number>(), stuck = new Map<string, number>(), beaten = new Map<string, number>(), blanked = new Map<string, number>();
    const crash = new Map<string, number>(), hit = new Map<string, number>(), used = new Map<string, number>(), placed = new Map<string, number>();
    let noGrow = 0;
    const lastLv: number[] = [];
    let read = 0;
    for (const file of t.lost) {
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, 'utf-8').split(/\r?\n/);
      if (!lines.some(l => l.startsWith('━━'))) continue;
      read++;
      let mine = false, attacking = false, lv = 0, own = false, endMain = false;
      for (const l of lines) {
        const h = /^━━ T\d+ (ターン開始|メイン終了)（手番＝(.*)）$/.exec(l);
        if (h) { mine = h[2] === name; attacking = endMain = h[1] === 'メイン終了'; continue; }
        const side = /^ {3}(\S.*?): ライフ\d.*ルリグ《(.*?)》/.exec(l);
        if (side) { own = side[1] === name; if (own) lv = Number(byName.get(side[2])?.Level) || 0; continue; }
        const hand = /^ {6}手札\d+\[(.*?)\](?: アーツ\[|\s*$)/.exec(l);
        if (hand) {
          if (own && mine && endMain) for (const [n, k] of parseHand(hand[1])) {
            const c = byName.get(n);
            if (!c || c.Guard === '1') continue;   // 【ガード】は残すのが普通
            if (c.Type === 'シグニ' && Number(c.Level) > lv) add(high, c.CardName, k); else add(stuck, c.CardName, k);
          }
          continue;
        }
        const use = /^\[CPU\] (シグニ配置|スペルを発動|アーツを使用|カットイン): (.*?)(?:（ゾーン\d）)?$/.exec(l);
        if (use) { if (mine || use[1] !== 'シグニ配置') add(use[1] === 'シグニ配置' ? placed : used, use[2]); continue; }
        if (mine && l.startsWith('[CPU] グロウできない')) noGrow++;
        if (!attacking) continue;
        const cr = /^(.*)がライフをクラッシュ$/.exec(l);
        if (cr) { add(mine ? crash : hit, cr[1]); continue; }
        if (/^ルリグアタック：ライフクロスをクラッシュ/.test(l)) { add(mine ? crash : hit, 'ルリグのアタック'); continue; }
        const kill = /^(.*?)が(.*)をバニッシュ$/.exec(l);
        if (kill && !mine) { add(beaten, kill[2]); add(blanked, kill[1]); }
      }
      lastLv.push(lv);
    }
    const show = (m: Map<string, number>, n: number, min = 1) => top(m, n, min).map(([k, v]) => `《${k}》${v}回`).join('・') || 'なし';
    const lvs = new Set(lrigs.filter(c => c.Type === 'ルリグ').map(c => Number(c.Level)));
    const missing = Array.from({ length: Math.max(0, ...lvs) }, (_, i) => i).filter(i => !lvs.has(i));
    const unused = [...new Set([...main.filter(c => c.Type === 'スペル'), ...lrigs.filter(c => c.Type.startsWith('アーツ'))].map(c => c.CardName))].filter(n => !used.has(n));
    out.push(`### ${name}（${t.w}勝${t.lost.length}敗・読んだ負け試合 ${read}）`, '');
    if (missing.length) out.push(`- ⚠**ルリグデッキにレベル${missing.join('・')}のルリグが無い**`);
    out.push(
      `- 負けたときのルリグのレベル＝${lastLv.join('・') || '—'}（デッキの最大 ${Math.max(0, ...lvs)}）｜エナ不足でグロウできなかったターン ${noGrow}`,
      `- レベルが高くて手札に残った札＝${show(high, 4)}`,
      `- 出せる・使えるレベルなのに手札に残った札＝${show(stuck, 4)}`,
      `- バトルで倒された札＝${show(beaten, 4)}`,
      `- 一度も使わなかったスペル・アーツ＝${unused.map(n => `《${n}》`).join('・') || 'なし'}`,
      `- 自分がライフを減らした札＝${show(crash, 4)}`,
      `- 相手がライフを減らした札＝${show(hit, 4)}｜相手がシグニを倒した札＝${show(blanked, 3)}`, '');
  }
  const text = out.join('\n');
  console.log(text || '該当するデッキが無い');
  if (arg('--out', '')) fs.writeFileSync(arg('--out', ''), text + '\n', 'utf-8');
}

if (argv.includes('--unused')) {
  const cards = new Map(cardCsvRelPaths().flatMap(f => readCsv(join('public/data', f))).map(c => [c.CardNum, c]));
  const variant = buildVariantNumIndex(readCsv(variantsCsvPath()));
  const decks = new Map((JSON.parse(fs.readFileSync(join(DIR, 'decks_all.json'), 'utf-8')) as Row[]).map(r => [r.name, r]));
  const used = new Set<string>(); const played = new Set<string>();
  for (const d of arg('--logs', 'logs').split(',')) for (const f of fs.readdirSync(join(DIR, d)).filter(f => f.endsWith('.txt'))) {
    const m = /^(.*)_vs_(.*)_s\d+\.txt$/.exec(f); if (!m) continue;
    played.add(m[1]); played.add(m[2]);
    for (const l of fs.readFileSync(join(DIR, d, f), 'utf-8').split('\n')) {
      const u = /(?:スペルを発動|アーツを使用|カットイン)(?:（[^）]*）)?: (.+)$/.exec(l);
      if (u) used.add(u[1].replace(/（.*$/, '').trim());
    }
  }
  const owners = new Map<string, string[]>();
  for (const n of played) { const r = decks.get(n); if (!r) continue;
    const names = [...(r.main_deck ?? []), ...(r.lrig_deck ?? [])].map(x => cards.get(x) ?? cards.get(variant.get(x) ?? ''))
      .filter((c): c is CardData => !!c && (c.Type === 'スペル' || c.Type.startsWith('アーツ'))).map(c => c.CardName);
    for (const c of new Set(names)) if (!used.has(c.replace(/（.*$/, '').trim())) owners.set(c, [...(owners.get(c) ?? []), n]);
  }
  const why = new Map<string, { n: Record<string, number>; best: number | null }>();
  for (const f of arg('--use', '').split(',').filter(Boolean)) for (const l of fs.readFileSync(join(DIR, f), 'utf-8').trim().split('\n')) {
    const r = JSON.parse(l) as { name: string; n: Record<string, number>; best: number | null };
    const w = why.get(r.name) ?? { n: {}, best: null }; why.set(r.name, w);
    for (const [k, v] of Object.entries(r.n)) w.n[k] = (w.n[k] ?? 0) + v;
    if (r.best !== null && (w.best === null || r.best > w.best)) w.best = r.best;
  }
  console.log(`一度も使われなかったスペル・アーツ ${owners.size}種（${played.size}デッキ）`);
  for (const [c, ds] of [...owners].sort((a, b) => b[1].length - a[1].length)) {
    const w = why.get(c);
    console.log(`《${c}》${ds.length}デッキ${w ? '｜' + Object.entries(w.n).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + v).join(' ') + '｜最高 ' + (w.best ?? '—') : arg('--use', '') ? '｜手元に来なかった' : ''}｜${ds.slice(0, 4).join('・')}`);
  }
}
