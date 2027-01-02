// 🆕2026-12-30（ユーザー要望）＝対戦中の「救済操作」（「終了」のダイアログから開く）。
//   効果が発生しない・別のことが起きたときに、盤面を手で直して対戦を続けるための操作（純関数＝golden から直接呼べる）。
//   🔑**複数の操作を予約して、上から順番に1件ずつ書き込む**（ユーザー決定）＝間でパワー0のバニッシュ・リフレッシュなどのルール処理や
//     発動した効果が済むのを待つ（`rescueMustWait`）。まとめて書くと途中の盤面のルール処理が抜ける。できない操作に当たったらそこで止める。
//   🔴**相手の非公開領域（手札・デッキ・ライフクロス）のカードは選ばせない・名前を出さない**＝枚数だけ指定し、手札は無作為・デッキとライフは上から。
//     自分も中身を知らないライフクロスは同じ扱い。自分のデッキは「探す」だけ（並び順は見せず、探したらシャッフル）。
//   🔴**実行する前に結果を見せない**（`previewRescuePlan`）＝引くカードを見てから予約を取り消せると覗き見になる。
//   ⚠トリガー（【出】・ライフバースト・ほとんどの【自】）は起こさない＝ゲームの外からの書き換え（デバッグ操作と同じ）。
//     例外＝盤面の見張りで集める【自】（「エナゾーンに置かれたとき」「パワーがN以上になったとき」＝`energyPowerWatch.ts`）は発動する。
//     パワー0のバニッシュ・リフレッシュなどのルール処理は、書き込んだあとの盤面に画面側がいつもどおり行う。
import type { BattleStateRow, CardData, PlayerState, RewindRequest } from '../../../types';
import { applyCoinGain } from '../../../engine/coinGain';
import { cardOf, getCardNum, removeFromField, sweepPuppets } from '../../../engine/execUtils';
import { fieldSigniStacks, withSigniDown } from '../../../engine/cheerZoneView';
import { clearLeftFieldMarks } from '../../../engine/leftFieldMarks';
import { shuffle } from '../../../engine/rng';
import { flipLogPerspective } from '../log/logPerspective';
import { isSigniZoneErased } from '../gate/signiZoneBlock';

export type RescueSide = 'my' | 'op';
type ListZone = 'deck' | 'hand' | 'life_cloth' | 'trash' | 'energy' | 'lrig_deck' | 'lrig_trash';
export type RescueSource = ListZone | 'signi';
type RescueDest = 'hand' | 'trash' | 'energy' | 'life' | 'deckTop' | 'deckBottom' | 'field' | 'lrig_deck' | 'lrig_trash';

/**
 * 操作の形。
 * - `pick`＝カードを選んで動かす（複数可・場に出すときは1枚とゾーン）
 * - `count`＝枚数だけ指定して動かす（デッキ・ライフは上から／手札は無作為）
 * - `signi`＝場のシグニを選んで状態を変える　- `power`＝選んだシグニのパワーを±（×1000）
 * - `create`＝カードを新しく作って手札・ルリグデッキに加える（消えてしまったカードの復元用）
 * - `self`＝選ぶものが無い（ルリグのダウンなど）　- `coin`＝コインの増減（枚数）
 */
export type RescueKind = 'pick' | 'count' | 'signi' | 'power' | 'self' | 'coin' | 'create';

export interface RescueAction {
  id: string;
  side: RescueSide;
  group: string;
  label: string;
  kind: RescueKind;
  from?: RescueSource;
  to?: RescueDest;
}

const A = (side: RescueSide, group: string, id: string, label: string, kind: RescueKind, from?: RescueSource, to?: RescueDest): RescueAction =>
  ({ id: `${side}-${id}`, side, group, label, kind, from, to });

