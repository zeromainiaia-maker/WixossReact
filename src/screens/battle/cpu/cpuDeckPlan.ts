import type { CardData, PlayerState } from '../../../types';
import { getCardNum } from '../../../engine/execUtils';
import { CPU_ARTS_KNOWLEDGE_USE } from '../../../data/cpuArtsKnowledgeUse';
import { DEFAULT_CPU_POLICY, type CpuPolicy, type PlanWeights } from './cpuPolicy';
import {
  CPU_STATE_PLACE_LABELS, countCardsInState, cpuStateDef, statePlacesFor, stateUnit, type CpuStatePlace,
} from './cpuPlanStates';

/**
 * 🆕**CPU デッキの作戦データ**（§5.7 `S-2`・2026-09-17）＝デッキごとに「どの札が大事か・何を先に出すか・どのコンボを狙うか」を持たせる。
 *
 * ■ なぜ要るか（ユーザー指摘）＝「CPU の使うデッキによって強い行動が変わる」「複数のカードのコンボが強い」。
 *   `S-1` の強さ表はカード1枚ずつの採点なので、**デッキ固有の役割とカード同士の組み合わせ**は表せない。探索（`S-3`）なしで決まる部分をデータで持つ。
 *
 * ■ 中身（`decks.cpu_plan`・CPU デッキだけ）
 *   - 🔴**キーカード（`keyCards`）は 2026-09-27 に撤去した**（ユーザー判断）＝「エナに置かない・捨てない・マリガンで戻さない」は
 *     **Lv の高い札を序盤の手札に抱え込ませて弱くした**（インフル軸の実測＝コンボの札を守る同じ仕組みを止めると作戦なしと同じ試合に戻った）。
 *     コンボの札を手元に残す加点（`comboKeep`）とマリガンで戻さない扱いも一緒に外した。保存済みの `keyCards` は読み捨てる。
 *   - 🔴**「札の役割」（優先して出す `priorityCards`・狙う `prefer`・避ける `avoid`）も同日に撤去した**（ユーザー判断）＝
 *     狙う／避けるは**効果の良し悪しを見ない一律の加点**（自分の札を「避ける」と強化の対象からも外れる）、優先は状況で変わる。
 *     実測でも判断を1手も変えず（インフル軸の案4）、ユーザーの34デッキで使っているデッキは0件だった。保存済みの値は読み捨てる。
 *     効果ごとの向きは**狙い方の規則**とコンボの手の「選ぶ先」で書く。
 *   - `combos`＝**順番に打つ手の列**（🆕§5.7 `S-14`）：1手ごとに**出す／【起】で使う／アーツで撃つ／スペルで使う**を持つ。
 *     後の手の札が手元にあれば前の手を先に打ち、前の手が済むまで後の手は温存し、前が済んだら後を最優先にする。
 *
 * ■ 使い方＝`S-1` の強さ（パワー換算）に**足し引きする点数**を返すだけ。可否の判定・実行には関わらない（§5.6.3）。
 *   カードはカード番号（instance の `#…` を外した番号）で持つ。
 */
/**
 * 🆕**コンボの1手の「使い方」**（§5.7 `S-14`・2026-09-21）。
 * 🔴**なぜ要るか（実測）**＝21デッキの作戦データを下書きしたら、**3件のコンボが「出す」では書けなかった**
 *   （`WD06` リュウグウの【起】でライフを入れ替える／`WD08` ウムル＝フィーラの【出】→ネビュラを**トラッシュから【起】**／
 *   `WD16` Ｆ・Ｍ・Ｓ の【起】でハンデス→Ｇ・Ｌ・Ｋ が出せる）。
 * ⚠**`activate` は「場・手札・トラッシュ・エナのどこから撃つか」を区別しない**＝どの窓でも「その札の【起】を使った」で1つ。
 */
export type CpuComboUse = 'deploy' | 'activate' | 'arts' | 'spell';

/** 選べる使い方（UI の並び順＝この順）。 */
export const CPU_COMBO_USES: readonly CpuComboUse[] = ['deploy', 'activate', 'arts', 'spell'];

/** 画面と逆引きの表示名。 */
export const CPU_COMBO_USE_LABELS: Readonly<Record<CpuComboUse, string>> = {
  deploy: '出す', activate: '【起】で使う', arts: 'アーツで撃つ', spell: 'スペルで使う',
};

/**
 * 🆕**その効果が「選ぶ」ときの選び方**（2026-09-25 ユーザー要望「コンボでカードの効果やその効果の選ぶ先まで決めたい」）。
 * - `opp`／`self`＝**相手の札を選ぶとき／自分の札を選ぶとき**の狙い方（🆕2026-09-26 `S-36`＝分けた。未指定＝規則へ落ちる）。
 * - `cards`＝**この札を優先して選ぶ**（対象・サーチ・公開から選ぶ、のどれにも効く＝`planTargetBonus` と同じ口）。
 *   ⚠**自分のデッキの札だけ**（`pruneCpuDeckPlan` がデッキ外を落とす）。
 * ⚠旧形 `{ mode }` は**両側へ同じ狙い方**として読む（`normalizeCpuDeckPlan`＝旧の意味＝得になる側の並び）。
 */
export interface CpuEffectPick {
  opp?: CpuSideTarget;
  self?: CpuSideTarget;
  cards?: string[];
}

/** コンボの1手。 */
export interface CpuComboStep {
  num: string;
  use: CpuComboUse;
  /**
   * 🆕**どの効果か**（2026-09-25）＝`-E1` / `-E2` / `-BURST` … の effectId。未指定＝その札のどの効果でも。
   * 🔑`activate` では**どの【起】を使うか**まで絞る（加点も「済んだ」の判定もその効果だけ）。
   *   `deploy`／`arts`／`spell` では `pick` を当てる効果を決めるだけ（出す・撃つこと自体は札単位）。
   */
  effectId?: string;
  /** 🆕この手の効果が選ぶときの選び方（未指定＝いつもどおり）。 */
  pick?: CpuEffectPick;
}

/**
 * コンボ＝**手の列**（2手に限らない）。
 * 🔴**旧形 `{ first, then }` も読める**（`normalizeCpuDeckPlan` が「出す → 出す」の2手へ変換する）＝
 *   既に入力済みの `decks.cpu_plan` を壊さない。
 */
export interface CpuDeckCombo {
  steps: CpuComboStep[];
  /**
   * 🆕2026-09-27＝**コンボを始める条件**（狙い方の規則と同じ形・判定も同じ `cpuTargetCondHolds`）。空・未指定＝いつでも。
   * 🔑**見るのは「まだ1手も済んでいない」ときだけ**＝始めたコンボは条件が崩れても最後まで打つ
   *   （「相手の場にウィルスが0」で始めたコンボは、1手目のクロコウジがウィルスを置いた瞬間に条件が崩れる）。
   * 🔴**なぜ要るか（実測 2026-09-27・インフル軸）**＝条件の無い「クロコウジ → インフル」は、クロコウジの【出】が働かない盤面でも
   *   クロコウジを先に出させ（配置 78回 vs 作戦なし 44回）、残ライフ差 −1.04 で有意に弱くなった。
   */
  conds?: CpuTargetCond[];
  /** 条件の組み方（未指定＝`and`）。⚠`or` のときだけ保存する。 */
  combine?: CpuCondCombine;
}

/**
 * 🆕**効果の対象の狙い方**（§5.7 `S-32`・2026-09-21 ユーザー要望
 * 「相手のパワーの大きいもの」「パワーを下げることでバニッシュできるもの」「固有のカード指定」）。
 * - `strongest`＝**既定**。価値（パワー＋効果）が高い順＝`S-22` で入れた挙動そのまま。
 * - `killable`＝**その効果で場から離せる対象を先に**（パワーを下げて0以下にできる）。**相手の札だけ**。
 *   🔴**「離せる」が分かるのはパワーを下げる効果だけ**＝バニッシュ等は全部離せるので `strongest` と同じになる。
 * - `weakest`＝価値の低い順（⚠**自分の札を対象に取る効果**で「安いものを差し出す」向き）。
 * - 🆕`beatsFront`（2026-09-26 `S-36`）＝**効果の後、正面とのバトルに勝てるようになるものを先に**
 *   （自分の札＝強化して正面の相手シグニを上回る／相手の札＝弱めて正面の自分のシグニが上回れる）。
 *   🔑**バトルの勝ちは公式ルールどおり「パワー以上」**（`cpuAttackValueOf` と同じ）。
 *   ⚠**分かるのはパワーを増減・固定する効果だけ**（それ以外は `strongest` と同じ並び）。
 */
