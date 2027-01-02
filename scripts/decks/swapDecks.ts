/**
 * 🆕2027-01-02（ユーザー依頼）＝**CPU デッキにまだ入っていないカードを使い切る**ためのデッキを組む。
 *
 * 自作 CPU デッキ（`scratch/decks/`＝`node scripts/decks/listDecks.mjs --export scratch/decks`）を**骨組み**にして、
 * 同じ種類・同じレベル・同じ種族の枠へ未使用カードを差し替える＝レベル配分・ガード・ルリグの流れが崩れない。
 * （`synthDecks.ts` は一から組む道具。山の質はこちらのほうが実際のデッキに近い）
 *
 *   npx tsx scripts/decks/swapDecks.ts --out scratch/swap [--done used1.txt,used2.txt] [--max 80] [--loose] [--formats legacy,key] [--report]
 *   → <out>/decks_swap.json・<out>/pairs.json・<out>/placed.txt（入れた未使用カード。次の巡の `--done` に渡す）
 *   ⇒ npm run selfplay:inv -- --deck-dir <out> --pairs-file <out>/pairs.json --jobs 8 …
 *
 * ■ 方針（`docs/lists/deck_building_guide.txt`・`docs/lists/lrig_classes.txt`）
 *   - 種族＝レガシー・キーは `lrig_classes.txt` に書かれた種族か、骨組みのデッキの中心の種族。ディーバは骨組みの中心の種族。
 *   - スペル・アーツは、テキストに種族が書かれていたら、その種族を使うデッキにだけ入れる。
 *   - 名前で参照する相方がデッキに無い札は、相方も入れる（入れられなければ見送る）。
 *   - `--loose`＝種族が合う骨組みの無い残りを、その種族の札で山の中心を作り替えて入れる。
 * 構築の可否はアプリと同じ `deckAddBlockReason`・`deckUnusableReasons`。
 */
import fs from 'fs';
import { join } from 'path';
import Papa from 'papaparse';
import type { CardData } from '../../src/types';
import { meetsRestriction } from '../../src/screens/battle/play/growLogic';
import { cardPoolsOf, effectiveDeckFormat, FORMAT_POOLS, type DeckFormat } from '../../src/utils/deckFormat';
import { buildVariantNumIndex } from '../../src/utils/cardSearch';
import { deckAddBlockReason, goesToLrigDeck, sharesLrigType } from '../../src/utils/deckBuildLimits';
import { deckUnusableReasons } from '../../src/utils/deckUsable';
import { packCsvPaths, readCsvText, variantsCsvPath } from '../cards/cardDataFiles.mjs';

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const OUT = arg('--out', 'scratch/swap'), MAX = Number(arg('--max', '80')), LOOSE = argv.includes('--loose');
const KINDS = 9, COPIES = 3, ARTS_MAX = 4;

const read = (p: string) => Papa.parse<CardData>(readCsvText(p), { header: true, skipEmptyLines: true }).data;
const cards = (packCsvPaths() as string[]).flatMap(read), variants = read(variantsCsvPath());
const vi = buildVariantNumIndex(variants as never);
const map = new Map(cards.map(c => [c.CardNum, c])), all = new Map([...variants, ...cards].map(c => [c.CardNum, c]));
const norm = (s: string) => s.normalize('NFKC').replace(/\s/g, '');
const byName = new Map(cards.filter(c => !/-TK/.test(c.CardNum)).map(c => [norm(c.CardName), c]));
const body = (n: string): CardData | undefined => map.get(n) ?? byName.get(norm(all.get(n)?.CardName ?? ''));
const split = (s?: string) => (s ?? '').split(/[/／]/).map(x => x.replace(/^.*[：:]/, '').trim()).filter(x => x && x !== '-');
const classesOf = (c: CardData) => /シグニ|レゾナ/.test(c.Type) ? split(c.CardClass) : [];
const colorsOf = (c: CardData) => [...(c.Color ?? '')].filter(ch => '白赤青緑黒'.includes(ch));
const lv = (c: CardData) => parseInt(c.Level ?? '', 10) || 0;
const textOf = (c: CardData) => `${c.EffectText ?? ''}\n${c.BurstText ?? ''}`;
const poolMemo = new Map<string, Record<string, boolean>>();
const pools = (c: CardData) => poolMemo.get(c.CardNum) ?? poolMemo.set(c.CardNum, cardPoolsOf(c, vi) as unknown as Record<string, boolean>).get(c.CardNum)!;
const allClasses = new Set(cards.flatMap(classesOf));
const classRefs = (c: CardData) => [...new Set([...textOf(c).matchAll(/＜([^＞]+)＞/g)].map(m => m[1]).filter(x => allClasses.has(x)))];
const nameRefs = (c: CardData) => [...new Set([...textOf(c).matchAll(/《([^》]+)》(?!以外)/g)].map(m => byName.get(norm(m[1]))).filter((x): x is CardData => !!x && x !== c))];
const ascii = (t: string) => t.normalize('NFKC');
const coinNeed = (c: CardData) => [...ascii(c.Cost ?? '').matchAll(/《コイン(?:アイコン)?》×([0-9]+)/g)].reduce((t, m) => t + Number(m[1]), 0);

