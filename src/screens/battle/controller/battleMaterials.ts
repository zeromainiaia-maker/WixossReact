import { refreshDeckLevels } from '../../../engine/deckLevels';
import { withUsageKeys } from '../../../engine/usageKey';
import { effectsSurvivingLoss, grantSurvives, lossOfRemoved, perCardLossOf, unionRemoved } from '../../../engine/abilityStamps';
import { buildEffectsMap } from '../../../data/effectParser';
import { collectContinuousAbilitiesRemovedSigni, collectContinuousLossOutsideSigni, calcFieldPowers, collectGrantedFromUnderSigni, collectGrantedFromLayer, collectGrantedFromAcce, collectGrantedFromSoul, collectCopiedLrigContinuousEffects, applyTimedBaseLevelOverrides } from '../../../engine/effectEngine';
import { getCardNum } from '../../../engine/effectExecutor';
import { effectiveIdentityOverrides } from '../../../engine/nameIdentityRules';
import { nameRuleImmuneFn } from '../../../engine/nameRuleImmunity';
import { resonatorCardOverride, resonatorCopiedEffects } from '../../../engine/resonator';
import type { BattleStateRow, CardData } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { allAcceCards } from '../../../utils/acce';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { InstanceMap } from '../battleUtils';
import { withColorChanges } from './colorChange';

/**
 * 🆕**盤面の「材料」を画面なしで作る3本**（§5.7 `S-5d` 第3段・2026-09-19）。
 *
 * ■ **なぜ要るか**＝`PerformCtx` の `cardMap` / `effectsMap` / `effectivePowers` は
 *   **`BattleScreen` の `useMemo` の中にしか無かった**＝実行関数も対話の解決も `controller/` へ出たのに、
 *   **材料だけは画面を描かないと作れない**という逆転が残っていた（ヘッドレスの対戦ループはここで止まる）。
 * ■ **中身は逐語移設**（画面の3つの `useMemo` の本体をそのまま）＝読み替えているのは**材料の取り出し方だけ**で、
 *   `bs` / `user.id` / `battleCardMap` … は**画面と同じ名前**に束ね直してある。
 *
 * ⚠**`userId` は「見ている人」だけを決める**＝3本とも両側の盤面を見て合成するので、席を入れ替えても結果は変わらない
 *   （`myS`/`opS` のラベル付けだけ）。画面は自分の ID、ヘッドレスは駆動している側の ID を渡す。
 */

/** 変わった後のカードに、変わる前のカードを載せる。同じ組には同じオブジェクトを返す（カードを鍵にしたキャッシュを効かせる）。 */
const changedCards = new WeakMap<CardData, Map<string, CardData>>();
function withChangedFrom(card: CardData, from: CardData, kind: 'change' | 'flip'): CardData {
  const byFrom = changedCards.get(card) ?? new Map<string, CardData>();
  changedCards.set(card, byFrom);
  const key = `${kind}:${from.CardNum}`;
  const hit = byFrom.get(key);
  if (hit?.changedFrom?.card === from) return hit;
  const made: CardData = { ...card, changedFrom: { card: from, kind } };
  byFrom.set(key, made);
  return made;
}

