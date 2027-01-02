// CPU のカード名の宣言（2026-12-15・ユーザー要望「CPU も意味のあるカード名を宣言するようにして」）。
//
// 🔑**宣言の対話には「何のための宣言か」が載っていない**＝宣言のあとに続くステップ（`continuation`）と
//   選択肢のアクションの形から狙いを読む（`declareNameIntentOf`）。原文は読まない。
// 🔴**CPU に見せてよいのは公開情報と自分の山の中身だけ**＝相手の手札・デッキ（中身も並びも）・ルリグデッキは見ない。
//   自分のデッキも**並び**は見ない（枚数だけ）。
import type { CardData, PendingInteractionDef, PlayerState } from '../../../types';
import type { CardEffect, TargetFilter } from '../../../types/effects';
import { matchesFilter } from '../../../engine/execUtils';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { isResonaType, isSigniType } from '../../../utils/cardType';
import { cardStrength } from './cpuCardStrength';
import type { CpuPolicy } from './cpuPolicy';

type ChooseInter = Extract<PendingInteractionDef, { type: 'CHOOSE' }>;

/**
 * 宣言の狙い。
 * - `opp_deck`＝相手のデッキ（一番上）を当てる／`opp_hand`＝相手の手札の札を捨てさせる
 * - `opp_field`＝相手の場のシグニに効く（能力を失う・サーバントZEROになる・その名前のシグニから【シャドウ】）
 * - `opp_use`＝相手がこれから使う札を縛る（スペルのコスト増・使用禁止）
 * - `self_deck`＝自分のデッキから探す・自分の札を強くする／`self_use`＝自分が使える札を残す（「宣言した名前以外のアーツを使えない」）
 * - `bond`＝生徒との絆／`unknown`＝読めない（名前順の先頭＝従来の選び方）
 */
export type DeclareNameIntent = 'opp_deck' | 'opp_hand' | 'opp_field' | 'opp_use' | 'self_deck' | 'self_use' | 'bond' | 'unknown';

/** 自分のデッキから探す形の細目（場に出す札はレベルの制限に掛かる・見る枚数が限られる形は枚数で当たりやすさが変わる）。 */
export interface SelfDeckDetail { toField: boolean; revealCount?: number; ownCardsToo?: boolean }

type Node = Record<string, unknown>;
const asNode = (v: unknown): Node | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Node : null);

/** アクションの木を前から順に（steps・then・else・入れ子の action を含む）たどる。 */
function* walkActions(a: unknown): Generator<Node> {
  if (Array.isArray(a)) { for (const x of a) yield* walkActions(x); return; }
  const n = asNode(a);
  if (!n) return;
  if (typeof n.type === 'string') yield n;
  for (const key of ['steps', 'then', 'else', 'action', 'continuation']) if (key in n) yield* walkActions(n[key]);
}

function classifyNode(n: Node): { intent: DeclareNameIntent; detail?: SelfDeckDetail } | null {
  const type = n.type as string;
  const id = typeof n.id === 'string' ? n.id : '';
  const owner = (asNode(n.target)?.owner ?? n.owner ?? asNode(n.source)?.owner) as string | undefined;
  if (type === 'REVEAL_AND_PICK' || type === 'REVEAL_DECK_TOP' || type === 'REVEAL_UNTIL' || (type === 'STUB' && id === 'DECK_REVEAL_UNTIL')) {
    if (owner === 'opponent') return { intent: 'opp_deck' };
    const hit = asNode(n.hit);
    const toField = hit?.destination === 'field' || asNode(n.then)?.type === 'ADD_TO_FIELD'
      || asNode(n.deckRevealUntil)?.hitTo === 'field';
    const revealCount = typeof n.revealCount === 'number' && type === 'REVEAL_AND_PICK' ? n.revealCount : undefined;
    return { intent: 'self_deck', detail: { toField, ...(revealCount !== undefined ? { revealCount } : {}) } };
  }
  if (type === 'LOOK_AND_REORDER' && asNode(n.source)?.location === 'hand' && owner === 'opponent') return { intent: 'opp_hand' };
  if ((type === 'TRASH' || type === 'DISCARD') && asNode(n.target)?.type === 'HAND_CARD' && owner === 'opponent') return { intent: 'opp_hand' };
  if (type === 'REMOVE_ABILITIES' && owner === 'opponent') return { intent: 'opp_field' };
  if (type === 'STUB' && id === 'DECLARED_NAME_TO_SERVANT_ZERO') return { intent: 'opp_field' };
  if (type === 'GRANT_KEYWORD' && typeof n.keyword === 'string' && n.keyword.includes('declaredCardName')) return { intent: 'opp_field' };
  if (type === 'COST_INCREASE' && n.targetOwner === 'opponent') return { intent: 'opp_use' };
  if (type === 'STUB' && id === 'GAIN_ABILITY_THIS_GAME'
    && Array.isArray(n.gameGrants) && n.gameGrants.some(g => String(asNode(g)?.kind ?? '').startsWith('declaredSigni'))) {
    return { intent: 'self_deck', detail: { toField: false, ownCardsToo: true } };
  }
  return null;
}