export type CpuTargetMode = 'strongest' | 'killable' | 'weakest' | 'beatsFront';

/** 選べる狙い方（UI の並び順）。 */
export const CPU_TARGET_MODES: readonly CpuTargetMode[] = ['strongest', 'killable', 'weakest', 'beatsFront'];

/** 画面と逆引きの表示名（側を問わない短い名前＝ログ・旧形の表示）。 */
export const CPU_TARGET_MODE_LABELS: Readonly<Record<CpuTargetMode, string>> = {
  strongest: 'パワー・効果が強いもの',
  killable: 'パワーを下げて落とせるものを優先',
  weakest: '弱いもの',
  beatsFront: '効果後に正面を上回るもの',
};

/** 🆕2026-09-26 `S-36`＝狙い方を当てる側（相手の札／自分の札）。 */
export type CpuTargetSide = 'opp' | 'self';

/**
 * 🆕**側ごとに選べる狙い方**（`S-36`）＝🔴**効かない選択肢を出さない**。
 * `killable`（パワーを0以下にする）は**相手の札だけ**＝自分の札に当てる意味が無い。
 */
export const CPU_TARGET_MODES_BY_SIDE: Readonly<Record<CpuTargetSide, readonly CpuTargetMode[]>> = {
  opp: ['strongest', 'killable', 'weakest', 'beatsFront'],
  self: ['strongest', 'weakest', 'beatsFront'],
};

/** 🆕側ごとの表示名（`S-36`）＝「正面」がどちらのシグニかを名前に書く。 */
export const CPU_TARGET_MODE_LABELS_BY_SIDE: Readonly<Record<CpuTargetSide, Readonly<Record<CpuTargetMode, string>>>> = {
  opp: {
    strongest: 'パワー・効果が強いもの',
    killable: 'パワーを下げて落とせるもの',
    weakest: '弱いもの',
    beatsFront: '効果後、正面の自分のシグニが上回れるもの',
  },
  self: {
    strongest: 'パワー・効果が強いもの',
    killable: 'パワーを下げて落とせるもの',
    weakest: '弱いもの',
    beatsFront: '効果後、正面の相手シグニを上回るもの',
  },
};

/** 🆕**片側の狙い方**（`S-36`）＝並びの主キー＋「アップ状態を優先」。 */
export interface CpuSideTarget {
  mode: CpuTargetMode;
  /** 🆕**アップ状態のシグニを先に**（ダウン状態のものは後回し）＝狙い方より先に効く。 */
  upFirst?: boolean;
}

/** 🆕**解決済みの狙い方**（両側）＝`pickCpuTargets` が候補の持ち主で使い分ける。 */
export interface CpuTargetSpec {
  opp: CpuSideTarget;
  self: CpuSideTarget;
}

export const DEFAULT_CPU_TARGET_SPEC: CpuTargetSpec = { opp: { mode: 'strongest' }, self: { mode: 'strongest' } };

/**
 * 🆕**狙い方を切り替える条件**（§5.7 `S-32` ②・2026-09-21／🆕2026-09-26 ユーザー要望で作り直し）。
 * 🔴旧＝閉じた4択（`always`／`myLife2OrLess`／`oppLife2OrLess`／`oppField3`）を1つだけ。
 * 🆕新＝**「どちらの・どの置き場が・何枚 以下／以上／ちょうど」の条件を複数**持ち、**全部（AND）／どれか（OR）**で組む。
 * 🔑**式は構造で持つ**（自由な文字列の式にしない）＝画面・保存・判定の3か所で解釈がずれない。判定は `cpuTargetCondHolds` の1本。
 * ⚠**見るのは公開情報だけ**（枚数）＝相手の手札の中身は見ない（カンニング）。
 * ⚠旧形の `when` は `normalizeCpuDeckPlan` が条件へ読み替える（挙動不変）。
 */
export type CpuCondSide = 'me' | 'opp';
export type CpuCondZone = 'life' | 'hand' | 'energy' | 'trash' | 'field';
export type CpuCondCmp = 'le' | 'ge' | 'eq';
export type CpuCondCombine = 'and' | 'or';

export interface CpuTargetCond {
  side: CpuCondSide;
  /**
   * 置き場。🆕`state` があるときは**その状態のカードを数える置き場**（`field`／`energy`／`hand`／`trash`）＝
   * 使える置き場は `cpuPlanStates.statePlacesFor`（相手の手札は不可）。⚠プレイヤー側の状態（バリア・コイン）は `field` で保存し、置き場を見ない。
   */
  zone: CpuCondZone;
  cmp: CpuCondCmp;
  /** 0〜99 の整数。 */
  n: number;
  /** 🆕2026-09-26＝特殊状態（`cpuPlanStates.CPU_STATE_DEFS` のキー）。未指定＝その置き場の枚数そのもの。 */
  state?: string;
  /**
   * 🆕2026-09-26＝**パワーで絞る**（`zone: 'field'`・`state` なしのときだけ）＝「場のパワー〈power〉以上／以下のシグニが n 体…」。
   * 🔑パワーは**実効パワー**（engine の `calcFieldPowers`＝常在の修正込み）。渡されない経路では印刷値で数える。
   */
  power?: number;
  /** パワーの比べ方（`power` があるときだけ・未指定は保存しない＝`ge`）。 */
  powerCmp?: CpuCondPowerCmp;
}

/** 🆕パワーの比べ方（🆕2026-09-26 ユーザー要望で「ちょうど」も）。 */
export type CpuCondPowerCmp = 'ge' | 'le' | 'eq';
export const CPU_COND_POWER_CMPS: readonly CpuCondPowerCmp[] = ['ge', 'le', 'eq'];
/** パワーの上限（∞ は数えない＝入力の上限だけ決める）。 */
export const CPU_COND_POWER_MAX = 99999;

export const CPU_COND_SIDES: readonly CpuCondSide[] = ['me', 'opp'];
export const CPU_COND_ZONES: readonly CpuCondZone[] = ['life', 'hand', 'energy', 'trash', 'field'];
export const CPU_COND_CMPS: readonly CpuCondCmp[] = ['le', 'ge', 'eq'];
export const CPU_COND_COMBINES: readonly CpuCondCombine[] = ['and', 'or'];

export const CPU_COND_SIDE_LABELS: Readonly<Record<CpuCondSide, string>> = { me: '自分', opp: '相手' };
export const CPU_COND_ZONE_LABELS: Readonly<Record<CpuCondZone, string>> = {
  life: 'ライフ', hand: '手札', energy: 'エナ', trash: 'トラッシュ', field: '場のシグニ',
};
export const CPU_COND_CMP_LABELS: Readonly<Record<CpuCondCmp, string>> = { le: '以下', ge: '以上', eq: 'ちょうど' };
export const CPU_COND_COMBINE_LABELS: Readonly<Record<CpuCondCombine, string>> = {
  and: 'すべて満たす（AND）', or: 'どれか1つ満たす（OR）',
};

/**
 * 🆕**条件の枚数の単位**（表示と画面の入力欄の横の両方がこれを読む＝食い違わせない）。
 * ⚠パワーの条件は「枚」（2026-09-26 ユーザー指定）。
 */
export function cpuCondUnit(c: CpuTargetCond): string {
  if (c.state) return stateUnit(c.state, c.zone as CpuStatePlace);
  if (c.power !== undefined && c.zone === 'field') return '枚';
  return c.zone === 'field' ? '体' : '枚';
}