/** 画面の `battleCardMap`（instance 単位の差し替え＋期間つきの基本レベル上書き）を作る。 */
export function buildBattleCardMap(p: Parameters<typeof buildBattleCardMapRaw>[0]): Map<string, CardData> {
  const map = buildBattleCardMapRaw(p);
  if (!p.bs?.host_state?.field || !p.bs.guest_state?.field) return map;
  // 🆕2026-12-28＝「デッキ（とトラッシュ）にあるシグニのレベルは N になる」は、使用条件や【常】の数え方にも効く（`engine/deckLevels.ts`）。
  return refreshDeckLevels({
    ownerState: p.bs.host_state, otherState: p.bs.guest_state, cardMap: map, effectsMap: p.baseEffectsMap, isOwnerTurn: p.bs.active_user_id === p.bs.host_id,
  }, { forcedOnly: true }).cardMap;
}
function buildBattleCardMapRaw(p: {
  bs: BattleStateRow | null; baseCards: CardData[]; userId: string;
  /** 静的な効果表＝宣言名の変身を受けないシグニの判定に使う（省略すると「受けない」を見ない）。 */
  baseEffectsMap?: Map<string, CardEffect[]>;
}): Map<string, CardData> {
  const { bs, baseCards } = p;
  const user = { id: p.userId };
    const base = new InstanceMap(baseCards.map(c => [c.CardNum, c] as [string, CardData]));
    if (!bs) return base;
    const localIsHost = user.id === bs.host_id;
    const myState = localIsHost ? bs.host_state : bs.guest_state;
    const opState = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    // 🆕§5.3 `O-306`＝instance 単位の差し替えに**宣言名の変身規則**を合成する（後から領域へ来たカードにも効く）。
    const immuneOf = (state: import('../../../types').PlayerState, opponent: import('../../../types').PlayerState, isOwnerTurn: boolean) =>
      nameRuleImmuneFn({ state, opponent, isOwnerTurn, cardMap: base, effectsMap: p.baseEffectsMap });
    const allOverrides = {
      ...effectiveIdentityOverrides(myState, base, immuneOf(myState, opState, myTurn)),
      ...effectiveIdentityOverrides(opState, base, immuneOf(opState, myState, !myTurn)),
    };
    // 🆕§5.3 `O-375`＝**期間つきの基本レベル上書き**（`attack_phase_level_overrides` ほか）を UI の写しにも載せる。
    //   🔴旧＝engine の解決 ctx（declaredCardMap）でしか通らず、この map を直接読むグロウ候補・シグニ配置のレベル上限・
    //     アーツ使用条件などには**一時レベル変更が1つも届いていなかった**（`SP38-005-E1`／`SET_BASE_LEVEL{until}`）。
    //   ⚠差し替え（ZERO 化等）の**後**に当てる＝engine の funnel と同じ順（差し替え後のカードのレベルを上書き）。
    //   ⚠【常】の宣言は載せない（盤面から毎回評価する側＝焼くと解決中に戻らない）。値は「設定」なので下流で重ねても冪等。
    // 🆕§5.3 `O-550`＝《レゾネーター》の写し（除外したシグニのレベル・パワー・色・クラス・限定条件）を個体番号に当てる。
    const resonatorOverrides: [string, CardData][] = [];
    for (const st of [myState, opState]) {
      for (const inst of Object.keys(st.resonator_sources ?? {})) {
        const card = resonatorCardOverride(st, inst, base);
        if (card) resonatorOverrides.push([inst, card]);
      }
    }
    // 🆕2026-12-06（§5.8 `WX14-032`）＝《サーバント　∞》の指定領域（クラスと色を失い＜精元＞）も盤面の写しに載せる（両者の効果・画面・パワー計算）。
    if (Object.keys(allOverrides).length === 0 && resonatorOverrides.length === 0) {
      return withColorChanges(bs, applyTimedBaseLevelOverrides(base, myState, opState), myState, opState, myTurn);
    }
    // card_identity_overrides: instanceId → 差し替えCardNumのカードデータに解決
    const resolved = new Map<string, CardData>(base as Map<string, CardData>);
    for (const [instanceId, overrideNum] of Object.entries(allOverrides)) {
      const overrideCard = base.get(overrideNum);
      if (!overrideCard) continue;
      // 変わる前のカード＝裏返しは表の面、効果の変化は「変化がなければ何のカードか」（裏返したものなら裏の面）。
      const flipNum = myState.card_identity_overrides?.[instanceId] ?? opState.card_identity_overrides?.[instanceId];
      const kind = flipNum === overrideNum ? 'flip' : 'change';
      const from = base.get(kind === 'change' && flipNum ? flipNum : getCardNum(instanceId));
      resolved.set(instanceId, from && from.CardNum !== overrideCard.CardNum ? withChangedFrom(overrideCard, from, kind) : overrideCard);
    }
    for (const [inst, card] of resonatorOverrides) resolved.set(inst, card);
    return withColorChanges(bs, applyTimedBaseLevelOverrides(new InstanceMap(resolved), myState, opState), myState, opState, myTurn);
}

