import { centerLrigLoss, effectsSurvivingLoss, grantSurvives, keywordGrantAt, keywordSurvives, NON_ABILITY_STAMP, perCardLossOf } from './abilityStamps';
import type { PlayerState } from '../types';
import type { CardEffect, TriggerScope, EffectTiming } from '../types/effects';

/**
 * 🆕2026-12-14（`WXK03-001` の公式 FAQ）＝「対象のセンタールリグは〜を得る」で得た能力（`boundLrig`）は、
 * そのルリグがセンタールリグでなくなったら（グロウなど）失う。変わらなければ同じ state を返す。
 */
/**
 * 🆕2026-12-23（公式FAQ `WXK01-002`・`WXK03-002`）＝**《ゲーム１回》《ターン１回》は「そのカード」の制限**＝別のルリグへグロウしたあと
 *   同じ名前のルリグが新しく場に出たら、あらためて使える。新しく場に出たルリグの効果の使用済み記録を外す。
 * 🔴旧＝記録は `effectId` だけで持つので、2枚目の同じルリグでも「使用済み」のままだった。
 */
export function resetUsageForNewLrig(state: PlayerState, effects: readonly CardEffect[]): PlayerState {
  const ids = new Set(effects.map(e => e.effectId));
  const hit = (l?: string[]) => !!l?.some(id => ids.has(id));
  if (!hit(state.game_actions_done) && !hit(state.actions_done)) return state;
  return {
    ...state,
    ...(hit(state.game_actions_done) ? { game_actions_done: state.game_actions_done!.filter(id => !ids.has(id)) } : {}),
    ...(hit(state.actions_done) ? { actions_done: state.actions_done!.filter(id => !ids.has(id)) } : {}),
  };
}

export function dropUnboundLrigGrants(input: PlayerState): PlayerState {
  // 🆕2026-12-22（§5.3 `O-605`）＝ルリグ自身に付いた能力（`granted_effects*`）も、そのルリグが一番上でなくなったら失う。
  let state = input;
  const tops = new Set([input.field.lrig.at(-1), input.field.assist_lrig_l?.at(-1), input.field.assist_lrig_r?.at(-1)]);
  const below = new Set([...input.field.lrig, ...(input.field.assist_lrig_l ?? []), ...(input.field.assist_lrig_r ?? []), ...input.lrig_trash, ...input.lrig_deck]);
  for (const store of ['granted_effects', 'granted_effects_until_opp_turn'] as const) {
    const m = state[store];
    const gone = Object.keys(m ?? {}).filter(n => below.has(n) && !tops.has(n));
    if (gone.length === 0) continue;
    state = { ...state, [store]: Object.fromEntries(Object.entries(m!).filter(([n]) => !gone.includes(n))) };
  }
  const top = state.field.lrig.at(-1);
  const keep = (e: CardEffect) => !e.boundLrig || e.boundLrig === top;
  const a = state.lrig_granted_auto_effects, b = state.lrig_granted_auto_effects_until_opp_turn;
  if ((a ?? []).every(keep) && (b ?? []).every(keep)) return state;
  return {
    ...state,
    ...(a ? { lrig_granted_auto_effects: a.filter(keep) } : {}),
    ...(b ? { lrig_granted_auto_effects_until_opp_turn: b.filter(keep) } : {}),
  };
}

/**
 * 🆕2026-12-22（§5.3 `O-606`）＝センタールリグがプレイヤー単位の表（`lrig_granted_auto_effects*`）で得た能力のうち、いま持っているもの。
 *   センタールリグの能力喪失（1回きり・対戦相手の【常】）より前に得たものは失う＝`centerLrigLoss`。
 *   🔴**2つの表を直接読まない**＝旧は読み手の半分（ドローの置換・ガードの追加コスト・【起】の一覧・CPU の先読み）が喪失を見ていなかった。
 */
export function lrigStoreEffects(
  state: Pick<PlayerState, 'field' | 'lrig_abilities_disabled' | 'lrig_abilities_lost_cont' | 'ability_stamps' | 'lrig_granted_auto_effects' | 'lrig_granted_auto_effects_until_opp_turn'>,
): CardEffect[] {
  const all = [...(state.lrig_granted_auto_effects ?? []), ...(state.lrig_granted_auto_effects_until_opp_turn ?? [])];
  const loss = centerLrigLoss(state);
  return loss ? all.filter(e => grantSurvives(loss, e.grantedAt)) : all;
}