/** 条件1つの表示（例「自分のライフが2枚以下」）。 */
export function cpuTargetCondLabel(c: CpuTargetCond): string {
  const unit = cpuCondUnit(c);
  if (c.state) {
    const def = cpuStateDef(c.state);
    const place = def?.group === 'player' ? '' : `${CPU_STATE_PLACE_LABELS[c.zone as CpuStatePlace] ?? c.zone}の`;
    return `${CPU_COND_SIDE_LABELS[c.side]}の${place}${def?.label ?? c.state}が${c.n}${unit}${c.cmp === 'eq' ? '' : CPU_COND_CMP_LABELS[c.cmp]}`;
  }
  if (c.power !== undefined && c.zone === 'field') {
    return `${CPU_COND_SIDE_LABELS[c.side]}の場のパワー${c.power}${CPU_COND_CMP_LABELS[c.powerCmp ?? 'ge']}のシグニが${c.n}${unit}${c.cmp === 'eq' ? '' : CPU_COND_CMP_LABELS[c.cmp]}`;
  }
  return `${CPU_COND_SIDE_LABELS[c.side]}の${CPU_COND_ZONE_LABELS[c.zone]}が${c.n}${unit}${c.cmp === 'eq' ? '' : CPU_COND_CMP_LABELS[c.cmp]}`;
}

/** 規則の条件の表示（空＝「いつでも」）。 */
export function cpuTargetCondsLabel(conds: readonly CpuTargetCond[], combine: CpuCondCombine = 'and'): string {
  if (conds.length === 0) return 'いつでも';
  return conds.map(cpuTargetCondLabel).join(combine === 'or' ? ' または ' : ' かつ ');
}

/** 盤面でその置き場の枚数（場のシグニは埋まっているゾーンの数）。特殊状態は `cpuPlanStates.countCardsInState`。 */
function condCount(st: PlayerState, zone: CpuCondZone): number {
  switch (zone) {
    case 'life': return st.life_cloth?.length ?? 0;
    case 'hand': return st.hand?.length ?? 0;
    case 'energy': return st.energy?.length ?? 0;
    case 'trash': return st.trash?.length ?? 0;
    case 'field': return st.field.signi.filter(z => (z?.length ?? 0) > 0).length;
  }
}

/**
 * 🆕**場のパワー〈power〉以上／以下のシグニの数**（2026-09-26）。
 * 🔑実効パワーは `fieldPowers`（`calcFieldPowers` の結果＝instance ID で引く）。無ければ印刷値（`card.Power`）。
 * ⚠パワーが読めないシグニ（`-` など）は数えない。
 */
function countFieldPower(
  st: PlayerState, power: number, cmp: CpuCondPowerCmp,
  cardMap: Map<string, CardData> | undefined, fieldPowers: ReadonlyMap<string, number> | undefined,
): number {
  let n = 0;
  for (const stack of st.field.signi) {
    const top = stack?.at(-1);
    if (!top) continue;
    const printed = (cardMap?.get(top) ?? cardMap?.get(getCardNum(top)))?.Power;
    const p = fieldPowers?.get(top) ?? (printed === '∞' ? Infinity : parseInt(printed ?? '', 10));
    if (Number.isNaN(p)) continue;
    if (cmp === 'le' ? p <= power : cmp === 'eq' ? p === power : p >= power) n++;
  }
  return n;
}

/** 🆕**条件の判定（1本）**＝空なら常に真。 */
export function cpuTargetCondHolds(
  conds: readonly CpuTargetCond[], combine: CpuCondCombine | undefined, me: PlayerState, opp: PlayerState,
  /** 🆕キーワード能力の状態を数えるのに要る（無ければキーワードは0枚と数える）。 */
  cardMap?: Map<string, CardData>,
  /** 🆕パワーの条件で使う実効パワー（`calcFieldPowers`・遅延＝パワーの条件があるときだけ計算）。無ければ印刷値。 */
  fieldPowers?: () => ReadonlyMap<string, number>,
): boolean {
  if (conds.length === 0) return true;
  let powers: ReadonlyMap<string, number> | undefined;
  const one = (c: CpuTargetCond) => {
    const st = c.side === 'me' ? me : opp;
    const v = c.state ? countCardsInState(st, c.state, c.zone as CpuStatePlace, cardMap)
      : c.power !== undefined && c.zone === 'field'
        ? countFieldPower(st, c.power, c.powerCmp ?? 'ge', cardMap, powers ??= fieldPowers?.())
        : condCount(st, c.zone);
    return c.cmp === 'le' ? v <= c.n : c.cmp === 'ge' ? v >= c.n : v === c.n;
  };
  return combine === 'or' ? conds.some(one) : conds.every(one);
}

/** 旧形の `when`（閉じた4択）→ 条件。知らない値は「いつでも」。 */
const LEGACY_WHEN: Readonly<Record<string, CpuTargetCond[]>> = {
  always: [],
  myLife2OrLess: [{ side: 'me', zone: 'life', cmp: 'le', n: 2 }],
  oppLife2OrLess: [{ side: 'opp', zone: 'life', cmp: 'le', n: 2 }],
  oppField3: [{ side: 'opp', zone: 'field', cmp: 'ge', n: 3 }],
};

/** v0.576 の形（置き場＝場の特殊状態6つ）→ 新しい形（場 × 状態）。 */
const LEGACY_STATE_ZONES = new Set(['virus', 'infected', 'frozen', 'charm', 'acce', 'rise']);

/**
 * DB の値から条件を作る（⚠知っている値だけ・枚数は 0〜99 の整数へ丸める）。
 * 🔴**状態つきは置き場を `statePlacesFor` で検算する**＝相手の手札・場でしか成り立たない状態のエナ等は落とす（効かない条件を残さない）。
 */
function toCond(raw: unknown): CpuTargetCond | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const n = Number(r.n);
  if (!CPU_COND_SIDES.includes(r.side as CpuCondSide) || !CPU_COND_CMPS.includes(r.cmp as CpuCondCmp) || !Number.isFinite(n)) return null;
  const side = r.side as CpuCondSide, cmp = r.cmp as CpuCondCmp, nn = Math.max(0, Math.min(99, Math.round(n)));
  // ⚠v0.576 の旧形（zone に状態名）は「場 × その状態」へ。
  const legacyState = typeof r.zone === 'string' && LEGACY_STATE_ZONES.has(r.zone) ? r.zone : undefined;
  const state = legacyState ?? (typeof r.state === 'string' && r.state ? r.state : undefined);
  const zone = legacyState ? 'field' : r.zone;
  if (state !== undefined) {
    const def = cpuStateDef(state);
    if (!def) return null;
    if (def.group === 'player') return { side, zone: 'field', cmp, n: nn, state };
    if (!statePlacesFor(state, side).includes(zone as CpuStatePlace)) return null;
    return { side, zone: zone as CpuCondZone, cmp, n: nn, state };
  }
  if (!CPU_COND_ZONES.includes(zone as CpuCondZone)) return null;
  // 🆕パワーの条件は場のシグニだけ（ほかの置き場に付いていたら読み捨てる＝効かない条件を残さない）。
  const pw = Number(r.power);
  if (zone === 'field' && r.power !== undefined && r.power !== null && Number.isFinite(pw)) {
    const powerCmp = CPU_COND_POWER_CMPS.includes(r.powerCmp as CpuCondPowerCmp) ? (r.powerCmp as CpuCondPowerCmp) : 'ge';
    return {
      side, zone: 'field', cmp, n: nn, power: Math.max(0, Math.min(CPU_COND_POWER_MAX, Math.round(pw))),
      ...(powerCmp !== 'ge' ? { powerCmp } : {}),
    };
  }
  return { side, zone: zone as CpuCondZone, cmp, n: nn };
}

/**
 * 🆕**狙い方の切り替え規則**（§5.7 `S-32` ②③）＝**上から順に、最初に当たった1つ**が狙い方を決める。
 * - `sourceCards` が空＝**どの効果でも**／指定あり＝**その札の効果のときだけ**（③ 効果ごとの指示）。
 * - `conds` が空でない＝**盤面の条件つき**（② 条件つき・🆕2026-09-26＝複数の条件を AND／OR で組める）。
 * - 🆕2026-09-26 `S-36`＝**相手の札・自分の札で別の狙い方**（`opp`／`self`）。片側だけ書いた規則は、
 *   **もう片側では当たらない扱い**＝下の規則へ落ちる（側ごとに独立に上から探す）。
 * 🆕2026-09-25＝**「どの効果でも・いつでも」も書ける**（削った「既定」の select の置き換え）＝正規化で**末尾へ回す**
 *   （上にあると下の規則が1つも当たらなくなる）。⚠**どれにも当たらなければ `strongest`**。
 */
