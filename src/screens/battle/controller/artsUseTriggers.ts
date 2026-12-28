import { cardOf } from '../../../engine/effectExecutor';
import {
  collectArtsUseTriggers as pureCollectArtsUseTriggers,
  collectOppArtsAffectedOwnSigni,
  collectOppArtsUseTriggers as pureCollectOppArtsUseTriggers,
  type TrigCtx,
} from '../../../engine/triggerCollect';
import type { BattleStateRow, CardData, PendingEffect, PlayerState, StackEntry } from '../../../types';

/**
 * 🆕**アーツ使用トリガーの収集（§5.3 `O-131` の2本）を画面から出した**（§5.7 `S-5c` の下ごしらえ・2026-09-18）。
 *
 * 🔴2026-10-22＝**どちら側の【自】かは「誰がアーツを使ったか」で決める（どの client が解決したかではない）**。
 *   旧＝`ON_ARTS_USE` は使用者の client だけ、`ON_OPP_ARTS_USE` は相手側の client だけが集めていたが、
 *   スタックの1項目を解決するのは**片方の client だけ**（自分のターンのアーツは使用者・CPU 戦は常に人間）＝
 *   **解決した側が使用者なら相手の「アーツを使用したとき」が、相手なら使用者の「アーツを使用したとき」が誰にも集められなかった**
 *   （自己対戦の MIRROR＝《幻怪　モモキジ》が席によって発動したりしなかったりした）。
 *   二重押しは「1項目を解決するのは1回」で防がれている（解決した client が両側を集める）。
 * ⚠**呼ぶ地点は2つ**＝スタック解決（`stackResolve.ts`）と対話解決（`BattleScreen.handleEffectInteraction`）。
 *   片方だけにすると「対象を取るアーツでは発火しない」に戻る（`O-131` の原因）。golden がその2地点を数えている。
 */
export interface ArtsUseDeps {
  /** 解決中の盤面（`active_user_id` を見る）。 */
  bs: BattleStateRow;
  cardMap: Map<string, CardData>;
  /** この client のプレイヤーID。 */
  userId: string;
  /** この client が host 側か。 */
  isHost: boolean;
  trigCtx: () => TrigCtx;
}

// 🔴2026-12-29＝クラフトのアーツ（`アーツ/クラフト`＝《改造素材》《棘々迷路》ほか8枚）もアーツ。旧＝完全一致で比べており、
//   使っても「アーツを使用したとき」「対戦相手のアーツの対象になったとき」が発動しなかった。
const artsCardType = (deps: ArtsUseDeps, cardNum: string): string | undefined => {
  const t = deps.cardMap.get(cardNum)?.Type ?? cardOf(deps.cardMap, cardNum)?.Type;
  return t?.startsWith('アーツ') ? 'アーツ' : t;
};

/**
 * 「**あなたが**アーツを使用したとき」（`ON_ARTS_USE`）。使用者の client 以外は `null`。
 * ⚠遅延トリガー（`INSTALL_DELAYED_TRIGGER` の発火）は「使用した」瞬間ではないので除く。
 */
export function collectArtsUseForResolution(deps: ArtsUseDeps, p: {
  artsOwnerId: string; artsCardNum: string; effectId: string;
  /** 使用した時点の盤面（対話で止まっていないとき）。 */
  beforeHost: PlayerState; beforeGuest: PlayerState;
  /** 対話で止まったアーツが、使用した時点で集めておいた分（`PendingEffect.artsUseCollected`）。 */
  collected?: ArtsUseCollected;
}): { entries: StackEntry[]; usedIds: string[]; casterIsHost: boolean } | null {
  const cardType = artsCardType(deps, p.artsCardNum);
  if (cardType !== 'アーツ' || p.effectId === 'DELAYED_TRIGGER') return null;
  const casterIsHost = p.artsOwnerId === deps.bs.host_id;
  return { ...(p.collected?.own ?? ownAtUse(deps, p)), casterIsHost };
}

type ArtsUseCollected = NonNullable<PendingEffect['artsUseCollected']>;
interface AtUse { artsOwnerId: string; artsCardNum: string; beforeHost: PlayerState; beforeGuest: PlayerState }

/**
 * 🔴2026-12-26（公式FAQ `WXK03-071`）＝**「アーツを使用したとき」は使用した時点の盤面で誘発する**＝そのアーツで場を離れたシグニの能力も発動する。
 *   旧＝アーツを処理し終えた盤面から集めていたので、そのアーツでバニッシュされたシグニの能力が発動しなかった
 *   （スペルは `spellUse.collectSpellUseTriggers` が使用時に集めている＝同じ向き）。
 */
function ownAtUse(deps: ArtsUseDeps, p: AtUse): { entries: StackEntry[]; usedIds: string[] } {
  const casterIsHost = p.artsOwnerId === deps.bs.host_id;
  return pureCollectArtsUseTriggers(deps.trigCtx(), p.artsOwnerId,
    casterIsHost ? p.beforeHost : p.beforeGuest, casterIsHost ? p.beforeGuest : p.beforeHost,
    deps.bs.active_user_id === p.artsOwnerId, p.artsCardNum);
}

