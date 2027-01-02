/**
 * behaviorAudit.ts — 挙動トレース監査（Behavior Audit）基盤
 *
 * 方針（docs/guides/BEHAVIOR_AUDIT.md）: JSON を読むのをやめ、engine で効果を実際に実行し
 *   「実行前→後の盤面差分＋engineログ」を原文と並べて人間が目視照合する。LLM不使用・決定論・無料。
 *
 * 中核:
 *   ① シナリオビルダー: ラベル付きトークン（実CardNumをグローバル一意に払い出し）で盤面を組む。
 *      engine は cardMap.get(instanceId) で照合するため instanceId は実在CardNum必須（smokeTest 同様）。
 *      各トークンにラベル（相手シグニ甲/自分手札1…）を割り当て、差分を自然文で読めるようにする。
 *   ② 盤面差分器: 両プレイヤー全ゾーンを instanceId で追跡し、移動/増減/パワー修正を自然文化。
 *      owner取り違え（相手デッキ→自分トラッシュ 等）は差分にそのまま現れる。
 *   ③ トレース出力: 原文 | 逆翻訳 | 盤面差分 | ログ を並べる。
 *   ④ 要レビュー・キュー: 非CONTINUOUS なのに無変化＆低情報ログの効果を抽出。
 *
 * 使い方:
 *   npx tsx scripts/audit/behaviorAudit.ts --id WX25-P2-030        # 1カードのトレースを表示
 *   npx tsx scripts/audit/behaviorAudit.ts --set WXDi-P02 --limit 20
 *   npx tsx scripts/audit/behaviorAudit.ts --queue > docs/generated/_behavior_queue.txt   # 要レビュー・キュー抽出
 */
import { isPrivateLogLine } from '../../src/engine/hiddenInfo';
import * as effectEngineAll from '../../src/engine/effectEngine';
import fs from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import Papa from 'papaparse';
import type { CardData, PlayerState } from '../../src/types';
import type { CardEffect } from '../../src/types/effects';
import { mergeManualEffects } from '../../src/data/manualEffects';
import { setAbilityBlockScoping, abilityBlockTextOf } from '../../src/data/effectParser';
import { buildRearrangeSigniArrangement } from '../../src/screens/battle/ui/rearrangeSigniUi';
import { calcFieldPowers } from '../../src/engine/effectEngine';
import { matchesFilter, satisfiesSelectionConstraint } from '../../src/engine/execUtils';
import { setRngSeed } from '../../src/engine/rng';
import { setRouteProbe } from '../../src/engine/routeProbe';
import type { TargetFilter } from '../../src/types/effects';
import {
  executeEffect,
  resumeSelectTarget, resumeSearch, resumeChoose,
  resumeLookAndReorder, resumeRevealCards, resumeSelectZone, resumeSelectVirusZone,
  resumeSelectSigniZone, resumeRearrangeSigni, resumeAllocatePower,
  type ExecCtx, type ExecResult,
} from '../../src/engine/effectExecutor';
import { effectProtectionCtxFields, effectProtectionMaterials } from '../../src/screens/battle/controller/effectProtectionCtx';
import { InstanceMap } from '../../src/screens/battle/battleUtils';
import { evaluateBoard, simulateEffect } from '../../src/screens/battle/cpu/cpuLookahead';
import { quietGainOf } from '../../src/screens/battle/cpu/cpuQuietGain';
import { DEFAULT_CPU_POLICY } from '../../src/screens/battle/cpu/cpuPolicy';
import { cardCsvRelPaths } from '../cards/cardDataFiles.mjs';   // 🆕2026-10-01 カード CSV はパック別（public/data/CardDatas/）

// 🆕🔴**乱数を固定する**（2026-09-20・`S-9` の簿記中に発覚）＝この監査基盤は冒頭に「決定論」と書いてあるのに
//   **`setRngSeed` を一度も呼んでいなかった**＝`src/engine/rng.ts` の既定は `Math.random`（`C-1` の契約）なので、
//   **デッキをシャッフルする効果のトレースが毎回変わる**。
//   ⇒ `docs/generated/_census_trace_invariants.txt` が**ソースを1行も変えていない回でも差分を出し**（実測＝commit `b2c5292f0`＝
//   docs だけのバッチで18行動いた）、**本物の退化を差分ノイズから見分けられなくなっていた**。
//   ⚠ゲートは I1（カード保存則）だけなので緑のまま通っていた。
setRngSeed(20260920);
const root = process.cwd();
const args = process.argv.slice(2);
const argVal = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const ONLY_ID = argVal('--id');
// カンマ区切りで複数カードを一括トレースする（O-20 の変換前後を2プロセスで比較するため）。
// --ids-file は全カード走査用（コマンドライン長の上限を避ける。区切りはカンマか改行）
const ONLY_IDS = (argVal('--ids-file') ? fs.readFileSync(argVal('--ids-file')!, 'utf8') : argVal('--ids'))
  ?.split(/[,\r\n]+/).map(s => s.trim()).filter(Boolean);
const SET = argVal('--set');
const LIMIT = argVal('--limit') ? parseInt(argVal('--limit')!) : Infinity;
const QUEUE = args.includes('--queue');
// round6 意味照合（原文 × 実行結果）の入力を吐く。--ids と併用。
// 非CONTINUOUS 効果ごとに「初期盤面・受ける／断るの2通りの実行結果」を JSON で書き出す。
const JSON_OUT = argVal('--json-out');
/** 効果どうしの組み合わせ検査（`npm run census:combos`）の出力先。 */
const COMBO_OUT = argVal('--combos');
/** 🆕2026-12-29＝CPU の採点が見ていない変化の一覧（`npm run census:cpublind`）の出力先。 */
const BLIND_OUT = argVal('--cpu-blind');
/**
 * 🆕2026-12-26（`npm run census:faq`）＝**公式FAQ の場面を盤面にして動かす**。`{ card, q, a, board }[]` を受け取り、その札の効果を
 *   場面どおりの枚数（`my.deck: 1`・`opp.signi: 0` …）で解決して、質問・答えと並べて書き出す。
 */
const FAQ_FILE = argVal('--faq');
let FAQ_BOARD: Record<string, number> | null = null;
function applyFaqBoard(ctx: ExecCtx, self: string, board: Record<string, number>): void {
  const cut = (a: string[], n: number) => [...a.filter(x => x === self), ...a.filter(x => x !== self)].slice(0, Math.max(n, a.includes(self) ? 1 : 0));
  for (const [k, n] of Object.entries(board)) {
    const [side, zone] = k.split('.');
    const st = (side === 'my' ? ctx.ownerState : ctx.otherState) as PlayerState;
    if (zone === 'deck') st.deck = st.deck.slice(0, n);
    else if (zone === 'hand') st.hand = cut(st.hand, n);
    else if (zone === 'life') st.life_cloth = st.life_cloth.slice(0, n);
    else if (zone === 'ena') st.energy = cut(st.energy, n);
    else if (zone === 'trash') st.trash = cut(st.trash, n);
    else if (zone === 'signi') {
      let left = n;
      st.field.signi = st.field.signi.map(z => (z?.includes(self) ? z : z && left-- > 0 ? z : null));
      st.field.signi_charms = (st.field.signi_charms ?? []).map((x, i) => (st.field.signi[i] ? x : null));
    }
  }
}
/** 「この〜」の検査（`npm run census:this`）の出力先。 */
const THIS_OUT = argVal('--this-out');
const COMBO_ONLY = argVal('--combo-only')?.split(',');
/**
 * 🆕2026-12-26＝選択をまたいで持ち越す情報を変えて実行し、普段の結果と比べる（違う効果＝持ち越しに頼っている効果）。
 *   既定＝実機（`abilitySourceOf.ts`）と同じ／`strip`＝直前に処理したカードを持ち越さない（2026-12-25 までの実機）／`zonestrip`＝ゾーンの選択では宣言した対象・引き金のカードを渡さない。
 */
const RESUME_CARRY = argVal('--resume-carry');
// 🆕R6-0 ②（2026-09-16）＝盤面の変種。汎用盤面は失敗経路（場が満杯・手札0・デッキ切れ）を踏まないので、
//   再現率セットの見逃しの大半がそこだった（`round6/TYPE_LEDGER.md`）。
//   base＝汎用／full＝両者シグニ3体・エナ10／empty＝両者 手札0・デッキ1・トラッシュ0・エナ0（効果元自身は残す）。
type Variant = 'base' | 'full' | 'empty' | 'nofield' | 'cheer' | 'cmr' | 'hellb' | 'assist' | 'rich' | 'open';
const VARIANTS = ((argVal('--variants') ?? 'base,full,empty,nofield').split(',').map(v => v.trim()).filter(Boolean)) as Variant[];
const VARIANT_LABEL: Record<Variant, string> = {
  base: '基本（汎用盤面）', full: '満杯（両者シグニ3体・エナ10）', empty: '枯渇（両者 手札0・デッキ1・トラッシュ0・エナ0）',
  nofield: '自分の場が空（自分のシグニ0体・効果元自身は残す／相手の場はそのまま）',
  // 2026-12-25（`census:prompts`）＝「ルリグ1体を対象とし」で選択が出るかを見る盤面（汎用盤面はセンターしかいないので常に自動で決まる）。
  assist: '両者にアシストルリグ2体・シグニ3体・エナ10',
  // 🆕2026-12-25（`census:routes`）＝支払い・公開・参照に使う札が足りずに通れない道を無くす盤面。
  rich: '効果が求める札を手札・エナ・トラッシュ・デッキの上・場に用意（コイン5・アーツ・ルリグの下のカードもあり）',
  open: '札を用意した盤面＋自分の場は効果元だけ（空きゾーンあり）・アタックした相手のシグニ・バニッシュされた効果元はエナ',
  cheer: '対象がチアゾーン（対象のシグニをチアゾーンへ移し、その側の他のシグニゾーンを空にする）',
  // 🆕2026-12-06（§5.8 `WX05-022-E1`）＝相手の場に《コードラブハート　Ｃ・Ｍ・Ｒ》（自分のターン・メインフェイズ）
  //   ＝「グロウ／ドローフェイズ以外で引いたり手札に加えることができない」が掛かった盤面。自分の手札が増えれば封じの漏れ。
  cmr: '相手の場にＣ・Ｍ・Ｒ（自分のターンのメインフェイズ＝自分は引けず手札に加えられない）',
  // 🆕2026-12-06（§5.8 `WX12-023-E1`）＝相手の場に《コードアンシエンツ　ヘルボロス》＝自分のトラッシュ・ルリグトラッシュのカードは効果を受けない。
  hellb: '相手の場にヘルボロス（自分のトラッシュとルリグトラッシュのカードは能力を失い、効果を受けない）',
};
// CHOOSE の既定は「断る」寄り（skip/しない を優先）。accept では利用可能な非 skip 肢を選ぶ。
let CHOICE_MODE: 'decline' | 'accept' = 'decline';
// §6.4 O-20 の変換前後を比較するための計器フラグ。付けると engine が
// 「その効果を生んだ能力ブロック」ではなく**カード全文**を読む旧挙動に戻る。
// 同じ --id を付/無しで2回流して差分を取ると、変換で挙動が変わった効果だけが出る。
if (args.includes('--o20-fulltext')) setAbilityBlockScoping(false);
// 🆕2026-12-04＝**効果ごとに盤面へ手を加える口**（`--board-patch <file.ts>`）。汎用盤面はアイコン（ライズ・クロス・トラップ・アクセ）や
//   トリガー元・アシストルリグを置けないので、その前提が要る効果は本体まで届かない。ファイルは
//   `export default { '<effectId>': (ctx, h) => { ... } }`＝ctx（ownerState/otherState ほか）を直接書き換える。
//   戻り値に `{ declareName }` を返すと、カード名の宣言でその名前を答える。
type BoardPatchHelper = { cardMap: Map<string, CardData>; labels: Map<string, string>; find: (pred: (c: CardData) => boolean, n?: number, label?: string) => string[] };
type BoardPatch = (ctx: ExecCtx, h: BoardPatchHelper) => void | { declareName?: string; choose?: string[] };
const BOARD_PATCHES: Record<string, BoardPatch> = argVal('--board-patch')
  ? (await import(pathToFileURL(join(root, argVal('--board-patch')!)).href)).default
  : {};
let patchDeclareName: string | undefined;
let patchChoose: string[] = [];
const HTML = args.includes('--html');
const HTML_OUT = argVal('--html-out') ?? 'docs/generated/behavior_audit';
const STEP_CAP = 200;

// ── データ読み込み（smokeTest と同じ）──
const cardMap = new Map<string, CardData>();
for (const f of cardCsvRelPaths()) {
  const p = join(root, 'public/data', f);
  if (!fs.existsSync(p)) continue;
  const text = fs.readFileSync(p, 'utf-8').replace(/^﻿/, '');
  const { data } = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
  for (const r of data) { const id = r.CardNum?.trim(); if (id && !cardMap.has(id)) cardMap.set(id, r as unknown as CardData); }
}
const effectsMap = new Map<string, CardEffect[]>();
for (const f of ['effects_WX.json', 'effects_WXDi.json', 'effects_WX24_26.json', 'effects_WXK.json', 'effects_misc.json']) {
  const j = JSON.parse(fs.readFileSync(join(root, 'public/data', f), 'utf-8'));
  for (const [id, effs] of Object.entries(j)) effectsMap.set(id, effs as CardEffect[]);
}
for (const [id, card] of cardMap) {
  const merged = mergeManualEffects(id, (effectsMap.get(id) ?? []) as never[]);
  if (merged.length > 0) { effectsMap.set(id, merged as CardEffect[]); (card as { effects?: CardEffect[] }).effects = merged as CardEffect[]; }
}

// ── ① シナリオビルダー（ラベル付きトークン払い出し）──
// signiPool: パワー>0 の実シグニ。fill でグローバル一意に払い出し、label を割り当てる。
const signiPool = [...cardMap.values()].filter(c => c.Type === 'シグニ' && +(c.Power || '0') > 0).map(c => c.CardNum);
const lrigCard = [...cardMap.values()].find(c => c.Type === 'ルリグ')?.CardNum ?? null;
const assistCards = [...cardMap.values()].filter(c => c.Type === 'アシストルリグ' && c.Level === '1').slice(0, 4).map(c => c.CardNum);
const lrigColor = (cardMap.get(lrigCard ?? '')?.Color ?? '白');
// 色別プール（エナを5色揃えて色フィルタ/色条件の空振りを消す）
const COLORS = ['白', '青', '赤', '緑', '黒'] as const;
const colorPool: Record<string, string[]> = Object.fromEntries(COLORS.map(c => [c, signiPool.filter(cn => cardMap.get(cn)?.Color?.includes(c))]));
// 全カードプール（ルリグ除く）＝ゾーン対象がスペル/アーツ等シグニ以外でも配置できるようにする
const anyPool = [...cardMap.values()].filter(c => c.CardNum && c.Type !== 'ルリグ').map(c => c.CardNum);

// ── 段階2: 効果対応のシナリオ組み立て補助 ──
// 状態/相対系フィルタキー（CardData だけでは選別できない＝盤面フラグで別途表現）
const STATE_KEYS = new Set([
  'isFrozen', 'isDown', 'isUp', 'crossState', 'hasCharm', 'hasAcce', 'infected', 'isArmored',
  'powerLteSelf', 'powerLtSelf', 'frontOfSelf', 'frontOfGateZone', 'inGateZone', 'thisCardOnly',
  'excludeSelf', 'isTriggerSource', 'centerZoneOnly', 'acceHost', 'hasIcon',
  'levelBelowLeftCard', 'powerBelowLeftCard', 'underLeftCard', 'levelLteFieldVirusCount',
  'powerLteLastProcessed', 'powerLtLastProcessed', 'powerLtCostTrashed', 'nameEqCostTrashed', 'levelLteLastProcessed', 'levelLtLastProcessed', 'levelEqLastProcessed', 'levelLteDiscardSigni',
  'powerLteRevealedSigniLevelSum', 'levelEqDiscardLevelSum', 'levelEqualsVar',
  'colorMatchesLrig', 'colorNotMatchesLrig',
]);
const staticPart = (f: TargetFilter | undefined): TargetFilter => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f ?? {})) if (!STATE_KEYS.has(k)) o[k] = v;
  return o as TargetFilter;
};
const pwOf = (cn: string): number => { const p = cardMap.get(cn)?.Power; return p === '∞' ? Infinity : parseInt(p ?? '', 10); };
// フィルタに合致する実シグニを選ぶ（未使用のもの・powerLtSelf 等は低パワー優先）
function pickSigni(f: TargetFilter | undefined, used: Set<string>, lowPower: boolean, pool: string[] = signiPool): string | null {
  const stat = staticPart(f);
  if (f?.colorMatchesLrig && !stat.color) stat.color = [...lrigColor][0]; // lrig と共通色を持つカードを選ぶ
  let best: string | null = null, bestPw = Infinity, scanned = 0;
  for (const cn of pool) {
    if (used.has(cn)) continue;
    const pw = pwOf(cn);
    if (!matchesFilter(cardMap.get(cn), stat, isNaN(pw) ? undefined : pw)) continue;
    if (lowPower) { if (pw < bestPw) { best = cn; bestPw = pw; if (pw <= 1000) break; } }
    else return cn;
    if (++scanned > 800) break;
  }
  return best;
}
const mainPool = anyPool.filter(n => ['シグニ', 'スペル'].includes(cardMap.get(n)?.Type ?? ''));
const lrigPool = anyPool.filter(n => !['シグニ', 'スペル'].includes(cardMap.get(n)?.Type ?? ''));
/** フィルタに合う札の先頭40枚（同じ問い合わせを全効果で使い回す） */
const fitCache = new Map<string, string[]>();
function firstFit(f: TargetFilter, pool: string[]): string[] {
  const key = `${pool.length}|${JSON.stringify(f)}`;
  const hit = fitCache.get(key);
  if (hit) return hit;
  const out: string[] = [];
  for (const cn of pool) {
    const pw = pwOf(cn);
    if (matchesFilter(cardMap.get(cn), f, isNaN(pw) ? undefined : pw)) { out.push(cn); if (out.length >= 40) break; }
  }
  fitCache.set(key, out);
  return out;
}
// 効果ツリーから対象(SIGNI/LRIG)と source を収集
type Tgt = { owner: string; filter: TargetFilter; ttype: string };
type Src = { owner: string; stype: string; filter: TargetFilter };
type ZoneNeed = { owner: string; zone: 'trash' | 'deck' | 'hand' | 'energy'; filter: TargetFilter; count?: number };
type UnderNeed = { filter: TargetFilter; fromThis: boolean; count: number };
const ZTYPE: Record<string, ZoneNeed['zone']> = { TRASH_CARD: 'trash', DECK_CARD: 'deck', HAND_CARD: 'hand', ENERGY_CARD: 'energy' };
const LOC2ZONE: Record<string, ZoneNeed['zone']> = { deck: 'deck', trash: 'trash', hand: 'hand', energy: 'energy' };
const hasFilterKey = (f: TargetFilter | undefined): boolean =>
  !!(f && (f.cardType || f.cardClass || f.story || f.color || f.keyword || f.cardName
    || f.level !== undefined || f.levelRange));