/**
 * 付与ストア（＝実行時に「あなたのセンタールリグは『【自】…』を得る」で積まれた能力）の共通走査。
 *
 * ⚠**付与された能力は effectsMap に載らない**。印刷能力は `ctx.effectsMap.get(cardNum)` で
 * 引けるが、`GRANT_LRIG_ABILITY` / `GRANT_PLAYER_ABILITY` の実行結果は PlayerState の専用配列
 * （下記3ストア）にしか入らないため、**各コレクタが個別にここを走査しないと恒久 no-op になる**。
 *
 * かつては timing ごとにハードコードした走査が5箇所に散在し（ON_ATTACK_LRIG／ON_ENERGY_TO_TRASH／
 * ON_HAND_ADDED／フェイズ境界2種）、それ以外の timing の付与 AUTO は**構造が正しくても全部死んでいた**
 * （続き404 実測＝ON_ATTACK_SIGNI・ON_PLAY・ON_LEAVE_FIELD・ON_SPELL_USE・ON_LIFE_CRASHED・
 * ON_OPP_LIFE_CRASHED・ON_SIGNI_BANISH_OPPONENT・ON_ENERGY_CHARGE の8 timing）。
 * **新しい timing を配線するときは、印刷能力の走査と対にしてこの関数も呼ぶこと。**
 *
 * 3ストアの違い：
 * - `lrig_granted_auto_effects` — 通常付与（「ターン終了時まで」等）。ターン終了で `permanentGrant`
 *   以外が落ちる（`clearTurnGrantedLrigAbilities`）。
 * - `lrig_granted_auto_effects_until_opp_turn` — 「次の対戦相手のターン終了時まで」付与。
 * - `game_granted_effects` — `GRANT_PLAYER_ABILITY`（プレイヤー自身がゲーム中得た能力）。
 *   場のカードを host に持たないため cardNum は空になりうる。
 */
/**
 * シグニ1枚に**効果で付与されている能力**（`granted_effects` ＋ `granted_effects_until_opp_turn`）を返す funnel。
 *
 * 🔑**存在理由**＝「ターン終了時まで、〜は**効果によって得ている能力**を失う」（§5.3 `O-130`）は
 *   `abilities_removed`（印刷能力ごと消す）では表せない。**付与ストアを読む地点をここへ通す**ことで、
 *   `granted_abilities_removed` に載ったカードだけ付与ぶんを空にする。
 *
 * ⚠**`instanceId` と素の `cardNum` の両方で引く**（付与は instanceId 単位で積まれるが、
 *   engine 側には base num で照会する地点がある）。喪失判定も両方で見る。
 * ⚠これは**付与ぶんだけ**を返す＝印刷能力（`effectsMap` / `cardMap.effects`）は呼び出し側の担当。
 */
export function grantedEffectsOf(
  state: Pick<PlayerState, 'granted_effects' | 'granted_effects_until_opp_turn' | 'granted_abilities_removed' | 'abilities_removed' | 'abilities_removed_info'> | undefined,
  num: string,
): CardEffect[] {
  if (!state) return [];
  const base = num.split('#')[0];
  const lost = state.granted_abilities_removed;
  if (lost && (lost.includes(num) || lost.includes(base))) return [];
  // 🆕2026-10-24＝**「能力を失う」（`abilities_removed`）は効果で得た能力も失わせる**（公式ルール＝その時点で持つ能力をすべて失う）。
  //   旧＝ここは「効果で得た能力を失う」（`granted_abilities_removed`）しか見ていなかった。
  // 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑪）＝**失った後に得た能力は残す**（「新たに得られない」付きは残さない）＝`abilityStamps.ts`。
  const pick = (map: Record<string, CardEffect[]> | undefined) => map?.[num] ?? (num === base ? undefined : map?.[base]) ?? [];
  return effectsSurvivingLoss([...pick(state.granted_effects), ...pick(state.granted_effects_until_opp_turn)], perCardLossOf(state, num));
}

/**
 * 🔴2026-12-26（公式FAQ `WX14-042`）＝同じ能力を2つ得たら、《ターン１回》などの回数はそれぞれで数える。
 *   回数は効果の番号で数えるので、既に同じ番号の能力を得ていれば番号に `~2` `~3` を付けて区別する（旧＝2つ得ても1回しか使えなかった）。
 */
export function distinctGrants(existing: readonly CardEffect[], added: readonly CardEffect[]): CardEffect[] {
  const ids = new Set(existing.map(e => e.effectId));
  return added.map(e => {
    let id = e.effectId;
    if (e.usageLimit) for (let n = 2; ids.has(id); n++) id = `${e.effectId}~${n}`;
    ids.add(id);
    return id === e.effectId ? e : { ...e, effectId: id };
  });
}

/** 札（個体）に得た能力を積む（既定＝このターン）。時点は `stampAbilityRecords` が刻む。 */
export function withGrantedEffect(
  state: PlayerState, nums: string[], effect: CardEffect, store: 'granted_effects' | 'granted_effects_until_opp_turn' = 'granted_effects',
): PlayerState {
  if (nums.length === 0) return state;
  const granted = { ...(state[store] ?? {}) };
  const other = state[store === 'granted_effects' ? 'granted_effects_until_opp_turn' : 'granted_effects'] ?? {};
  for (const n of nums) granted[n] = [...(granted[n] ?? []), ...distinctGrants([...(granted[n] ?? []), ...(other[n] ?? [])], [effect])];
  return { ...state, [store]: granted };
}