/** 宣言の狙いを読む。 */
export function declareNameIntentOf(inter: ChooseInter): { intent: DeclareNameIntent; detail?: SelfDeckDetail } {
  if (inter.options.some(o => o.id.startsWith('bond_'))) return { intent: 'bond' };
  // 使用禁止の宣言（`DECLARE_CARD_NAME_LOCK`）＝宣言後の処理（`namePool.action`）に縛られる側と向きが載っている。
  const lock = asNode(asNode(inter.namePool?.action ?? inter.options[0]?.action)?.cardNameLock);
  if (lock) {
    // whitelist＝「宣言した名前**以外**を使えない」＝宣言する側が自分の使いたい札を残す。blacklist＝相手の札を縛る。
    return { intent: lock.mode === 'whitelist' ? 'self_use' : 'opp_use' };
  }
  for (const n of walkActions(inter.continuation)) {
    const c = classifyNode(n);
    if (c) return c;
  }
  return { intent: 'unknown' };
}

/** メインデッキに入る札（シグニ・スペル。レゾナとクラフトはルリグデッキ／ゲーム外）。 */
function isMainDeckCard(card: CardData | undefined): boolean {
  const type = card?.Type ?? '';
  if (!type || type.includes('クラフト') || isResonaType(type)) return false;
  return isSigniType(type) || type.includes('スペル');
}

const bare = (id: string) => { const h = id.indexOf('#'); return h > 0 ? id.slice(0, h) : id; };
const fieldIds = (st: PlayerState) => fieldSigniStacks(st).flatMap(s => (s?.length ? [s[s.length - 1]] : []));

export interface CpuDeclareCtx {
  cpuState: PlayerState;
  oppState: PlayerState;
  cardMap: Map<string, CardData>;
  effectsOf?: (id: string) => readonly CardEffect[];
  policy?: CpuPolicy;
}

/** 候補の1件（`submitId`＝決定で送る値・`name`＝カード名）。 */
interface Candidate { submitId: string; name: string }

/**
 * CPU が宣言するカード名（決定で送る値）を返す。読めない／点数が付かないときは `null`（呼び手は従来の選び方）。
 * ■ 点数の付け方
 *   - 相手のデッキ・手札＝相手の公開領域（場・エナ・トラッシュ）に見えたメインデッキの札は、**残り（4枚−見えた枚数）**が
 *     まだデッキか手札にある見込み＝残りが多い名前ほど当たりやすい。
 *   - 相手の場＝相手の場にいるシグニの強さの合計（同名が並ぶほど高い）。場に居なければ相手のデッキと同じ見込み。
 *   - 相手が使う札＝相手の公開領域に見えた枚数（使ったことがある札ほど次も使う）。
 *   - 自分のデッキ＝自分のデッキにある札の強さ。場に出す形はセンタールリグのレベル以下だけ。
 *     見る枚数が限られる形は「その枚数の中に1枚以上ある見込み」を掛ける。**デッキに無い名前は宣言しない**
 *     （「めくれるまで公開する」でデッキが全部トラッシュへ行く）。
 *   - 自分が使う札＝ルリグデッキの札の強さ／生徒＝その名前の自分の札が場・手札にあるほど高い。
 */