function collectTargetsSources(eff: CardEffect): { targets: Tgt[]; sources: Src[]; zoneNeeds: ZoneNeed[]; fieldNeeds: Tgt[]; underNeeds: UnderNeed[]; energyNeeds: { owner: string; count: number }[] } {
  const targets: Tgt[] = []; const sources: Src[] = []; const zoneNeeds: ZoneNeed[] = []; const fieldNeeds: Tgt[] = []; const underNeeds: UnderNeed[] = [];
  const energyNeeds: { owner: string; count: number }[] = [];
  (function walk(o: unknown) {
    if (!o || typeof o !== 'object') return;
    const r = o as Record<string, unknown>;
    // 「自/相の場のクラスXシグニ1体につき」系（DRAW_PER_FIELD_COUNT 等）＝countFilterに合う実シグニを owner の場に置く
    const cf = r.countFilter as TargetFilter | undefined;
    if (cf && hasFilterKey(cf)) {
      const owner = (r.countOwner as string) ?? 'self';
      for (const o2 of owner === 'any' ? ['self', 'opponent'] : [owner]) fieldNeeds.push({ owner: o2, filter: cf, ttype: 'SIGNI' });
    }
    // 「シグニの下にある〈X〉を手札に加える」系＝自シグニの下に合致カードを仕込む（TAKE_FROM_UNDER_SIGNI）
    if (r.type === 'TAKE_FROM_UNDER_SIGNI') {
      underNeeds.push({ filter: (r.filter as TargetFilter) ?? {}, fromThis: !!r.fromThis, count: typeof r.count === 'number' ? r.count : 1 });
    }
    // 「エナゾーンのカードがN枚になるように」系＝owner のエナを N+1 枚に増量（EQUALIZE_ENERGY）
    if (r.type === 'EQUALIZE_ENERGY' && typeof r.targetCount === 'number') {
      const eo = String(r.owner ?? '');
      for (const o2 of eo ? [eo] : ['self', 'opponent']) energyNeeds.push({ owner: o2, count: (r.targetCount as number) + 1 });
    }
    // 「トラッシュにあるクラスX N枚につき」系＝trashOwner のトラッシュに countFilter 合致カードを unitSize 枚仕込む
    if (r.type === 'POWER_MODIFY_PER_TRASH_COUNT') {
      const to = String(r.trashOwner ?? 'self');
      const unit = typeof r.unitSize === 'number' ? r.unitSize : 1;
      for (const o2 of to === 'both' ? ['self', 'opponent'] : [to])
        zoneNeeds.push({ owner: o2, zone: 'trash', filter: (r.countFilter as TargetFilter) ?? { cardType: 'シグニ' }, count: Math.min(unit, 6) });
    }
    for (const key of ['target', 'source'] as const) {
      const t = r[key] as Record<string, unknown> | undefined;
      if (!t || typeof t.type !== 'string') continue;
      const owner = (t.owner as string) ?? (key === 'source' ? 'self' : 'opponent');
      const filter = (t.filter as TargetFilter) ?? {};
      if (t.type === 'SIGNI' || t.type === 'LRIG') targets.push({ owner, filter, ttype: t.type });
      if (key === 'source') sources.push({ owner, stype: t.type, filter });
      if (ZTYPE[t.type] && hasFilterKey(filter))
        zoneNeeds.push({ owner, zone: ZTYPE[t.type], filter, count: typeof t.count === 'number' ? t.count : undefined });
    }
    // SEARCH/サルベージ系: action直下の from.location + 兄弟の filter（例: デッキからスペルを探す）
    const from = r.from as Record<string, unknown> | undefined;
    const fromZone = LOC2ZONE[String(from?.location ?? '')];
    if (from && fromZone) {
      const owner = (from.owner as string) ?? 'self';
      const filter = (r.filter as TargetFilter) ?? {};
      if (hasFilterKey(filter)) zoneNeeds.push({ owner, zone: fromZone, filter, count: typeof r.count === 'number' ? r.count : typeof r.maxCount === 'number' ? r.maxCount : undefined });
    }
    // PLACE_UNDER_SIGNI 等: source が文字列ゾーン名 + action直下 filter（例: トラッシュから英知を2枚下に置く）
    const strZone = LOC2ZONE[String(r.source ?? '')];
    if (strZone && r.filter) {
      const filter = r.filter as TargetFilter;
      if (hasFilterKey(filter)) zoneNeeds.push({ owner: (r.owner as string) ?? 'self', zone: strZone, filter, count: typeof r.count === 'number' ? r.count : undefined });
    }
    for (const v of Object.values(r)) if (v && typeof v === 'object') walk(v);
  })(eff);
  return { targets, sources, zoneNeeds, fieldNeeds, underNeeds, energyNeeds };
}

/** 効果対応のラベル付き盤面。対象フィルタに合う実シグニを対象側に配置し、source を要求ゾーンに置く。 */
function buildScenario(sourceNum: string, eff: CardEffect, variant: Variant = 'base'): { ctx: ExecCtx; labels: Map<string, string> } {
  const labels = new Map<string, string>();
  const used = new Set<string>([sourceNum]);
  let cursor = 0;
  const take = (label: string): string => {
    let n = signiPool[cursor++ % signiPool.length];
    let guard = 0;
    while (used.has(n) && guard++ < signiPool.length) n = signiPool[cursor++ % signiPool.length];
    used.add(n); labels.set(n, label);
    return n;
  };
  const takeN = (n: number, mk: (i: number) => string) => Array.from({ length: n }, (_, i) => take(mk(i)));
  // 指定色の未使用カードを払い出す（無ければ汎用 take）
  const takeColor = (label: string, color: string): string => {
    const cand = (colorPool[color] ?? []).find(cn => !used.has(cn));
    if (!cand) return take(label);
    used.add(cand); labels.set(cand, label);
    return cand;
  };

  // source をどのゾーンに置くか（トラッシュ発動/手発動/自身thisCardOnly source）
  const e = eff as unknown as Record<string, unknown>;
  const { targets, sources, zoneNeeds, fieldNeeds, underNeeds, energyNeeds } = collectTargetsSources(eff);
  const selfSrcThis = sources.find(s => s.owner === 'self' && (s.filter.thisCardOnly || s.stype === 'TRASH_CARD' || s.stype === 'HAND_CARD'));
  let sourceZone: 'signi' | 'trash' | 'hand' = 'signi';
  // 🆕2026-10-20＝「**トラッシュにあるこのカード**を除外してもよい」（`STUB{BANISH_FROM_GAME}`・`WX14-064` ほか）も効果元はトラッシュ。
  //   旧＝場に置いていた＝「トラッシュにない」で終わり、除外の処理を一度も通らなかった（除外したカードが消えるバグを映せなかった）。
  const srcCardForZone = cardMap.get(sourceNum);
  const inTrashByText = /トラッシュにあるこのカード|このカードがトラッシュにある/.test(srcCardForZone ? abilityBlockTextOf(srcCardForZone, String(e.effectId ?? '')) : '');
  if (e.trashActivated || (selfSrcThis && selfSrcThis.stype === 'TRASH_CARD') || JSON.stringify(eff).includes('"BANISH_FROM_GAME"') || inTrashByText) sourceZone = 'trash';
  else if (/このシグニを場から/.test(srcCardForZone ? abilityBlockTextOf(srcCardForZone, String(e.effectId ?? '')) : '')) sourceZone = 'signi';
  else if (e.handActivated || (e.cost as { discardSelfFromHand?: boolean })?.discardSelfFromHand || (selfSrcThis && selfSrcThis.stype === 'HAND_CARD')) sourceZone = 'hand';

  // 分かれ道の検査では「このシグニ」と書く効果の効果元は場に置く（手札・トラッシュに置くと「このシグニの…」が全部空振りになる）
  if ((variant === 'rich' || variant === 'open') && !e.trashActivated && !e.handActivated && !inTrashByText && srcCardForZone?.Type?.includes('シグニ')
    && /このシグニ/.test(abilityBlockTextOf(srcCardForZone, String(e.effectId ?? '').replace(/\+\d+$/, '')))) sourceZone = 'signi';

  const mkState = (side: '自' | '相', isSource: boolean): PlayerState => {
    const deck = takeN(12, i => `${side}デッキ上${i + 1}`);
    const hand = takeN(5, i => `${side}手札${i + 1}`);
    const trash = takeN(3, i => `${side}トラッシュ${i + 1}`);
    // source が signi 以外に居る場合、owner の zone0 を空けて「場に出す」着地先を確保する
    const emptyZone0 = isSource && sourceZone !== 'signi';
    const signi: (string[] | null)[] = [
      emptyZone0 ? null : [take(`${side}S甲`)], [take(`${side}S乙`)], [take(`${side}S丙`)],
    ];
    // シグニ以外（ルリグ／アシストルリグ／スペル／アーツ）を効果元にするとき、シグニゾーンに置かない。
    // 置くとパワー「-」が NaN として「自分のシグニのパワー」の集計に混ざり、フィルターが外れる（round6 試行の偽陽性）。
    const srcType = cardMap.get(sourceNum)?.Type ?? '';
    const srcNonSigni = isSource && sourceZone === 'signi' && !srcType.includes('シグニ');
    if (isSource) {
      labels.set(sourceNum, `${side}S源`);
      if (srcNonSigni) { /* 下の field で置き場を決める */ }
      else if (sourceZone === 'signi') signi[0] = [sourceNum];
      else if (sourceZone === 'trash') trash.unshift(sourceNum);
      else hand.unshift(sourceNum);
    }
    // 🆕2026-10-20＝**使用中のアーツはルリグトラッシュに置く**（実機の `performArts` は効果を積む前にルリグトラッシュへ移す）。
    //   旧＝どのゾーンにも置いていなかった＝「アーツが自分をルリグデッキへ戻すのにルリグトラッシュにも残る」（`WD21-006`）や
    //   「ルリグトラッシュのアーツを使う効果が自分自身を選ぶ」（`WXK09-002`）が実機と違う盤面で隠れていた。
    const artsInUse = isSource && srcNonSigni && srcType === 'アーツ';
    return {
      deck, lrig_deck: [], hand, life_cloth: takeN(7, i => `${side}ライフ${i + 1}`),
      trash, lrig_trash: [...takeN(2, i => `${side}ルリグトラッシュ${i + 1}`), ...(artsInUse ? [sourceNum] : [])],
      energy: COLORS.map(c => takeColor(`${side}エナ${c}`, c)), coins: 3, bonds: [],
      field: {
        lrig: srcNonSigni && srcType === 'ルリグ' ? [sourceNum] : lrigCard ? [lrigCard] : [], signi,
        signi_down: [false, false, false], signi_frozen: [false, false, false],
        signi_charms: [null, null, null], signi_acce: [null, null, null],
        signi_virus: [0, 0, 0], signi_armor: [false, false, false], cross_state: [false, false, false],
        assist_lrig_l: srcNonSigni && srcType === 'アシストルリグ' ? [sourceNum] : [], assist_lrig_r: [],
        // ⚠スペル／アーツ等の効果元は**どのゾーンにも置かない**＝実画面は `bs.pending_spell` に保持して解決後にトラッシュへ送る。
        //   旧実装は `check` に置いていたが、そこはライフバースト確認用の1枚スロットで、効果内のクラッシュが
        //   効果元を上書きして「(消滅)」に化けていた（R6-0・`WDK14-007-E1` ほか7効果）。
        check: null, key_piece: null, free_zone: [],
        signi_traps: [null, null, null],
      },
    } as unknown as PlayerState;
  };

  const ownerState = mkState('自', true);
  const otherState = mkState('相', false);

  // 対象フィルタに合う実シグニを対象側ゾーンに配置（zone0 が source のときは 0 を避ける）
  const nextZone: Record<'自' | '相', number> = { 自: sourceZone === 'signi' ? 1 : 0, 相: 0 };
  for (const tg of targets) {
    if (tg.ttype !== 'SIGNI') continue;
    const side: '自' | '相' = (tg.owner === 'self') ? '自' : '相';
    const st = side === '自' ? ownerState : otherState;
    const z = nextZone[side];
    if (z > 2) continue;
    const low = !!(tg.filter.powerLtSelf || tg.filter.powerLteSelf || tg.filter.powerBelowLeftCard);
    const cn = pickSigni(tg.filter, used, low);
    if (cn) {
      used.add(cn); labels.set(cn, `${side}S対象${z}`);
      st.field.signi[z] = [cn];
      const f = tg.filter;
      if (f.isFrozen) st.field.signi_frozen![z] = true;
      if (f.isDown) st.field.signi_down![z] = true;
      if (f.hasCharm) st.field.signi_charms![z] = take(`${side}チャーム${z}`);
      // ⚠`signi_acce` はゾーンごとの**配列**（`(string[] | null)[]`）＝文字列で入れると snapshot が落ちる（2026-10-03・`WX26-P1-061-E2` で初めて踏んだ）。
      if (f.hasAcce || f.acceHost) st.field.signi_acce![z] = [take(`${side}アクセ${z}`)];
      if (f.infected) st.field.signi_virus![z] = 1;
      if (f.isArmored) st.field.signi_armor![z] = true;
      if (f.crossState) st.field.cross_state![z] = true;
    }
    nextZone[side] = z + 1;
  }

  // 「場のクラスXシグニ1体につき」系: countFilter に合う実シグニで owner の未対象ゾーンの汎用シグニを上書き（数え上げを非0にする）
  // 汎用シグニ（自S乙/丙等）は countFilter に合致しないので、nextZone 以降の未対象ゾーンを差し替える
  for (const fn of fieldNeeds) {
    const side: '自' | '相' = (fn.owner === 'self') ? '自' : '相';
    const st = side === '自' ? ownerState : otherState;
    let placed = 0;
    for (let z = nextZone[side]; z <= 2 && placed < 2; z++) {
      const cn = pickSigni(fn.filter, used, false);
      if (!cn) break;
      const prev = st.field.signi[z]?.[0];
      if (prev) { used.delete(prev); labels.delete(prev); } // 汎用シグニを解放して差し替え
      used.add(cn); labels.set(cn, `${side}S数${z}`);
      st.field.signi[z] = [cn];
      placed++;
    }
  }

  // 「シグニの下にある〈X〉を手札に加える」系: 自シグニのスタック下に合致カードを仕込む（TAKE_FROM_UNDER_SIGNI）
  for (const un of underNeeds) {
    // fromThis はソースシグニ限定＝ソースゾーンへ。それ以外は最初の自シグニへ（無ければ zone0）。
    const hostZ = un.fromThis
      ? ownerState.field.signi.findIndex(s => s?.at(-1) === sourceNum)
      : ownerState.field.signi.findIndex(s => s && s.length > 0);
    const z = hostZ >= 0 ? hostZ : 0;
    const host = ownerState.field.signi[z];
    if (!host || host.length === 0) continue; // 下に置くホストが必要
    for (let i = 0; i < Math.min(Math.max(un.count, 1), 2); i++) {
      const cn = pickSigni(un.filter, used, false);
      if (!cn) break;
      used.add(cn); labels.set(cn, `自S下${z}${i > 0 ? i + 1 : ''}`);
      host.unshift(cn); // スタック先頭＝下（engine は slice(0,-1) を「下」とみなす）
    }
  }

  // 段階2b: トラッシュ/デッキ/手札の対象・source フィルタに合う実カードを該当ゾーン先頭へ配置（サルベージ/サーチ系）
  for (const zn of zoneNeeds) {
    const st = zn.owner === 'self' ? ownerState : otherState;
    const side = zn.owner === 'self' ? '自' : '相';
    // cardType がシグニ以外（スペル/アーツ等）を要求する対象は全カードプールから拾う
    const ct = zn.filter.cardType;
    const wantsNonSigni = ct && (Array.isArray(ct) ? !ct.includes('シグニ') : ct !== 'シグニ');
    const zlabel = zn.zone === 'trash' ? 'トラッシュ' : zn.zone === 'deck' ? 'デッキ上' : zn.zone === 'energy' ? 'エナ' : '手札';
    // count 枚（複数枚対象＝英知2枚を下に置く等）を配置。未指定は1枚。
    const need = Math.min(Math.max(zn.count ?? 1, 1), 6);
    for (let i = 0; i < need; i++) {
      const cn = pickSigni(zn.filter, used, false, wantsNonSigni ? anyPool : signiPool);
      if (!cn) break;
      used.add(cn); labels.set(cn, `${side}${zlabel}対象${need > 1 ? i + 1 : ''}`);
      (st[zn.zone] as string[]).unshift(cn); // デッキは上(先頭)、他も先頭に置けば候補に入る
    }
  }

  // EQUALIZE_ENERGY 系: owner のエナを targetCount+1 枚に増量（「N枚になるように置く」を観測可能にする）
  for (const en of energyNeeds) {
    const st = en.owner === 'self' ? ownerState : otherState;
    const side = en.owner === 'self' ? '自' : '相';
    while (st.energy.length < en.count) st.energy.push(take(`${side}エナ増${st.energy.length + 1}`));
  }

  // ── 変種（効果対応の配置を済ませた後で盤面を削る／埋める）──
  // 🆕§5.3 `O-538` 段階5（2026-10-01）＝`cheer`：**最初の「場のシグニ」対象をチアゾーンへ移し、その側の他のシグニゾーンを空にする**
  //   （効果元は残す）＝対象の候補がチアゾーンのシグニしか無い盤面。`base` と比べて「対象に何も起きない」型を数える計器
  //   （`node scripts/census/censusCheerTargets.mjs`）。ルール＝チアゾーンは「場」に含まれる＝「場のシグニ」を対象にする効果で選べる。
  if (variant === 'cheer') {
    for (const [side, st] of [['自', ownerState], ['相', otherState]] as const) {
      const zi = st.field.signi.findIndex(z => !!z?.at(-1) && (labels.get(z.at(-1)!) ?? '').startsWith(`${side}S対象`));
      if (zi < 0) continue;
      const tgt = st.field.signi[zi]!.at(-1)!;
      st.field.cheer = tgt;
      st.field.cheer_down = !!st.field.signi_down?.[zi];
      st.field.cheer_frozen = !!st.field.signi_frozen?.[zi];
      // 🆕§5.3 `O-540`＝付いている【チャーム】【アクセ】もチアゾーンの置き場（添字3）へ運ぶ。
      if (st.field.signi_charms?.[zi]) { st.field.signi_charms[3] = st.field.signi_charms[zi]; st.field.signi_charms[zi] = null; }
      if (st.field.signi_acce?.[zi]) { st.field.signi_acce[3] = st.field.signi_acce[zi]; st.field.signi_acce[zi] = null; }
      st.field.signi = st.field.signi.map(z => (z && z.includes(sourceNum) ? z : null));
      break;   // 1体だけ（チアゾーンは1体まで）
    }
  }
  for (const [side, st] of [['自', ownerState], ['相', otherState]] as const) {
    if (variant === 'assist') {
      const [l, r] = assistCards.slice(side === '自' ? 0 : 2);
      st.field.assist_lrig_l = [l]; st.field.assist_lrig_r = [r];
      labels.set(l, `${side}アシスト左`); labels.set(r, `${side}アシスト右`);
    }
    if (variant === 'full' || variant === 'assist') {
      st.field.signi = st.field.signi.map((z, i) => (z && z.length ? z : [take(`${side}S満${i}`)]));
      while (st.energy.length < 10) st.energy.push(take(`${side}エナ満${st.energy.length + 1}`));
    } else if (variant === 'empty') {
      const keep = (arr: string[]) => arr.filter(n => n === sourceNum);
      st.hand = keep(st.hand);
      st.trash = keep(st.trash);
      st.energy = [];
      st.deck = st.deck.slice(0, 1);
    } else if (variant === 'nofield' && side === '自') {
      // 🆕R6-1（2026-09-16）＝「自分の〈X〉をトラッシュに置く。そうした場合」の**失敗経路**を踏ませる（`O-398` 型）。
      //   基本・満杯・枯渇は、効果が対象にするシグニを必ず場に置くので、できなかった場合の後続が一度も観測されなかった。
      //   ⚠**自分側だけ**を空にする＝相手の場まで空にすると「対戦相手のシグニ１体を対象とし」の対象宣言で打ち切られ、
      //     失敗経路に届かない（`WX22-001-E2` で実測）。
      st.field.signi = st.field.signi.map(z => (z && z.includes(sourceNum) ? z : null));
    }
  }

  let trigger = sourceNum;
  if (variant === 'rich' || variant === 'open') {
    // 効果データの中のフィルタを、使われ方（場／下／それ以外）ごとに集める
    const filters = new Map<string, { f: TargetFilter; where: 'field' | 'under' | 'card' }>();
    (function scan(v: unknown, key: string, path: string): void {
      if (Array.isArray(v)) { v.forEach(x => scan(x, key, path)); return; }
      if (!v || typeof v !== 'object') return;
      const o = v as { story?: unknown; cardName?: unknown };
      const isFilter = /filter$/i.test(key);
      if (isFilter ? Object.keys(v).length > 0 : (typeof o.story === 'string' || typeof o.cardName === 'string')) {
        const f = (isFilter ? v : { ...(typeof o.story === 'string' ? { story: o.story } : {}), ...(typeof o.cardName === 'string' ? { cardName: o.cardName } : {}) }) as TargetFilter;
        const where = /under/i.test(path) ? 'under' : /field|"?SIGNI"?$/i.test(path) ? 'field' : 'card';
        filters.set(where + JSON.stringify(f), { f, where });
      }
      const t = (v as { type?: unknown }).type;
      for (const [k, x] of Object.entries(v)) scan(x, k, `${path}/${k}${t === 'SIGNI' ? '/SIGNI' : ''}`);
    })(eff.action, '', '');
    let clones = 0;
    /** フィルタに合う札を n 枚（レベルが散らばるように選ぶ。名前の指定で足りなければ同名の2枚目を作る） */
    const pick = (f: TargetFilter, n: number, pool = mainPool): string[] => {
      const full = { ...staticPart(f), ...(f.hasIcon ? { hasIcon: f.hasIcon } : {}) } as TargetFilter;
      if (f.colorMatchesLrig && !full.color) full.color = [...lrigColor][0];
      const out: string[] = [];
      const free = f.level === undefined && f.cardName === undefined;
      for (let i = 0; i < n; i++) {
        const lv = free ? { ...full, level: 1 + (i % 4) } as TargetFilter : full;
        const cn = firstFit(lv, pool).find(n => !used.has(n)) ?? firstFit(full, pool).find(n => !used.has(n));
        if (cn) { used.add(cn); out.push(cn); continue; }
        const twin = f.cardName !== undefined ? firstFit(full, pool)[0] : undefined;
        if (!twin) break;
        const id = `${twin}~${++clones}`;
        if (!cardMap.has(id)) cardMap.set(id, { ...cardMap.get(twin)!, CardNum: id });
        used.add(id); out.push(id);
      }
      return out;
    };
    const put = (zone: string[], label: string, f: TargetFilter, n: number, top = false, pool = mainPool) => {
      for (const cn of pick(f, n, pool)) { labels.set(cn, `${label}${labels.size}`); if (top) zone.unshift(cn); else zone.push(cn); }
    };
    const list = [...filters.values()];
    // 場に置く札は先に取っておく（手札・トラッシュの用意で合う札を使い切ると、場の対象がいなくなる）
    const costFilter0 = list.filter(x => x.where === 'field').at(-1);
    const costFilter = costFilter0 && /"same":"level"/.test(JSON.stringify(eff.action)) ? { ...costFilter0, f: { ...costFilter0.f, level: 2 } as TargetFilter } : costFilter0;
    const fieldPicks = costFilter ? pick(costFilter.f, 2, signiPool) : [];
    for (const [side, st] of [['自', ownerState], ['相', otherState]] as const) {
      for (const { f } of list) {
        put(st.hand, `${side}手札用意`, f, side === '自' ? 6 : 1);
        put(st.energy, `${side}エナ用意`, f, side === '自' ? 4 : 1);
        put(st.trash, `${side}トラッシュ用意`, f, side === '自' ? 10 : 1);
      }
      for (const c of COLORS) for (let i = 0; i < 4; i++) st.energy.push(takeColor(`${side}エナ${c}${i + 2}`, c));
      put(st.lrig_trash, `${side}ルリグトラッシュのアーツ`, { cardType: 'アーツ' } as TargetFilter, 6, false, lrigPool);
      for (const c of COLORS) put(st.lrig_deck, `${side}ルリグデッキ${c}アーツ`, { cardType: 'アーツ', color: c } as TargetFilter, 1, false, lrigPool);
      const lrigs = [...cardMap.values()].filter(c => c.Type === 'ルリグ' && !used.has(c.CardNum) && c.CardNum !== lrigCard).slice(0, 5).map(c => c.CardNum);
      lrigs.forEach((n, i) => { used.add(n); labels.set(n, `${side}ルリグの下${i + 1}`); });
      st.field.lrig = [...lrigs, ...st.field.lrig];
      st.coins = 5;
      if (side === '相') st.field.signi = st.field.signi.map((z, i) => (z && z.length ? z : [take(`相S満${i}`)]));
    }
    // 場まわり＝場のシグニを数える・場から支払う効果のために、効果元のほかの2ゾーンへ合うシグニを置く
    const f0 = ownerState.field, f1 = otherState.field;
    const src = f0.signi.findIndex(z => z?.at(-1) === sourceNum);
    if (variant === 'open') f0.signi = f0.signi.map(z => (z?.includes(sourceNum) ? z : null));
    else if (costFilter) for (const z of [0, 1, 2]) {
      if (z === src || (labels.get(f0.signi[z]?.at(-1) ?? '') ?? '').startsWith('自S対象')) continue;
      const cn = fieldPicks.shift();
      if (cn) { labels.set(cn, `自S用意${z}`); f0.signi[z] = [cn]; }
    }
    // 効果元の下に4枚・自分のトラップ・相手のウィルス・両者のチャーム・キー
    if (src >= 0) {
      const under = list.filter(x => x.where === 'under').flatMap(x => pick(x.f, 4));
      under.forEach((n, i) => labels.set(n, `自S下用意${i + 1}`));
      f0.signi[src] = [...under, ...(under.length ? [] : [take('自S下1'), take('自S下2'), take('自S下3')]), ...f0.signi[src]!];
    }
    f0.signi_traps = [take('自トラップ0'), take('自トラップ1'), null];
    f0.signi_charms = [take('自チャーム0'), f0.signi_charms?.[1] ?? null, f0.signi_charms?.[2] ?? null];
    f1.signi_virus = [1, 1, 1];
    f1.signi_charms = [take('相チャーム0'), f1.signi_charms?.[1] ?? null, null];
    const key = [...cardMap.values()].find(c => c.Type === 'キー' && c.CardNum !== sourceNum)?.CardNum;
    if (key) { f0.key_piece = key; labels.set(key, '自キー'); }
    const [al, ar] = assistCards;
    if (!f0.assist_lrig_l?.length) { f0.assist_lrig_l = [al]; labels.set(al, '自アシスト左'); }
    f0.assist_lrig_r = [ar]; labels.set(ar, '自アシスト右');
    if (variant === 'open') {
      const text = srcCardForZone ? abilityBlockTextOf(srcCardForZone, String(e.effectId ?? '').replace(/\+\d+$/, '')) : '';
      // 「〜がアタックしたとき」＝アタックしたシグニ（正面は空き）／「出たとき・バニッシュされたとき」＝きっかけのシグニ
      if (/対戦相手のシグニ１体がアタックした|正面に[^。]*シグニ１体が出た/.test(text)) trigger = f1.signi[1]?.at(-1) ?? sourceNum;
      if (/エナゾーンから(?:この|そのシグニを場)|エナゾーンにあるこの/.test(text) && src >= 0) {
        if (/そのシグニを場/.test(text)) { const t = pick({ cardType: 'シグニ', level: 1 } as TargetFilter, 1)[0]; if (t) { labels.set(t, '自きっかけ'); ownerState.energy.push(t); trigger = t; } }
        else { f0.signi[src] = null; ownerState.energy.push(sourceNum); }
      }
      if (/トラッシュに置かれたとき|捨て(?:た|られた)とき/.test(text) && /この(?:カード|シグニ)が/.test(text) && src >= 0) { f0.signi[src] = null; ownerState.trash.push(sourceNum); }
      f0.signi_seeds = [null, take('自シード'), null];
      // 相手の場＝効果元と同じ色のシグニ・印刷と違うパワー・このターンに出たシグニ・とても小さいパワー
      const srcColor = srcCardForZone?.Color?.[0];
      const same = srcColor && COLORS.includes(srcColor as never) ? pick({ cardType: 'シグニ', color: srcColor } as TargetFilter, 1, signiPool)[0] : undefined;
      if (same) { labels.set(same, '相S同色'); f1.signi[2] = [same]; }
      const tops = f1.signi.flatMap(z => z?.at(-1) ?? []);
      otherState.signi_placed_origin_this_turn = tops.map(n => `${n}:hand`);
      otherState.temp_power_mods = tops.map((n, i) => ({ cardNum: n, delta: i === 1 ? 1000 : 1000 - (parseInt(cardMap.get(n)?.Power ?? '0', 10) || 0) }));
      // 打ち消せるスペルが1枚、使われている途中
      const spell = pick({ cardType: 'スペル' } as TargetFilter, 1)[0];
      if (spell) labels.set(spell, '相使用中のスペル');
      if (spell) otherState.counterable_spell_this_turn = { cardNum: spell, costTotal: 0, place: 'trash' };
    }
    // デッキの上は、効果が最後に見る条件（公開した札の種類）に合う札を並べる
    for (const { f } of [...list].reverse()) put(ownerState.deck, '自デッキ上用意', f, 2, true);
  }

  if (variant === 'cmr' || variant === 'hellb') {
    const decl = variant === 'cmr' ? 'WX05-022' : 'WX12-023';
    const zi = otherState.field.signi.findIndex(z => !z || !z.length);
    otherState.field.signi[zi >= 0 ? zi : 2] = [decl];
    labels.set(decl, variant === 'cmr' ? '相Ｃ・Ｍ・Ｒ' : '相ヘルボロス');
  }
  const ctx = {
    ownerState, otherState, cardMap: cardMap as Map<string, CardData>,
    ...(variant === 'cmr' ? { isOwnerTurn: true } : {}),
    logs: [] as string[], sourceCardNum: sourceNum, triggeringCardNum: trigger, currentPhase: 'MAIN',
    ...(variant === 'open' ? { effectivePowers: calcFieldPowers(ownerState, otherState, true, effectsMap, cardMap as Map<string, CardData>, 'MAIN') } : {}),
    // 実アプリ（BattleScreen）は AUTO 収集も pending 再開も effectId を ctx に載せる。
    // ここで落とすと resume 経路だけ「どの能力ブロックから来たか」を見失い、
    // §6.4 O-20 のブロック限定読みがカード全文へフォールバックする＝ハーネスだけ旧挙動になる。
    sourceEffectId: eff.effectId,
  } as unknown as ExecCtx;
  return { ctx, labels };
}