interface Row { name: string; main_deck: string[]; lrig_deck: string[]; center_lrig: string; assist_lrig_l: string | null; assist_lrig_r: string | null; deck_kind: string; deck_format: DeckFormat | null; cpu_plan: unknown }
const source = fs.readdirSync('scratch/decks').filter(f => f.endsWith('.json')).flatMap(f => JSON.parse(fs.readFileSync(join('scratch/decks', f), 'utf-8')) as Row[]).filter(d => d.deck_kind === 'cpu');
const notImpl = new Set(JSON.stringify(JSON.parse(fs.readFileSync('src/data/notImplementedCards.json', 'utf-8'))).match(/[A-Z][\w-]+/g) ?? []);
const used = new Set<string>();
for (const d of source) for (const n of [...d.main_deck, ...d.lrig_deck]) { const b = body(n); if (b) used.add(b.CardNum); }
/** 対象のフォーマット（2027-01-02 ユーザー指示＝レガシーとキーだけ）。 */
const FORMATS = new Set(arg('--formats', 'legacy,key').split(','));
/** `--formats keylegacy`＝キー＋レガシーでだけ使える札（`WXEX`）。骨組みはキー・レガシーのデッキも使い、キー＋レガシーのデッキにする。 */
const KL = FORMATS.has('keylegacy');
const unusedAll = cards.filter(c => !(KL && (pools(c).key || pools(c).legacy)) && [...FORMATS].some(f => FORMAT_POOLS[f as DeckFormat].some(p => pools(c)[p])) && !/-TK/.test(c.CardNum) && !notImpl.has(c.CardNum) && !used.has(c.CardNum));
const done = new Set(arg('--done', '').split(',').filter(Boolean).flatMap(f => fs.readFileSync(f, 'utf-8').split(/\s+/).filter(Boolean)));
const left = new Set(unusedAll.filter(c => !done.has(c.CardNum)).map(c => c.CardNum));
const wanted = (c: CardData) => left.has(c.CardNum);
const tally = (cs: CardData[]) => Object.entries(cs.reduce<Record<string, number>>((m, c) => (m[c.Type] = (m[c.Type] ?? 0) + 1, m), {})).map(([k, v]) => `${k}${v}`).join(' ');
console.log(`自作 ${source.length} デッキ｜未使用 ${unusedAll.length} 枚（残り ${left.size}）｜残り＝${tally(unusedAll.filter(wanted))}`);
if (argv.includes('--report')) process.exit(0);

