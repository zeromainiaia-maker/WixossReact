/**
 * 🆕§5.3 `O-572`（2026-12-03）＝イノセンス（`WXK02-001-E3`《白滅の巫女　タマヨリヒメ》）
 *   「ターン終了時まで、現在影響している対戦相手のすべての効果は何もしない。」
 *
 * 🔑**公式 FAQ（ユーザー提示・2026-12-03）が正本**＝何もしなくなるのは次の3つ。
 *   1. 使用した時点で**公開領域**（ルリグゾーン・シグニゾーン・トラッシュ・ルリグトラッシュ等）にある相手のカードの【常】。
 *   2. 使用した時点で**それ以前に使用されて効果を発揮しているもの**（能力を与える・パワーを修正する 等）。
 *   3. それ以前の効果で発生したトリガー能力・継続的な効果（遅延トリガー 等）。
 * 影響を受けないもの＝非公開領域（デッキ・手札・ルリグデッキ）のカード／**使用した後で**公開領域に来たカード／
 *   まだ発動していない【自】・まだ使っていない【起】／状態（アップ・ダウン・凍結 …）と、効果で移動したカード。
 *   ライフバースト・【トラップ】・アタック・【ガード】は通常どおり。《ターン１回》《ゲーム１回》も戻らない。
 *
 * 実装の割り振り＝
 *   1 → 相手の state に `innocence_cont_negated_this_turn`（その時点の公開領域のカードの個体番号）を刻む。
 *       読み手は盤面全体の効果表の合成（`battleMaterials.buildAugmentedEffectsMap`）＝そこで【常】を外す
 *       （engine の【常】の読み手は全部この効果表を引くので、読み口が1つで済む）。
 *   2・3 → 発動元つきの「残り続ける効果」の記録（`lingering_notes`）のうち、発動元が相手のものの葉を両者の state から外す。
 *       パワー修正（記録の対象外）は `srcCardNum` が相手のカードのものを外す。
 * ⚠外した 2・3 はターンが終わっても戻らない（多くは元々このターンで切れる「次の対戦相手のターン終了時まで」）。
 */
import type { PlayerState } from '../types';
import { leavesOf, type LingeringNote } from '../screens/battle/lingeringEffects';
import { fieldSigniStacks } from './cheerZoneView';

/** その時点で公開領域にあるカードの個体番号（非公開＝デッキ・手札・ルリグデッキ・ライフクロスは含めない）。 */
export function publicCardInstances(st: PlayerState): string[] {
  const f = st.field;
  const out: string[] = [
    ...fieldSigniStacks(st).flatMap(s => s ?? []),
    ...(f.lrig ?? []), ...(f.assist_lrig_l ?? []), ...(f.assist_lrig_r ?? []),
    ...(f.key_piece ? [f.key_piece] : []), ...(f.key_piece_extra ?? []),
    ...(f.signi_charms ?? []).filter((n): n is string => !!n),
    ...(f.signi_acce ?? []).flatMap(a => a ?? []),
    ...(f.signi_soul ?? []).filter((n): n is string => !!n),
    ...(f.free_zone ?? []),
    ...(f.check ? [f.check] : []),
    ...st.trash, ...st.lrig_trash, ...st.energy,
  ];
  return [...new Set(out)];
}

/** `leavesOf` の逆＝指定した葉を値から外す（配列は要素ごと・オブジェクトは中へ降りる）。 */
export function removeLeaves(value: unknown, drop: Set<string>, path = ''): unknown {
  if (value === undefined || value === null) return value;
  if (Array.isArray(value)) {
    return value.filter(el => {
      const ls = (el !== null && typeof el === 'object' && !Array.isArray(el))
        ? [`${path}[]=${JSON.stringify(el)}`]
        : (el === 0 ? [`${path}[]=0`] : leavesOf(el, `${path}[]`));
      return !(ls.length > 0 && ls.every(l => drop.has(l)));
    });
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nv = removeLeaves(v, drop, `${path}.${k}`);
      if (nv !== undefined) out[k] = nv;
    }
    return out;
  }
  return drop.has(`${path}=${JSON.stringify(value)}`) ? undefined : value;
}

/** 発動元が「相手」側の記録の葉を state から外す。`sourceIsOpp(note)`＝その記録の発動元がイノセンス使用者の対戦相手か。 */
function stripNotes(st: PlayerState, sourceIsOpp: (n: LingeringNote) => boolean): PlayerState {
  const notes = st.lingering_notes ?? [];
  const byKey = new Map<string, Set<string>>();
  for (const n of notes) {
    if (!sourceIsOpp(n)) continue;
    const set = byKey.get(n.key) ?? new Set<string>();
    n.leaves.forEach(l => set.add(l));
    byKey.set(n.key, set);
  }
  if (byKey.size === 0) return st;
  const rec = { ...(st as unknown as Record<string, unknown>) };
  for (const [key, drop] of byKey) rec[key] = removeLeaves(rec[key], drop);
  return rec as unknown as PlayerState;
}

const POWER_MOD_KEYS = ['temp_power_mods', 'power_mods_until_opp_turn', 'power_mods_until_next_own_turn', 'field_power_mods'] as const;

/**
 * イノセンスを適用する。`owner`＝使用者、`opp`＝対戦相手。
 * ⚠パワー修正の発動元が相手のカードかは**個体番号がどちらの側にあるか**で見る（両者に同じ番号がある・どちらにも無いときは外さない）。
 */
export function applyInnocence(owner: PlayerState, opp: PlayerState): { owner: PlayerState; opp: PlayerState } {
  const allOf = (st: PlayerState): Set<string> => new Set([
    ...publicCardInstances(st), ...st.deck, ...st.hand, ...st.life_cloth, ...st.lrig_deck,
  ]);
  const ownerCards = allOf(owner), oppCards = allOf(opp);
  const isOppCard = (n?: string) => !!n && oppCards.has(n) && !ownerCards.has(n);
  const stripPower = (st: PlayerState): PlayerState => {
    const rec = { ...(st as unknown as Record<string, unknown>) };
    for (const k of POWER_MOD_KEYS) {
      const arr = rec[k] as Array<{ srcCardNum?: string }> | undefined;
      if (arr?.length) rec[k] = arr.filter(m => !isOppCard(m.srcCardNum));
    }
    return rec as unknown as PlayerState;
  };
  // 記録の `sourceIsSelf` は「その state の持ち主から見て」＝使用者の state では false、相手の state では true が相手の効果。
  const owner2 = stripPower(stripNotes(owner, n => !n.sourceIsSelf));
  const opp2 = stripPower(stripNotes(opp, n => n.sourceIsSelf));
  return {
    owner: owner2,
    opp: { ...opp2, innocence_cont_negated_this_turn: publicCardInstances(opp) },
  };
}