// ── ② 盤面スナップショット & 差分器 ──
type Snapshot = {
  loc: Map<string, string>;              // instanceId → 位置ラベル（"自hand" 等）
  dup: Map<string, string>;              // 🆕R6-1 I1＝2か所以上に居る instanceId → 「位置A / 位置B」
  power: Map<string, number>;            // instanceId → temp_power_mods 合計
  level: Map<string, number>;            // instanceId → temp_level_mods 合計（LEVEL_MODIFY）
  flags: Map<string, string>;            // instanceId → 状態フラグ（凍結/ダウン/ウィルス/血晶/クロス/チャーム/アクセ）
  kw: Map<string, string>;               // instanceId → 付与キーワード
  blocked: { 自: string; 相: string };   // player-level 行動制限（blocked_actions + blocked_card_names + 付与）
  coins: { 自: number; 相: number };
  // 上で個別に扱わない PlayerState キー（予約・置換・状態フラグ）＝キー → JSON
  misc: { 自: Map<string, string>; 相: Map<string, string> };
  decks: { 自: string[]; 相: string[] };
  // 🆕R6-0 ①＝(消滅) の行に「state のどのキーにまだ名前が残っているか」を添えるための生の state
  raw: { 自: unknown; 相: unknown };
};

// snapshot が個別に読むキー（これ以外は misc として丸ごと比較する）
const SNAP_HANDLED_KEYS = new Set([
  'deck', 'hand', 'life_cloth', 'trash', 'lrig_trash', 'energy', 'bonds', 'field', 'lrig_deck', 'coins',
  'temp_power_mods', 'power_mods_until_opp_turn', 'temp_level_mods', 'keyword_grants', 'keyword_grants_until_opp_turn',
  'blocked_actions', 'blocked_card_names', 'blocked_card_names_game', 'field_keyword_grants_active',
  'lrig_granted_auto_effects', 'granted_effects', 'lrig_abilities_disabled',
  // 位置として上で追跡する（misc にも出すと同じ移動が2行になる）
  'excluded', 'facedown_lrig_zone_cards', 'pending_crashed_cards',
]);