const signiActions = (side: RescueSide): RescueAction[] => [
  A(side, '場のシグニ', 'SIGNI_TO_ENERGY', 'エナゾーンに置く（バニッシュ）', 'pick', 'signi', 'energy'),
  A(side, '場のシグニ', 'SIGNI_TO_TRASH', 'トラッシュに置く', 'pick', 'signi', 'trash'),
  A(side, '場のシグニ', 'SIGNI_TO_HAND', '手札に戻す', 'pick', 'signi', 'hand'),
  A(side, '場のシグニ', 'SIGNI_TO_DECK_TOP', 'デッキの一番上に置く', 'pick', 'signi', 'deckTop'),
  A(side, '場のシグニ', 'SIGNI_TO_DECK_BOTTOM', 'デッキの一番下に置く', 'pick', 'signi', 'deckBottom'),
  A(side, '場のシグニ', 'SIGNI_DOWN', 'ダウンする', 'signi', 'signi'),
  A(side, '場のシグニ', 'SIGNI_UP', 'アップする', 'signi', 'signi'),
  A(side, '場のシグニ', 'SIGNI_FREEZE', '凍結する', 'signi', 'signi'),
  A(side, '場のシグニ', 'SIGNI_UNFREEZE', '凍結を解く', 'signi', 'signi'),
  A(side, '場のシグニ', 'POWER_DOWN', 'ターン終了時までパワーを－', 'power', 'signi'),
  A(side, '場のシグニ', 'POWER_UP', 'ターン終了時までパワーを＋', 'power', 'signi'),
];
const lrigActions = (side: RescueSide): RescueAction[] => [
  A(side, 'センタールリグ', 'LRIG_DOWN', 'ダウンする', 'self'),
  A(side, 'センタールリグ', 'LRIG_UP', 'アップする', 'self'),
];