/** 画面の `baseEffectsMap`（カードデータだけの静的な効果表）。 */
export function buildBaseEffectsMap(battleCards: CardData[]): InstanceMap<CardEffect[]> {
  return new InstanceMap(buildEffectsMap(battleCards));
}

/**
 * 【常】の能力喪失を数えるときの効果表＝一過性の喪失（`abilities_removed`）を受けたシグニの効果を空にしたもの。
 * ⚠合成済みの効果表では数えられない（自分の能力を失う【常】が、失った結果として消えている）。
 */
export function continuousLossSourceMap(
  baseEffectsMap: Map<string, CardEffect[]>, a: BattleStateRow['host_state'], b: BattleStateRow['host_state'],
): Map<string, CardEffect[]> {
  const transient = new Set([...(a.abilities_removed ?? []), ...(b.abilities_removed ?? [])]);
  if (transient.size === 0) return baseEffectsMap;
  const m = new InstanceMap<CardEffect[]>(baseEffectsMap);
  for (const st of [a, b]) for (const z of fieldSigniStacks(st)) { const t = z?.at(-1); if (t && transient.has(t)) m.set(t, effectsSurvivingLoss(baseEffectsMap.get(t) ?? [], perCardLossOf(st, t))); }
  return m;
}

/** 回数制限のある効果に、カード1枚ごとの鍵を付ける（`engine/usageKey.ts`）。アーツ・ルリグ・キーは番号のまま。 */
function keyedByInstance(map: InstanceMap<CardEffect[]>, bs: BattleStateRow | null, cardMap: Map<string, CardData>): InstanceMap<CardEffect[]> {
  if (!bs?.host_state?.field || !bs.guest_state?.field) return map;
  let out: InstanceMap<CardEffect[]> | null = null;
  for (const st of [bs.host_state, bs.guest_state]) {
    for (const n of [...fieldSigniStacks(st).flatMap(z => z ?? []), ...st.hand, ...st.deck, ...st.energy, ...st.trash]) {
      if (!n.includes('#')) continue;
      const effs = map.get(n);
      if (!effs?.some(e => e.usageLimit) || !/シグニ|レゾナ/.test(cardMap.get(n)?.Type ?? '')) continue;
      const keyed = withUsageKeys(effs, n);
      if (keyed !== effs) (out ??= new InstanceMap(map)).set(n, keyed);
    }
  }
  return out ?? map;
}

export function buildAugmentedEffectsMap(p: Parameters<typeof buildAugmentedEffectsMapRaw>[0]): InstanceMap<CardEffect[]> {
  return keyedByInstance(buildAugmentedEffectsMapRaw(p), p.bs, p.cardMap);
}

