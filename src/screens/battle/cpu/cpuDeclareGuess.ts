// CPU の「当て物の宣言」（2026-12-22・バグ報告 21005173「何かを宣言して的中させる効果が当たりすぎている」）。
//
// 🔴**旧＝先読みが答えを見ていた**＝選ばれた手札（`carriedCardNum`）や相手の手札の実物で各肢を解決して比べるので、
//   「対戦相手はアイコンを宣言する」は毎回的中していた。山も並びだけ伏せて**中身（枚数の内訳）は本物**だった。
// 🔑**CPU が使ってよいのは公開情報と自分の札だけ**＝
//   - 相手の札を当てる＝相手の公開領域（場・エナ・トラッシュ）に見えた札の「残り（4枚−見えた枚数）」から見積もる。
//   - 自分の札を当てる＝自分のデッキとライフクロスの中身（並びは使わない）。
// 🔑**選び方**＝相手の効果に答える宣言は見込みに比例した乱数（いつも同じ答えだと読まれる）／自分の得になる宣言は一番多いもの。
import type { CardData, PendingInteractionDef, PlayerState } from '../../../types';
import { cardHasAbilityIcon } from '../../../engine/effectEngine';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { random } from '../../../engine/rng';
import { isResonaType, isSigniType } from '../../../utils/cardType';

type ChooseInter = Extract<PendingInteractionDef, { type: 'CHOOSE' }>;
type Node = Record<string, unknown>;
type Hit = (card: CardData) => boolean;

/** 当て物の中身＝肢ごとの「当たり」の判定と、当てる札がどちらのプレイヤーのものか（宣言する側から見て）。 */
interface GuessSpec { owner: 'me' | 'opp'; hits: Map<string, Hit>; maxLevel?: 'myCenter' }

const asNode = (v: unknown): Node | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Node : null);
const levelOf = (c: CardData) => parseInt(c.Level ?? '', 10);

function* walk(a: unknown): Generator<Node> {
  if (Array.isArray(a)) { for (const x of a) yield* walk(x); return; }
  const n = asNode(a);
  if (!n) return;
  if (typeof n.type === 'string') yield n;
  for (const key of ['steps', 'then', 'else', 'action', 'continuation']) if (key in n) yield* walk(n[key]);
}

/** 数字の宣言が、このあとめくる・見る札のレベルを当てるものか（先に手札を見てから宣言する形は当て物ではない）。 */
function numberGuessOf(continuation: unknown): Pick<GuessSpec, 'owner' | 'maxLevel'> | null {
  if (!continuation) return null;
  const usesLevel = JSON.stringify(continuation).includes('"levelEqDeclaredNumber"');
  for (const n of walk(continuation)) {
    const target = asNode(n.target), source = asNode(n.source);
    if (n.type === 'STUB' && n.id === 'LOOK_OPP_HAND_DISCARD_SIGNI') return { owner: 'opp' };
    if (n.type === 'STUB' && n.id === 'DECK_TOP_CHECK_LEVEL_HAND') return { owner: 'me' };
    if (!usesLevel) continue;
    if (n.type === 'STUB' && n.id === 'LOOK_OPP_LIFE_TOP') return { owner: asNode(n.lookZone)?.zone === 'self_life' ? 'me' : 'opp' };
    if (n.type === 'REVEAL_AND_PICK') {
      return { owner: n.owner === 'opponent' ? 'opp' : 'me', ...(asNode(n.then)?.type === 'ADD_TO_FIELD' ? { maxLevel: 'myCenter' as const } : {}) };
    }
    if (n.type === 'REVEAL_DECK_TOP') return { owner: n.owner === 'opponent' ? 'opp' : 'me' };
    if (n.type === 'LOOK_AND_REORDER' && (source?.location === 'deck' || source?.location === 'hand')) {
      return { owner: source.owner === 'opponent' ? 'opp' : 'me' };
    }
    if (n.type === 'TRASH' && target?.type === 'DECK_CARD') return { owner: target.owner === 'opponent' ? 'opp' : 'me' };
    if (n.type === 'TRASH' && target?.type === 'HAND_CARD') return null;
  }
  return null;
}