export const RESCUE_ACTIONS: readonly RescueAction[] = [
  A('my', 'デッキ', 'DRAW', 'カードを引く', 'count', 'deck', 'hand'),
  A('my', 'デッキ', 'DECK_TO_ENERGY', '上からエナゾーンに置く', 'count', 'deck', 'energy'),
  A('my', 'デッキ', 'DECK_TO_TRASH', '上からトラッシュに置く', 'count', 'deck', 'trash'),
  A('my', 'デッキ', 'DECK_TO_LIFE', '上からライフクロスに加える', 'count', 'deck', 'life'),
  A('my', 'デッキ', 'SEARCH_TO_HAND', '探して手札に加える（シャッフル）', 'pick', 'deck', 'hand'),
  A('my', 'デッキ', 'SEARCH_TO_FIELD', '探してシグニを場に出す（シャッフル）', 'pick', 'deck', 'field'),
  A('my', 'デッキ', 'SHUFFLE', 'シャッフルする', 'self'),
  A('my', '手札', 'HAND_TO_TRASH', '捨てる', 'pick', 'hand', 'trash'),
  A('my', '手札', 'HAND_TO_ENERGY', 'エナゾーンに置く', 'pick', 'hand', 'energy'),
  A('my', '手札', 'HAND_TO_LIFE', 'ライフクロスに加える', 'pick', 'hand', 'life'),
  A('my', '手札', 'HAND_TO_DECK_TOP', 'デッキの一番上に置く', 'pick', 'hand', 'deckTop'),
  A('my', '手札', 'HAND_TO_DECK_BOTTOM', 'デッキの一番下に置く', 'pick', 'hand', 'deckBottom'),
  A('my', '手札', 'HAND_TO_FIELD', 'シグニを場に出す', 'pick', 'hand', 'field'),
  A('my', '手札', 'CREATE_TO_HAND', 'カードを生成する', 'create', undefined, 'hand'),
  ...signiActions('my'),
  A('my', 'エナゾーン', 'ENERGY_TO_HAND', '手札に加える', 'pick', 'energy', 'hand'),
  A('my', 'エナゾーン', 'ENERGY_TO_TRASH', 'トラッシュに置く', 'pick', 'energy', 'trash'),
  A('my', 'エナゾーン', 'ENERGY_TO_FIELD', 'シグニを場に出す', 'pick', 'energy', 'field'),
  A('my', 'トラッシュ', 'TRASH_TO_HAND', '手札に加える', 'pick', 'trash', 'hand'),
  A('my', 'トラッシュ', 'TRASH_TO_ENERGY', 'エナゾーンに置く', 'pick', 'trash', 'energy'),
  A('my', 'トラッシュ', 'TRASH_TO_LIFE', 'ライフクロスに加える', 'pick', 'trash', 'life'),
  A('my', 'トラッシュ', 'TRASH_TO_DECK_TOP', 'デッキの一番上に置く', 'pick', 'trash', 'deckTop'),
  A('my', 'トラッシュ', 'TRASH_TO_DECK_BOTTOM', 'デッキの一番下に置く', 'pick', 'trash', 'deckBottom'),
  A('my', 'トラッシュ', 'TRASH_TO_FIELD', 'シグニを場に出す', 'pick', 'trash', 'field'),
  A('my', 'ライフクロス', 'LIFE_TO_HAND', '上から手札に加える', 'count', 'life_cloth', 'hand'),
  A('my', 'ライフクロス', 'LIFE_TO_ENERGY', '上からエナゾーンに置く（クラッシュ）', 'count', 'life_cloth', 'energy'),
  A('my', 'ライフクロス', 'LIFE_TO_TRASH', '上からトラッシュに置く', 'count', 'life_cloth', 'trash'),
  ...lrigActions('my'),
  A('my', 'ルリグデッキ・コイン', 'LRIG_TRASH_TO_LRIG_DECK', 'ルリグトラッシュからルリグデッキに戻す', 'pick', 'lrig_trash', 'lrig_deck'),
  A('my', 'ルリグデッキ・コイン', 'LRIG_DECK_TO_LRIG_TRASH', 'ルリグデッキからルリグトラッシュに置く', 'pick', 'lrig_deck', 'lrig_trash'),
  A('my', 'ルリグデッキ・コイン', 'CREATE_TO_LRIG_DECK', 'ルリグデッキにカードを生成する', 'create', undefined, 'lrig_deck'),
  A('my', 'ルリグデッキ・コイン', 'COIN_GAIN', 'コインを得る', 'coin'),
  A('my', 'ルリグデッキ・コイン', 'COIN_LOSE', 'コインを減らす', 'coin'),
  ...signiActions('op'),
  A('op', '手札', 'HAND_TO_TRASH', '見ないで捨てさせる（無作為）', 'count', 'hand', 'trash'),
  A('op', 'デッキ', 'DECK_TO_TRASH', '上からトラッシュに置く', 'count', 'deck', 'trash'),
  A('op', 'エナゾーン', 'ENERGY_TO_TRASH', 'トラッシュに置く', 'pick', 'energy', 'trash'),
  A('op', 'エナゾーン', 'ENERGY_TO_HAND', '手札に加える', 'pick', 'energy', 'hand'),
  A('op', 'ライフクロス', 'LIFE_TO_ENERGY', '上からエナゾーンに置く（クラッシュ）', 'count', 'life_cloth', 'energy'),
  A('op', 'ライフクロス', 'LIFE_TO_TRASH', '上からトラッシュに置く', 'count', 'life_cloth', 'trash'),
  ...lrigActions('op'),
];

export const rescueActionOf = (id: string): RescueAction | undefined => RESCUE_ACTIONS.find(a => a.id === id);

/** 予約した操作1つ。`count`＝枚数（パワーは×1000）。`zone`＝場に出すゾーン（0〜2）。 */
export interface RescueOp { action: string; picks?: string[]; count?: number; zone?: number; /** 生成するカード（個体番号つき＝予約した時点で決める。後の予約で選べる） */ created?: string }

export interface RescueBoard { my: PlayerState; op: PlayerState }
/** 実行前の見込み。`unknown`＝実行するまで中身を見せないカード（候補に出さない）。 */
export interface RescuePreview extends RescueBoard { unknown: ReadonlySet<string>;
  /** 自分のデッキの上から動かす予約がある。 */ deckTouched: boolean; /** 実行できない予約の番号（無ければ null） */ failedAt: number | null }