function snapshot(ctx: ExecCtx): Snapshot {
  const loc = new Map<string, string>();
  const power = new Map<string, number>();
  const level = new Map<string, number>();
  const flags = new Map<string, string>();
  const kw = new Map<string, string>();
  const blocked: Record<'自' | '相', string> = { 自: '', 相: '' };
  const misc = { 自: new Map<string, string>(), 相: new Map<string, string>() };
  const dup = new Map<string, string>();
  const put =(id: string | null | undefined, where: string) => {
    if (!id) return;
    const prev = loc.get(id);
    // 同じ置き場（スタックの上下・デッキ添字違い）は二重存在ではない
    const base = (w: string) => w.replace(/\[\d+\]/, '').replace(/\((上|下)\)$/, '');
    if (prev !== undefined && base(prev) !== base(where)) dup.set(id, `${dup.get(id) ?? prev} / ${where}`);
    loc.set(id, where);
  };
  for (const [side, st] of [['自', ctx.ownerState], ['相', ctx.otherState]] as const) {
    const s = st as PlayerState;
    s.deck.forEach((id, i) => put(id, `${side}デッキ[${i}]`));
    s.hand.forEach(id => put(id, `${side}手札`));
    s.life_cloth.forEach(id => put(id, `${side}ライフ`));
    s.trash.forEach(id => put(id, `${side}トラッシュ`));
    s.lrig_trash.forEach(id => put(id, `${side}ルリグトラッシュ`));
    s.energy.forEach(id => put(id, `${side}エナ`));
    (s.bonds ?? []).forEach(id => put(id, `${side}ボンド`));
    s.field.lrig.forEach(id => put(id, `${side}ルリグ`));
    // 🆕2026-12-04＝センタールリグのダウン・凍結も差分に出す（旧＝出なかった＝「ルリグをアップ／凍結」の効果が常に「盤面変化なし」に見えた）。
    { const lt = s.field.lrig.at(-1); const lf = [s.field.lrig_frozen && '凍結', s.field.lrig_down && 'ダウン'].filter(Boolean).join(','); if (lt && lf) flags.set(lt, lf); }
    s.field.signi.forEach((stack, z) => {
      (stack ?? []).forEach((id, d) => put(id, `${side}シグニ${z}${d === (stack!.length - 1) ? '(上)' : '(下)'}`));
      const top = stack?.at(-1); if (!top) return;
      const fl: string[] = [];
      if (s.field.signi_frozen?.[z]) fl.push('凍結');
      if (s.field.signi_down?.[z]) fl.push('ダウン');
      if (s.field.signi_virus?.[z]) fl.push('ウィルス');
      if (s.field.signi_armor?.[z]) fl.push('血晶');
      if (s.field.cross_state?.[z]) fl.push('クロス');
      if (s.field.signi_charms?.[z]) fl.push('チャーム有');
      if (s.field.signi_acce?.[z]) fl.push('アクセ有');
      if (fl.length) flags.set(top, fl.join(','));
    });
    (s.field.assist_lrig_l ?? []).forEach(id => put(id, `${side}アシストL`));
    (s.field.assist_lrig_r ?? []).forEach(id => put(id, `${side}アシストR`));
    for (const [lst, dn, fz] of [[s.field.assist_lrig_l, s.field.assist_lrig_l_down, s.field.assist_lrig_l_frozen], [s.field.assist_lrig_r, s.field.assist_lrig_r_down, s.field.assist_lrig_r_frozen]] as const) {
      const at = lst?.at(-1); const af = [fz && '凍結', dn && 'ダウン'].filter(Boolean).join(','); if (at && af) flags.set(at, af);
    }
    put(s.field.check, `${side}チェック`);
    (s.field.check_rest ?? []).forEach(id => put(id, `${side}チェック`));
    put(s.field.key_piece, `${side}キー`);
    (s.field.key_piece_extra ?? []).forEach(id => put(id, `${side}キー`));
    (s.field.free_zone ?? []).forEach(id => put(id, `${side}フリー`));
    put(s.field.cheer, `${side}チア`);
    (s.field.cheer_under ?? []).forEach(id => put(id, `${side}チア下`));   // 🆕§5.3 `O-542`(b)
    if (s.field.cheer) {
      const cf = [s.field.cheer_frozen ? '凍結' : '', s.field.cheer_down ? 'ダウン' : ''].filter(Boolean).join(',');
      if (cf) flags.set(s.field.cheer, cf);
    }
    (s.field.beat_zone ?? []).forEach(id => put(id, `${side}ビート`));
    (s.field.signi_traps ?? []).forEach((id, z) => put(id, `${side}トラップ${z}`));
    (s.field.signi_soul ?? []).forEach((id, z) => put(id, `${side}ソウル${z}`));
    // ⚠`puppet_signi` は置き場ではなく「場に居るシグニが傀儡状態」という印（本体は `field.signi` に居る）＝位置として数えない（R6-1 I1 の偽陽性12件）。
    // 🆕R6-0 ①（2026-09-16）＝位置の死角をふさぐ。ここに無い置き場へ動いたカードは差分に「(消滅)」と出て、
    //   ハーネスの死角と実バグ（`O-524`）が区別できなかった（`round6/vanish_all_cards.txt` の108行）。
    (s.field.signi_charms ?? []).forEach((id, z) => put(id, `${side}チャーム${z}`));
    (s.field.signi_acce ?? []).forEach((ids, z) => (ids ?? []).forEach(id => put(id, `${side}アクセ${z}`)));
    (s.field.signi_facedown_attached ?? []).forEach((ids, z) => (ids ?? []).forEach(id => put(id, `${side}裏向き付け${z}`)));
    (s.field.signi_magic_boxes ?? []).forEach((id, z) => put(id, `${side}マジックボックス${z}`));
    (s.field.signi_seeds ?? []).forEach((id, z) => put(id, `${side}シード${z}`));
    (s.field.facedown_signi ?? []).forEach((id, z) => put(id, `${side}裏向きシグニ${z}`));
    Object.values(s.field.trap_under ?? {}).flat().forEach(id => put(id, `${side}トラップの下`));
    (s.field.facedown_under ?? []).forEach((ids, z) => (ids ?? []).forEach(id => put(id, `${side}裏向きシグニの下${z}`)));
    (s.excluded ?? []).forEach(id => put(id, `${side}除外`));
    (s.lrig_deck ?? []).forEach(id => put(id, `${side}ルリグデッキ`));
    (s.facedown_lrig_zone_cards ?? []).forEach(id => put(id, `${side}ルリグゾーン裏向き`));
    // ライフクロスのクラッシュはバースト処理待ちの控え（`BattleScreen` が手札へ送る）＝ハーネスでは最終位置として扱う。
    (s.pending_crashed_cards ?? []).forEach(id => { if (!loc.has(id)) put(id, `${side}クラッシュ待ち`); });
    for (const m of (s.temp_power_mods ?? [])) power.set(m.cardNum, (power.get(m.cardNum) ?? 0) + m.delta);
    for (const m of (s.power_mods_until_opp_turn ?? [])) power.set(m.cardNum, (power.get(m.cardNum) ?? 0) + m.delta);
    for (const m of ((s as unknown as { temp_level_mods?: { cardNum: string; delta: number }[] }).temp_level_mods ?? [])) level.set(m.cardNum, (level.get(m.cardNum) ?? 0) + m.delta);
    for (const [id, kws] of Object.entries(s.keyword_grants ?? {})) if (kws.length) kw.set(id, [...kws].sort().join(','));
    for (const [id, kws] of Object.entries(s.keyword_grants_until_opp_turn ?? {})) if (kws.length) kw.set(id, [...(kw.get(id)?.split(',') ?? []), ...kws].sort().join(','));
    const sx = s as unknown as Record<string, unknown>;
    const lrigGrants = (sx.lrig_granted_auto_effects as unknown[] | undefined)?.length ?? 0;
    // 🔴2026-12-04＝`granted_effects` は配列ではなく「カード番号 → 付与した能力」の対応表＝旧 `.length` は常に undefined→0 で、
    //   **シグニへの能力付与は一度も差分に出ていなかった**（ログだけ出て「盤面変化なし」に見えた）。
    const grantCount = (v: unknown): number => Array.isArray(v) ? v.length
      : v && typeof v === 'object' ? Object.values(v as Record<string, unknown[]>).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0) : 0;
    const signiGrants = grantCount(sx.granted_effects) + grantCount(sx.granted_effects_until_opp_turn);
    blocked[side] = [
      ...(s.blocked_actions ?? []), ...(s.blocked_card_names ?? []), ...(s.blocked_card_names_game ?? []),
      ...(s.field_keyword_grants_active ?? []).map(k => `全付与:${k}`),
      lrigGrants ? `ルリグ付与能力x${lrigGrants}` : '',
      signiGrants ? `シグニ付与能力x${signiGrants}` : '',
      sx.lrig_abilities_disabled ? 'ルリグ能力無効' : '',
    ].filter(Boolean).sort().join('|');
    for (const [k, v] of Object.entries(sx)) {
      // 履歴の記録係（ドロー枚数・直前の移動など）は効果の意味ではないので出さない
      if (SNAP_HANDLED_KEYS.has(k) || /^(last_|cards_drawn_)|_just$/.test(k) || v === undefined || v === null || v === false) continue;
      if (Array.isArray(v) && v.length === 0) continue;
      if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
      misc[side].set(k, JSON.stringify(v));
    }
  }
  return {
    loc, dup, power, level, flags, kw, blocked, misc,
    coins: { 自: ctx.ownerState.coins, 相: ctx.otherState.coins },
    decks: { 自: [...ctx.ownerState.deck], 相: [...ctx.otherState.deck] },
    raw: { 自: ctx.ownerState, 相: ctx.otherState },
  };
}

/** 位置ラベルの側（自/相）を判定して owner違いを強調するための小道具 */
const sideOf = (where: string) => where.startsWith('自') ? '自' : where.startsWith('相') ? '相' : '?';

/**
 * (消滅) の補足＝位置として追跡していない state のキーに id が残っていれば `［残存: 自.key］` を返す。
 * ⚠残っているのが**参照**（予約・記録）なのか**置き場**なのかはキー名で読む＝置き場なら snapshot へ足す。
 */
function ghostKeys(snap: Snapshot, id: string): string {
  const hits: string[] = [];
  for (const side of ['自', '相'] as const) {
    (function walk(o: unknown, path: string) {
      if (hits.length > 3) return;
      if (typeof o === 'string') { if (o === id) hits.push(`${side}.${path}`); return; }
      if (!o || typeof o !== 'object') return;
      for (const [k, v] of Object.entries(o)) walk(v, path ? (Array.isArray(o) ? path : `${path}.${k}`) : k);
    })(snap.raw[side], '');
  }
  return hits.length ? `［残存: ${[...new Set(hits)].join(', ')}］` : '';
}

function diffBoard(before: Snapshot, after: Snapshot, labels: Map<string, string>): string[] {
  const lines: string[] = [];
  const lbl = (id: string) => labels.get(id) ?? id;
  // 0) 二重存在（解決後に新しく2か所へ居るようになったカード）
  for (const [id, where] of after.dup) if (before.dup.get(id) !== where) lines.push(`  ⚠二重存在 ${lbl(id)}: ${where}`);
  // 1) カード移動
  const allIds = new Set([...before.loc.keys(), ...after.loc.keys()]);
  const moves: { id: string; from: string; to: string }[] = [];
  for (const id of allIds) {
    const from = before.loc.get(id) ?? '(不在)';
    const to = after.loc.get(id) ?? `(消滅)${ghostKeys(after, id)}`;
    // ゾーン内の並び替え（デッキ index 変化）はノイズなので基底ゾーン名で比較
    const base = (w: string) => w.replace(/\[\d+\]/, '').replace(/\((上|下)\)$/, '');
    if (base(from) !== base(to)) moves.push({ id, from, to });
  }
  // デッキに残ったカードの**相対順**の変化（上から抜けた分の添字ずれは変化と数えない）。
  // 1枚を一番上／一番下へ動かしただけならそう書き、それ以外は「並びが変わった」に畳む。
  for (const side of ['自', '相'] as const) {
    const bothIn = new Set(after.decks[side].filter(id => before.decks[side].includes(id)));
    const b = before.decks[side].filter(id => bothIn.has(id));
    const a = after.decks[side].filter(id => bothIn.has(id));
    if (b.join() === a.join()) continue;
    const moved = b.find(id => { const rest = b.filter(x => x !== id); return [id, ...rest].join() === a.join() || [...rest, id].join() === a.join(); });
    if (moved) lines.push(`  ${lbl(moved)}: ${side}デッキ[${before.decks[side].indexOf(moved)}] → ${side}デッキの一番${a[0] === moved ? '上' : '下'}`);
    else lines.push(`  ${side}デッキの並びが変わった（残り${a.length}枚）`);
  }
  for (const m of moves.sort((a, b) => lbl(a.id).localeCompare(lbl(b.id)))) {
    const cross = sideOf(m.from) !== sideOf(m.to) && sideOf(m.from) !== '?' && sideOf(m.to) !== '?';
    lines.push(`  ${cross ? '⚠側跨ぎ ' : ''}${lbl(m.id)}: ${m.from} → ${m.to}`);
  }
  // 2) パワー修正
  const pIds = new Set([...before.power.keys(), ...after.power.keys()]);
  for (const id of pIds) {
    const d = (after.power.get(id) ?? 0) - (before.power.get(id) ?? 0);
    if (d !== 0) lines.push(`  ${lbl(id)}: パワー${d > 0 ? '+' : ''}${d}`);
  }
  // 2.5) レベル修正（LEVEL_MODIFY）
  const lIds = new Set([...before.level.keys(), ...after.level.keys()]);
  for (const id of lIds) {
    const d = (after.level.get(id) ?? 0) - (before.level.get(id) ?? 0);
    if (d !== 0) lines.push(`  ${lbl(id)}: レベル${d > 0 ? '+' : ''}${d}`);
  }
  // 3) 状態フラグ（凍結/ダウン/ウィルス等）
  const fIds = new Set([...before.flags.keys(), ...after.flags.keys()]);
  for (const id of fIds) {
    const b = before.flags.get(id) ?? '', a = after.flags.get(id) ?? '';
    if (b !== a) lines.push(`  ${lbl(id)}: 状態[${b || 'なし'}]→[${a || 'なし'}]`);
  }
  // 4) 付与キーワード
  const kIds = new Set([...before.kw.keys(), ...after.kw.keys()]);
  for (const id of kIds) {
    const b = before.kw.get(id) ?? '', a = after.kw.get(id) ?? '';
    if (b !== a) lines.push(`  ${lbl(id)}: 付与[${b || 'なし'}]→[${a || 'なし'}]`);
  }
  // 5) 行動制限（player-level）
  for (const side of ['自', '相'] as const) {
    if (before.blocked[side] !== after.blocked[side]) lines.push(`  ${side}制限: [${before.blocked[side] || 'なし'}]→[${after.blocked[side] || 'なし'}]`);
  }
  // 6) コイン
  for (const side of ['自', '相'] as const) {
    const d = after.coins[side] - before.coins[side];
    if (d !== 0) lines.push(`  ${side}コイン: ${d > 0 ? '+' : ''}${d}`);
  }
  // 7) その他の状態キー（予約・置換・フラグ）。カード番号はラベルに読み替える。
  const relabel = (s: string) => s.replace(/"([A-Za-z0-9]+-[A-Za-z0-9-]+(?:#\d+)?)"/g, (m, id) => labels.has(id) ? `"${labels.get(id)}"` : m);
  const clip = (s: string) => s.length > 240 ? s.slice(0, 240) + '…' : s;
  for (const side of ['自', '相'] as const) {
    const keys = new Set([...before.misc[side].keys(), ...after.misc[side].keys()]);
    for (const k of [...keys].sort()) {
      const b = before.misc[side].get(k), a = after.misc[side].get(k);
      if (b !== a) lines.push(`  ${side}状態 ${k}: ${b ? clip(relabel(b)) : 'なし'} → ${a ? clip(relabel(a)) : 'なし'}`);
    }
  }
  return lines;
}

// ── 選択の台本（`--prompts`・2026-12-25・`npm run census:prompts` の入力）──
//   🔑ログと盤面差分は「結果」しか映さない＝**誰に・何を・何枚・断れる形で・どの順番で選ばせたか**はここでしか見えない。
//   engine の選択はすべて `PendingInteractionDef` を通る（画面も CPU も同じデータに答える）ので、画面を開かずに全部記録できる。
//   ⚠コストの支払い画面（エナ・アーツ・グロウ・ガード）はここを通らない＝映らない。
export type PromptRec = { t: string; who: '自' | '相'; n?: number; opt?: boolean; upTo?: boolean; zones?: string[]; cands?: string[]; picked?: string[]; opts?: string[]; then?: string; scope?: string; declare?: boolean };
const PROMPTS = args.includes('--prompts');
let promptLog: PromptRec[] = [];
// 🆕`--ui-json <file>`（`npm run census:promptui` の入力）＝画面に渡す選択データと、そのときの両者の盤面を丸ごと書き出す（1行1件）。
//   続き（continuation）と選択肢の中身は画面が読まないので落とす。同じ効果で同じ選択は1回だけ。
const UI_JSON = argVal('--ui-json');
const uiSeen = new Set<string>();
const uiLines: string[] = [];
let uiEffect = { id: '', card: '' };
function recordPromptUi(p: Record<string, unknown>, st: ExecResult) {
  const { continuation: _c, afterAction: _a, declarePreview: _d, ...rest } = p;
  const pending = { ...rest, ...(p.options ? { options: (p.options as Record<string, unknown>[]).map(({ action, ...o }) => ({ ...o, action: { type: (action as { type?: string } | undefined)?.type } })) } : {}) };
  const key = `${uiEffect.id}|${JSON.stringify(pending)}`;
  if (uiSeen.has(key)) return;
  uiSeen.add(key);
  uiLines.push(JSON.stringify({ effectId: uiEffect.id, card: uiEffect.card, src: st.abilitySource, pending, own: st.ownerState, opp: st.otherState }));
}
function recordPrompt(p: Record<string, unknown>, st: ExecResult, ctx: ExecCtx) {
  const loc = snapshot({ ...ctx, ownerState: st.ownerState, otherState: st.otherState } as ExecCtx).loc;
  const ids = (p.candidates ?? p.visibleCards ?? p.cards ?? p.targets ?? p.signiNums) as string[] | undefined;
  const zone = (id: string) => (loc.get(id) ?? '(不在)').replace(/\[\d+\]|\d+|\((上|下)\)$/g, m => m === '(下)' ? '(下)' : '');
  const rec: PromptRec = { t: p.type as string, who: p.opponentResponds || p.leaveSubstituteAsk ? '相' : '自' };
  const n = p.count ?? p.maxPick; if (n !== undefined) rec.n = n as number;
  if (p.optional !== undefined) rec.opt = !!p.optional;
  if (p.upTo) rec.upTo = true;
  if (ids) { rec.zones = [...new Set(ids.map(zone))]; rec.cands = ids.map(choiceLabel); }
  if (p.options) rec.opts = (p.options as { id: string; label?: string; available?: boolean }[]).map(o => `${o.label ?? o.id}${o.available === false ? '(不可)' : ''}`);
  if (p.thenAction) rec.then = (p.thenAction as { type: string }).type;
  if (p.targetScope) rec.scope = p.targetScope as string;
  if (p.declareModeSlot || p.declareSpellSig) rec.declare = true;
  promptLog.push(rec);
}

// 🆕`--routes <file>`（`npm run census:routes` の入力）＝**分かれ道を1つずつ切り替えて全部通す**。
//   分かれ道＝条件の成否／選択肢／断れる選択（0枚・全部）／探す枚数。答えの列（script）を決めて実行し、
//   先に進んで見つかった分かれ道の「まだ選んでいない側」を次の列として積む。
const ROUTES = argVal('--routes');
const ROUTE_CAP = 80;
type Decision = { key: string; label: string; n: number; pick: number };
let routeScript: number[] | null = null;
let decisions: Decision[] = [];
/** 分かれ道で選ぶ番号を返す（`--routes` でなければ `fallback`）。alts＝選べる側の表示名。 */
function decide(key: string, alts: string[], fallback = 0): number {
  if (!routeScript) return fallback;
  if (alts.length < 2) return 0;
  const pick = Math.min(routeScript[decisions.length] ?? 0, alts.length - 1);
  decisions.push({ key, label: alts[pick], n: alts.length, pick });
  return pick;
}