export interface GrantedStoreWatcher {
  /** 能力の host（センタールリグの CardNum。プレイヤー付与でルリグ不在なら空文字）。 */
  cardNum: string;
  effect: CardEffect;
}

/**
 * 指定 timing・指定 scope 集合にマッチする付与 AUTO を3ストア横断で列挙する。
 *
 * @param scopes 受け入れる `triggerScope`（省略時は `'self'` 扱い）。呼び出し元の走査軸に合わせる
 *   ＝自分側 watcher なら `['self']` や `['any_ally','any']`、相手側 watcher なら `['any_opp','any']`。
 *   **`'self'` を含めるかは timing の意味で決める**：「あなたがスペルを使用したとき」のように
 *   プレイヤー自身が主語なら self を含め、「あなたのシグニが場に出たとき」のようにカードが主語なら
 *   含めない（host はセンタールリグなので self は永久に成立せず、含めると誤発火の温床になる）。
 */
export function grantedStoreWatchers(
  state: PlayerState,
  timing: EffectTiming,
  scopes: readonly TriggerScope[],
): GrantedStoreWatcher[] {
  const lrigTop = state.field.lrig.at(-1) ?? '';
  const out: GrantedStoreWatcher[] = [];
  const accept = (effect: CardEffect): boolean =>
    effect.effectType === 'AUTO'
    && !!effect.timing?.includes(timing)
    && scopes.includes(effect.triggerScope ?? 'self');

  // ルリグ付与の2ストアは「ルリグの能力」なので、センタールリグの能力喪失で落ちる（失った後に得たものは残る＝`lrigStoreEffects`）。
  for (const effect of lrigStoreEffects(state)) {
    if (accept(effect)) out.push({ cardNum: lrigTop, effect });
  }
  // プレイヤー付与はルリグの能力ではないので lrig_abilities_disabled の影響を受けない。
  for (const effect of state.game_granted_effects ?? []) {
    if (accept(effect)) out.push({ cardNum: lrigTop, effect });
  }
  return out;
}

/**
 * その付与キーワードが能力か（内部印 `__…` だけ違う）。
 * 🔴2026-12-22（ユーザー裁定・公式FAQ PR-289／WX11-038・§5.3 `O-604`）＝旧は「アタックできない」「バニッシュされない」と耐性（PROTECTION）を
 *   能力に数えていなかった。実測＝付与の大半が「それは『【常】：〜。』を**得る**」＝能力。「このターン、〜できない」（能力ではない制限）は
 *   語ではなく付与ごとの印（`NON_ABILITY_STAMP`）で区別する＝個体の付与は `isAbilityGrant` を使う。
 */
export function isAbilityKeywordGrant(kw: string): boolean {
  return !kw.startsWith('__');
}
/** 個体に付いた付与キーワードが「得ている能力」か（能力ではない制限を除く）。 */
export function isAbilityGrant(
  state: Pick<PlayerState, 'ability_stamps'>, store: 'keyword_grants' | 'keyword_grants_until_opp_turn', num: string, kw: string,
): boolean {
  return isAbilityKeywordGrant(kw) && keywordGrantAt(state, store, num, kw) !== NON_ABILITY_STAMP;
}
/** 効果で得た能力が残っているか（解決済みの付与ストアだけ。【常】の付与は呼び出し側＝`fieldCandidates`）。 */
export function hasGainedAbility(
  cardNum: string,
  holder?: Pick<PlayerState, 'keyword_grants' | 'keyword_grants_until_opp_turn' | 'granted_effects' | 'granted_effects_until_opp_turn'>
    & Partial<Pick<PlayerState, 'abilities_removed' | 'abilities_removed_info' | 'ability_stamps'>>,
): boolean {
  if (!holder) return false;
  // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っているなら、失った**後に**得たものだけを数える。
  const loss = perCardLossOf(holder, cardNum);
  const kwOk = (store: 'keyword_grants' | 'keyword_grants_until_opp_turn') => (kw: string) => isAbilityGrant(holder, store, cardNum, kw) && keywordSurvives(loss, keywordGrantAt(holder, store, cardNum, kw), kw);
  if ((holder.keyword_grants?.[cardNum] ?? []).some(kwOk('keyword_grants'))
    || (holder.keyword_grants_until_opp_turn?.[cardNum] ?? []).some(kwOk('keyword_grants_until_opp_turn'))) return true;
  return effectsSurvivingLoss([...(holder.granted_effects?.[cardNum] ?? []), ...(holder.granted_effects_until_opp_turn?.[cardNum] ?? [])], loss).length > 0;
}