const ZONE_LABEL: Record<RescueSource, string> = {
  deck: 'デッキ', hand: '手札', life_cloth: 'ライフクロス', trash: 'トラッシュ', energy: 'エナゾーン',
  lrig_deck: 'ルリグデッキ', lrig_trash: 'ルリグトラッシュ', signi: '場',
};
const DEST_VERB: Record<RescueDest, string> = {
  hand: '手札に加えた', trash: 'トラッシュに置いた', energy: 'エナゾーンに置いた', life: 'ライフクロスに加えた',
  deckTop: 'デッキの一番上に置いた', deckBottom: 'デッキの一番下に置いた', field: '場に出した',
  lrig_deck: 'ルリグデッキに戻した', lrig_trash: 'ルリグトラッシュに置いた',
};
const PUBLIC_FROM = new Set<RescueSource>(['signi', 'trash', 'energy', 'lrig_trash']);
const PUBLIC_TO = new Set<RescueDest>(['trash', 'energy', 'field', 'lrig_trash']);

/** 1枚を置き場から抜く（無ければ null）。 */
function take(s: PlayerState, from: RescueSource, id: string): PlayerState | null {
  if (from === 'signi') return fieldSigniStacks(s).some(st => st?.at(-1) === id) ? removeFromField(id, s) : null;
  const i = s[from].indexOf(id);
  return i < 0 ? null : { ...s, [from]: [...s[from].slice(0, i), ...s[from].slice(i + 1)] };
}

/** 選んだ順に置く。デッキの上＝配列の先頭・ライフクロスの上＝配列の末尾（ドロー・クラッシュと同じ向き）。 */
function put(s: PlayerState, to: RescueDest, id: string, zone?: number): PlayerState | null {
  switch (to) {
    case 'life': return { ...s, life_cloth: [...s.life_cloth, id] };
    case 'deckTop': return { ...s, deck: [id, ...s.deck] };
    case 'deckBottom': return { ...s, deck: [...s.deck, id] };
    case 'field': {
      if (zone === undefined || !rescueFreeZones(s).includes(zone)) return null;
      const signi = [...s.field.signi]; signi[zone] = [id];
      const frozen = [...(s.field.signi_frozen ?? [false, false, false])]; frozen[zone] = false;
      const down = [...(s.field.signi_down ?? [false, false, false])]; down[zone] = false;
      return clearLeftFieldMarks({ ...s, field: { ...s.field, signi, signi_down: down, signi_frozen: frozen } }, id, true);
    }
    default: return { ...s, [to]: [...s[to], id] };
  }
}

/** シグニを出せるゾーン（空いていて、消えていない）。 */
export function rescueFreeZones(s: PlayerState): number[] {
  return [0, 1, 2].filter(z => !s.field.signi[z]?.length && !s.field.facedown_signi?.[z] && !isSigniZoneErased(s, z));
}

interface Ctx { cardMap: Map<string, CardData>; preview: boolean }
interface StepResult { state: PlayerState; log: string; /** 枚数で動かした＝実行前は中身を見せないカード */ blind?: string[] }