/** 画面の `effectsMap`（granted_effects ＋ 下カード付与 ＋ card_identity_overrides を加味した augmented 効果表）。 */
function buildAugmentedEffectsMapRaw(p: {
  bs: BattleStateRow | null; baseEffectsMap: InstanceMap<CardEffect[]>;
  cardMap: Map<string, CardData>; userId: string;
}): InstanceMap<CardEffect[]> {
  const { bs, baseEffectsMap, cardMap: battleCardMap } = p;
  const user = { id: p.userId };
    if (!bs) return baseEffectsMap;
    const localIsHost = user.id === bs.host_id;
    const myS  = localIsHost ? bs.host_state  : bs.guest_state;
    const opS  = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;

    // granted_effects（ターン終了まで）と granted_effects_until_opp_turn（次の相手ターン終了まで）を
    // instanceId 単位で配列結合してマージ（同一キーで一方が欠落しないように）。
    const mergeGranted = (
      a: Record<string, import('../../../types/effects').CardEffect[]>,
      b: Record<string, import('../../../types/effects').CardEffect[]>,
    ): Record<string, import('../../../types/effects').CardEffect[]> => {
      const out: Record<string, import('../../../types/effects').CardEffect[]> = { ...a };
      for (const [k, v] of Object.entries(b)) out[k] = [...(out[k] ?? []), ...v];
      return out;
    };
    // 🔴「ターン終了時まで、〜は**効果によって得ている能力**を失う」（§5.3 `O-130`）＝
    //   `granted_abilities_removed` に載ったカードは付与ぶんを**この合成の時点で**空にする
    //   （augmented effectsMap が engine 全体の読み口なので、ここを通せば消費地点が1つで済む）。
    //   ⚠印刷能力は消さない＝`abilities_removed`（全能力喪失）とは別軸。
    const dropLost = (
      m: Record<string, import('../../../types/effects').CardEffect[]>, st: typeof myS,
    ): Record<string, import('../../../types/effects').CardEffect[]> => {
      const lost = st.granted_abilities_removed;
      if (!lost?.length) return m;
      const out: Record<string, import('../../../types/effects').CardEffect[]> = {};
      for (const [k, v] of Object.entries(m)) {
        if (lost.includes(k) || lost.includes(getCardNum(k))) continue;
        out[k] = v;
      }
      return out;
    };
    const myGranted = dropLost(mergeGranted(myS.granted_effects ?? {}, myS.granted_effects_until_opp_turn ?? {}), myS);
    const opGranted = dropLost(mergeGranted(opS.granted_effects ?? {}, opS.granted_effects_until_opp_turn ?? {}), opS);
    const hasGranted = Object.keys(myGranted).length > 0 || Object.keys(opGranted).length > 0;

    // スタックあり（ライズ）ゾーンの有無チェック
    const hasStack = [...myS.field.signi, ...opS.field.signi].some(s => s && s.length >= 2);

    // card_identity_overrides（サーバントZERO等）
    // ⚠`battleCardMap` と**同じ funnel** を通す＝片方だけ規則を見ると「見た目は ZERO なのに能力は元のまま」になる。
    const immuneOf = (state: import('../../../types').PlayerState, opponent: import('../../../types').PlayerState, isOwnerTurn: boolean) =>
      nameRuleImmuneFn({ state, opponent, isOwnerTurn, cardMap: battleCardMap, effectsMap: baseEffectsMap });
    const myOverrides = effectiveIdentityOverrides(myS, battleCardMap, immuneOf(myS, opS, myTurn));
    const opOverrides = effectiveIdentityOverrides(opS, battleCardMap, immuneOf(opS, myS, !myTurn));
    const hasOverrides = Object.keys(myOverrides).length > 0 || Object.keys(opOverrides).length > 0;

    // レイヤー等のフィールド付与（GRANT_FIELD_SIGNI_ABILITY）持ちシグニの有無チェック
    const hasFieldGrant = [...myS.field.signi, ...opS.field.signi].some(s => {
      const top = s?.at(-1);
      if (!top) return false;
      return (baseEffectsMap.get(top) ?? []).some(e =>
        // 🔴**SEQUENCE の中も見る**（2026-08-28・Sheet1 残8枚バッチ・実機で発見）＝
        //   「このシグニのパワーは＋Nされ／基本パワーはNになり、このシグニは「【自】…」を得る」の連用中止形は
        //   `SEQUENCE[POWER_MODIFY|POWER_SET, GRANT_FIELD_SIGNI_ABILITY]` になる。
        //   `collectContinuousGrantedAbilities`（`effectEngine.ts:6535`）は**この形を明示的に走査している**のに、
        //   ここのゲートが action 直下しか見ていなかったので **effectsMap が付与つきで組み直されず、
        //   付与された【自】が1度も収集されなかった**（実測 live 11効果）。
        //   ⚠すぐ下の `hasPlayerFieldGrant`（プレイヤー付与）は最初から SEQUENCE を見ており、**片側だけの穴**だった。
        e.effectType === 'CONTINUOUS' && (e.action.type === 'GRANT_FIELD_SIGNI_ABILITY'
          || (e.action.type === 'SEQUENCE' && e.action.steps.some(a => a.type === 'GRANT_FIELD_SIGNI_ABILITY'))));
    });
    const hasPlayerFieldGrant = [myS, opS].some(st => (st.game_granted_effects ?? []).some(e =>
      e.effectType === 'CONTINUOUS' && (e.action.type === 'GRANT_FIELD_SIGNI_ABILITY'
        || (e.action.type === 'SEQUENCE' && e.action.steps.some(a => a.type === 'GRANT_FIELD_SIGNI_ABILITY'))),
    ));

    // アクセ付与（GRANT_ACCE_HOST_ABILITY）持ちアクセカードの有無チェック
    const hasAcceGrant = [...allAcceCards(myS.field), ...allAcceCards(opS.field)].some(acceNum => {
      return (baseEffectsMap.get(acceNum) ?? []).some(e =>
        e.effectType === 'CONTINUOUS' && e.action.type === 'GRANT_ACCE_HOST_ABILITY');
    });

    // ソウル付与（GRANT_SOUL_HOST_ABILITY）持ちソウルカードの有無チェック
    const hasSoulGrant = [...(myS.field.signi_soul ?? []), ...(opS.field.signi_soul ?? [])].some(soulNum => {
      if (!soulNum) return false;
      return (baseEffectsMap.get(soulNum) ?? []).some(e =>
        e.effectType === 'CONTINUOUS' && e.action.type === 'GRANT_SOUL_HOST_ABILITY');
    });

    // COPY_LRIG_NAME_ABILITY で「そのルリグの【常】能力を得る」センタールリグの有無チェック
    const hasCopyLrigCont = [myS, opS].some(st => {
      const top = st.field.lrig.at(-1);
      if (!top) return false;
      const txt = battleCardMap.get(top)?.EffectText ?? '';
      if (!/そのルリグの【常】能力を得る/.test(txt)) return false;
      return (baseEffectsMap.get(top) ?? []).some(e =>
        e.effectType === 'CONTINUOUS' && e.action.type === 'STUB' &&
        (e.action as import('../../../types/effects').StubAction).id === 'COPY_LRIG_NAME_ABILITY');
    });

    // 🆕§5.3 `O-550`＝《レゾネーター》が除外したシグニから得る【常】【自】【起】。
    const resonatorGrants: [string, CardEffect[]][] = [];
    for (const st of [myS, opS]) {
      for (const inst of Object.keys(st.resonator_sources ?? {})) {
        const copied = resonatorCopiedEffects(st, inst, baseEffectsMap);
        if (copied.length > 0) resonatorGrants.push([inst, copied]);
      }
    }

    // 🆕§5.3 `O-572`＝イノセンス（`engine/innocence.ts`）＝使った時点で公開領域にあった相手のカードの【常】はこのターン何もしない。
    //   ⚠【自】【起】は消さない（FAQ＝まだ発動していない【自】・まだ使っていない【起】は影響を受けない）。
    const innocenceNegated = [...(myS.innocence_cont_negated_this_turn ?? []), ...(opS.innocence_cont_negated_this_turn ?? [])];

    // 🆕2026-12-06（§5.8 `WX01-031`・`WX05-019`）＝**能力を失っているシグニ**（一過性 `abilities_removed`・【常】の喪失）の能力を種類ごとに外す。
    //   🔴旧＝【常】を集計する175か所は効果元の能力喪失を見ておらず（見ていたのは5か所）、能力を失ったシグニの
    //   コスト軽減・バニッシュの置き換え・「〜できない」ほかが効き続けた。【起】も使えた。⇒ 読み口のここで外す（イノセンスと同じ置き場）。
    //   ⚠【常】の喪失は「一過性の喪失を外した表」で数える＝能力を失った《ルーブル》は正面の能力を奪わない。
    const lostByType = (() => {
      const srcMap = continuousLossSourceMap(baseEffectsMap, myS, opS);
      const of = (kind: '常' | '自' | '起' | '出') => unionRemoved(
        collectContinuousAbilitiesRemovedSigni(myS, opS, myTurn, srcMap, battleCardMap, kind, bs.turn_phase),
        collectContinuousAbilitiesRemovedSigni(opS, myS, !myTurn, srcMap, battleCardMap, kind, bs.turn_phase),
      );
      return { 常: of('常'), 自: of('自'), 起: of('起'), 出: of('出') };
    })();
    // 🆕2026-12-21（公式FAQ `WX24-P4-013`）＝「すべての領域にある」の能力喪失はシグニの**下に置かれたカード**にも掛かる（クラフトの《虎丸》ほか）。
    const lostUnder = [myS, opS].flatMap(st => {
      const lost = new Set(st.abilities_removed ?? []);
      return lost.size === 0 ? [] : fieldSigniStacks(st).flatMap(z => (z ?? []).slice(0, -1).filter(n => lost.has(n)));
    });
    // 🆕2026-12-22（§5.3 `O-605`・`WXEX2-03-E1`）＝相手のルリグが得た【常】で、センタールリグ・トラッシュのシグニも能力を失う。
    const lostOutside = [[myS, opS, myTurn], [opS, myS, !myTurn]].map(([st, other, turn]) => ({
      st: st as typeof myS, ...collectContinuousLossOutsideSigni(st as typeof myS, other as typeof myS, turn as boolean, baseEffectsMap, battleCardMap),
    }));
    const hasLost = lostOutside.some(l => l.lrig || l.trash.length > 0) || lostUnder.length > 0 || lostByType.常.size + lostByType.自.size + lostByType.起.size + lostByType.出.size > 0;
    const dropLostAbilities = (m: InstanceMap<CardEffect[]>) => {
      for (const n of lostUnder) m.set(n, []);
      for (const l of lostOutside) {
        for (const n of l.trash) m.set(n, []);
        const center = l.st.field.lrig.at(-1);
        if (l.lrig && center) m.set(center, effectsSurvivingLoss(m.get(center) ?? [], l.lrig));
      }
      for (const st of [myS, opS]) for (const z of fieldSigniStacks(st)) {
        const t = z?.at(-1);
        if (!t || !(lostByType.常.has(t) || lostByType.自.has(t) || lostByType.起.has(t) || lostByType.出.has(t))) continue;
        // 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑪）＝失った後に得た能力は残す（`grantedAt` が喪失より後）。
        const lostIn = (set: ReturnType<typeof unionRemoved>, e: CardEffect) => set.has(t) && !grantSurvives(lossOfRemoved(set, t), e.grantedAt);
        m.set(t, (m.get(t) ?? []).filter(e =>
          !(e.effectType === 'CONTINUOUS' && lostIn(lostByType.常, e))
          && !(e.effectType === 'ACTIVATED' && lostIn(lostByType.起, e))
          && !(e.effectType === 'AUTO' && lostIn(e.onPlayIcon ? lostByType.出 : lostByType.自, e))));
      }
    };

    if (!hasLost && !hasGranted && !hasStack && !hasOverrides && !hasFieldGrant && !hasPlayerFieldGrant && !hasAcceGrant && !hasSoulGrant && !hasCopyLrigCont && resonatorGrants.length === 0 && innocenceNegated.length === 0) return baseEffectsMap;

    // 🔴**`InstanceMap` で組む**（2026-08-28・Sheet1 残8枚バッチ・実機で発見）＝
    //   下の付与コレクタ（`collectGrantedFromLayer` / `…FromAcce` / `…FromSoul` / `…FromUnderSigni`）へ
    //   **この map をそのまま渡している**のに、素の `Map` は `'WX11-053#1'` のような **instanceId を解決できない**
    //   （`new Map(baseEffectsMap)` は InstanceMap の**実エントリ＝CardNum キー**だけを複製する）。
    //   コレクタは場のシグニを `field.signi[zi].at(-1)`＝**instanceId** で引くので、
    //   `effectsMap.get(top)` が常に `undefined` になり **付与宣言が1件も収集されなかった**
    //   （実機で `myLayer=[]` を実測。live で `GRANT_FIELD_SIGNI_ABILITY` を持つ 71 効果が該当）。
    //   ⚠`return new InstanceMap(augMap)` は最後に包み直しているので**外から見た型は変わらない**＝
    //     ここを InstanceMap にしても呼び出し側の挙動は変わらず、内部の付与収集だけが直る。
    const augMap = new InstanceMap<import('../../../types/effects').CardEffect[]>(baseEffectsMap);
    // ⚠付与の収集（下）より**先に**外す＝止まった【常】が配る付与（レイヤー・アクセ・ソウル）も一緒に止まる。
    for (const inst of innocenceNegated) {
      augMap.set(inst, (augMap.get(inst) ?? []).filter(e => e.effectType !== 'CONTINUOUS'));
    }
    // 能力を失ったシグニの【常】が配る付与（レイヤー・アクセ・ソウル）も止める＝付与の収集より先に外す（最後にもう一度＝得た能力も外す）。
    if (hasLost) dropLostAbilities(augMap);

    // COPY_LRIG_NAME_ABILITY 【常】能力コピー：ルリグトラッシュの該当ルリグの CONTINUOUS 効果を
    // センタールリグ（instanceId）に注入する。これにより各 CONTINUOUS 収集関数が自動的に拾う。
    if (hasCopyLrigCont) {
      for (const [st, otherSt, isTurn] of [[myS, opS, myTurn], [opS, myS, !myTurn]] as const) {
        const copiedCont = collectCopiedLrigContinuousEffects(st, battleCardMap, baseEffectsMap, otherSt, isTurn);
        if (copiedCont.length === 0) continue;
        const top = st.field.lrig.at(-1)!;
        const base = augMap.get(top) ?? baseEffectsMap.get(top) ?? [];
        augMap.set(top, [...base, ...copiedCont]);
      }
    }

    // card_identity_overrides: ZERO化されたシグニの効果を差し替えカードの効果に設定（通常は空）
    for (const [instanceId, overrideNum] of [...Object.entries(myOverrides), ...Object.entries(opOverrides)]) {
      const overrideEffects = baseEffectsMap.get(overrideNum) ?? [];
      augMap.set(instanceId, innocenceNegated.includes(instanceId) ? overrideEffects.filter(e => e.effectType !== 'CONTINUOUS') : overrideEffects);
    }

    // granted_effects の適用
    for (const [instanceId, granted] of [...Object.entries(myGranted), ...Object.entries(opGranted)]) {
      // 🔴別のカードになったシグニは、変わった後のカードの能力に足す（旧＝元のカードの能力まで戻っていた）。
      const base = innocenceNegated.includes(instanceId) || instanceId in myOverrides || instanceId in opOverrides ? (augMap.get(instanceId) ?? []) : (augMap.get(getCardNum(instanceId)) ?? []);
      augMap.set(instanceId, [...base, ...granted]);
    }

    // 🆕§5.3 `O-550`＝《レゾネーター》の写し（⚠granted_effects の後＝あちらは CardNum の効果から組み直すので先に置くと消える）。
    for (const [inst, copied] of resonatorGrants) {
      const base = augMap.get(inst) ?? augMap.get(getCardNum(inst)) ?? [];
      augMap.set(inst, [...base, ...copied]);
    }

    // 🆕2026-12-26（公式FAQ `WX18-042`）＝「新たに得られない」シグニは、下のカード・レイヤー・【アクセ】・【ソウル】から得続けている能力を失う。
    // 🆕（`O-622`）＝ゾーン指定・【常】の「新たに得られない」を「効果を受けない」で受けたものも（`lostByType` が数えている）。
    const gainBlocked = (num: string) => !!lostByType.常.gainBlocked?.has(num);
    // under-signi → top-signi 効果付与（collectGrantedFromUnderSigni）
    if (hasStack) {
      const myUnder = collectGrantedFromUnderSigni(myS, opS, myTurn, augMap, battleCardMap, bs.turn_phase);
      const opUnder = collectGrantedFromUnderSigni(opS, myS, !myTurn, augMap, battleCardMap, bs.turn_phase);
      for (const [num, extra] of [...myUnder, ...opUnder]) {
        if (gainBlocked(num)) continue;
        const base = augMap.get(num) ?? augMap.get(getCardNum(num)) ?? [];
        augMap.set(num, [...base, ...extra]);
      }
    }

    // レイヤー等のフィールド付与（collectGrantedFromLayer）
    if (hasFieldGrant || hasPlayerFieldGrant) {
      const myLayer = collectGrantedFromLayer(myS, opS, myTurn, augMap, battleCardMap);
      const opLayer = collectGrantedFromLayer(opS, myS, !myTurn, augMap, battleCardMap);
      for (const [num, extra] of [...myLayer, ...opLayer]) {
        if (gainBlocked(num)) continue;
        const base = augMap.get(num) ?? augMap.get(getCardNum(num)) ?? [];
        augMap.set(num, [...base, ...extra]);
      }
    }

    // アクセ→ホストシグニ付与（collectGrantedFromAcce）
    if (hasAcceGrant) {
      const myAcce = collectGrantedFromAcce(myS, opS, myTurn, augMap, battleCardMap);
      const opAcce = collectGrantedFromAcce(opS, myS, !myTurn, augMap, battleCardMap);
      for (const [num, extra] of [...myAcce, ...opAcce]) {
        if (gainBlocked(num)) continue;
        const base = augMap.get(num) ?? augMap.get(getCardNum(num)) ?? [];
        augMap.set(num, [...base, ...extra]);
      }
    }

    // ソウル→ホストシグニ付与（collectGrantedFromSoul）
    if (hasSoulGrant) {
      const mySoul = collectGrantedFromSoul(myS, opS, myTurn, augMap, battleCardMap);
      const opSoul = collectGrantedFromSoul(opS, myS, !myTurn, augMap, battleCardMap);
      for (const [num, extra] of [...mySoul, ...opSoul]) {
        if (gainBlocked(num)) continue;
        const base = augMap.get(num) ?? augMap.get(getCardNum(num)) ?? [];
        augMap.set(num, [...base, ...extra]);
      }
    }

    if (hasLost) dropLostAbilities(augMap);
    return new InstanceMap(augMap);
}