// ── オートパイロット（smokeTest から流用）──
function autopilot(first: ExecResult, baseCtx: ExecCtx, choices: string[] = []): { status: string; detail?: string; result: ExecResult } {
  let result = first;
  let steps = 0;
  let lastSig = ''; let sameN = 0;
  while (!result.done) {
    if (++steps > STEP_CAP) return { status: 'HANG', detail: `step>${STEP_CAP}`, result };
    const pending = (result as { pending: { type: string; [k: string]: unknown } }).pending;
    const p = pending as Record<string, unknown>;
    const sig = `${pending.type}:${JSON.stringify(p.candidates ?? (p.options as { id: string }[] | undefined)?.map(o => o.id) ?? p.cards ?? '')}`;
    if (sig === lastSig) { if (++sameN > 4) return { status: 'SKIP', detail: `autopilot loop: ${pending.type}`, result }; }
    else { lastSig = sig; sameN = 0; }
    // 🔴2026-12-04＝実機（`effectInteraction.ts`）と同じく、宣言した対象（`storedTargetCards`）を再開へ引き継ぐ。
    //   旧は渡しておらず、「対象を宣言 → 止まる → それに〜」の効果が試験でだけ空振りしていた（`lastProcessedCards` も 2026-12-26 から実機と同じく渡す）。
    const ctx: ExecCtx = { ...baseCtx, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs,
      storedTargetCards: result.storedTargetCards ?? baseCtx.storedTargetCards,
      ...(RESUME_CARRY === 'strip' ? {} : { lastProcessedCards: result.lastProcessedCards, lastProcessedCount: result.lastProcessedCount,
        lastLookTrashedCards: result.lastLookTrashedCards }),
      ...(RESUME_CARRY === 'zonestrip' && ['SELECT_ZONE', 'SELECT_SIGNI_ZONE', 'SELECT_VIRUS_ZONE', 'REARRANGE_SIGNI', 'ALLOCATE_POWER'].includes(pending.type)
        ? { storedTargetCards: undefined, triggeringCardNum: undefined, leftFieldUnderCards: undefined, sourceLeftZoneIdx: undefined, triggeringKeyword: undefined } : {}) };
    const zone = steps % 3;
    if (PROMPTS) recordPrompt(p, result, ctx);
    if (UI_JSON) recordPromptUi(p, result);
    try {
      switch (pending.type) {
        case 'SELECT_TARGET': {
          const cands = (p.candidates as string[]) ?? [];
          const max = Math.min((p.count as number) ?? 1, cands.length);
          const cnt = decide(`対象${steps}`, max > 0 && (p.optional || p.upTo) ? [`${max}枚選ぶ`, '選ばない'] : ['']) === 1 ? 0 : max;
          if (routeScript && p.selectionConstraint && cnt > 0) {
            // 画面と同じ制約（「それぞれレベルの異なる」など）を満たす組を、先頭から順に足して作る
            const c = p.selectionConstraint as Parameters<typeof satisfiesSelectionConstraint>[1];
            const loose = c && { ...c, minCount: undefined, minCountUnlessNone: undefined, totalLevelExact: undefined, totalPowerExact: undefined };
            let got: string[] = [];
            if (c?.totalLevelExact !== undefined || c?.totalPowerExact !== undefined || c?.same) {
              // 合計・同じ◯◯の指定＝組み合わせを順に試す（候補は先頭14枚まで）
              const pool = cands.slice(0, 14);
              for (let m = 1; m < 1 << pool.length && got.length === 0; m++) {
                const set = pool.filter((_, i) => m >> i & 1);
                if (set.length <= cnt && (p.optional || p.upTo || set.length === cnt) && (set.length > 1 || cnt === 1) && satisfiesSelectionConstraint(set, c, cardMap)) got = set;
              }
            } else
            for (const id of cands) if (got.length < cnt && satisfiesSelectionConstraint([...got, id], loose, cardMap)) got.push(id);
            choices.push(`対象選択 候補${cands.length}件から制約つきで${got.length}件`);
            result = resumeSelectTarget(got, pending as never, ctx); break;
          }
          choices.push(`対象選択 候補${cands.length}件[${cands.map(choiceLabel).join(', ')}]から${cnt}件: ${cands.slice(0, cnt).map(choiceLabel).join(', ')}`);
          result = resumeSelectTarget(cands.slice(0, cnt), pending as never, ctx); break;
        }
        case 'SEARCH': {
          const vis = (p.visibleCards as string[]) ?? [];
          const max = Math.min((p.maxPick as number) ?? 0, vis.length);
          const cnt = decide(`探す${steps}`, max > 0 ? [`${max}枚選ぶ`, '選ばない'] : ['']) === 1 ? 0 : max;
          choices.push(`探索 見える${vis.length}枚[${vis.map(choiceLabel).join(', ')}]から${cnt}枚: ${vis.slice(0, cnt).map(choiceLabel).join(', ')}`);
          result = resumeSearch(vis.slice(0, cnt), pending as never, ctx); break;
        }
        case 'CHOOSE': {
          const opts = (p.options as { id: string; label?: string; available?: boolean }[]) ?? [];
          const isSkip = (o: { id: string; label?: string }) => /skip|スキップ|しない|代わりに/i.test(o.label ?? '') || o.id === 'skip';
          const skip = opts.find(isSkip);
          const pick = CHOICE_MODE === 'accept'
            ? (opts.find(o => o.available !== false && !isSkip(o)) ?? skip ?? opts[0])
            : (skip ?? opts.find(o => o.available !== false) ?? opts[0]);
          // 🆕2026-12-04＝カード名の宣言（`namePool`）＝盤面パッチの指定 → 相手の場の先頭のシグニの名前で答える（実機は名前をそのまま渡す）。
          if (p.namePool) {
            const oppFirst = ctx.otherState.field.signi.flatMap(z => z ?? [])[0];
            const nm = patchDeclareName ?? (oppFirst ? cardMap.get(oppFirst.split('#')[0])?.CardName : undefined);
            if (!nm) return { status: 'SKIP', detail: 'CHOOSE namePool: 宣言する名前が無い', result };
            choices.push(`カード名の宣言 → 《${nm}》`);
            result = resumeChoose(nm, pending as never, ctx); break;
          }
          const open = opts.filter(o => o.available !== false);
          if (routeScript && open.length > 0) {
            const need = Math.min((p.count as number) ?? 1, open.length);
            const multi = need > 1 ? [open.slice(0, need).map(o => o.id)] : [];
            const none = p.upTo ? [[] as string[]] : [];
            const answers: (string | string[])[] = [...multi, ...open.map(o => o.id), ...none];
            const names = [...multi.map(ids => `${ids.length}つ選ぶ`), ...open.map(o => o.label ?? o.id), ...none.map(() => '1つも選ばない')];
            const i = decide(`選択${steps}`, names);
            choices.push(`選択肢[${opts.map(o => `${o.label ?? o.id}${o.available === false ? '(不可)' : ''}`).join(' / ')}] → 「${names[i]}」`);
            result = resumeChoose(answers[i], pending as never, ctx); break;
          }
          const forced = opts.find(o => patchChoose.includes(o.id) && o.available !== false);
          if (forced) {
            choices.push(`選択肢[${opts.map(o => o.label ?? o.id).join(' / ')}] → 「${forced.label ?? forced.id}」（盤面パッチの指定）`);
            result = resumeChoose(forced.id, pending as never, ctx); break;
          }
          if (!pick) return { status: 'SKIP', detail: 'CHOOSE no options', result };
          choices.push(`選択肢[${opts.map(o => `${o.label ?? o.id}${o.available === false ? '(不可)' : ''}`).join(' / ')}] → 「${pick.label ?? pick.id}」`);
          result = resumeChoose(pick.id, pending as never, ctx); break;
        }
        case 'LOOK_AND_REORDER': {
          const cards = (p.cards as string[]) ?? [];
          const n = p.trashCount === undefined ? cards.length : Math.min(p.trashCount as number, cards.length);
          const alts = [...(p.canTrash && !p.trashUpTo && p.trashCount !== undefined ? [] : ['そのまま戻す']), ...(p.canTrash ? [`${n}枚トラッシュへ`] : []), ...(p.destPosition === 'split_top_bottom' ? ['デッキの下へ'] : [])];
          const how = alts[decide(`並べ${steps}`, alts)];
          result = resumeLookAndReorder(cards, how.endsWith('トラッシュへ') ? cards.slice(0, n) : [], pending as never, ctx, how === 'デッキの下へ' ? cards : []); break;
        }
        case 'REVEAL_CARDS': result = resumeRevealCards(pending as never, ctx); break;
        case 'SELECT_ZONE': result = resumeSelectZone(zone, pending as never, ctx); break;
        case 'SELECT_SIGNI_ZONE': result = resumeSelectSigniZone(zone, pending as never, ctx); break;
        case 'SELECT_VIRUS_ZONE': result = resumeSelectVirusZone(sameN >= 3 ? null : zone, pending as never, ctx); break;
        case 'REARRANGE_SIGNI': {
          // engine の pending は候補を `signiNums` に積む（`signi`/`cards` だけを見ていたため swap が常に「行わなかった」になっていた）
          const arr = (p.signi as string[]) ?? (p.cards as string[]) ?? (p.signiNums as string[]) ?? [];
          choices.push(`シグニ配置（${(p.mode as string) ?? 'rearrange'}） 候補: ${arr.map(choiceLabel).join(', ')}`);
          const move = p.mode === 'swap' || p.mode === 'swap_pair' ? arr : [...arr].reverse();
          const keep = p.optional ? decide(`配置${steps}`, ['動かす', '動かさない']) === 1 : false;
          const side = p.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
          result = resumeRearrangeSigni(keep ? buildRearrangeSigniArrangement(null, p.mode as never, side.field.signi, side.field.signi_traps) : routeScript ? move : arr, pending as never, ctx); break;
        }
        case 'ALLOCATE_POWER': {
          // 🆕2026-12-04＝割り振りは対象へ均等（単位で切り捨て・余りは engine が先頭へ寄せる）。
          const tg = (p.targets as string[]) ?? [];
          const unit = Math.max(1, Math.abs((p.unit as number) || 1000));
          const each = Math.floor(Math.abs(p.total as number) / Math.max(1, tg.length) / unit) * unit;
          const alloc = Object.fromEntries(tg.map(t => [t, each]));
          choices.push(`パワー割り振り ${p.total} を ${tg.map(choiceLabel).join(', ')} へ各${each}`);
          result = resumeAllocatePower(alloc, pending as never, ctx); break;
        }
        default: return { status: 'SKIP', detail: `unhandled pending: ${pending.type}`, result };
      }
    } catch (e) {
      return { status: 'CRASH', detail: `[resume ${pending.type}] ${(e as Error).message}`, result };
    }
  }
  return { status: 'OK', result };
}

// ── トレース実行 ──
type Trace = { card: string; name: string; effectId: string; type: string; status: string; detail?: string; diff: string[]; logs: string[]; choices: string[]; board: string[]; prompts?: PromptRec[]; seen?: SeenHidden[] };
/** 非公開の領域から始まった札が、ログに名前で出たか（`censusRevealLog.mjs` が原文の「公開する／見る」と突き合わせる）。 */
type SeenHidden = { l: string; n: string; from: string; to: string; pub: boolean; own: boolean; /** 同名の別の札が公開の置き場に居る＝その札の名前かもしれない */ twin?: boolean };
function seenHidden(before: Snapshot, after: Snapshot, logs: string[], labels: Map<string, string>): SeenHidden[] {
  const names = [...before.loc.keys()].map(id => cardMap.get(id)?.CardName ?? '').filter(Boolean);
  return [...before.loc].flatMap(([id, from]) => {
    if (!/手札|デッキ|ライフ|チャーム|裏|トラップ|シード|ボックス/.test(from)) return [];
    const n = cardMap.get(id)?.CardName ?? '';
    if (!n) return [];
    const longer = names.filter(x => x !== n && x.includes(n));
    const hit = (l: string) => longer.reduce((s, x) => s.split(x).join(''), l).includes(n);
    const pub = logs.some(l => !isPrivateLogLine(l) && hit(l)), own = logs.some(l => isPrivateLogLine(l) && hit(l));
    const to = after.loc.get(id) ?? '';
    const base = (w: string) => w.replace(/\[\d+\]/, '');
    const twin = pub && [before.loc, after.loc].some(m => [...m].some(([o, w]) => o !== id && cardMap.get(o)?.CardName === n && !/手札|デッキ|ライフ|チャーム|裏|トラップ|シード|ボックス/.test(w)));
    return pub || own || base(to) !== base(from) ? [{ l: labels.get(id) ?? id, n, from, to, pub, own, ...(twin ? { twin } : {}) }] : [];
  });
}

// autopilot の選択ログでカード番号をラベルに読み替えるための現在シナリオのラベル表
let choiceLabels = new Map<string, string>();
// 🆕R6-0 ③＝候補は**全部**ラベルつきで出す（先頭から取った分だけでは「候補に原文の条件を満たさないカードが混ざる」が読めない）。
//   盤面に置いていないカード（ラベル無し）はカード名で出す。
const choiceLabel = (id: string): string => choiceLabels.get(id) ?? `《${cardMap.get(id)?.CardName ?? id}》`;

// 初期盤面を「ラベル=カード名(属性)」でゾーンごとに1行へ（round6 監査員が条件成立や対象の妥当性を判定するため）
function describeBoard(ctx: ExecCtx, labels: Map<string, string>): string[] {
  const desc = (id: string) => {
    const c = cardMap.get(id);
    if (!c) return labels.get(id) ?? id;
    const r = c as unknown as Record<string, string>;
    const icons = [
      r.Guard === '1' && 'ガードアイコン', r.LifeBurst === '1' && 'ライフバースト有',
      /【ライズ】/.test(c.EffectText ?? '') && 'ライズアイコン', r.Story && r.Story !== '-' && `ストーリー:${r.Story}`,
    ].filter(Boolean);
    const attrs = [c.Type, c.Level ? `Lv${c.Level}` : '', c.Power ? `パワー${c.Power}` : '', c.Color, c.CardClass, ...icons].filter(Boolean).join(' ');
    return `${labels.get(id) ?? '?'}=《${c.CardName}》(${attrs})`;
  };
  const out: string[] = [];
  for (const [side, st] of [['自分', ctx.ownerState], ['相手', ctx.otherState]] as const) {
    const s = st as PlayerState;
    s.field.signi.forEach((stack, z) => {
      if (!stack?.length) { out.push(`${side}シグニゾーン${z}: 空`); return; }
      const fl = [s.field.signi_frozen?.[z] && '凍結', s.field.signi_down?.[z] ? 'ダウン' : 'アップ', s.field.signi_virus?.[z] && 'ウィルス', s.field.signi_charms?.[z] && 'チャーム有', s.field.signi_acce?.[z] && 'アクセ有'].filter(Boolean).join(',');
      out.push(`${side}シグニゾーン${z}: ${desc(stack.at(-1)!)} [${fl}]${stack.length > 1 ? ` 下: ${stack.slice(0, -1).map(desc).join(', ')}` : ''}`);
    });
    // 🆕§5.3 `O-538`＝チアゾーン（「場」に含まれる・シグニゾーンではない）。空なら出さない。
    if (s.field.cheer) out.push(`${side}チアゾーン: ${desc(s.field.cheer)} [${s.field.cheer_down ? 'ダウン' : 'アップ'}]`);
    out.push(`${side}ルリグ: ${s.field.lrig.map(desc).join(', ') || '空'}`);
    out.push(`${side}手札(${s.hand.length}): ${s.hand.map(desc).join(', ')}`);
    out.push(`${side}デッキ(${s.deck.length}・上から): ${s.deck.slice(0, 5).map(desc).join(', ')}${s.deck.length > 5 ? ' …' : ''}`);
    out.push(`${side}トラッシュ(${s.trash.length}): ${s.trash.map(desc).join(', ')}`);
    out.push(`${side}エナ(${s.energy.length}): ${s.energy.map(desc).join(', ')}`);
    out.push(`${side}ライフクロス: ${s.life_cloth.length}枚／ルリグトラッシュ: ${s.lrig_trash.length}枚／コイン: ${s.coins}`);
  }
  return out;
}

// 🆕`--force-cond`（2026-12-04）＝条件を全部「成り立った」ことにして本体を実行する。
//   🔑なぜ要るか＝汎用盤面は「あなたの場に赤と緑のシグニがある場合」のような条件をほぼ満たさないので、
//     条件つきの効果は**本体が一度も実行されないまま**「盤面変化なし」で通っていた（ルリグの無言 no-op 88件中 60件超がこの形）。
//   ⚠見るのは「本体の中身」だけ＝条件そのものが原文どおりかは別に照合する（条件の評価は飛ばしている）。
//   CONDITIONAL は then へ畳む（else は捨てる）・選択肢のゲート（`choices[].condition`）は外す。
const FORCE_COND = args.includes('--force-cond');
function forceConditions<T>(node: T): T {
  if (Array.isArray(node)) return node.map(forceConditions) as T;
  if (!node || typeof node !== 'object') return node;
  const o = node as Record<string, unknown>;
  if (o.type === 'CONDITIONAL') return forceConditions((o.then ?? { type: 'SEQUENCE', steps: [] }) as T);
  // リコレクト（ルリグトラッシュのアーツ枚数）も条件の一種＝`RECOLLECT_GATE` の段で止まるので外す。
  if (o.type === 'RECOLLECT_GATE') return { type: 'SEQUENCE', steps: [] } as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === 'condition' && 'choiceId' in o) continue;
    out[k] = forceConditions(v);
  }
  return out as T;
}

/**
 * 🆕2026-12-26（`npm run census:combos`）＝**効果どうしの組み合わせ**。どの効果にも同じ「もう片方」を掛け、結果を予測できる形で比べる。
 *   材料（耐性・実効パワー・封じ）は実機の `resolveStackStep` と同じ `effectProtectionMaterials` で作る。
 *   prod＝もう片方なし（比べる元）／immune＝相手の全シグニが「対戦相手の効果を受けない」／noBanish・noBounce・noDown＝その処理だけ受けない／
 *   big・small＝相手の全シグニの実効パワーが 60000 増えている・1000 になっている／lvUp＝レベルが3高い／
 *   ids＝全部のカードに個体番号／twin＝ids ＋ 両者の右端のシグニが効果元と同じカード／clone＝twin の「同じカード」を、中身が同じで番号だけ違うカードにしたもの（twin と比べる）／lost＝相手の全シグニが耐性ごと能力を失っている。
 */
const COMBOS = ['prod', 'immune', 'noBanish', 'noBounce', 'noDown', 'big', 'small', 'lvUp', 'lost', 'ids', 'clone', 'twin',
  'noPower', 'noMinus', 'noLoss', 'noMove', 'onlyBanish', 'zoneLock', 'lifeLock', 'noDraw', 'noDeckEna', 'noPlace', 'shadow', 'redirect',
  'marked', 'oppNone'] as const;
/** `this`＝ids ＋ 効果元より**前**（左のゾーン・先頭）に同じカードの身代わりを置く（場・キー・アシスト・手札・エナ・トラッシュ・ルリグトラッシュ）。
 *  `thisClone`＝その身代わりを、中身が同じで番号だけ違うカードにしたもの（`this` と結果が違えば、同名のどちらかを取り違えている）。 */