function applyOne(s: PlayerState, act: RescueAction, op: RescueOp, ctx: Ctx): StepResult | null {
  const name = (id: string) => `《${cardOf(ctx.cardMap, id)?.CardName ?? getCardNum(id)}》`;
  const names = (ids: readonly string[]) => ids.map(name).join('');
  const n = op.count ?? 0;
  const picks = op.picks ?? [];
  // 行の主語＝「自分」「相手」（書き手の視点。相手の画面では `logPerspective.ts` が入れ替える）
  const who = act.side === 'my' ? '自分' : '相手';
  switch (act.kind) {
    case 'pick': {
      if (picks.length === 0 || new Set(picks).size !== picks.length || (act.to === 'field' && picks.length !== 1)) return null;
      let cur: PlayerState | null = s;
      for (const id of picks) {
        if (act.to === 'field' && cardOf(ctx.cardMap, id)?.Type !== 'シグニ') return null;
        cur = cur && take(cur, act.from!, id);
        cur = cur && put(cur, act.to!, id, op.zone);
        if (!cur) return null;
      }
      if (act.from === 'deck') cur = { ...cur!, deck: shuffle(cur!.deck) };
      const what = PUBLIC_FROM.has(act.from!) || PUBLIC_TO.has(act.to!) ? names(picks) : `カード${picks.length}枚`;
      return { state: cur!, log: `${who}の${ZONE_LABEL[act.from!]}の${what}を${DEST_VERB[act.to!]}` };
    }
    case 'count': {
      const zone = s[act.from as ListZone];
      if (!Number.isInteger(n) || n < 1 || zone.length < n) return null;
      // 手札＝無作為（実行前の見込みでは末尾から＝どれが選ばれるかは実行するまで決まらない）
      const ids = act.from === 'deck' ? zone.slice(0, n)
        : act.from === 'life_cloth' || ctx.preview ? zone.slice(-n).reverse()
        : shuffle(zone).slice(0, n);
      let cur: PlayerState | null = s;
      for (const id of ids) { cur = cur && take(cur, act.from!, id); cur = cur && put(cur, act.to!, id); }
      if (!cur) return null;
      const what = PUBLIC_TO.has(act.to!) ? names(ids) : `カード${n}枚`;
      return { state: cur, blind: ids, log: `${who}の${ZONE_LABEL[act.from!]}の${what}を${DEST_VERB[act.to!]}` };
    }
    case 'signi': {
      if (picks.length === 0) return null;
      let cur: PlayerState | null = s;
      const verb = act.label.replace('する', 'した').replace('解く', '解いた');
      for (const id of picks) {
        cur = cur && (act.id.endsWith('FREEZE') ? withFrozen(cur, id, act.id.endsWith('SIGNI_FREEZE')) : withSigniDown(cur, id, act.id.endsWith('SIGNI_DOWN')));
      }
      return cur && { state: cur, log: `${who}の場の${names(picks)}を${verb}`.replace('を凍結を', 'の凍結を') };
    }
    case 'power': {
      if (picks.length === 0 || !Number.isInteger(n) || n < 1) return null;
      const tops = fieldSigniStacks(s).map(st => st?.at(-1));
      if (picks.some(id => !tops.includes(id))) return null;
      const plus = act.id.endsWith('POWER_UP'), delta = (plus ? 1 : -1) * n * 1000;
      return { state: { ...s, temp_power_mods: [...(s.temp_power_mods ?? []), ...picks.map(cardNum => ({ cardNum, delta }))] },
        log: `${who}の場の${names(picks)}のパワーをターン終了時まで${plus ? '＋' : '－'}${n * 1000}` };
    }
    case 'create': {
      const id = op.created;
      if (!id || !isCreatable(cardOf(ctx.cardMap, id), act) || allIds(s).has(id)) return null;
      return { state: put(s, act.to!, id)!, log: `${who}の${act.to === 'hand' ? '手札' : 'ルリグデッキ'}にカード1枚を生成した` };
    }
    case 'coin': {
      if (!Number.isInteger(n) || n < 1) return null;
      if (act.id.endsWith('COIN_GAIN')) {
        const r = applyCoinGain(s, n);
        return r.gained === n ? { state: r.state, log: `${who}はコインを${n}枚得た` } : null;
      }
      return (s.coins ?? 0) >= n ? { state: { ...s, coins: s.coins - n }, log: `${who}のコインを${n}枚減らした` } : null;
    }
    case 'self': {
      if (act.id.endsWith('SHUFFLE')) return { state: { ...s, deck: shuffle(s.deck) }, log: `${who}のデッキをシャッフルした` };
      const lrig = s.field.lrig.at(-1);
      if (!lrig) return null;
      const down = act.id.endsWith('LRIG_DOWN');
      return { state: { ...s, field: { ...s.field, lrig_down: down } }, log: `${who}のセンタールリグ${name(lrig)}を${down ? 'ダウン' : 'アップ'}した` };
    }
  }
}

const HAND_TYPES = new Set(['シグニ', 'スペル', 'スペル/クラフト']);
const LRIG_DECK_TYPES = new Set(['ルリグ', 'アシストルリグ', 'アーツ', 'アーツ/クラフト', 'キー', 'ピース', 'ピース/クラフト', 'チームピース', 'レゾナ', 'シグニ/レゾナクラフト']);
/** その置き場に生成できるカードか（トークンや、その置き場に居られないカードは作らない）。 */
function isCreatable(card: CardData | undefined, act: RescueAction): boolean {
  return !!card && (act.to === 'hand' ? HAND_TYPES : LRIG_DECK_TYPES).has(card.Type);
}
export function rescueCreatePool(cards: readonly CardData[], act: RescueAction): CardData[] {
  const seen = new Set<string>();
  return cards.filter(c => isCreatable(c, act) && !seen.has(c.CardNum) && !!seen.add(c.CardNum));
}
const allIds = (s: PlayerState) => new Set([...s.deck, ...s.lrig_deck, ...s.hand, ...s.life_cloth, ...s.trash, ...s.lrig_trash, ...s.energy]);