export function pickCpuDeclaredName(inter: ChooseInter, ctx: CpuDeclareCtx): string | null {
  const { intent, detail } = declareNameIntentOf(inter);
  if (intent === 'unknown') return null;
  const { cpuState: me, oppState: opp, cardMap } = ctx;
  const cardOfId = (id: string) => cardMap.get(id) ?? cardMap.get(bare(id));
  const pool = inter.namePool;
  const allowed = (name: string, card?: CardData): boolean => {
    if (!pool) return true;
    const c = card ?? [...cardMap.values()].find(x => x.CardName === name);
    return !!c && matchesFilter(c, pool.filter as TargetFilter | undefined);
  };
  // 候補＝選択肢があればその中だけ／全カードからなら狙いに応じた領域の名前から（`allowed` で絞る）。
  const optionCands: Candidate[] | null = pool ? null
    : inter.options.filter(o => o.available).map(o => ({ submitId: o.id, name: o.label }));
  const strengthOf = (id: string, context: 'deploy' | 'field') =>
    cardStrength(cardOfId(id), ctx.effectsOf?.(id) ?? [], context, undefined, ctx.policy);

  const score = new Map<string, number>();
  const add = (name: string | undefined, v: number) => { if (name && v > 0) score.set(name, (score.get(name) ?? 0) + v); };

  /** 相手の公開領域に見えたメインデッキの札の「残り」の見込み。 */
  const oppHiddenEstimate = (keep: (c: CardData) => boolean) => {
    const seen = new Map<string, number>();
    for (const id of [...fieldSigniStacks(opp).flatMap(s => s ?? []), ...opp.energy, ...opp.trash]) {
      const c = cardOfId(id);
      if (!c?.CardName || !isMainDeckCard(c) || !keep(c)) continue;
      seen.set(c.CardName, (seen.get(c.CardName) ?? 0) + 1);
    }
    // 残り（4−見えた枚数）を主に、見えた枚数を僅差の決め手に（デッキに入っている確からしさ）。
    for (const [name, n] of seen) add(name, Math.max(0, 4 - n) * 10 + n);
  };

  switch (intent) {
    case 'opp_deck':
    case 'opp_hand':
      oppHiddenEstimate(() => true);
      break;
    case 'opp_field': {
      for (const id of fieldIds(opp)) add(cardOfId(id)?.CardName, Math.max(1, strengthOf(id, 'field')));
      if (score.size === 0) oppHiddenEstimate(c => isSigniType(c.Type));
      break;
    }
    case 'opp_use': {
      for (const id of [...opp.trash, ...opp.energy, ...opp.lrig_trash]) add(cardOfId(id)?.CardName, 1);
      break;
    }
    case 'self_deck': {
      const centerLv = parseInt(cardOfId(me.field.lrig.at(-1) ?? '')?.Level ?? '', 10);
      const deckCount = new Map<string, { n: number; id: string }>();
      // 「このゲームの間〜基本レベルは0」（`WXK09-001`）は手札・場の札にも効く＝領域を広げる。
      const zones = detail?.ownCardsToo ? [...me.deck, ...me.hand, ...fieldIds(me)] : me.deck;
      for (const id of zones) {
        const c = cardOfId(id);
        if (!c?.CardName || !isMainDeckCard(c)) continue;
        const cur = deckCount.get(c.CardName);
        deckCount.set(c.CardName, { n: (cur?.n ?? 0) + 1, id });
      }
      const deckSize = Math.max(1, me.deck.length);
      for (const [name, { n, id }] of deckCount) {
        const c = cardOfId(id);
        if (detail?.toField && (!isSigniType(c?.Type) || (Number.isFinite(centerLv) && (parseInt(c?.Level ?? '', 10) || 0) > centerLv))) continue;
        const reveal = detail?.revealCount;
        // 見る枚数が限られる形＝その中に1枚以上ある見込み（非復元抽出の近似）。
        const hitChance = reveal === undefined ? 1 : 1 - Math.pow(Math.max(0, 1 - n / deckSize), reveal);
        add(name, Math.max(1, strengthOf(id, 'deploy')) * hitChance);
      }
      break;
    }
    case 'self_use': {
      // 「宣言した名前以外のアーツを使えない」＝アーツの名前だけが意味を持つ（宣言自体はどの名前でもできる）。
      for (const id of (me.lrig_deck ?? []).filter(n => cardOfId(n)?.Type?.startsWith('アーツ'))) add(cardOfId(id)?.CardName, Math.max(1, strengthOf(id, 'deploy')));
      break;
    }
    case 'bond': {
      const zoneWeight: [readonly string[], number][] = [
        [[...fieldIds(me), ...me.field.lrig, ...(me.field.assist_lrig_l ?? []), ...(me.field.assist_lrig_r ?? [])], 3],
        [me.hand, 2], [me.lrig_deck ?? [], 2], [me.deck, 1],
      ];
      for (const [ids, w] of zoneWeight) for (const id of ids) add(cardOfId(id)?.CardName, w);
      break;
    }
  }

  const cands: Candidate[] = optionCands
    ?? [...score.keys()].filter(name => allowed(name)).map(name => ({ submitId: name, name }));
  let best: { c: Candidate; v: number } | null = null;
  for (const c of cands) {
    const v = score.get(c.name) ?? 0;
    if (v <= 0) continue;
    if (!best || v > best.v || (v === best.v && c.name < best.c.name)) best = { c, v };
  }
  return best?.c.submitId ?? null;
}

/** 呼び手の型を細かくしないための入口（`pickCpuChoice` が使う）。 */
export function isNameDeclareChoose(inter: ChooseInter): boolean {
  return !!inter.namePool || !!inter.nameDeclare;
}