/** 画面の `effectivePowers`（場のシグニの有効パワー＝CONTINUOUS 適用済み）。 */
export function buildEffectivePowers(p: {
  bs: BattleStateRow | null; effectsMap: InstanceMap<CardEffect[]>;
  cardMap: Map<string, CardData>; userId: string;
}): Map<string, number> {
  const { bs, effectsMap, cardMap: battleCardMap } = p;
  const user = { id: p.userId };
    if (!bs) return new Map<string, number>();
    const localIsHost = user.id === bs.host_id;
    const myS  = localIsHost ? bs.host_state  : bs.guest_state;
    const opS  = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    return calcFieldPowers(myS, opS, myTurn, effectsMap, battleCardMap, bs.turn_phase);
}

/**
 * **1行の盤面から材料一式を作る**（ヘッドレス用のまとめ口）。
 * ⚠画面はこれを使わない＝`useMemo` の分割（カード表の読み込みのタイミング）が違うので3本を個別に呼ぶ。
 */
export function buildBattleMaterials(p: {
  bs: BattleStateRow; cards: CardData[]; userId: string;
  /**
   * 静的な効果表（`buildBaseEffectsMap` の結果）を使い回す口。
   * 🔴**省略すると毎回 全カードを parse する**（ヘッドレスの1手で ctx を何度も作るので、これを渡さないと桁で遅くなる）。
   */
  baseEffectsMap?: InstanceMap<CardEffect[]>;
}): {
  cardMap: Map<string, CardData>; baseEffectsMap: InstanceMap<CardEffect[]>;
  effectsMap: InstanceMap<CardEffect[]>; effectivePowers: Map<string, number>;
} {
  const baseEffectsMap = p.baseEffectsMap ?? buildBaseEffectsMap([...new Map(p.cards.map(c => [c.CardNum, c])).values()]);
  const cardMap = buildBattleCardMap({ bs: p.bs, baseCards: p.cards, userId: p.userId, baseEffectsMap });
  const effectsMap = buildAugmentedEffectsMap({ bs: p.bs, baseEffectsMap, cardMap, userId: p.userId });
  const effectivePowers = buildEffectivePowers({ bs: p.bs, effectsMap, cardMap, userId: p.userId });
  return { cardMap, baseEffectsMap, effectsMap, effectivePowers };
}