type Combo = typeof COMBOS[number] | 'this' | 'thisClone';
const THIS_TWIN = '身代わり';
let COMBO: Combo | null = null;
class Overlay<V> extends Map<string, V> {
  private readonly src: Map<string, V>;
  private readonly add: Map<string, V>;
  constructor(src: Map<string, V>, add?: Map<string, V>) {
    super();
    // engine は `new cardMap.constructor(cardMap)` で写しを作って書き換える（差分の表だけを写す）
    if (src instanceof Overlay && !add) { this.src = src.src; this.add = new Map(src.add); } else { this.src = src; this.add = add ?? new Map(); }
  }
  override set(id: string, v: V): this { if (this.add) this.add.set(id, v); return this; }
  override get(id: string): V | undefined { return this.add.get(id) ?? this.src.get(id); }
  override has(id: string): boolean { return this.add.has(id) || this.src.has(id); }
}
const comboCards = new InstanceMap<CardData>(cardMap);
const comboFx = new InstanceMap<CardEffect[]>(effectsMap);
/** 第2弾＝実在カードの【常】をそのまま掛ける（発動の条件は外す）。`aura`＝相手の右端のシグニ1体が持つ／`self`＝相手のシグニが1体ずつ持つ／`mine`＝自分の右端のシグニが持つ。 */
const COMBO_CARD: Partial<Record<Combo, { at: 'aura' | 'self' | 'mine'; id: string }>> = {
  noPower: { at: 'aura', id: 'WX05-024-E1' }, noMinus: { at: 'self', id: 'WXDi-P11-062-E1' }, noLoss: { at: 'aura', id: 'WX25-P2-053-E1' },
  noMove: { at: 'self', id: 'WXDi-P07-050-E2' }, onlyBanish: { at: 'self', id: 'WXK11-026-E2' }, zoneLock: { at: 'aura', id: 'WXEX2-22-E1' },
  lifeLock: { at: 'aura', id: 'WX19-046-E3' }, noDeckEna: { at: 'aura', id: 'WXK11-068-E1' }, noPlace: { at: 'aura', id: 'WX22-024-E1' },
  redirect: { at: 'mine', id: 'WX05-018-E2' },
};
const comboEffect = (id: string): CardEffect => {
  const e = structuredClone([...effectsMap.values()].flat().find(x => x.effectId === id)!) as CardEffect & { activeCondition?: unknown };
  delete e.activeCondition;
  delete (e.action as { protectColor?: string }).protectColor;   // 「あなたの他の白の」＝全部のシグニに広げて掛ける
  return { ...e, effectId: `COMBO-${id}` } as CardEffect;
};
const comboEffectCache = new Map<string, CardEffect>();
const CLONE = 'COMBO-001';
const PROTECT = (from: string[]): CardEffect => ({ effectId: 'COMBO-E1', effectType: 'CONTINUOUS', parseStatus: 'MANUAL',
  action: { type: 'GRANT_PROTECTION', target: { type: 'SIGNI', owner: 'self', count: 1, filter: { thisCardOnly: true } }, from, sourceOwner: 'opponent', duration: 'PERMANENT' } }) as unknown as CardEffect;
function applyCombo(ctx: ExecCtx, labels: Map<string, string>, eff: CardEffect, num: string, combo: Combo): { ctx: ExecCtx; labels: Map<string, string>; self: string } {
  let own = ctx.ownerState as PlayerState, opp = ctx.otherState as PlayerState, self = num;
  let trig = ctx.triggeringCardNum;
  if (combo === 'clone' || combo === 'thisClone') { comboCards.set(CLONE, { ...cardMap.get(num)!, CardNum: CLONE }); comboFx.set(CLONE, effectsMap.get(num) ?? []); }
  if (combo === 'ids' || combo === 'twin' || combo === 'clone' || combo === 'this' || combo === 'thisClone') {
    let n = 0;
    const id = new Map([...labels.keys()].map(k => [k, `${k}#${++n}`]));
    const conv = <T,>(v: T): T => (typeof v === 'string' ? (id.get(v) ?? v) : Array.isArray(v) ? v.map(conv)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [id.get(k) ?? k, conv(x)])) : v) as T;
    own = conv(own); opp = conv(opp); trig = conv(trig); self = id.get(num) ?? num;
    labels = new Map([...labels].map(([k, l]) => [id.get(k)!, l]));
    if (combo === 'this' || combo === 'thisClone') {
      const twin = (k: number) => { const t = `${combo === 'this' ? num : CLONE}#8${k}`; labels.set(t, `${THIS_TWIN}${k}`); return t; };
      const f = own.field = { ...own.field }, z0 = f.signi.findIndex(x => x?.at(-1) === self);
      if (z0 >= 0) {
        // 効果元を右端へ移し、左端に同じカード（下のカード・チャーム・アクセも持つ）を置く
        const swap = (a: unknown): unknown => { if (!Array.isArray(a) || a.length < 3) return a; const b = [...a]; [b[z0], b[2]] = [b[2], b[z0]]; return b; };
        for (const k of ['signi', 'signi_down', 'signi_frozen', 'signi_charms', 'signi_acce', 'signi_virus', 'signi_armor', 'cross_state', 'signi_soul', 'signi_seeds'] as const) (f as Record<string, unknown>)[k] = swap(f[k]);
        const spare = (k: number) => { const u = own.life_cloth[k]; labels.set(u, `${THIS_TWIN}の下${k}`); return u; };
        f.signi = f.signi.map((x, i) => (i === 0 ? [spare(0), spare(1), twin(1)] : x));
        own.life_cloth = own.life_cloth.slice(2);
      }
      // 「このシグニをエナゾーンから場に出す」など＝場から離れたあとで動く効果は、書いてある置き場に効果元を置く（`open` の盤面だけ＝相手の使用中のスペルで見分ける）
      const text = abilityBlockTextOf(cardMap.get(num)!, String(eff.effectId ?? '').replace(/\+\d+$/, ''));
      const from = /この(?:シグニ|カード)を(?:あなたの)?エナゾーンから|エナゾーンからこの/.test(text) ? 'energy' : /この(?:シグニ|カード)を(?:あなたの)?トラッシュから|トラッシュにあるこの|このカードが捨てられた/.test(text) ? 'trash'
        : /この(?:シグニ|カード)を(?:あなたの)?手札から/.test(text) ? 'hand' : null;
      const at = f.signi.findIndex(x => x?.at(-1) === self);
      if (from && at >= 0 && opp.counterable_spell_this_turn) { f.signi = f.signi.map((x, i) => (i === at ? null : x)); own[from] = [...own[from], self]; }
      for (const k of ['hand', 'energy', 'trash', 'lrig_trash'] as const) if (own[k].includes(self)) own[k] = [twin(2), ...own[k].filter(x => x !== self), self];
      if (cardMap.get(num)?.Type === 'キー') { f.key_piece = twin(3); f.key_piece_extra = [self]; }
      if (f.assist_lrig_l?.at(-1) === self) { f.assist_lrig_r = f.assist_lrig_l; f.assist_lrig_l = [twin(4)]; }
      // 「この〜をアップする」＝アップ済みだと何も起きず、当たったかどうかが分からない
      if (/この(シグニ|ルリグ)をアップ/.test(abilityBlockTextOf(cardMap.get(num)!, String(eff.effectId ?? '').replace(/\+\d+$/, '')))) {
        const z = f.signi.findIndex(x => x?.at(-1) === self);
        if (z >= 0) f.signi_down = (f.signi_down ?? [false, false, false]).map((d, i) => d || i === z);
        if (f.lrig.at(-1) === self) f.lrig_down = true;
        if (f.assist_lrig_l?.at(-1) === self) f.assist_lrig_l_down = true;
        if (f.assist_lrig_r?.at(-1) === self) f.assist_lrig_r_down = true;
      }
    }
    if (combo !== 'ids' && combo !== 'this' && combo !== 'thisClone' && cardMap.get(num)?.Type?.includes('シグニ')) {
      for (const [side, st] of [['自', own], ['相', opp]] as const) {
        const z = st.field.signi.findLastIndex((x: string[] | null) => !!x?.length && x.at(-1) !== self);
        if (z < 0) continue;
        const top = st.field.signi[z]!.at(-1)!, copy = `${combo === 'clone' ? CLONE : num}#9${side === '自' ? 1 : 2}`;
        const sw = <T,>(v: T): T => (v === top ? copy : Array.isArray(v) ? v.map(sw) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k === top ? copy : k, sw(x)])) : v) as T;
        own = sw(own); opp = sw(opp); trig = sw(trig);
        labels.set(copy, labels.get(top)!); labels.delete(top);
      }
    }
  }
  const victims = [...opp.field.signi.flatMap(z => z?.at(-1) ?? []), ...(opp.field.cheer ? [opp.field.cheer] : [])];
  const from = combo === 'immune' || combo === 'lost' ? ['any'] : combo === 'noBanish' ? ['BANISH'] : combo === 'noBounce' ? ['BOUNCE'] : combo === 'noDown' ? ['DOWN'] : null;
  const fx: Map<string, CardEffect[]> = from ? new Overlay(comboFx, new Map(victims.map(v => [v, [...(combo === 'lost' ? [] : comboFx.get(v) ?? []), PROTECT(from)]]))) : comboFx;
  const real = COMBO_CARD[combo];
  let fx2 = fx;
  let cards2: Map<string, CardData> = comboCards;
  if (real) {
    const ce = comboEffectCache.get(real.id) ?? comboEffectCache.set(real.id, comboEffect(real.id)).get(real.id)!;
    let holders: string[] = victims;
    if (real.at === 'aura') holders = victims.slice(-1);
    else if (real.at === 'mine') holders = [own.field.signi.flatMap(z => z?.at(-1) ?? []).filter(n => n !== self).at(-1) ?? self];
    cards2 = new Overlay(comboCards, new Map(holders.map(h => [h, { ...comboCards.get(h)!, effects: [...(comboCards.get(h)?.effects ?? []), ce] }])));   // バニッシュの行き先の置換はカード側の能力表を読む
    fx2 = new Overlay(comboFx, new Map(holders.map(h => [h, [...(comboFx.get(h) ?? []), ce]])));
  }
  // 前半ができない盤面（公式FAQ「前半ができなくても後半は処理する」＝報告 6923a70b の型）。`marked`＝両者のシグニに【チャーム】、相手のシグニはダウン・凍結・【アクセ】つき／`oppNone`＝相手のシグニがいない。
  if (combo === 'marked') {
    const mark = (st: PlayerState, k: string, full: boolean): PlayerState => {
      const at = (z: number) => !!st.field.signi[z]?.length;
      const put = (z: number, w: string) => { const n = `${st.life_cloth[0]}#7${k}${w}${z}`; labels.set(n, `付${k}${w}${z}`); return n; };
      return { ...st, field: { ...st.field, signi_charms: [0, 1, 2].map(z => st.field.signi_charms?.[z] ?? (at(z) ? put(z, 'c') : null)),
        ...(full ? { signi_down: [0, 1, 2].map(at), signi_frozen: [0, 1, 2].map(at), signi_acce: [0, 1, 2].map(z => st.field.signi_acce?.[z] ?? (at(z) ? [put(z, 'a')] : null)) } : {}) } } as PlayerState;
    };
    labels = new Map(labels);
    own = mark(own, '自', false); opp = mark(opp, '相', true);
  }
  if (combo === 'oppNone') opp = { ...opp, field: { ...opp.field, signi: [null, null, null], cheer: null } } as PlayerState;
  if (combo === 'noDraw') own = { ...own, blocked_actions: [...(own.blocked_actions ?? []), 'DRAW_OR_ADD_TO_HAND_BY_EFFECT'] } as PlayerState;
  if (combo === 'shadow') opp = { ...opp, keyword_grants: { ...(opp.keyword_grants ?? {}), ...Object.fromEntries(victims.map(v => [v, ['シャドウ']])) } };
  if (combo === 'lost') opp = { ...opp, abilities_removed: [...(opp.abilities_removed ?? []), ...victims] };
  if (combo === 'big' || combo === 'small') {
    const now = calcFieldPowers(own, opp, true, comboFx, comboCards, 'MAIN');
    opp = { ...opp, temp_power_mods: [...(opp.temp_power_mods ?? []), ...victims.map(v => ({ cardNum: v, delta: combo === 'big' ? 60000 : 1000 - (now.get(v) ?? 0) }))] };
  }
  if (combo === 'lvUp') opp = { ...opp, temp_level_mods: victims.map(v => ({ cardNum: v, delta: 3 })) } as PlayerState;
  // 時点の記録（場に出た・能力を失った）は実機と同じく最初から付けておく（付いていないと、選択肢の試し実行が「記録が付いた」だけで「何か起きた」と読む）。
  const stamp = (st: PlayerState): PlayerState => ({ ...st, ability_clock: 2,
    entered_at: Object.fromEntries([...st.field.signi.flatMap(z => z?.at(-1) ?? []), ...st.field.lrig.slice(-1)].map(n => [n, 1])),
    ...(st.abilities_removed?.length ? { abilities_removed_info: Object.fromEntries(st.abilities_removed.map(n => [n, { t: 2 }])) } : {}) }) as PlayerState;
  own = stamp(own); opp = stamp(opp);
  const m = effectProtectionMaterials({ ownerState: own, otherState: opp, isOwnerTurn: true, cardMap: cards2, effectsMap: fx2, turnPhase: 'MAIN', sourceCardNum: self, effectType: eff.effectType });
  return { labels, self, ctx: { ...ctx, otherState: opp, ...effectProtectionCtxFields(m), effectsMap: fx2, isOwnerTurn: true, sourceCardNum: self, triggeringCardNum: trig } as ExecCtx };
}

/** 【常】の「この〜」＝その効果があるときと無いときで、場のどの札の計算結果（パワー・キーワード・耐性・レベル）が変わるか。身代わりは効果を持たない。 */
function continuousHits(num: string, effIn: CardEffect): string[] {
  const { activeCondition: _a, condition: _c, crossOnly: _x, kizunaIcon: _k, ...eff } = forceConditions(effIn) as CardEffect & { condition?: unknown; activeCondition?: unknown; crossOnly?: unknown; kizunaIcon?: unknown };
  const hits = new Set<string>();
  for (const v of ['rich', 'base'] as const) for (const turn of [true, false]) {
   const seen: Record<string, Map<string, string>> = {};
   for (const mode of ['this', 'thisClone'] as const) {
    const { ctx, labels, self } = (() => { const b = buildScenario(num, effIn, v); return applyCombo(b.ctx, b.labels, effIn, num, mode); })();
    const own = ctx.ownerState, opp = ctx.otherState, cm = comboCards as Map<string, CardData>;
    const calc = (list: CardEffect[]) => {
      const twins = [...labels].filter(([, l]) => l.startsWith(THIS_TWIN)).map(([n]) => [n, [] as CardEffect[]] as const);
      const fx = new Overlay<CardEffect[]>(comboFx, new Map([...twins, [num, []], [self, list]]));
      const out = new Map<string, string>();
      const put = (what: string, f: () => unknown) => {
        let got: unknown; try { got = f(); } catch (e) { out.set(`${what}/例外`, (e as Error).message); return; }
        const pairs: [string, unknown][] = got instanceof Map ? [...got] : got instanceof Set ? [...got].map(n => [n as string, 1]) : Array.isArray(got) ? got.map(n => (typeof n === 'string' ? [n, 1] : [JSON.stringify(n), 1])) : got && typeof got === 'object' ? Object.entries(got) : [];
        for (const [n, x] of pairs) out.set(`${what}/${labels.get(n) ?? n}`, JSON.stringify(x, (_k, y) => (y instanceof Set ? [...y] : y instanceof Map ? [...y] : y)));
      };
      const E = effectEngineAll;
      for (const [side, a, b, t] of [['自', own, opp, turn], ['相', opp, own, !turn]] as const) {
        put(`${side}パワー`, () => E.calcFieldPowers(a, b, t, fx, cm, 'MAIN'));
        put(`${side}キーワード`, () => E.collectContinuousGrantedKeywords(a, b, t, fx, cm));
        put(`${side}ダウンしない`, () => E.collectDownProtectedSigni(a, cm, fx, b, t));
        put(`${side}バニッシュされない`, () => E.collectBanishEffectProtectedSigni(a, b, t, fx, cm));
        put(`${side}バトルでバニッシュされない`, () => E.collectBanishEffectProtectedSigni(a, b, t, fx, cm, undefined, 'battle' as never));
        for (const st of ['シグニ', 'ルリグ', 'アーツ', 'スペル']) put(`${side}効果を受けない${st}`, () => E.collectEffectImmuneSigni(a, b, cm, fx, t, st));
        put(`${side}手札に戻らない`, () => E.collectBounceProtectedSigni(a, cm, fx, b, t));
        put(`${side}パワー保護`, () => E.collectPowerProtectedSigni(a, cm, fx, b, t));
        put(`${side}トラッシュ保護`, () => E.collectTrashFieldProtectedSigni(a, cm, fx, b, t));
        put(`${side}能力保護`, () => E.collectAbilityProtectedSigni(a, b, cm, fx, t));
        put(`${side}複数アクセ`, () => E.collectMultiAcceSigni(a, fx, cm, b, t));
        put(`${side}全色`, () => E.collectAllColorSigni(a, fx, cm, b, t));
        put(`${side}色追加`, () => E.collectFieldSigniExtraColors(a, cm, fx, b, t));
        put(`${side}能力を失う`, () => E.collectContinuousAbilitiesRemovedSigni(a, b, t, fx, cm));
        put(`${side}能力を得ない`, () => E.collectAbilityGainProtectedSigni(a, b, cm, fx, t));
        put(`${side}レベル`, () => E.calcSigniLevels(a, b, fx, cm));
        put(`${side}身代わりチャーム`, () => E.collectCharmShieldSigni(a, b, t, fx, cm));
        put(`${side}アタック無効にならない`, () => E.collectAttackNegationProtectedSigni(a, b, cm, fx, t));
        put(`${side}封じ`, () => E.calcContinuousBlockedActions(a, b, t, fx, cm));
      }
      put('状態変化', () => E.calcContinuousSigniMutations(own, opp, turn, fx, cm));
      put('付与能力', () => E.collectGrantedFromLayer(own, opp, fx, cm, turn as never));
      return out;
    };
    const on = calc([eff as CardEffect]);
    seen[mode] = on;
    if (mode === 'thisClone') { for (const k of new Set([...on.keys(), ...seen.this.keys()])) if (on.get(k)?.replaceAll(CLONE, num) !== seen.this.get(k)) hits.add(`取り違え ${k}: 同名 ${seen.this.get(k)?.slice(0, 60)} ‖ 別番号 ${on.get(k)?.slice(0, 60)}`); continue; }
    const off = calc([]);
    for (const k of new Set([...on.keys(), ...off.keys()])) if (on.get(k) !== off.get(k)) hits.add(`${k}: ${String(off.get(k) ?? 'なし').slice(0, 40)}→${String(on.get(k) ?? 'なし').slice(0, 90)}`);
   }
  }
  return [...hits];
}

/** 付与される能力・仕掛けておく誘発の中身も、1つの効果として道を通す（`<元の効果>+1`）。 */
const withNested = (e: CardEffect): CardEffect[] => {
  const found: CardEffect[] = [];
  (function dig(v: unknown): void {
    if (Array.isArray(v)) { v.forEach(dig); return; }
    if (!v || typeof v !== 'object') return;
    if (v !== e && 'effectType' in v && 'action' in v) found.push({ ...(v as CardEffect), effectId: `${e.effectId}+${found.length + 1}` });
    const d = v as { type?: string; effect?: unknown; burstAction?: unknown };
    const later = d.type === 'INSTALL_DELAYED_TRIGGER' ? d.effect : d.burstAction;
    if (later) found.push({ effectType: 'AUTO', action: later, effectId: `${e.effectId}+${found.length + 1}` } as unknown as CardEffect);
    Object.values(v).forEach(dig);
  })(e);
  return [e, ...found];
};