export interface CpuTargetRule {
  sourceCards: string[];
  /**
   * 🆕**効果単位の指定**（2026-09-25 ユーザー要望「複数の効果を持つ札は効果ごとに区別する」・ライフバーストの狙い先）。
   * 空＝`sourceCards` の札の**どの効果でも**／指定あり＝**その効果のときだけ**（`-E2` / `-BURST` …）。
   */
  sourceEffectIds?: string[];
  /** 🆕2026-09-26＝盤面の条件（空＝いつでも）。 */
  conds: CpuTargetCond[];
  /** 🆕条件の組み方（未指定＝`and`）。⚠`or` のときだけ保存する。 */
  combine?: CpuCondCombine;
  /** 🆕相手の札を選ぶときの狙い方（未指定＝この規則は相手の札には当たらない）。 */
  opp?: CpuSideTarget;
  /** 🆕自分の札を選ぶときの狙い方（未指定＝この規則は自分の札には当たらない）。 */
  self?: CpuSideTarget;
}

/**
 * 🆕§5.7 `S-32`＝対象の狙い方（デッキごと）。
 * 🔴**2026-09-25 に3つ削った**（ユーザー判断「ほぼ意味をなしていない」）：
 *   ①**既定の狙い方**（`mode`）＝規則「どの効果でも・いつでも」と同じ意味の二重の入口
 *   ②**属性で狙う／避ける**（クラス・レベル・パワー帯）＝相手の山は分からず、効果ごとの規則で書くほうが正確
 *   ③**相手の札の名指し**＝相手の山は分からない（数千枚から1枚を当てにいく指定は当たらない）
 *   ⚠保存済みの①は `normalizeCpuDeckPlan` が**末尾の規則へ移す**（挙動を変えない）。②③は読み捨てる。
 * 🔴**2026-09-27 に「狙う／避ける」（自分の札の固有指定）も削った**＝効果の良し悪しを見ない一律の加点だった（冒頭）。
 */
export interface CpuTargetPlan {
  /** 🆕§5.7 `S-32` ②③＝狙い方の切り替え規則（上から順・最初に当たった1つ）。 */
  rules?: CpuTargetRule[];
}

export const EMPTY_CPU_TARGET_PLAN: CpuTargetPlan = { rules: [] };

/**
 * 🆕**札の使いどころ**（§5.7 `S-31` ③・2026-09-21 ユーザー要望）。
 *
 * 🔴**なぜ要るか（実測）**＝CPU がアーツを使えるのは **`defensiveKindOf` が「守り」と分類できた札だけ**
 *   （無効化／除去／軽減の3分類）。ユーザー作21デッキのアーツ **76種のうち CPU が使うのは 24（31.6%）**で、
 *   **8デッキは1枚も使えない**。残り52種は「分類できない」＝ドロー・サーチ・強化・展開・手札破壊など
 *   **盤面評価が要るので v1 が意図的に見送った**もの。⇒ **機械が決められない分類を、作り手が書く。**
 *
 * - `defense`＝**守りで使う**（相手のアタックステップ＝応答窓）
 * - `offense`＝**攻めで使う**（自分のターン）
 * - `both`＝どちらでも
 * - `never`＝**使わない**（温存する／CPU が撃つと噛み合わない札）
 *
 * 🆕2026-09-26 `S-37`＝**「使いどころ」はアタックフェイズに使える札だけに書く**（ユーザー判断）＝
 *   ⚠狙い方の規則の「使うタイミング」は**狙い方を切り替えるだけ**（スペルを使うか否かは決めない）。
 *   - **アーツ**＝`defense`＝相手のアタックフェイズ／`offense`＝**自分のターン**（メインフェイズも含む・従来どおり）＋分類の絞りを外す指名。
 *     🆕2026-09-28＝**アシストルリグ（アシストグロウ）もアーツと同じ読み方**（ユーザー指示「実質アーツ」・`listCpuAssistGrows`／`cpuAssistGrow.ts`）。
 *   - 🆕**アーツ以外**（ピース・《アタックフェイズアイコン》の【起】）＝**窓を絞るだけ**（`planAllowsUseIn`）：
 *     `offense`＝**自分のアタックフェイズだけ**（メインフェイズでは使わない）／`defense`＝**相手のアタックフェイズだけ**／
 *     `both`＝両方のアタックフェイズ（メインでは使わない）。指定なし＝従来どおり。
 *   ⚠スペルに保存済みの `never` は従来どおり効く（`planForbidsUse`）。
 * ⚠**`never` は「使う」手だけを止める**（アーツ・スペル・【起】・ピース）＝**召喚（出す）は止めない**
 *   （出したくない札はデッキから抜けばよい＝盤面に出す手まで止めると「手札に抱えて手札上限で捨てる」だけになる）。
 */
export type CpuCardUse = 'defense' | 'offense' | 'both' | 'never';

/** 画面の選択肢の並び（`'auto'` は「既定」＝この表に**入れない**＝指定が無い状態）。 */
export const CPU_CARD_USES: readonly CpuCardUse[] = ['defense', 'offense', 'both', 'never'];

export const CPU_CARD_USE_LABELS: Readonly<Record<CpuCardUse, string>> = {
  defense: '守りで使う', offense: '攻めで使う', both: '守りでも攻めでも使う', never: '使わない',
};

/**
 * 🆕**エナゾーンにある札の扱い**（2026-09-26 ユーザー要望）＝CPU がエナでコストを払うとき、その札を**どの順で使うか**。
 * - `spend`＝**積極的にコストとして使う**（ほかのエナより先に払う）。
 * - `keep`＝**できるだけエナに温存する**（ほかのエナで払えるならそちらを使う）。🔴**使わないわけではない**＝
 *   それを払わないとコストが足りないときは払う（「払えない」にはしない）。
 * 🔑**読むのは `planEnaPayRank` の1本**＝支払いの選び手（`selectEnergyIndicesForCost`／召喚コスト／エナを落とすコスト／
 *   効果の任意コスト）はこの順位で並べるだけ。可否は変えない。
 * ⚠**メインデッキの札だけ**（エナに行くのはシグニとスペル）。
 */
export type CpuEnaUse = 'spend' | 'keep';

export const CPU_ENA_USES: readonly CpuEnaUse[] = ['spend', 'keep'];

export const CPU_ENA_USE_LABELS: Readonly<Record<CpuEnaUse, string>> = {
  spend: '積極的にコストとして使う', keep: 'できるだけエナに温存する（必要なら使う）',
};

export interface CpuDeckPlan {
  combos: CpuDeckCombo[];
  /** 🆕§5.7 `S-32`＝効果の対象の狙い方。 */
  targeting: CpuTargetPlan;
  /** 🆕§5.7 `S-31` ③＝札ごとの使いどころ（カード番号 → 使いどころ。**指定が無い札は既定＝従来どおり**）。 */
  cardUse: Record<string, CpuCardUse>;
  /** 🆕2026-09-26＝エナゾーンにある札の扱い（カード番号 → 扱い。**指定が無い札は既定＝従来どおり**）。 */
  enaUse?: Record<string, CpuEnaUse>;
}

export const EMPTY_CPU_DECK_PLAN: CpuDeckPlan = {
  combos: [], targeting: EMPTY_CPU_TARGET_PLAN, cardUse: {}, enaUse: {},
};

/**
 * 足し引きする点数（パワー換算）。`S-6` の自己対戦で調整する対象。
 * 🔴**実体は `cpuPolicy.DEFAULT_CPU_POLICY.planWeights`**（§5.7 `S-6` 第2段）＝**値をここに書かない**。
 */