// ルリグごとの種族（レガシー・キー）
const guide = new Map<string, string[]>();
{ let sec = ''; for (const l of fs.readFileSync('docs/lists/lrig_classes.txt', 'utf-8').split(/\r?\n/)) {
  const h = l.match(/^== (.+) ==/); if (h) { sec = h[1] === 'レガシー' ? 'legacy' : h[1] === 'キー' ? 'key' : ''; continue; }
  const m = l.match(/^([^#：]+)：(.+)$/); if (m && sec) guide.set(`${sec}|${m[1].trim()}`, m[2].split('・').map(s => s.trim()));
} }

interface Tpl { row: Row; fmt: DeckFormat; center: CardData; themes: Set<string>; colors: Set<string>; coins: number; maxLv: number; team: string; main: CardData[]; lrig: CardData[]; uses: number }
const templates: Tpl[] = source.flatMap(row => {
  const main = row.main_deck.map(body), lrig = row.lrig_deck.map(body), center = body(row.center_lrig);
  if (main.length !== 40 || main.some(c => !c) || lrig.some(c => !c) || !center) return [];
  const M = main as CardData[], L = lrig as CardData[];
  const own = effectiveDeckFormat({ format: row.deck_format ?? undefined, mainDeck: row.main_deck, lrigDeck: row.lrig_deck } as never, all as never, vi as never);
  const n = new Map<string, number>(); for (const c of M) if (c.Guard !== '1') for (const k of classesOf(c)) n.set(k, (n.get(k) ?? 0) + 1);
  const fmt: DeckFormat = KL && (own === 'key' || own === 'legacy') ? 'keylegacy' : own;
  if (!FORMATS.has(fmt)) return [];
  const themes = new Set([...n].filter(x => x[1] >= 8).map(x => x[0]));
  for (const t of split(center.CardClass)) for (const g of fmt === 'keylegacy' ? ['key', 'legacy'] : [fmt]) for (const k of guide.get(`${g}|${t}`) ?? []) themes.add(k);
  const cn = new Map<string, number>(); for (const c of M) for (const k of colorsOf(c)) cn.set(k, (cn.get(k) ?? 0) + 1);
  const ownLrigs = L.filter(c => c.Type === 'ルリグ' && sharesLrigType(c, center)), rig = L.filter(c => /ルリグ$/.test(c.Type));
  const teams = new Set(rig.map(c => c.Team ?? '-'));
  return [{ row, fmt, center, themes, colors: new Set([...rig.flatMap(colorsOf), ...[...cn].filter(x => x[1] >= 6).map(x => x[0])]), coins: rig.reduce((t, c) => t + (parseInt(c.Coin ?? '', 10) || 0), 0), maxLv: Math.max(...ownLrigs.map(lv)), team: teams.size === 1 ? [...teams][0] : '-', main: M, lrig: L, uses: 0 }];
});

const inFmt = (c: CardData, t: Tpl) => t.fmt === 'allstar' || FORMAT_POOLS[t.fmt].some(p => pools(c)[p]);
/** 色＝全部そろう（《白/黒》のようにどちらかで払える札・色を問わないキーは1色でよい）。 */
const colorFit = (c: CardData, t: Tpl) => /\/|／/.test(c.Cost ?? '') || (c.Type === 'キー' && !/《[白赤青緑黒]》/.test(c.Cost ?? '')) ? colorsOf(c).length === 0 || colorsOf(c).some(k => t.colors.has(k)) : colorsOf(c).every(k => t.colors.has(k));
const baseFit = (c: CardData, t: Tpl) => inFmt(c, t) && colorFit(c, t) && coinNeed(c) <= t.coins
  && (!/^(シグニ|スペル|アーツ|キー|レゾナ|ピース)/.test(c.Type) || meetsRestriction(c.Restriction ?? '-', t.center.CardClass ?? ''));
const isGuard = (c: CardData) => c.Guard === '1';
/** その骨組みの種族 `k` の山に入れてよいか。 */
const themeFit = (c: CardData, k: string) => c.Type === 'シグニ' ? isGuard(c) || classesOf(c).includes(k) || classesOf(c).length === 0
  : !/スペル|アーツ|ピース|キー/.test(c.Type) || classRefs(c).length === 0 || classRefs(c).includes(k);
const fitMemo = new Map<Tpl, CardData[]>();
const fits = (t: Tpl) => (fitMemo.get(t) ?? fitMemo.set(t, unusedAll.filter(c => baseFit(c, t) && (c.Type !== 'シグニ' || lv(c) <= t.maxLv))).get(t)!).filter(wanted);

function build(t: Tpl, k: string): { row: Row; placed: CardData[] } {
  let main = [...t.main], lrig = [...t.lrig];
  const placed: CardData[] = [], fixed = new Set<string>();
  const state = () => ({ mainDeck: main.map(c => c.CardNum), lrigDeck: lrig.map(c => c.CardNum), format: t.fmt, centerLrig: t.center.CardNum, assistLrigL: body(t.row.assist_lrig_l ?? '')?.CardNum ?? null, assistLrigR: body(t.row.assist_lrig_r ?? '')?.CardNum ?? null }) as never;
  const has = (n: CardData) => main.includes(n) || lrig.includes(n);
  /** 1枚ずつ差し替える（入れられなければ元へ戻す）。 */
  const putMain = (c: CardData, n: number): boolean => {
    const save = main; let ok = 0;
    for (let i = 0; i < n; i++) {
      const cost = (v: CardData) => (v.Type === c.Type ? 0 : 100) + Math.abs(lv(v) - lv(c)) * 20 + (isGuard(v) !== isGuard(c) ? 300 : 0) + (v.LifeBurst === c.LifeBurst ? 0 : 8)
        + (k && classesOf(v).includes(k) ? 5 : 0) - main.filter(x => x === v).length;
      const victims = main.filter(v => !fixed.has(v.CardNum) && v !== c).sort((a, b) => cost(a) - cost(b));
      const v = victims.find(x => cost(x) < 60 || (c.Type === 'スペル' && !isGuard(x)) || (isGuard(c) && isGuard(x)));
      if (!v) break;
      const before = main; main = [...main]; main.splice(main.indexOf(v), 1);
      if (deckAddBlockReason(c, state(), map as never, vi as never)) { main = before; break; }
      main.push(c); ok++;
    }
    if (ok < Math.min(2, n)) { main = save; return false; }
    fixed.add(c.CardNum); return true;
  };
  const putLrig = (c: CardData): boolean => {
    const arts = (x: CardData) => /アーツ|ピース|キー|レゾナ/.test(x.Type);
    const same = lrig.filter(v => !fixed.has(v.CardNum) && (arts(c) ? arts(v) && (v.Type === c.Type || (v.Type !== 'キー' && c.Type !== 'キー'))
      : v.Type === c.Type && lv(v) === lv(c) && lv(c) > 0 && sharesLrigType(v, c))).sort((a, b) => Number(b.Type === c.Type) - Number(a.Type === c.Type));
    for (const v of same) {
      const before = lrig; lrig = lrig.filter(x => x !== v);
      if (!deckAddBlockReason(c, state(), map as never, vi as never)) { lrig = [...lrig, c]; fixed.add(c.CardNum); return true; }
      lrig = before;
    }
    return false;
  };
  const put = (c: CardData, n: number) => goesToLrigDeck(c) ? putLrig(c) : putMain(c, n);
  /** 本体と、名前で参照する相方。 */
  const addSeed = (c: CardData): boolean => {
    if (has(c)) return false;
    const need = nameRefs(c).filter(x => !has(x));
    if (need.length > 2 || need.some(x => !baseFit(x, t) || lv(x) > t.maxLv + (goesToLrigDeck(x) ? 1 : 0))) return false;
    const m = main, l = lrig, f = new Set(fixed);
    if (put(c, COPIES) && need.every(x => put(x, 2))) { for (const x of [c, ...need]) if (wanted(x) && !placed.includes(x)) placed.push(x); return true; }
    main = m; lrig = l; fixed.clear(); f.forEach(x => fixed.add(x)); return false;
  };
  const cand = fits(t).filter(c => themeFit(c, k));
  const lrigCand = cand.filter(goesToLrigDeck);
  for (const c of lrigCand.filter(x => /ルリグ$/.test(x.Type))) addSeed(c);
  let arts = 0;
  for (const c of lrigCand.filter(x => !/ルリグ$/.test(x.Type) && (x.Type !== 'チームピース' || (t.team !== '-' && x.Team === t.team))).sort((a, b) => classRefs(b).length - classRefs(a).length)) { if (arts >= ARTS_MAX) break; if (addSeed(c)) arts++; }
  let kinds = 0, spells = 0;
  const order = (c: CardData) => (c.Type === 'シグニ' && lv(c) >= 4 ? 0 : 1) + (classRefs(c).includes(k) ? 0 : 1);
  for (const c of cand.filter(x => !goesToLrigDeck(x)).sort((a, b) => order(a) - order(b))) {
    if (kinds >= KINDS) break;
    if (c.Type === 'スペル' && spells >= 2) continue;
    if (addSeed(c)) { kinds++; if (c.Type === 'スペル') spells++; }
  }
  // 種族が骨組みと違うとき＝残りの枠もその種族の札に替える（条件がそろう山にする）
  if (k && !t.themes.has(k)) for (const c of cards.filter(x => x.Type === 'シグニ' && !isGuard(x) && classesOf(x).includes(k) && baseFit(x, t) && lv(x) <= t.maxLv).sort((a, b) => Number(b.LifeBurst === '1') - Number(a.LifeBurst === '1'))) {
    if (main.filter(x => classesOf(x).includes(k)).length >= 26) break;
    if (!has(c) && nameRefs(c).every(has)) putMain(c, 4);
  }
  const st = state() as { assistLrigL: string | null; assistLrigR: string | null };
  const bad = deckUnusableReasons({ ...(state() as object), packLimit: undefined } as never, map as never, vi as never);
  if (bad.length) return { row: t.row, placed: [] };
  return { row: { ...t.row, main_deck: main.map(c => c.CardNum), lrig_deck: lrig.map(c => c.CardNum), center_lrig: t.center.CardNum, assist_lrig_l: st.assistLrigL, assist_lrig_r: st.assistLrigR, deck_format: t.fmt }, placed };
}

const rows: (Row & { base: string })[] = [], placedAll: string[] = [];
const dead = new Set<string>();
while (rows.length < MAX) {
  const options = templates.flatMap((t, i) => {
    const f = fits(t), ks = LOOSE ? new Set(f.flatMap(classesOf)) : t.themes;
    return [...(ks.size ? ks : ['']), ''].filter(k => !dead.has(`${i}|${k}`)).map(k => {
      const g = f.filter(c => themeFit(c, k)), main = g.filter(c => !goesToLrigDeck(c)).length, side = g.length - main;
      return { t, i, k, score: (Math.min(main, KINDS) + Math.min(side, ARTS_MAX + 2)) * 0.9 ** t.uses };
    });
  }).filter(o => o.score > 0).sort((a, b) => b.score - a.score);
  const o = options[0];
  if (!o) break;
  const d = build(o.t, o.k);
  if (d.placed.length < (LOOSE ? 1 : 2)) { dead.add(`${o.i}|${o.k}`); continue; }
  o.t.uses++;
  d.placed.forEach(c => { left.delete(c.CardNum); placedAll.push(c.CardNum); });
  rows.push({ ...d.row, name: `N${String(rows.length + 1).padStart(3, '0')}_${split(o.t.center.CardClass)[0]}・${o.t.row.name}_${o.k || '種族なし'}`.replace(/[\\/:*?"<>|]/g, ''), base: o.t.row.name });
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(join(OUT, 'decks_swap.json'), JSON.stringify(rows));
fs.writeFileSync(join(OUT, 'pairs.json'), JSON.stringify(rows.map((r, i) => [r.name, rows[(i + 1) % rows.length].name])));
fs.writeFileSync(join(OUT, 'placed.txt'), placedAll.join('\n') + '\n');
console.log(`${rows.length} デッキ｜入れた未使用カード ${placedAll.length} 枚｜残り ${left.size} 枚（${tally(unusedAll.filter(wanted))}）`);