function traceEffect(num: string, effIn: CardEffect, variant: Variant = 'base'): Trace {
  const eff = FORCE_COND
    ? (() => { const { condition: _c, activeCondition: _a, ...rest } = forceConditions(effIn) as CardEffect & { condition?: unknown; activeCondition?: unknown }; return rest as CardEffect; })()
    : effIn;
  const name = cardMap.get(num)?.CardName ?? '';
  const type = (eff.effectType as string) ?? '?';
  let { ctx, labels } = buildScenario(num, eff, variant);
  let self = num;
  if (COMBO) ({ ctx, labels, self } = applyCombo(ctx, labels, eff, num, COMBO));
  choiceLabels = labels;
  patchDeclareName = undefined; patchChoose = [];
  const patch = BOARD_PATCHES[(eff.effectId as string) ?? ''];
  if (patch) {
    const used = new Set(labels.keys());
    const find = (pred: (c: CardData) => boolean, n = 1, label = 'パッチ'): string[] => {
      const out: string[] = [];
      for (const c of cardMap.values()) {
        if (out.length >= n) break;
        if (!c.CardNum || used.has(c.CardNum) || c.CardNum === num || !pred(c)) continue;
        used.add(c.CardNum); labels.set(c.CardNum, `${label}${out.length ? out.length + 1 : ''}`); out.push(c.CardNum);
      }
      return out;
    };
    const r = patch(ctx, { cardMap, labels, find });
    if (r && r.declareName) patchDeclareName = r.declareName;
    if (r && r.choose) patchChoose = r.choose;
  }
  if (FAQ_BOARD) applyFaqBoard(ctx, self, FAQ_BOARD);
  const board = describeBoard(ctx, labels);
  const before = snapshot(ctx);
  if (!before.loc.has(self)) {
    const c = cardMap.get(num);
    board.unshift(`効果元: 自S源=《${c?.CardName ?? num}》(${c?.Type ?? '?'})＝使用中（どのゾーンにも置いていない）`);
  }
  const choices: string[] = [];
  promptLog = [];
  uiEffect = { id: (eff.effectId as string) ?? '?', card: num };
  const out: { status: string; detail?: string; diff: string[]; logs: string[] } = { status: 'OK', diff: [], logs: [] };
  let seen: SeenHidden[] | undefined;
  try {
    const first = executeEffect(eff, ctx);
    const ap = autopilot(first, ctx, choices);
    out.status = ap.status;
    out.detail = ap.detail;
    const afterCtx = { ...ctx, ownerState: ap.result.ownerState, otherState: ap.result.otherState } as ExecCtx;
    const after = snapshot(afterCtx);
    out.diff = diffBoard(before, after, labels);
    if (COMBO === 'noPower' || COMBO === 'noMinus') {
      // パワーの修正は記録だけ残り、実効パワーの計算で無効になる作り＝実効パワーで比べる
      const pw = (c: ExecCtx) => new Map([...calcFieldPowers(c.ownerState, c.otherState, true, c.effectsMap!, c.cardMap, 'MAIN'), ...calcFieldPowers(c.otherState, c.ownerState, false, c.effectsMap!, c.cardMap, 'MAIN')]);
      const b0 = pw(ctx), a0 = pw(afterCtx);
      for (const [n, v] of a0) if (b0.has(n) && b0.get(n) !== v) out.diff.push(`  実効パワー ${labels.get(n) ?? n}: ${b0.get(n)}→${v}`);
    }
    if (COMBO === 'this' || COMBO === 'thisClone') for (const [side, a, b] of [['自', ctx.ownerState, afterCtx.ownerState], ['相', ctx.otherState, afterCtx.otherState]] as const)
      for (const k of ['granted_effects', 'granted_effects_until_opp_turn', 'keyword_grants_until_opp_turn'] as const) for (const n of Object.keys((b as never as Record<string, object>)[k] ?? {}))
        if (JSON.stringify((a as never as Record<string, Record<string, unknown>>)[k]?.[n]) !== JSON.stringify((b as never as Record<string, Record<string, unknown>>)[k][n])) out.diff.push(`  ${labels.get(n) ?? n}: ${side}側の付与（${k}）`);
    out.logs = ap.result.logs.slice();
    if (ROUTES) seen = seenHidden(before, after, out.logs, labels);
    // 敗北は engine が「ライフクロスを0にする」で表す（`STUB{DEFEAT}`）＝消えたライフを1行に畳む。
    //   畳まないと不変条件「カードが消えない」（R6-1 I1）が敗北のたびに鳴る。
    // ⚠2026-12-01（`O-552`）から engine はライフを消さず `defeated` を立てる＝この畳み込みは旧ログ向け（残しても害は無い）。
    if (out.logs.some(l => /敗北（ライフクロス0）/.test(l))) {
      const lifeGone = out.diff.filter(l => /ライフ\d*: .+ライフ → \(消滅\)$/.test(l.trim()));
      if (lifeGone.length) out.diff = [...out.diff.filter(l => !lifeGone.includes(l)), `  ライフクロス${lifeGone.length}枚を除去（敗北の表現）`];
    }
  } catch (e) {
    out.status = 'CRASH'; out.logs = [(e as Error).message];
  }
  return { card: num, name, effectId: (eff.effectId as string) ?? '?', type, status: out.status, detail: out.detail, diff: out.diff, logs: out.logs, choices, board, ...(PROMPTS ? { prompts: promptLog } : {}), ...(seen ? { seen } : {}) };
}

// 逆翻訳シート（既存 docs/decompile/decompile_sheet*.txt）から該当行を引く
const decompLines = new Map<string, string>();
for (let s = 1; s <= 10; s++) {
  const p = join(root, `docs/decompile/decompile_sheet${s}.txt`);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s{2,}([A-Za-z0-9-]+-(?:E\d+|BURST|SONG|G|[A-Z]+)):\s*(.*)$/);
    if (m) decompLines.set(m[1], m[2]);
  }
}

function printTrace(t: Trace) {
  const card = cardMap.get(t.card);
  const orig = ((card?.EffectText ?? '') + (card?.BurstText ? ' / BURST: ' + card.BurstText : '')).trim();
  console.log(`\n══ ${t.card} ${t.name} [${t.effectId}] (${t.type}) ══`);
  console.log(`原文  : ${orig || '(なし)'}`);
  console.log(`逆翻訳: ${decompLines.get(t.effectId) ?? '(該当なし)'}`);
  console.log(`実行  : ${t.status}${t.detail ? `（${t.detail}）` : ''}`);
  console.log(`差分  :${t.diff.length ? '\n' + t.diff.join('\n') : ' (盤面変化なし)'}`);
  console.log(`ログ  :${t.logs.length ? '\n  ' + t.logs.join('\n  ') : ' (なし)'}`);
}