export const PLAN_WEIGHTS: PlanWeights = DEFAULT_CPU_POLICY.planWeights;

/**
 * DB の1件をコンボへ（🆕新形 `{steps}` ／🔴旧形 `{first, then}` の両対応）。
 * ⚠**同じ手の重複と空の番号は落とす**（UI から壊れた値が来ても効かないだけにする）。
 */
function toCombo(c: Record<string, unknown>): CpuDeckCombo | null {
  if (Array.isArray(c.steps)) {
    const seen = new Set<string>();
    const steps: CpuComboStep[] = [];
    for (const raw of c.steps) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const num = String(r.num ?? '');
      const use = CPU_COMBO_USES.includes(r.use as CpuComboUse) ? (r.use as CpuComboUse) : 'deploy';
      const effectId = typeof r.effectId === 'string' && r.effectId ? r.effectId : undefined;
      const key = `${num}/${use}/${effectId ?? ''}`;
      if (!num || seen.has(key)) continue;
      seen.add(key);
      const pick = toEffectPick(r.pick);
      steps.push({ num, use, ...(effectId ? { effectId } : {}), ...(pick ? { pick } : {}) });
    }
    if (steps.length === 0) return null;
    // 🆕2026-09-27＝始める条件（規則の条件と同じ読み方＝知らない値は落とす）。
    const conds = Array.isArray(c.conds) ? c.conds.map(toCond).filter((x): x is CpuTargetCond => !!x) : [];
    const combine: CpuCondCombine = c.combine === 'or' && conds.length >= 2 ? 'or' : 'and';
    return { steps, ...(conds.length > 0 ? { conds } : {}), ...(combine === 'or' ? { combine } : {}) };
  }
  // 🔴旧形＝「A を出す → B を出す」。
  const first = String(c.first ?? ''), then = String(c.then ?? '');
  if (!first || !then || first === then) return null;
  return { steps: [{ num: first, use: 'deploy' }, { num: then, use: 'deploy' }] };
}

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];

/** DB の値から「選び方」を作る（⚠知っている値だけ＝空なら `undefined`）。 */
function toEffectPick(raw: unknown): CpuEffectPick | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  // ⚠旧形 `{ mode }`（2026-09-25）＝**両側へ同じ狙い方**（旧の意味＝得になる側の並び）。
  const legacy = toSideTarget(r.mode !== undefined ? { mode: r.mode } : undefined);
  const opp = toSideTarget(r.opp, 'opp') ?? legacy;
  const self = toSideTarget(r.self, 'self') ?? (legacy && CPU_TARGET_MODES_BY_SIDE.self.includes(legacy.mode) ? legacy : undefined);
  const cards = strList(r.cards);
  if (!opp && !self && cards.length === 0) return undefined;
  return { ...(opp ? { opp } : {}), ...(self ? { self } : {}), ...(cards.length ? { cards } : {}) };
}

/**
 * DB の値から片側の狙い方を作る（⚠知っている値だけ）。
 * `side` を渡すと**その側で選べない狙い方は落とす**（自分の札の `killable` など＝効かない指定を残さない）。
 */
function toSideTarget(raw: unknown, side?: CpuTargetSide): CpuSideTarget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const allowed = side ? CPU_TARGET_MODES_BY_SIDE[side] : CPU_TARGET_MODES;
  if (!allowed.includes(r.mode as CpuTargetMode)) return undefined;
  return { mode: r.mode as CpuTargetMode, ...(r.upFirst === true ? { upFirst: true } : {}) };
}

/**
 * 規則の並びを整える＝**何も絞らない規則（どの効果でも・いつでも）は末尾へ1つだけ**
 * （上にあると下の規則が1つも当たらなくなる）。
 */
function orderRules(rules: readonly CpuTargetRule[]): CpuTargetRule[] {
  const catchAll = (r: CpuTargetRule) => r.sourceCards.length === 0 && r.conds.length === 0;
  const last = [...rules].reverse().find(catchAll);
  return [...rules.filter(r => !catchAll(r)), ...(last ? [last] : [])];
}

/** DB の値（形が崩れていても）を作戦データへ。 */
export function normalizeCpuDeckPlan(raw: unknown): CpuDeckPlan {
  if (!raw || typeof raw !== 'object') return EMPTY_CPU_DECK_PLAN;
  const r = raw as Record<string, unknown>;
  const combos = Array.isArray(r.combos)
    ? r.combos
      .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
      .map(toCombo)
      .filter((c): c is CpuDeckCombo => !!c)
    : [];
  // 🆕§5.7 `S-32`＝対象の狙い方（⚠**無い／壊れていれば既定**＝保存済みの作戦を壊さない）。
  const t = (r.targeting && typeof r.targeting === 'object' ? r.targeting : {}) as Record<string, unknown>;
  const rules: CpuTargetRule[] = Array.isArray(t.rules)
    ? t.rules
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x): CpuTargetRule | null => {
        const eids = strList(x.sourceEffectIds);
        // ⚠旧形 `{ mode }`（〜2026-09-25）＝**両側へ同じ狙い方**（旧の意味＝得になる側の並び）。
        const legacy = CPU_TARGET_MODES.includes(x.mode as CpuTargetMode) ? { mode: x.mode as CpuTargetMode } : undefined;
        const opp = toSideTarget(x.opp, 'opp') ?? legacy;
        const self = toSideTarget(x.self, 'self')
          ?? (legacy && CPU_TARGET_MODES_BY_SIDE.self.includes(legacy.mode) ? legacy : undefined);
        // ⚠**どちらの側にも狙い方が無い規則は落とす**（何も変えない規則は、上にあると下の規則を隠すだけ）。
        if (!opp && !self) return null;
        // 🆕2026-09-26＝条件の列。⚠旧形 `when` は条件へ読み替える（挙動不変）。
        const conds = Array.isArray(x.conds)
          ? x.conds.map(toCond).filter((c): c is CpuTargetCond => !!c)
          : [...(LEGACY_WHEN[String(x.when ?? 'always')] ?? [])];
        const combine: CpuCondCombine = x.combine === 'or' && conds.length >= 2 ? 'or' : 'and';
        return {
          sourceCards: strList(x.sourceCards),
          ...(eids.length ? { sourceEffectIds: eids } : {}),
          conds, ...(combine === 'or' ? { combine } : {}),
          ...(opp ? { opp } : {}), ...(self ? { self } : {}),
        };
      })
      .filter((x): x is CpuTargetRule => !!x)
    : [];
  // 🔴**旧「既定の狙い方」は末尾の規則へ移す**（2026-09-25 に select を削った＝保存済みの挙動を変えない）。
  const legacyMode = CPU_TARGET_MODES.includes(t.mode as CpuTargetMode) ? (t.mode as CpuTargetMode) : 'strongest';
  if (legacyMode !== 'strongest') {
    rules.push({
      sourceCards: [], conds: [], opp: { mode: legacyMode },
      ...(CPU_TARGET_MODES_BY_SIDE.self.includes(legacyMode) ? { self: { mode: legacyMode } } : {}),
    });
  }
  // 🔴`prefer`／`avoid` は読み捨てる（2026-09-27 撤去）。
  const targeting: CpuTargetPlan = { rules: orderRules(rules) };
  return {
    // 🔴`keyCards`・`priorityCards` は読み捨てる（2026-09-27 撤去＝保存済みの値があっても効かせない）。
    combos, targeting,
    cardUse: toCardUseMap(r.cardUse),
    enaUse: toEnaUseMap(r.enaUse),
  };
}

/** DB の1件を「エナゾーンにある札の扱い」へ（⚠**知らない値は落とす**＝既定に戻る）。 */
function toEnaUseMap(raw: unknown): Record<string, CpuEnaUse> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CpuEnaUse> = {};
  for (const [num, v] of Object.entries(raw as Record<string, unknown>)) {
    if (num && CPU_ENA_USES.includes(v as CpuEnaUse)) out[num] = v as CpuEnaUse;
  }
  return out;
}