/** 当て物の宣言なら中身を返す。違えば null。 */
export function guessSpecOf(inter: PendingInteractionDef): GuessSpec | null {
  if (inter.type !== 'CHOOSE' || inter.multiSelect || inter.options.length < 2) return null;
  const hits = new Map<string, Hit>();
  let owner: 'me' | 'opp' | undefined;
  let maxLevel: GuessSpec['maxLevel'];
  // 相手が答える宣言（`opponentResponds`）は、効果の持ち主＝宣言する側から見て「相手」。
  const sideOf = (o: unknown): 'me' | 'opp' => ((o === 'self') === (inter.opponentResponds === true) ? 'opp' : 'me');
  let number: ReturnType<typeof numberGuessOf> | undefined;
  for (const o of inter.options) {
    const a = asNode(o.action);
    if (a?.type !== 'STUB') return null;
    const value = a.value;
    const ddt = asNode(a.deckTopIcon), dirc = asNode(a.declareIconReveal);
    switch (a.id) {
      case 'INTERNAL_DECLARE_DECK_TOP_ICON':
        if (!ddt) return null;
        owner = sideOf(ddt.deckOwner);
        hits.set(o.id, c => cardHasAbilityIcon(c, ddt.icon as Parameters<typeof cardHasAbilityIcon>[1]) === (value === 1));
        break;
      case 'INTERNAL_DIRC_DECLARE_TYPE':
        owner = 'opp'; hits.set(o.id, c => (c.Color ?? '').includes(String(dirc?.icon))); break;
      case 'INTERNAL_DIRC_RESOLVE':
        owner = 'opp'; hits.set(o.id, c => c.Type === dirc?.cardType); break;
      case 'INTERNAL_DECLARED_ICON_RESOLVE':
        owner = 'opp'; hits.set(o.id, c => (c.Color ?? '').includes(String(value))); break;
      case 'SET_DECLARED_PARITY':
        owner = 'opp'; hits.set(o.id, c => isSigniType(c.Type) && levelOf(c) % 2 === value); break;
      case 'TK3_DECLARE_DISCARD':
        owner = 'opp'; hits.set(o.id, c => isSigniType(c.Type) && levelOf(c) === Number(value)); break;
      case 'SET_DECLARED_NUMBER': case 'SET_DECLARED_NUMBER_PLAIN':
        number ??= numberGuessOf(inter.continuation);
        if (!number) return null;
        ({ owner, maxLevel } = number);
        hits.set(o.id, c => isSigniType(c.Type) && levelOf(c) === Number(value));
        break;
      default: return null;
    }
  }
  return owner ? { owner, hits, ...(maxLevel ? { maxLevel } : {}) } : null;
}

const bare = (id: string) => { const h = id.indexOf('#'); return h > 0 ? id.slice(0, h) : id; };

/** 当て物の宣言で答える肢（当て物でなければ null）。 */
export function pickCpuGuess(
  inter: ChooseInter, ctx: { cpuState: PlayerState; oppState: PlayerState; cardMap: Map<string, CardData> },
): string | null {
  const spec = guessSpecOf(inter);
  if (!spec) return null;
  const { cpuState: me, oppState: opp, cardMap } = ctx;
  const cardOfId = (id: string) => cardMap.get(id) ?? cardMap.get(bare(id));
  const isMain = (c: CardData | undefined): c is CardData =>
    !!c && !c.Type.includes('クラフト') && !isResonaType(c.Type) && (isSigniType(c.Type) || c.Type.includes('スペル'));
  /** カード名ごとの、まだ見えていない枚数の見込み。 */
  const pool = new Map<string, { card: CardData; n: number }>();
  const add = (id: string, n: number) => {
    const c = cardOfId(id);
    if (!isMain(c)) return;
    pool.set(c.CardName, { card: c, n: (pool.get(c.CardName)?.n ?? 0) + n });
  };
  if (spec.owner === 'me') {
    for (const id of [...me.deck, ...me.life_cloth]) add(id, 1);
  } else {
    for (const id of [...fieldSigniStacks(opp).flatMap(s => s ?? []), ...opp.energy, ...opp.trash]) add(id, 1);
    for (const e of pool.values()) e.n = Math.max(0, 4 - e.n);
  }
  const centerLv = levelOf(cardOfId(me.field.lrig.at(-1) ?? '') ?? ({} as CardData));
  const usable = inter.options.filter(o => o.available);
  const weights = usable.map(o => {
    let w = 0;
    for (const { card, n } of pool.values()) {
      if (spec.maxLevel && Number.isFinite(centerLv) && levelOf(card) > centerLv) continue;
      if (spec.hits.get(o.id)?.(card)) w += n;
    }
    return w;
  });
  if (usable.length === 0) return null;
  const total = weights.reduce((a, b) => a + b, 0);
  if (total === 0) return usable[Math.floor(random() * usable.length)].id;   // 材料が無い＝均等
  if (!inter.opponentResponds) return usable[weights.indexOf(Math.max(...weights))].id;
  // まだ1枚も見えていない種類もありうる＝どの肢にも1名分（4枚）の見込みを足す。
  let r = random() * (total + 4 * usable.length);
  for (let i = 0; i < usable.length; i++) { r -= weights[i] + 4; if (r < 0) return usable[i].id; }
  return usable[usable.length - 1].id;
}