/** 反応する側（使用者の相手）の収集。`kind`＝使用したとき／効果を受けたとき（判定する盤面が違う）。 */
function reactorTriggers(deps: ArtsUseDeps, artsOwnerId: string, host: PlayerState, guest: PlayerState,
  kind: 'use' | 'affected', affected?: string[]): { entries: StackEntry[]; usedIds: string[] } {
  const reactorIsHost = artsOwnerId !== deps.bs.host_id;
  const reactorId = reactorIsHost ? deps.bs.host_id : deps.bs.guest_id;
  return pureCollectOppArtsUseTriggers({ ...deps.trigCtx(), meId: reactorId },
    reactorIsHost ? host : guest, reactorIsHost ? guest : host, deps.bs.active_user_id === reactorId, affected, kind);
}

/** アーツが最初に対話で止まるとき、使用した時点の「アーツを使用したとき」を集めて保留に載せる（アーツでなければ何も載せない）。 */
export function artsUseCollectedPatch(deps: ArtsUseDeps, p: AtUse & { effectId: string }): { artsUseCollected?: ArtsUseCollected } {
  if (artsCardType(deps, p.artsCardNum) !== 'アーツ' || p.effectId === 'DELAYED_TRIGGER') return {};
  return { artsUseCollected: { own: ownAtUse(deps, p), opp: reactorTriggers(deps, p.artsOwnerId, p.beforeHost, p.beforeGuest, 'use') } };
}

/**
 * 🆕2026-12-06（§5.8 `WX05-020-E2`）＝**アーツが対話で止まるとき**、ここまでに影響を受けた反応側（使用者の相手）の場のシグニ。
 *   止まるたびに `PendingEffect.oppArtsAffectedSigni` へ足し、完了時の `collectOppArtsUseForResolution({ alreadyAffected })` で合わせる。
 *   アーツでなければ `undefined`（何も持ち越さない）。
 */
export function oppArtsAffectedSoFar(deps: ArtsUseDeps, p: {
  artsOwnerId: string; artsCardNum: string; effectId: string;
  beforeHost: PlayerState; beforeGuest: PlayerState; afterHost: PlayerState; afterGuest: PlayerState;
  autoTargetedCards?: string[]; alreadyAffected?: string[];
}): string[] | undefined {
  if (artsCardType(deps, p.artsCardNum) !== 'アーツ' || p.effectId === 'DELAYED_TRIGGER') return undefined;
  const reactorIsHost = p.artsOwnerId !== deps.bs.host_id;
  const now = collectOppArtsAffectedOwnSigni(
    reactorIsHost ? p.beforeHost : p.beforeGuest, reactorIsHost ? p.afterHost : p.afterGuest, p.autoTargetedCards ?? []);
  const all = [...new Set([...(p.alreadyAffected ?? []), ...now])];
  return all.length > 0 ? all : undefined;
}

/**
 * 「**対戦相手が**アーツを使用したとき」（`ON_OPP_ARTS_USE`）。使用者の client では `null`。
 * ⚠`affectedOwnSigni`＝そのアーツの効果を受けた自分のシグニ（§5.3 `O-113`＝未提供なら fail-closed）。
 */
export function collectOppArtsUseForResolution(deps: ArtsUseDeps, p: {
  artsOwnerId: string; artsCardNum: string; effectId: string;
  /** 解決前の盤面（反応する側＝使用者の相手の差分を取る）。 */
  beforeHost: PlayerState; beforeGuest: PlayerState; afterHost: PlayerState; afterGuest: PlayerState;
  autoTargetedCards?: string[];
  /** 🆕2026-12-06＝対話で止まる前に受けていたシグニ（`PendingEffect.oppArtsAffectedSigni`）。 */
  alreadyAffected?: string[];
  /** 対話で止まったアーツが、使用した時点で集めておいた分（`PendingEffect.artsUseCollected`）。 */
  collected?: ArtsUseCollected;
}): { entries: StackEntry[]; usedIds: string[]; iAmHost: boolean } | null {
  const cardType = artsCardType(deps, p.artsCardNum);
  if (cardType !== 'アーツ' || p.effectId === 'DELAYED_TRIGGER') return null;
  // 反応する側＝使用者の相手（`iAmHost` は「反応する側が host か」の意味で返す＝呼び手の書き方を変えない）
  const iAmHost = p.artsOwnerId !== deps.bs.host_id;
  const affectedOwnSigni = [...new Set([...(p.alreadyAffected ?? []), ...collectOppArtsAffectedOwnSigni(
    iAmHost ? p.beforeHost : p.beforeGuest, iAmHost ? p.afterHost : p.afterGuest, p.autoTargetedCards ?? [])])];
  const use = p.collected?.opp ?? reactorTriggers(deps, p.artsOwnerId, p.beforeHost, p.beforeGuest, 'use');
  const affected = reactorTriggers(deps, p.artsOwnerId, p.afterHost, p.afterGuest, 'affected', affectedOwnSigni);
  return { entries: [...use.entries, ...affected.entries], usedIds: [...use.usedIds, ...affected.usedIds], iAmHost };
}