/** DB の1件を「札ごとの使いどころ」へ（⚠**知らない値は落とす**＝既定に戻る）。 */
function toCardUseMap(raw: unknown): Record<string, CpuCardUse> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CpuCardUse> = {};
  for (const [num, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!num) continue;
    if (CPU_CARD_USES.includes(v as CpuCardUse)) out[num] = v as CpuCardUse;
  }
  return out;
}

/** 手の「選び方」の札をデッキ内に絞る（空になったら `pick` ごと外す）。 */
function pruneStepPick(st: CpuComboStep, inDeck: ReadonlySet<string>): CpuComboStep {
  if (!st.pick) return st;
  const cards = (st.pick.cards ?? []).filter(n => inDeck.has(n));
  const pick: CpuEffectPick = {
    ...(st.pick.opp ? { opp: st.pick.opp } : {}), ...(st.pick.self ? { self: st.pick.self } : {}),
    ...(cards.length ? { cards } : {}),
  };
  const { pick: _drop, ...rest } = st;
  return Object.keys(pick).length > 0 ? { ...rest, pick } : rest;
}

/** デッキに無いカードを作戦から外す（編集で抜いたカードが残らないように）。 */
export function pruneCpuDeckPlan(plan: CpuDeckPlan, deckCardNums: readonly string[]): CpuDeckPlan {
  const inDeck = new Set(deckCardNums.map(getCardNum));
  const t = plan.targeting ?? EMPTY_CPU_TARGET_PLAN;
  return {
    combos: plan.combos
      .filter(c => c.steps.every(st => inDeck.has(st.num)))
      .map(c => ({ ...c, steps: c.steps.map(st => pruneStepPick(st, inDeck)) })),
    // 規則の `sourceCards` は自分の札（効果を出す側）＝デッキから抜けたら規則ごと落とす（効果の指定だけ残すと
    //   「どの効果でも」に化けて意味が変わる）。
    targeting: {
      rules: orderRules((t.rules ?? []).filter(r => r.sourceCards.every(n => inDeck.has(n)))),
    },
    // 🆕§5.7 `S-31` ③＝**使いどころは自分の札にしか書けない**＝デッキから抜けたら落とす。
    cardUse: Object.fromEntries(Object.entries(plan.cardUse ?? {}).filter(([n]) => inDeck.has(n))),
    enaUse: Object.fromEntries(Object.entries(plan.enaUse ?? {}).filter(([n]) => inDeck.has(n))),
  };
}

export const isEmptyCpuDeckPlan = (plan: CpuDeckPlan): boolean =>
  plan.combos.length === 0
  && (plan.targeting?.rules?.length ?? 0) === 0
  && Object.keys(plan.cardUse ?? {}).length === 0
  && Object.keys(plan.enaUse ?? {}).length === 0;

/** 狙い方を解決する文脈。 */
export interface CpuTargetResolveCtx {
  /** 効果を出した札（`PendingEffect.sourceCardNum`）。 */
  sourceCardNum?: string;
  /** 🆕その効果の `effectId`（`PendingEffect.effectId`）＝効果単位の規則・コンボの選び方に使う。 */
  effectId?: string;
  me: PlayerState;
  opp: PlayerState;
  /** 🆕2026-09-26＝キーワード能力の状態を数えるのに要る（省略時はキーワードの条件は0枚と数える）。 */
  cardMap?: Map<string, CardData>;
  /** 🆕2026-09-26＝パワーの条件で使う実効パワー（遅延）。省略時は印刷値。 */
  fieldPowers?: () => ReadonlyMap<string, number>;
}

/**
 * 🆕**いまの狙い方（両側）**（§5.7 `S-32` ②③／🆕2026-09-26 `S-36`＝相手の札・自分の札を別々に）。
 * **側ごとに独立に**＝①コンボの手の選び方 → ②規則を上から見て**その側を書いた最初の1つ** → ③`strongest`。
 * 🔑**ここで解決する**（`pickCpuTargets` は解決済みの狙い方を受け取るだけ）＝
 *   対象選択の関数に盤面の条件判定を持ち込まない（`S-22` の形を壊さない）。
 * ⚠**見るのは公開情報だけ**＝ライフの枚数と場のシグニの数（相手の手札は見ない）。
 */
export function resolveCpuTargetSpec(plan: CpuDeckPlan, ctx: CpuTargetResolveCtx): CpuTargetSpec {
  const pick = planEffectPick(plan, ctx.sourceCardNum, ctx.effectId);
  return {
    opp: pick?.opp ?? resolveRuleSide(plan, ctx, 'opp') ?? DEFAULT_CPU_TARGET_SPEC.opp,
    self: pick?.self ?? resolveRuleSide(plan, ctx, 'self') ?? DEFAULT_CPU_TARGET_SPEC.self,
  };
}

/**
 * 旧 API（相手の札の狙い方だけ）。⚠**golden の較正用**＝画面・CPU は `resolveCpuTargetSpec` を使う
 * （旧形の規則は両側へ同じ狙い方として読むので、旧の意味では相手側と同じ）。
 */
export function resolveCpuTargetMode(plan: CpuDeckPlan, ctx: CpuTargetResolveCtx): CpuTargetMode {
  return resolveCpuTargetSpec(plan, ctx).opp.mode;
}

/** 規則を上から見て、**その側を書いた**最初に当たった1つ（無ければ `undefined`）。 */
function resolveRuleSide(plan: CpuDeckPlan, ctx: CpuTargetResolveCtx, side: CpuTargetSide): CpuSideTarget | undefined {
  const t = plan.targeting;
  if (!t) return undefined;
  const src = ctx.sourceCardNum ? getCardNum(ctx.sourceCardNum) : undefined;
  for (const r of t.rules ?? []) {
    const target = r[side];
    if (!target) continue;
    if (r.sourceCards.length > 0 && (!src || !r.sourceCards.includes(src))) continue;
    if ((r.sourceEffectIds?.length ?? 0) > 0 && (!ctx.effectId || !r.sourceEffectIds!.includes(ctx.effectId))) continue;
    if (!cpuTargetCondHolds(r.conds, r.combine, ctx.me, ctx.opp, ctx.cardMap, ctx.fieldPowers)) continue;
    return target;
  }
  return undefined;
}

/**
 * 🆕**その効果に当たるコンボの手の「選び方」**（2026-09-25）＝札が一致し、手が効果を名指ししていれば**その効果のときだけ**。
 * ⚠**最初に当たった手**（同じ札・同じ効果を2つのコンボに書いた場合は上のコンボが勝つ）。
 */
export function planEffectPick(
  plan: CpuDeckPlan | undefined, sourceCardNum: string | undefined, effectId: string | undefined,
): CpuEffectPick | undefined {
  if (!plan || !sourceCardNum) return undefined;
  const num = getCardNum(sourceCardNum);
  for (const c of plan.combos) {
    for (const st of c.steps) {
      if (!st.pick || st.num !== num) continue;
      if (st.effectId && st.effectId !== effectId) continue;
      return st.pick;
    }
  }
  return undefined;
}

/**
 * 🆕**固有のカード指定の加点**（§5.7 `S-32`）＝効果が対象・カードを選ぶときに使う。
 * 🔴2026-09-27＝デッキ全体の「狙う／避ける」は撤去した＝**コンボの手が名指しした札（その効果のときだけ）**だけを加点する。
 */
export function planTargetBonus(
  id: string, policy?: CpuPolicy,
  /** 🆕2026-09-25＝いま解決中の効果に当たるコンボの手の「選び方」（`planEffectPick`）＝その札を優先して選ぶ。 */
  pick?: CpuEffectPick,
): number {
  const num = getCardNum(id);
  const W = policy?.planWeights ?? PLAN_WEIGHTS;
  return pick?.cards?.includes(num) ? W.targetPrefer : 0;
}

/**
 * 🆕**その札の使いどころ**（§5.7 `S-31` ③）。指定が無ければ `undefined`＝**既定＝従来の挙動**。
 * 🔑**読むのはここ1本**＝アーツ・スペル・【起】・ピースの選び手は全部この関数を通す
 *   （`cardUse` を直接引くと「指定はしたのに効かない窓」が出る）。
 */