// 低情報ログ判定（要レビュー・キュー用）: STUB no-op マーカーや空だけなら「意味なし」
const lowInfoLog = (logs: string[]) => logs.every(l => /^\[STUB:|未実装|no-op|^\s*$/.test(l)) || logs.length === 0;

const isSuspect = (t: Trace) => t.type !== 'CONTINUOUS' && t.status === 'OK' && t.diff.length === 0 && lowInfoLog(t.logs);
const isCross = (t: Trace) => t.diff.some(l => l.includes('側跨ぎ'));
const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

if (FAQ_FILE) {
  const items = JSON.parse(fs.readFileSync(FAQ_FILE, 'utf8')) as { card: string; q: string; a: string; board: Record<string, number> }[];
  const strip = (l: string) => l.trim().replace(/^(自|相)状態 .*$/, '').replace(/ ／ (自|相)状態 .*$/, '');
  for (const it of items) {
    const fx = effectsMap.get(it.card) ?? [], q = it.q;
    // 質問の言葉で能力を選ぶ（書いていなければ全部）
    const kind = (e: CardEffect) => /ライフバースト/.test(q) ? e.effectType === 'LIFE_BURST'
      : /出現時/.test(q) ? !!e.timing?.includes('ON_PLAY') || e.effectType === 'CONTINUOUS' && false
      : /起動能力|【起】/.test(q) ? e.effectType === 'ACTIVATED'
      : /自動能力|【自】/.test(q) ? e.effectType === 'AUTO' && !e.timing?.includes('ON_PLAY') : e.effectType !== 'CONTINUOUS';
    const pick = fx.filter(kind).slice(0, 4);
    console.log(`\n■ ${it.card} ${JSON.stringify(it.board)}\nQ ${q}\nA ${it.a}`);
    if (!pick.length) { console.log('  （該当する能力なし）'); continue; }
    for (const e of pick) {
      console.log(`  ${e.effectId} ${abilityBlockTextOf(cardMap.get(it.card)!, e.effectId as string).trim().slice(0, 260)}`);
      const seen = new Set<string>();
      for (const how of ['accept', 'decline'] as const) {
        CHOICE_MODE = how; FAQ_BOARD = it.board; setRngSeed(20260920);
        const t = traceEffect(it.card, e, 'rich'); FAQ_BOARD = null;
        const out = `${t.status === 'OK' ? '' : `${t.status} ${t.detail ?? ''} `}${t.logs.map(l => l.trim()).filter(Boolean).join('／') || '（何も起きない）'}`;
        if (seen.has(out)) continue; seen.add(out);
        const moves = t.diff.map(strip).filter(l => /→/.test(l)).map(l => l.replace(/自デッキ上/g, 'デ')).join('・');
        console.log(`   ${how === 'accept' ? '使' : '断'}＝${out.slice(0, 420)}${moves ? `\n      盤面 ${moves.slice(0, 300)}` : ''}`);
      }
    }
  }
} else if (COMBO_OUT) {
  const lines: string[] = [];
  for (const num of ONLY_IDS ?? (ONLY_ID ? [ONLY_ID] : [])) for (const eff of effectsMap.get(num) ?? []) {
    if (eff.effectType === 'CONTINUOUS') continue;
    const runs: Record<string, Record<string, { status: string; detail?: string; diff: string[]; logs: string[] }>> = {};
    for (const v of VARIANTS) for (const how of ['accept', 'decline'] as const) {
      CHOICE_MODE = how;
      const at: typeof runs[string] = {};
      for (const c of COMBO_ONLY ? COMBOS.filter(x => x === 'prod' || COMBO_ONLY.includes(x)) : COMBOS) {
        COMBO = c; setRngSeed(20260920);
        const t = traceEffect(num, eff, v);
        at[c] = { status: t.status, detail: t.detail, diff: t.diff.map(l => l.trim()), logs: t.logs };
      }
      COMBO = null;
      const key = `${v}/${how}`;
      if (how === 'accept' || JSON.stringify(at.prod) !== JSON.stringify(runs[`${v}/accept`].prod)) runs[key] = at;
    }
    lines.push(JSON.stringify({ id: eff.effectId, type: eff.effectType, card: num, raw: abilityBlockTextOf(cardMap.get(num)!, eff.effectId as string).trim(), runs }));
  }
  fs.mkdirSync(join(COMBO_OUT, '..'), { recursive: true });
  fs.writeFileSync(COMBO_OUT, lines.join('\n'), 'utf8');
} else if (BLIND_OUT) {
  // 🆕2026-12-29＝効果を解決した前後の盤面を CPU の採点（`evaluateBoard`）で比べる。変わった項目（state のキー）を1つずつ
  //   解決前の盤面へ移し、その項目だけで点が動くか（`keys[].d`）も調べる＝0 のままの項目は CPU から見えていない。
  const lines: string[] = [];
  // 「無い」と「全部 null の3つ組」・空配列・空オブジェクトは同じとみなす（engine が触っただけの項目を変化と数えない）。
  const stripIds = (v: unknown) => { const t = JSON.stringify(v ?? null); return /^(?:\[(?:(?:null|false|0)(?:,(?:null|false|0))*)?\]|\{\}|false|0)$/.test(t) ? 'null' : t; };
  /** 記録だけの項目（回数・直前の札・画面用）＝点が動かなくて正しい。集計（`censusCpuBlind.mjs`）へは出さない。 */
  const NOTE = /_just(_|$)|^(last_|entered_at|ability_clock|ability_stamps|deck_shuffled_count|moved_card_refs|left_field_attrs|crash_source|signi_replayed|signi_placed_|signi_played_|actions_done|game_actions_done|hand_revealed|turn_hand_discarded|turn_signi_returned|signi_returned_to_hand_count|deck_to_trash_|energy_placed|energy_trashed_by|hand_trashed_by|cards_drawn|signi_banished_|opp_signi_banished|signi_left_|life_crashed_|life_moved|checked_life|refresh_count|self_deck_to|opp_cards_moved|coins_gained|color_change_seq|declared_|damaged_|signi_downed_|upped_from|taken_choice|using_cards|trap_removed|self_optional_effect_taken|field\.check$|deck$)/;
  const flat = (st: PlayerState) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st)) if (k !== 'field' && k !== 'lingering_notes') o[k] = v;
    for (const [k, v] of Object.entries(st.field)) o[`field.${k}`] = v;
    return o;
  };
  const withKey = (st: PlayerState, k: string, v: unknown): PlayerState =>
    k.startsWith('field.') ? { ...st, field: { ...st.field, [k.slice(6)]: v } } : { ...st, [k]: v } as PlayerState;
  const scoreCtx = (ctx: ExecCtx, turnPhase: 'MAIN' | 'ATTACK_ARTS_OP') => ({
    cardMap: ctx.cardMap, effectsOf: (id: string) => effectsMap.get(id) ?? [], effectsMap,
    powersOf: (c: PlayerState, o: PlayerState) => calcFieldPowers(c, o, turnPhase === 'MAIN', effectsMap, ctx.cardMap, turnPhase),
    turnPhase, isCpuTurn: turnPhase === 'MAIN', policy: DEFAULT_CPU_POLICY,
  });
  for (const num of ONLY_IDS ?? (ONLY_ID ? [ONLY_ID] : [])) for (const eff of effectsMap.get(num) ?? []) {
    if (eff.effectType === 'CONTINUOUS') continue;
    const runs: unknown[] = [];
    for (const v of VARIANTS) {
      CHOICE_MODE = 'accept'; setRngSeed(20260920);
      try {
        const { ctx, labels } = buildScenario(num, eff, v);
        choiceLabels = labels; patchDeclareName = undefined; patchChoose = [];
        const ap = autopilot(executeEffect(eff, ctx), ctx, []);
        const [a, b] = [ap.result.ownerState, ap.result.otherState];
        // 自分のターン・相手のアーツステップの両方で採点する（守りの効果は後者でしか点にならない）。
        //   場面は3つ＝そのまま／自分の場が空でライフ2（守りの効果）／相手の場が空でライフ2（攻めの効果）。塞がっていて差が出ないだけの効果を除く。
        const bare = (st: PlayerState): PlayerState => ({ ...st, life_cloth: st.life_cloth.slice(0, 2), field: { ...st.field, signi: [null, null, null] } });
        const score = (c: PlayerState, o: PlayerState) => (['MAIN', 'ATTACK_ARTS_OP'] as const).flatMap(p =>
          [[c, o], [bare(c), o], [c, bare(o)]].map(([x, y]) => evaluateBoard(x, y, scoreCtx(ctx, p))));
        const base = score(ctx.ownerState, ctx.otherState);
        const diff = (x: number[]) => Math.max(...x.map((n, i) => Math.abs(n - base[i])));
        const keys: { k: string; d: number }[] = [];
        for (const [side, x, y] of [['自', ctx.ownerState, a], ['相', ctx.otherState, b]] as const) {
          const [fx, fy] = [flat(x), flat(y)];
          for (const k of new Set([...Object.keys(fx), ...Object.keys(fy)])) {
            if (NOTE.test(k) || stripIds(fx[k]) === stripIds(fy[k])) continue;
            keys.push({ k: `${side}.${k}`, d: Math.round(diff(side === '自' ? score(withKey(ctx.ownerState, k, fy[k]), ctx.otherState) : score(ctx.ownerState, withKey(ctx.otherState, k, fy[k])))) });
          }
        }
        const sim = simulateEffect(eff, num, ctx.ownerState, ctx.otherState, scoreCtx(ctx, 'MAIN'));
        // 枚数が変わらない入れ替えの点は、先読みの盤面にだけ載る（`cpuQuietGain.ts`）。
        const quiet = sim ? Math.abs(quietGainOf(sim.cpu)) + Math.abs(quietGainOf(sim.opp)) : 0;
        runs.push({ v, status: ap.status, detail: ap.detail, d: Math.round(Math.max(diff(score(a, b)), quiet)), keys, sim: sim !== null });
      } catch (e) { runs.push({ v, status: 'CRASH', detail: (e as Error).message, d: 0, keys: [], sim: false }); }
    }
    lines.push(JSON.stringify({ id: eff.effectId, type: eff.effectType, card: num, raw: abilityBlockTextOf(cardMap.get(num)!, eff.effectId as string).trim(), runs }));
  }
  fs.mkdirSync(join(BLIND_OUT, '..'), { recursive: true });
  fs.writeFileSync(BLIND_OUT, lines.join('\n'), 'utf8');
} else if (THIS_OUT) {
  const lines: string[] = [];
  for (const num of ONLY_IDS ?? (ONLY_ID ? [ONLY_ID] : [])) for (const eff of (effectsMap.get(num) ?? []).flatMap(withNested)) {
    const raw = abilityBlockTextOf(cardMap.get(num)!, (eff.effectId as string).replace(/\+\d+$/, '')).trim();
    if (eff.effectType === 'CONTINUOUS' && !(eff.effectId as string).includes('+') && /この(シグニ|カード|ルリグ|キー|レゾナ)/.test(raw)) lines.push(JSON.stringify({ id: eff.effectId, type: 'CONT', card: num, raw, json: JSON.stringify(eff), hits: continuousHits(num, eff) }));
    if (eff.effectType === 'CONTINUOUS' || !/この(シグニ|カード|ルリグ|キー|アーツ|スペル|レゾナ|ピース)/.test(raw)) continue;
    const runs: { v: Variant; how: string; status: string; diff: string[]; logs: string[]; choices: string[] }[] = [];
    const mixed: string[] = [];
    for (const v of VARIANTS) for (const how of ['accept', 'decline'] as const) {
      CHOICE_MODE = how; COMBO = 'this'; setRngSeed(20260920);
      const t = traceEffect(num, eff, v);
      COMBO = 'thisClone'; setRngSeed(20260920);
      const c = traceEffect(num, eff, v);
      COMBO = null;
      const plain = (x: Trace) => JSON.stringify([x.status, x.diff, x.logs, x.choices]).replaceAll(CLONE, num);
      if (plain(t) !== plain(c)) mixed.push(`${v}/${how} 同名: ${t.diff.map(l => l.trim()).join(' / ').slice(0, 600)} ‖ 別番号: ${c.diff.map(l => l.trim()).join(' / ').slice(0, 600)} ‖ ログ ${t.logs.join(' / ').slice(0, 300)} ‖ ${c.logs.join(' / ').slice(0, 300)}`);
      runs.push({ v, how, status: t.status, diff: t.diff.map(l => l.trim()), logs: t.logs, choices: t.choices });
    }
    lines.push(JSON.stringify({ id: eff.effectId, type: eff.effectType, card: num, raw, json: JSON.stringify(eff), runs, mixed }));
  }
  fs.mkdirSync(join(THIS_OUT, '..'), { recursive: true });
  fs.writeFileSync(THIS_OUT, lines.join('\n'), 'utf8');
} else if (ROUTES) {
  /** 部品と条件へ番号を付けたコピーを作り、分かれ道の一覧（どの部品が属するか）を返す。付与する能力の中身は別の効果なので見ない。 */
  type Branch = { id: string; label: string; nodes: number[]; brief: string };
  const tag = (eff: CardEffect) => {
    let next = 1;
    const branches: Branch[] = [];
    const conds = new Map<number, string>();
    const SKIP = /^(abilities|effects|grantedEffects|filter|target|source)$/;
    const walk = (v: unknown, open: Branch[]): unknown => {
      if (Array.isArray(v)) return v.map(x => walk(x, open));
      if (!v || typeof v !== 'object') return v;
      const o = { ...(v as Record<string, unknown>) };
      if (typeof o.type === 'string') { o.__route = next++; for (const b of open) b.nodes.push(o.__route as number); }
      for (const [k, x] of Object.entries(o)) {
        if (k === '__route' || SKIP.test(k) || k === 'burstAction' || (o.type === 'INSTALL_DELAYED_TRIGGER' && k === 'effect') || (x && typeof x === 'object' && 'effectType' in x)) continue;
        if (/^(condition|resolveCondition|resolveActiveCondition)$/.test(k) && x && typeof x === 'object') {
          const id = next++; conds.set(id, JSON.stringify(x)); o[k] = { ...(x as object), __route: id }; continue;
        }
        const isBranch = x && typeof x === 'object' && typeof (x as { type?: unknown }).type === 'string'
          && ((o.type === 'CONDITIONAL' && (k === 'then' || k === 'else')) || ('choiceId' in o && k === 'action'));
        const b: Branch | null = isBranch ? { id: `${o.__route ?? o.choiceId}.${k}`, nodes: [], brief: JSON.stringify(x).slice(0, 200),
          label: 'choiceId' in o ? `選択肢 ${(o.label as string) ?? o.choiceId}` : `${JSON.stringify(o.condition).replace(/"__route":\d+,?/, '').slice(0, 160)} の${k === 'then' ? '成立' : '不成立'}側` } : null;
        if (b) branches.push(b);
        o[k] = walk(x, b ? [...open, b] : open);
      }
      return o;
    };
    return { eff: walk(eff, []) as CardEffect, branches, conds };
  };
  const lines: string[] = [];
  for (const num of ONLY_IDS ?? (ONLY_ID ? [ONLY_ID] : [])) for (const raw of (effectsMap.get(num) ?? []).flatMap(withNested)) {
    if (raw.effectType === 'CONTINUOUS') continue;
    const { eff, branches, conds } = tag(raw);
    const visited = new Set<number>(), real = new Map<number, Set<boolean>>();
    const runs: { v: Variant; path: string[]; status: string; detail?: string; diff: string[]; logs: string[]; choices: string[]; forced: boolean; seen?: SeenHidden[] }[] = [];
    let capped = false;
    for (const v of VARIANTS) {
      const queue: number[][] = [[]];
      const known = new Set<string>();
      let n = 0;
      while (queue.length) {
        if (++n > ROUTE_CAP) { capped = true; break; }
        const script = queue.shift()!;
        routeScript = script; decisions = [];
        let forced = false;
        const fixed = new Map<number, boolean>();
        setRouteProbe({
          visit: id => { visited.add(id); },
          condition: (id, r) => {
            (real.get(id) ?? real.set(id, new Set()).get(id)!).add(r);
            if (!conds.has(id)) return r;
            let ans = fixed.get(id);
            if (ans === undefined) {
              ans = decide(`条件${id}`, [r ? '成立' : '不成立', r ? '不成立にする' : '成立にする']) === 1 ? !r : r;
              fixed.set(id, ans);
            }
            if (ans !== r) forced = true;
            return ans;
          },
        });
        const t = traceEffect(num, eff, v);
        setRouteProbe(null);
        const ds = decisions; routeScript = null;
        runs.push({ v, path: ds.map(d => `${d.key}=${d.label}`), status: t.status, detail: t.detail, diff: t.diff.map(l => l.trim()), logs: t.logs, choices: t.choices, forced, ...(t.seen ? { seen: t.seen } : {}) });
        for (let i = script.length; i < ds.length && i < 30; i++) for (let a = 1; a < ds[i].n; a++) {
          const next = [...ds.slice(0, i).map(d => d.pick), a];
          const k = `${ds[i].key}:${a}`;
          if (known.has(k)) queue.push(next); else { known.add(k); queue.unshift(next); }
        }
      }
    }
    lines.push(JSON.stringify({
      id: raw.effectId, type: raw.effectType, card: num, raw: abilityBlockTextOf(cardMap.get(num)!, (raw.effectId as string).replace(/\+\d+$/, '')).trim(), capped,
      dead: branches.filter(b => !b.nodes.some(x => visited.has(x))).map(b => ({ label: b.label, brief: b.brief })),
      branches: branches.length,
      conds: [...conds].map(([id, c]) => ({ c, real: [...(real.get(id) ?? [])] })),
      runs,
    }));
  }
  fs.mkdirSync(join(ROUTES, '..'), { recursive: true });
  fs.writeFileSync(ROUTES, lines.join('\n'), 'utf8');
} else if (JSON_OUT) {
  // round6 意味照合の入力。CONTINUOUS は executeEffect で観測できないので除く。
  const cards: unknown[] = [];
  for (const num of ONLY_IDS ?? (ONLY_ID ? [ONLY_ID] : [])) {
    setRngSeed(20260920);   // 札ごとに種を戻す＝札の並び・分割（`censusTraceInvariants.mjs` の並列）で結果が変わらない
    const card = cardMap.get(num);
    const effs = (effectsMap.get(num) ?? []).filter(e => e.effectType !== 'CONTINUOUS');
    const view = (t: Trace) => ({ status: t.status, detail: t.detail, choices: t.choices, diff: t.diff.map(l => l.trim()), logs: t.logs, ...(PROMPTS ? { prompts: t.prompts } : {}) });
    const runVariant = (eff: CardEffect, v: Variant) => {
      CHOICE_MODE = 'decline';
      const d = traceEffect(num, eff, v);
      CHOICE_MODE = 'accept';
      const a = traceEffect(num, eff, v);
      const same = JSON.stringify(view(d)) === JSON.stringify(view(a));
      return { board: d.board, runs: same ? { both: view(d) } : { decline: view(d), accept: view(a) } };
    };
    const traces = effs.map(eff => {
      const base = runVariant(eff, 'base');
      // 変種は**実行結果が基本と違うときだけ**載せる（同じなら監査員に読ませる情報が無い）。
      //   ⚠盤面が違うので choices/diff のラベル表記は揃う（同じラベル体系）＝runs の JSON 比較で足りる。
      const variants: Record<string, unknown> = {};
      for (const v of VARIANTS) {
        if (v === 'base') continue;
        const r = runVariant(eff, v);
        if (JSON.stringify(r.runs) !== JSON.stringify(base.runs)) variants[v] = { label: VARIANT_LABEL[v], ...r };
      }
      return {
        effectId: eff.effectId, effectType: eff.effectType,
        abilityText: abilityBlockTextOf(card, eff.effectId as string).trim(),
        board: base.board,
        runs: base.runs,
        ...(Object.keys(variants).length ? { variants } : {}),
      };
    });
    cards.push({ cardNum: num, traces });
  }
  fs.mkdirSync(join(JSON_OUT, '..'), { recursive: true });
  fs.writeFileSync(JSON_OUT, JSON.stringify(cards, null, 1), 'utf8');
  if (UI_JSON) fs.writeFileSync(UI_JSON, uiLines.join('\n'), 'utf8');
  console.log(`JSON出力: ${cards.length}枚 → ${JSON_OUT}`);
} else if (HTML) {
  // ③ HTML表レンダラ: セット単位で 原文｜逆翻訳｜盤面差分｜ログ を並べたレビュー表を吐く
  const setOf = (n: string) => n.replace(/-[^-]+$/, '') || n;
  const bySet = new Map<string, Trace[]>();
  for (const [num, effs] of effectsMap) {
    for (const eff of effs) {
      const t = traceEffect(num, eff);
      const s = setOf(num);
      let arr = bySet.get(s); if (!arr) { arr = []; bySet.set(s, arr); }
      arr.push(t);
    }
  }
  const outDir = join(root, HTML_OUT);
  fs.mkdirSync(outDir, { recursive: true });
  const fname = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_') + '.html';
  const css = `
    :root{color-scheme:light dark}
    *{box-sizing:border-box}
    body{margin:0;font:13px/1.5 system-ui,'Segoe UI',sans-serif;color:#1a1a1a;background:#fafafa}
    header{position:sticky;top:0;z-index:5;background:#fff;border-bottom:1px solid #ddd;padding:8px 14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    header h1{font-size:17px;margin:0}
    .counts{color:#666;font-size:12px}
    .bar{display:flex;gap:12px;align-items:center;margin-left:auto}
    .bar input[type=text],#q{padding:4px 8px;border:1px solid #ccc;border-radius:5px;min-width:200px}
    label{font-size:12px;user-select:none}
    a{color:#0563c1;text-decoration:none}a:hover{text-decoration:underline}
    .wrap{overflow-x:auto}
    table{border-collapse:collapse;width:100%;background:#fff}
    thead th{position:sticky;top:49px;background:#f0f2f5;border-bottom:2px solid #ccc;padding:6px 8px;text-align:left;font-size:12px;white-space:nowrap}
    td{border-bottom:1px solid #eee;padding:6px 8px;vertical-align:top}
    tbody tr:hover{background:#f6f9ff}
    td.c{white-space:nowrap;font-size:12px}
    td.c small{color:#888}
    td.mono{font-family:ui-monospace,Consolas,monospace;font-size:12px;white-space:pre-wrap}
    td.mono .x{color:#c00;font-weight:600}
    td:nth-child(3),td:nth-child(4){max-width:32ch;min-width:20ch}
    td.st{font-weight:600;font-size:11px;text-align:center}
    td.st.b{color:#c00}
    tr.suspect{background:#fff7e6}
    tr.suspect:hover{background:#ffefcf}
    tr.cross{box-shadow:inset 4px 0 #c00}
    tr.crash{background:#fdecea}
    i{color:#aaa}
    @media(prefers-color-scheme:dark){body{background:#161616;color:#ddd}header,table{background:#1e1e1e}thead th{background:#252525;border-color:#444}td{border-color:#333}tbody tr:hover{background:#232a35}tr.suspect{background:#3a3320}tr.crash{background:#3a2220}.counts{color:#aaa}td.c small,i{color:#888}}
  `;
  const script = `
    var q=document.getElementById('q'),fs=document.getElementById('fs'),fx=document.getElementById('fx');
    var rows=Array.prototype.slice.call(document.querySelectorAll('tbody tr'));
    function apply(){var t=(q.value||'').toLowerCase();for(var i=0;i<rows.length;i++){var r=rows[i];var show=!t||r.textContent.toLowerCase().indexOf(t)>=0;var tg=r.getAttribute('data-tags')||'';if(fs.checked&&tg.indexOf('要review')<0)show=false;if(fx.checked&&tg.indexOf('側跨ぎ')<0)show=false;r.style.display=show?'':'none';}}
    q.addEventListener('input',apply);fs.addEventListener('change',apply);fx.addEventListener('change',apply);
  `;
  const setStats: { set: string; file: string; n: number; suspect: number; cross: number; crash: number }[] = [];
  for (const [s, traces] of [...bySet].sort((a, b) => a[0].localeCompare(b[0]))) {
    let suspect = 0, cross = 0, crash = 0;
    const rows = traces.map(t => {
      const cd = cardMap.get(t.card);
      const orig = ((cd?.EffectText ?? '') + (cd?.BurstText && cd.BurstText !== '-' ? ' ／BURST: ' + cd.BurstText : '')).trim();
      const dec = decompLines.get(t.effectId) ?? '';
      const sus = isSuspect(t), cr = isCross(t), bad = /CRASH|HANG|INVARIANT/.test(t.status);
      if (sus) suspect++; if (cr) cross++; if (bad) crash++;
      const cls = [sus ? 'suspect' : '', cr ? 'cross' : '', bad ? 'crash' : ''].filter(Boolean).join(' ');
      const tags = [sus ? '要review' : '', cr ? '側跨ぎ' : '', bad ? t.status : ''].filter(Boolean).join(' ');
      const diffHtml = t.diff.length
        ? t.diff.map(l => (l.includes('側跨ぎ') ? '<span class="x">' : '<span>') + escHtml(l.trim()) + '</span>').join('<br>')
        : '<i>盤面変化なし</i>';
      const logHtml = t.logs.length ? t.logs.map(l => escHtml(l)).join('<br>') : '<i>なし</i>';
      const eff = t.effectId.startsWith(t.card + '-') ? t.effectId.slice(t.card.length + 1) : t.effectId;
      return `<tr class="${cls}" data-tags="${tags}"><td class="c">${escHtml(t.card)}<br><small>${escHtml(t.name)}</small></td>`
        + `<td class="c">${escHtml(eff)}<br><small>${t.type}</small></td>`
        + `<td>${orig ? escHtml(orig) : '<i>なし</i>'}</td><td>${dec ? escHtml(dec) : '<i>—</i>'}</td>`
        + `<td class="mono">${diffHtml}</td><td class="mono">${logHtml}</td>`
        + `<td class="st${bad ? ' b' : ''}">${t.status}${sus ? '<br>要review' : ''}${cr ? '<br>側跨ぎ' : ''}</td></tr>`;
    }).join('\n');
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>挙動監査 ${escHtml(s)}</title><style>${css}</style></head><body>`
      + `<header><a href="index.html">← 索引</a><h1>${escHtml(s)}</h1><span class="counts">効果 ${traces.length}／要review ${suspect}／側跨ぎ ${cross}／crash ${crash}</span>`
      + `<div class="bar"><input type="text" id="q" placeholder="検索(カード名/原文/差分…)"><label><input type="checkbox" id="fs"> 要reviewのみ</label><label><input type="checkbox" id="fx"> 側跨ぎのみ</label></div></header>`
      + `<div class="wrap"><table><thead><tr><th>カード</th><th>効果</th><th>原文</th><th>逆翻訳</th><th>盤面差分</th><th>engineログ</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table></div>`
      + `<script>${script}</script></body></html>`;
    const file = fname(s);
    fs.writeFileSync(join(outDir, file), html, 'utf8');
    setStats.push({ set: s, file, n: traces.length, suspect, cross, crash });
  }
  const idxRows = setStats.map(x =>
    `<tr><td><a href="${x.file}">${escHtml(x.set)}</a></td><td class="c">${x.n}</td><td class="c">${x.suspect}</td><td class="c">${x.cross}</td><td class="c">${x.crash}</td></tr>`).join('\n');
  const tot = setStats.reduce((a, x) => ({ n: a.n + x.n, s: a.s + x.suspect, c: a.c + x.cross, cr: a.cr + x.crash }), { n: 0, s: 0, c: 0, cr: 0 });
  const idx = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>挙動トレース監査 索引</title><style>${css}</style></head><body>`
    + `<header><h1>挙動トレース監査（Behavior Audit）索引</h1><span class="counts">${setStats.length} セット／効果 ${tot.n}／要review ${tot.s}／側跨ぎ ${tot.c}／crash ${tot.cr}</span></header>`
    + `<div class="wrap"><table><thead><tr><th>セット</th><th>効果</th><th>要review</th><th>側跨ぎ</th><th>crash</th></tr></thead><tbody>${idxRows}</tbody></table></div></body></html>`;
  fs.writeFileSync(join(outDir, 'index.html'), idx, 'utf8');
  console.log(`HTML生成: ${HTML_OUT}/ に ${setStats.length} セット + index.html（効果 ${tot.n}／要review ${tot.s}／側跨ぎ ${tot.c}／crash ${tot.cr}）`);
} else if (QUEUE) {
  // ④ 要レビュー・キュー: 非CONTINUOUS × OK完走 × 盤面無変化 × 低情報ログ
  const suspects: Trace[] = [];
  let scanned = 0;
  for (const [num, effs] of effectsMap) {
    for (const eff of effs) {
      if (eff.effectType === 'CONTINUOUS') continue;
      const t = traceEffect(num, eff);
      scanned++;
      if (t.status === 'OK' && t.diff.length === 0 && lowInfoLog(t.logs)) suspects.push(t);
    }
  }
  console.log(`# 要レビュー・キュー（非CONTINUOUS・無変化・低情報ログ）: ${suspects.length} / ${scanned} 効果`);
  console.log(`# 「対象不在の空振り」も含む＝シナリオビルダー拡充で減る。owner系/欠落no-opバグの母集団。\n`);
  for (const t of suspects) {
    console.log(`${t.card}\t${t.effectId}\t${t.type}\t${(cardMap.get(t.card)?.EffectText ?? '').slice(0, 60).replace(/\s+/g, ' ')}`);
  }
} else {
  // トレース表示（--id / --set / デフォルトはサンプル）
  let targets: string[];
  if (ONLY_IDS) targets = ONLY_IDS;
  else if (ONLY_ID) targets = [ONLY_ID];
  else if (SET) targets = [...effectsMap.keys()].filter(n => n.startsWith(SET));
  else targets = ['WX25-P2-030', 'WXDi-D06-011', 'WX01-001']; // 試作サンプル
  let shown = 0;
  for (const num of targets) {
    if (shown >= LIMIT) break;
    const effs = effectsMap.get(num);
    if (!effs) { console.log(`(no effects: ${num})`); continue; }
    for (const eff of effs) { printTrace(traceEffect(num, eff)); shown++; if (shown >= LIMIT) break; }
  }
}