function withFrozen(s: PlayerState, id: string, frozen: boolean): PlayerState | null {
  const zi = fieldSigniStacks(s).findIndex(st => st?.at(-1) === id);
  if (zi < 0) return null;
  if (zi === 3) return { ...s, field: { ...s.field, cheer_frozen: frozen } };
  const next = [...(s.field.signi_frozen ?? [false, false, false])]; next[zi] = frozen;
  return { ...s, field: { ...s.field, signi_frozen: next } };
}

function step(b: RescueBoard, op: RescueOp, ctx: Ctx): { board: RescueBoard; log: string; blind: string[] } | null {
  const act = rescueActionOf(op.action);
  const r = act && applyOne(b[act.side], act, op, ctx);
  if (!act || !r) return null;
  const next = { ...b, [act.side]: r.state };
  // 傀儡（相手のシグニ）が場を離れたら持ち主のトラッシュへ（効果で離れたときと同じ）
  const swept = sweepPuppets(next.my, next.op);
  return { board: { my: swept.a, op: swept.b }, log: r.log, blind: r.blind ?? [] };
}

/**
 * 予約をまとめて実行する。1つでも実行できなければ `ok:false`＝呼び手は何も書き込まない。
 * `my`・`op` は**実行する直前に読み直した盤面**を渡す（予約している間に相手が動いていることがある）。
 */
export function applyRescuePlan(board: RescueBoard, ops: readonly RescueOp[], cardMap: Map<string, CardData>):
  { ok: true; board: RescueBoard; logs: string[] } | { ok: false; failedAt: number } {
  let cur = board;
  const logs: string[] = [];
  for (let i = 0; i < ops.length; i++) {
    const r = step(cur, ops[i], { cardMap, preview: false });
    if (!r) return { ok: false, failedAt: i };
    cur = r.board; logs.push(r.log);
  }
  return { ok: true, board: cur, logs };
}

/** 予約した後の盤面の見込み＝次の操作の候補を出すためだけに使う（中身の分からないカードは `unknown`）。 */
export function previewRescuePlan(board: RescueBoard, ops: readonly RescueOp[], cardMap: Map<string, CardData>): RescuePreview {
  let cur = board;
  const unknown = new Set<string>();
  let deckTouched = false;
  for (let i = 0; i < ops.length; i++) {
    const r = step(cur, ops[i], { cardMap, preview: true });
    if (!r) return { ...cur, unknown, deckTouched, failedAt: i };
    r.blind.forEach(id => unknown.add(id));
    if (r.blind.some(id => board.my.deck.includes(id))) deckTouched = true;
    cur = r.board;
  }
  return { ...cur, unknown, deckTouched, failedAt: null };
}

export interface RescueChoices {
  /** 選べるカード（個体番号つき）。デッキはカード番号順＝並び順を見せない。 */
  ids: string[];
  /** 実行するまで中身を見せないので選べない枚数。 */
  hidden: number;
  /** この操作を今は予約できない理由。 */
  blocked: string | null;
  /** 枚数の上限（パワーは×1000）。 */
  max: number;
}