export function planCardUse(plan: CpuDeckPlan | undefined, cardNum: string): CpuCardUse | undefined {
  return plan?.cardUse?.[getCardNum(cardNum)];
}

/** 🆕2026-09-26 `S-37`＝アーツ以外の札を使う窓（メインフェイズ／自分のアタックフェイズ／相手のアタックフェイズ）。 */
export type CpuUseWindow = 'main' | 'attack' | 'oppAttack';

/** フェイズ → 窓（`ATTACK_ARTS_OP` だけが相手のアタックフェイズ）。 */
export const cpuUseWindowOf = (phase: string): CpuUseWindow =>
  phase === 'ATTACK_ARTS_OP' ? 'oppAttack' : phase === 'MAIN' ? 'main' : 'attack';

/**
 * 🆕**その窓でこの札（アーツ以外）を使ってよいか**（2026-09-26 `S-37`）。
 * 🔑**アーツ以外の「使う」手はここ1本**（ピース・【起】）＝指定なしは常に true（従来どおり）。
 * ⚠アシストグロウは 2026-09-28 からアーツと同じ読み方（`listCpuAssistGrows`）＝ここを通らない。
 * ⚠アーツは `listCpuArts` が別に読む（`offense` がメインフェイズを含む＝指名の意味が違う）。
 */
export function planAllowsUseIn(
  plan: CpuDeckPlan | undefined, cardNum: string, window: CpuUseWindow,
  /**
   * 🆕2026-09-26＝`true`＝**指定なしを「使わない」として扱う**（相手のアーツステップで、ピース・場のシグニ／ルリグの【起】を
   * 作戦データで書いた札だけ撃つため）。⚠場以外の【起】（手札・トラッシュ・エナ）は先読みで得なものだけ撃つので既定のまま。
   */
  requireMark = false,
): boolean {
  switch (planCardUse(plan, cardNum)) {
    case undefined: return !requireMark;
    case 'never': return false;
    case 'offense': return window === 'attack';
    case 'defense': return window === 'oppAttack';
    case 'both': return window !== 'main';
  }
}

/** 🆕**この札を CPU が「使う」ことを作戦データが禁じているか**（＝`never`）。 */
export function planForbidsUse(plan: CpuDeckPlan | undefined, cardNum: string): boolean {
  return planCardUse(plan, cardNum) === 'never';
}

/**
 * 🆕2026-10-23＝**カード知識ベースの使いどき（`CPU_ARTS_KNOWLEDGE_USE`）を、作戦データに書いていないアーツの既定値にする**
 * （`CpuPolicy.knowledgeArtsUse`）。保存する作戦データは変えない＝その1手の判断のときだけ足す。
 * 🔑**足すのは「作戦データに無い ∧ 分類できない（`isUnclassified`）」札だけ**＝分類できる札（無効化／除去／軽減）はいまも撃てているので、
 *   窓を絞って退化させない。作り手の指定は常に勝つ。
 */
export function withKnowledgeArtsUse(
  plan: CpuDeckPlan, artsNums: Iterable<string>, isUnclassified: (cardNum: string) => boolean,
  table: Readonly<Record<string, CpuCardUse>> = CPU_ARTS_KNOWLEDGE_USE,
): CpuDeckPlan {
  let added: Record<string, CpuCardUse> | null = null;
  for (const id of artsNums) {
    const num = getCardNum(id);
    const use = table[num];
    if (!use || plan.cardUse?.[num] || added?.[num] || !isUnclassified(num)) continue;
    (added ??= {})[num] = use;
  }
  return added ? { ...plan, cardUse: { ...added, ...plan.cardUse } } : plan;
}

/**
 * 🆕**その窓でこのアーツを「使え」と作戦データが指名しているか**（§5.7 `S-31` ③）。
 *
 * 🔑**指名された札は `defensiveKindOf` の分類を通らなくてよい**＝これが③の本体
 *   （分類できない52種＝ドロー・サーチ・強化・展開を、作り手の指定で使えるようにする）。
 * ⚠`never` はここで false＝**指名の反対**（`planForbidsUse` が先に候補から外す）。
 */
export function planArtsMarkedFor(
  plan: CpuDeckPlan | undefined, cardNum: string, window: 'defense' | 'offense',
): boolean {
  const use = planCardUse(plan, cardNum);
  return use === 'both' || use === window;
}

/**
 * 🆕2026-09-26＝**エナで払う順位**（小さいほど先に払う）＝`spend` -1／指定なし 0／`keep` +1。
 * ⚠instance ID（`#…`）でもカード番号でもよい。
 */
export function planEnaPayRank(plan: CpuDeckPlan | undefined, id: string): number {
  const u = plan?.enaUse?.[getCardNum(id)];
  return u === 'spend' ? -1 : u === 'keep' ? 1 : 0;
}

/** 作戦データにエナの扱いの指定が1つでもあるか（無ければ支払いの並びを1ビットも変えない）。 */
export const planHasEnaUse = (plan: CpuDeckPlan | undefined): boolean => Object.keys(plan?.enaUse ?? {}).length > 0;

/**
 * 🆕**加点を測るための盤面**（§5.7 `S-14`）＝「その手がもう済んだか」「その札がまだ手元にあるか」を見るのに要る。
 * ⚠**instance ID（`#…`）でもカード番号でもよい**（`getCardNum` で剥がす）。
 */
export interface CpuPlanBoardCtx {
  /** いまの手札。 */
  hand: readonly string[];
  /** いまの自分の場（シグニのトップ・ルリグ）。 */
  field: readonly string[];
  /**
   * 🆕**コンボがまだ動かせるか**の判定に使う置き場（手札・場・トラッシュ・エナ）。省略時は手札＋場。
   * 🔑**トラッシュを含めないとトラッシュ【起】のコンボが動かない**（`WD08` のネビュラ）。
   */
  available?: readonly string[];
  /** 🆕このターンに CPU が使った【起】の `effectId`（`cpu_activated_effect_ids_this_turn`）。 */
  activatedEffectIds?: readonly string[];
  /**
   * 🆕カード番号 → その札の効果の `effectId` 一覧。
   * 🔴**`effectId` からカード番号を正規表現で削り出さない**＝接尾辞は `-E1` だけでなく `-BURST` / `-TRAP` /
   *   `-RIDE` / `-DECORE` … と開いた集合で、**実測で 95件が外れた**（2026-09-21）。**引くのは効果表から。**
   */
  effectIdsOf?: (num: string) => readonly string[];
  /** 🆕使用済みのアーツ（ルリグトラッシュ）。 */
  lrigTrash?: readonly string[];
  /** 🆕使用済みのスペル（トラッシュ）。 */
  trash?: readonly string[];
  /**
   * 🆕2026-09-27＝**コンボを始める条件**（`CpuDeckCombo.conds`）を判定する盤面。
   * ⚠**無ければ条件つきのコンボは「条件を満たさない」扱い**（確かめられない条件で加点しない）。
   */
  condBoard?: { me: PlayerState; opp: PlayerState; cardMap?: Map<string, CardData> };
  /**
   * 🆕2026-09-27＝**このターンにあと何を出せるか**（「出す」手どうしのコンボが同じターンに収まるかの判定）。
   * ⚠**無ければ従来どおり**（手元にあるかだけを見る）。作るのは `cpuMoves.cpuPlanDeployRoom`。
   */
  deployRoom?: CpuPlanDeployRoom;
}

/** 🆕2026-09-27＝このターンの召喚の残り枠（`cpuDeployBudget` と体数上限から作る）。 */
export interface CpuPlanDeployRoom {
  /** センタールリグのレベル（これを超えるシグニは出せない）。 */
  lrigLevel: number;
  /** リミットの残り（リミット − 場のシグニの合計レベル）。 */
  limitLeft: number;
  /** あと何体出せるか（空きゾーンと体数上限の小さいほう）。 */
  zonesLeft: number;
  /** カード番号 → レベル。 */
  levelOf: (num: string) => number;
  /** 🆕2026-12-20＝カード番号 → リミット消費（省略＝レベルと同じ・`signiLimitCost`）。 */
  limitCostOf?: (num: string) => number;
}

/** 🆕2026-09-27＝**この札をまとめてこのターンに出せるか**（レベル・リミットの残り・体数）。 */
export function cpuPlanDeploysFit(room: CpuPlanDeployRoom, nums: readonly string[]): boolean {
  if (nums.length > room.zonesLeft) return false;
  let sum = 0;
  for (const n of nums) {
    const lv = room.levelOf(n);
    if (lv > room.lrigLevel) return false;
    sum += room.limitCostOf?.(n) ?? lv;
  }
  return sum <= room.limitLeft;
}

/**
 * 🆕**その札をその使い方で「いま」使うことへの加点**（§5.7 `S-14`・2026-09-21）。
 *
 * - **コンボ**＝その手がコンボの何手目かで決まる：
 *   - **前の手が全部済んでいる** → 1手目なら `comboFirst`（⚠**後ろの手の札が手元にあるときだけ**）／2手目以降は `comboThenReady`。
 *   - **前の手が済んでいない** → `comboThenHold`（負＝温存する。⚠**その前の札が手元にあるときだけ**）。
 *   - **もう済んだ手**は加点しない。
 * - 🆕2026-09-27＝**始める条件**（`conds`）＝まだ1手も済んでいないコンボは、条件を満たすときだけ加点・温存する。
 * - 🆕2026-09-27＝**「出す」どうしは同じターンに収まるときだけ**（`deployRoom` があるとき）＝
 *   1手目の `comboFirst` は**次の手が出す手なら、その札が手札にあり2枚ともこのターンに出せるとき**だけ／
 *   `comboThenHold` は**前の出す手と合わせてこのターンに出せるとき**だけ。
 *   🔴**なぜ要るか（実測 2026-09-27・インフル軸）**＝Lv1 のクロコウジを「インフルが手札にある」だけで先に出し、
 *   インフル（Lv4）を出せないターンにもゾーンを埋めていた。
 * 🔑**「済んだ」の判定は使い方ごと**＝`deploy`＝場にいる／`activate`＝このターンその札の【起】を使った／
 *   `arts`＝ルリグトラッシュにある／`spell`＝トラッシュにある。
 *   ⚠**`arts`／`spell` は「このターン使った」ではなく「使用済みの置き場にある」の近似**（ターンを跨いでも済み扱い）。
 */
export function planUseBonus(
  plan: CpuDeckPlan, cardNum: string, use: CpuComboUse, ctx: CpuPlanBoardCtx, policy?: CpuPolicy,
  /** 🆕2026-09-25＝その手の効果（`activate` のときだけ意味がある＝どの【起】か）。 */
  effectId?: string,
): number {
  const num = getCardNum(cardNum);
  const W = policy?.planWeights ?? PLAN_WEIGHTS;
  const nums = (xs: readonly string[] | undefined) => new Set((xs ?? []).map(getCardNum));
  const onField = nums(ctx.field);
  const avail = ctx.available ? nums(ctx.available) : new Set([...nums(ctx.hand), ...onField]);
  const lrigTrash = nums(ctx.lrigTrash), trash = nums(ctx.trash);
  const activated = new Set(ctx.activatedEffectIds ?? []);
  const done = (st: CpuComboStep): boolean => {
    switch (st.use) {
      case 'deploy': return onField.has(st.num);
      case 'activate': return st.effectId
        ? activated.has(st.effectId)
        : (ctx.effectIdsOf?.(st.num) ?? []).some(eid => activated.has(eid));
      case 'arts': return lrigTrash.has(st.num);
      case 'spell': return trash.has(st.num);
    }
  };
  const inHand = nums(ctx.hand);
  const room = ctx.deployRoom;
  /** この手を打てる手元か（`deployRoom` があるとき「出す」手は手札だけ＝トラッシュ・エナからは出せない）。 */
  const ready = (st: CpuComboStep) => (room && st.use === 'deploy' ? inHand.has(st.num) : avail.has(st.num));
  /** これらの手（のうち出す手）をこのターンにまとめて出せるか（`deployRoom` が無ければ常に真＝従来どおり）。 */
  const fits = (steps: readonly CpuComboStep[]) =>
    !room || cpuPlanDeploysFit(room, steps.filter(st => st.use === 'deploy').map(st => st.num));
  const thisStep: CpuComboStep = { num, use };
  let bonus = 0;
  for (const c of plan.combos) {
    // 🆕**効果を名指しした【起】の手は、その効果の手でだけ当たる**（同じ札の別の【起】に加点しない）。
    const i = c.steps.findIndex(st => st.num === num && st.use === use
      && !(use === 'activate' && st.effectId && effectId && st.effectId !== effectId));
    if (i < 0 || done(c.steps[i])) continue;
    // 🆕始める条件＝まだ1手も済んでいないときだけ見る（始めたコンボは最後まで打つ）。
    if (c.conds?.length && !c.steps.some(done)) {
      const b = ctx.condBoard;
      if (!b || !cpuTargetCondHolds(c.conds, c.combine, b.me, b.opp, b.cardMap)) continue;
    }
    const prior = c.steps.slice(0, i);
    if (!prior.every(done)) {
      // まだ前の手が残っている＝温存する（⚠その前の札が手元にあるときだけ＝引けていないなら待たない）。
      // 🆕⚠前の出す手と合わせてこのターンに出せないなら待たない（待っても今ターンは並ばない）。
      const pending = prior.filter(st => !done(st) && ready(st));
      if (pending.length > 0 && fits([...pending, thisStep])) bonus += W.comboThenHold;
      continue;
    }
    if (i > 0) { bonus += W.comboThenReady; continue; }
    const later = c.steps.slice(1);
    const next = later[0];
    const nextFits = room && next?.use === 'deploy'
      ? ready(next) && fits([thisStep, next])
      : later.some(st => avail.has(st.num));
    if (later.length === 0 || nextFits) bonus += W.comboFirst;
  }
  return bonus;
}

/**
 * 🆕**盤面から加点用の文脈を作る**（§5.7 `S-14`）＝呼び出し側で組み立て方を写経しない。
 * 🔑**`available` にトラッシュとエナを入れる**＝トラッシュ【起】・エナから出す札のコンボが「動かせる」と判定できる。
 * @param effectIdsOf カード番号 → `effectId` 一覧（`activate` の「済んだ」判定に要る。省略すると `activate` は常に未了）
 */
export function cpuPlanBoardCtx(
  st: PlayerState, effectIdsOf?: (num: string) => readonly string[],
  /** 🆕2026-09-27＝相手の盤面（コンボの始める条件）と召喚の残り枠。 */
  extra?: { opp?: PlayerState; cardMap?: Map<string, CardData>; deployRoom?: CpuPlanDeployRoom },
): CpuPlanBoardCtx {
  const field = [...st.field.signi.map(stk => stk?.at(-1) ?? ''), ...st.field.lrig].filter(Boolean);
  return {
    hand: st.hand,
    field,
    available: [...st.hand, ...field, ...st.trash, ...st.energy],
    activatedEffectIds: st.cpu_activated_effect_ids_this_turn,
    effectIdsOf,
    lrigTrash: st.lrig_trash,
    trash: st.trash,
    ...(extra?.opp ? { condBoard: { me: st, opp: extra.opp, cardMap: extra.cardMap } } : {}),
    ...(extra?.deployRoom ? { deployRoom: extra.deployRoom } : {}),
  };
}

/**
 * 場に出す（召喚する）ときの加点＝`planUseBonus` の `deploy` の口（**式は1本**）。
 * @param handIds いまの手札（instance ID）／@param fieldIds いまの自分の場（シグニのトップ・ルリグ）
 */
export function planDeployBonus(
  plan: CpuDeckPlan, id: string, handIds: readonly string[], fieldIds: readonly string[], policy?: CpuPolicy,
  /** 🆕2026-09-27＝コンボの始める条件・召喚の残り枠（`cpuPlanBoardCtx` の同名と同じ）。 */
  extra?: Pick<CpuPlanBoardCtx, 'condBoard' | 'deployRoom'>,
): number {
  return planUseBonus(plan, id, 'deploy', { hand: handIds, field: fieldIds, ...extra }, policy);
}