/** 操作の候補と枚数の上限。🔴相手の手札・デッキ・ライフクロスは枚数（`max`）しか返さない。 */
export function rescueChoices(p: RescuePreview, act: RescueAction, cardMap: Map<string, CardData>): RescueChoices {
  const s = p[act.side];
  const none = (blocked: string | null, max = 0): RescueChoices => ({ ids: [], hidden: 0, blocked, max });
  if (act.kind === 'count') { const max = s[act.from as ListZone].length; return none(max > 0 ? null : 'カードがありません', max); }
  if (act.kind === 'coin') { const max = act.id.endsWith('COIN_GAIN') ? coinRoom(s) : s.coins ?? 0; return none(max > 0 ? null : act.id.endsWith('COIN_GAIN') ? 'これ以上コインを得られません' : 'コインがありません', max); }
  if (act.kind === 'self' || act.kind === 'create') return none(null);
  // 🔴引く予約の後にデッキを見せると、「デッキに無いカード」から引くカードが分かってしまう。
  if (act.from === 'deck' && p.deckTouched) return none('デッキの上から動かす操作を予約しています。先に実行してください');
  if (act.to === 'field' && rescueFreeZones(s).length === 0) return none('空いているシグニゾーンがありません');
  let ids = act.from === 'signi' ? fieldSigniStacks(s).map(st => st?.at(-1)).filter((c): c is string => !!c) : [...s[act.from as ListZone]];
  const all = ids.length;
  ids = ids.filter(id => !p.unknown.has(id));
  const hidden = all - ids.length;
  if (act.to === 'field') ids = ids.filter(id => cardOf(cardMap, id)?.Type === 'シグニ');
  if (act.from === 'deck') ids.sort();
  return { ids, hidden, blocked: ids.length > 0 ? null : hidden > 0 ? '選べるのは実行した後です' : '選べるカードがありません', max: 99 };
}

function coinRoom(s: PlayerState): number { return applyCoinGain(s, 99).gained; }

/**
 * 🆕同意を求められた相手の画面に出す文（相手の視点）。
 * 🔴申請者の手札・デッキのカード名は、公開の置き場へ動かすときだけ出す（実行後のログと同じ決まり）。
 */
export function rescueConsentLines(ops: readonly RescueOp[], cardMap: Map<string, CardData>): string[] {
  return ops.map(op => {
    if (op.created) return flipLogPerspective(rescueOpText({ ...op, created: undefined }, cardMap));   // 手札・ルリグデッキは非公開
    const act = rescueActionOf(op.action);
    const shown = !op.picks || !act?.from || PUBLIC_FROM.has(act.from) || (!!act.to && PUBLIC_TO.has(act.to));
    return flipLogPerspective(shown ? rescueOpText(op, cardMap) : rescueOpText({ ...op, picks: undefined, count: op.picks!.length }, cardMap));
  });
}

/** 同意済みの救済操作を**この画面が**実行する番か（実行するのは申請した本人の画面だけ）。 */
export function shouldRunRescue(req: RewindRequest | null | undefined, myUserId: string): boolean {
  return !!req?.rescue && req.status === 'ACCEPTED' && req.by === myUserId;
}

/** 次の操作へ進む前に待つか＝効果・スペルの解決中か、チェックゾーンにカードがある。 */
export function rescueMustWait(req: RewindRequest, bs: Pick<BattleStateRow, 'pending_effect' | 'effect_stack' | 'pending_spell' | 'host_state' | 'guest_state'>): boolean {
  return !!req.started && !req.noWait && rescueBoardBusy(bs);
}
export function rescueBoardBusy(bs: Pick<BattleStateRow, 'pending_effect' | 'effect_stack' | 'pending_spell' | 'host_state' | 'guest_state'>): boolean {
  return !!bs.pending_effect || !!bs.effect_stack || !!bs.pending_spell || !!bs.host_state.field.check || !!bs.guest_state.field.check;
}

/** 予約の一覧に出す文。選んだカードの名前は出すが、枚数で動かすカードの中身は書かない。 */
export function rescueOpText(op: RescueOp, cardMap: Map<string, CardData>): string {
  const act = rescueActionOf(op.action);
  if (!act) return op.action;
  const names = [...(op.picks ?? []), ...(op.created ? [op.created] : [])].map(id => `《${cardOf(cardMap, id)?.CardName ?? getCardNum(id)}》`).join('');
  const amount = act.kind === 'power' ? `${(op.count ?? 0) * 1000}` : op.count ? ` ${op.count}枚` : '';
  const zone = op.zone !== undefined ? `（${['左', '中央', '右'][op.zone]}）` : '';
  return `${act.side === 'my' ? '自分' : '相手'}の${act.group}：${act.label}${amount}${zone}${names && ` ${names}`}`;
}
