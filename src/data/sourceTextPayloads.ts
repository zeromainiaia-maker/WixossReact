/**
 * §5.3 `O-356`（2026-09-13）＝**engine が実行時に原文 regex で決めていた値を、効果の payload として刻む**。
 *
 * 旧実装では次の STUB の意味を engine がカード原文から毎回読み直しており、逆翻訳も原文を貼っていた
 * （＝原文照合がその STUB で構造的に効かなかった）。ここで**engine が読んでいたのと同じ原文へ同じ regex**を
 * 当てて payload にし、engine は payload だけを読む。第314バッチでは、門別 miss の実測で残った
 * `INHERIT_UNDER_SIGNI_COLOR` の文型差と、明示指定された `LRIG_LIMIT_UP_AND_COLOR_GAIN` も同じ型へ移した。
 *   - `OPTIONAL_TRASH_ENERGY_CLASS` → `optionalEnergyTrash`（アビリティ原文＝`abilityBlockTextOf`）
 *   - `FIELD_ENERGY_SIGNI_GAIN_COLOR` → `gainColor` / `gainColorDissonaOnly` / `gainColorUnsupportedFilter`（カード原文）
 *   - `TREAT_AS_CLASS_ALL_ZONES` → `treatAsClass`（カード原文）
 *   - `PREVENT_SIGNI_ABILITY_LOSS_BY_OPP` → `protectColor`（カード原文）
 *   - `LRIG_LIMIT_UP_AND_COLOR_GAIN` → `lrigTypeGain`（追加タイプ・色・リミット増分）
 *   - `INHERIT_UNDER_SIGNI_COLOR` → `inheritUnderSigniColor`（下敷きシグニのクラス）
 *
 * 🔴**`parseCardEffects` の中から呼んではいけない**＝`abilityBlockTextOf` は未キャッシュのカードで
 *   `parseCardEffects` を呼ぶので、parser の末尾から呼ぶと再入して終わらない。
 *   ⇒ 呼ぶのは **parse が返った後**＝`scripts/effects/buildEffectsJson.ts`（fresh へ）と `scripts/effects/fillSourceTextPayloads.ts`（live へ）。
 */
import { withoutPrintedLineBreaks } from './printedLineBreaks';
import { abilityBlockTextOf } from './effectParser';
import { cardTypeMatches } from '../utils/cardType';
import type { CardData } from '../types';

const toHalfWidthDigits = (s: string) => s.replace(/[０-９]/g, c => String('０１２３４５６７８９'.indexOf(c)));

/** STUB id → この仕組みが刻む payload キー（刻み直す前に消す）。 */
export const SOURCE_TEXT_PAYLOAD_KEYS: Record<string, string[]> = {
  OPTIONAL_TRASH_ENERGY_CLASS: ['optionalEnergyTrash'],
  FIELD_ENERGY_SIGNI_GAIN_COLOR: ['gainColor', 'gainColorDissonaOnly', 'gainColorUnsupportedFilter'],
  TREAT_AS_CLASS_ALL_ZONES: ['treatAsClass'],
  PREVENT_SIGNI_ABILITY_LOSS_BY_OPP: ['protectColor'],
  LRIG_LIMIT_UP_AND_COLOR_GAIN: ['lrigTypeGain'],
  INHERIT_UNDER_SIGNI_COLOR: ['inheritUnderSigniColor'],
};

/** engine が旧実装で読んでいた原文・regex をそのまま当てて payload を作る。 */
export function sourceTextPayloadFor(stubId: string, card: CardData, effectId: string): Record<string, unknown> {
  const cardText = withoutPrintedLineBreaks(card.EffectText ?? '');
  if (stubId === 'OPTIONAL_TRASH_ENERGY_CLASS') {
    // 旧 `effectExecutor.ts`：`sourceAbilityText(cur)`＝`abilityBlockTextOf(card, sourceEffectId)`。
    const txt = abilityBlockTextOf(card, effectId);
    const trashClause = txt.match(/エナゾーンから(?:あなたの)?(?:＜([^＞]+)＞の)?(?:シグニ|カード)([０-９\d]+)枚を?トラッシュ/);
    const classM = trashClause ?? txt.match(/エナゾーンから(?:あなたの)?(?:＜([^＞]+)＞の)?(?:シグニ|カード)/);
    return {
      optionalEnergyTrash: {
        ...(classM?.[1] ? { story: classM[1] } : {}),
        count: trashClause?.[2] ? parseInt(toHalfWidthDigits(trashClause[2]), 10) : 1,
      },
    };
  }
  if (stubId === 'FIELD_ENERGY_SIGNI_GAIN_COLOR') {
    const colorM = cardText.match(/追加で([白赤青緑黒])を得る/);
    if (!colorM) return {};
    const dissona = /《ディソナアイコン》のシグニ/.test(cardText);
    return {
      gainColor: colorM[1],
      ...(dissona ? { gainColorDissonaOnly: true } : {}),
      ...(/《[^》]+》のシグニ/.test(cardText) && !dissona ? { gainColorUnsupportedFilter: true } : {}),
    };
  }
  if (stubId === 'TREAT_AS_CLASS_ALL_ZONES') {
    const m = /すべての領域で＜(.+?)＞として扱う/.exec(cardText);
    return m ? { treatAsClass: m[1] } : {};
  }
  if (stubId === 'PREVENT_SIGNI_ABILITY_LOSS_BY_OPP') {
    const m = cardText.match(/あなたの他の([^の]+?)のシグニは対戦相手の効果によって能力を失わない/);
    return m ? { protectColor: m[1] } : {};
  }
  if (stubId === 'LRIG_LIMIT_UP_AND_COLOR_GAIN') {
    const gainM = cardText.match(/追加で(?:([白赤青緑黒]+)と)?＜([^＞]+)＞を得る/);
    if (!gainM) return {};
    const limitM = cardText.match(/リミットは([０-９\d]+)増え/);
    return {
      lrigTypeGain: {
        types: [gainM[2]],
        ...(gainM[1] ? { colors: [...gainM[1]].filter(c => '白赤青緑黒'.includes(c)) } : {}),
        ...(limitM ? { limitDelta: parseInt(toHalfWidthDigits(limitM[1]), 10) } : {}),
      },
    };
  }
  if (stubId === 'INHERIT_UNDER_SIGNI_COLOR') {
    const m = cardText.match(/この(?:カード|シグニ)の下にある＜([^＞]+)＞のシグニが持つ色を得る/);
    return m ? { inheritUnderSigniColor: { story: m[1] } } : {};
  }
  return {};
}

function fillNode(node: unknown, card: CardData, effectId: string, stats?: Record<string, number>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const x of node) fillNode(x, card, effectId, stats); return; }
  const o = node as Record<string, unknown>;
  if (o.type === 'STUB' && typeof o.id === 'string' && SOURCE_TEXT_PAYLOAD_KEYS[o.id]) {
    for (const k of SOURCE_TEXT_PAYLOAD_KEYS[o.id]) delete o[k];
    Object.assign(o, sourceTextPayloadFor(o.id, card, effectId));
    if (stats) stats[o.id] = (stats[o.id] ?? 0) + 1;
  }
  for (const v of Object.values(o)) fillNode(v, card, effectId, stats);
}

/** カードの効果配列へ payload を刻む（破壊的・冪等）。effectId はトップレベル効果のもの＝engine の `sourceEffectId` と同じ。 */
export function fillSourceTextPayloads(card: CardData, effects: readonly { effectId: string }[], stats?: Record<string, number>): void {
  for (const e of effects) {
    fillNode(e, card, e.effectId, stats);
    stampOnPlayIcon(e, card, stats);
    stampGainedByOwnContinuous(e, card, stats);
    stampNoNewGain(e, card, stats);
    stampConditionAtResolution(e, card, stats);
    stampTargetBeforeOptional(e, card, stats);
    stampModeTargetDeclare(e, card, stats);
  }
  stampSpellTargetDeclare(card, effects, stats);
}

/**
 * 🆕2026-12-21 §5.3 `O-602`（RULES `R-104`・公式FAQ 06_02）＝スペルの本文から**使用時に宣言する対象の数**を数える（`CardEffect.declareTargets`）。
 *   数えないもの＝「その後」より後ろ／「代わりに」の文（元の対象と同じ1つ）／「〜とき、」の遅れて起きる効果／対戦相手が選ぶもの／「」の中（得る能力）。
 *   使用コスト・使用条件の文は読み飛ばす。旧い書き方の「対象の〜」も対象。
 */
export function spellDeclareTargetCount(text: string): number {
  const t = text.replace(/（[^）]*）|\([^)]*\)/g, '').replace(/「[^」]*」/g, '');
  let n = 0;
  for (const sent of t.split('。')) {
    if (/使用コスト(?:の合計)?は|このスペルを使用する際|使用できない$/.test(sent)) continue;
    const [head, ...rest] = sent.split('その後');
    const m = /対象(?:とし|とする|に|の)/.exec(head);
    if (m && !/代わりに/.test(sent) && !/とき、|たび|対戦相手は、?自分の/.test(head.slice(0, m.index))) n += (head.match(/対象(?:とし|とする|に|の)/g) ?? []).length;
    if (rest.length > 0) break;
  }
  return n;
}
/**
 * 🆕2026-12-21 §5.3 `O-603`（RULES `R-104`）＝スペル以外で、**対戦相手の場のシグニを2回以上対象にする**効果（モードを選ぶものを除く）に対象の数を刻む。
 *   それ以外の「対象が2つある効果」は、前の処理が後の対象の候補を変えない（場とトラッシュ・自分と相手）ので従来どおり順に選ぶ。
 *   ⚠先に全部選ぶ形で書いてある効果（`excludeStored`）は対象外。
 */
export function effectDeclareTargetCount(block: string): number {
  const t = block.replace(/（[^）]*）|\([^)]*\)/g, '').replace(/「[^」]*」|『[^』]*』/g, '');
  if (new RegExp(MODE_HEAD_RE.source).test(t) || /どちらか.?つを選ぶ|以下の.つを行う/.test(t)) return 0;
  if ((t.match(/【(?:起|自|出|常)】/g) ?? []).length > 1) return 0;   // 1つのブロックに能力が2つ以上（ルリグへ渡す能力の列挙）＝同時に選ぶ対象ではない
  let opp = 0;
  for (const sent of t.split('その後')[0].split('。')) {
    if (/代わりに|【チャーム】に/.test(sent)) continue;
    opp += (sent.match(/対戦相手の[^。、]*シグニ[^。、]*対象とし|対象の対戦相手の(?!トラッシュ|エナゾーン|場にある)[^。、]*シグニ/g) ?? []).length;
  }
  return opp >= 2 ? spellDeclareTargetCount(t) : 0;
}
function stampEffectTargetDeclare(card: CardData, e0: { effectId: string }, stats?: Record<string, number>): void {
  const e = e0 as Record<string, unknown> & { effectId: string };
  delete e.declareTargets;
  const n = effectDeclareTargetCount(abilityBlockTextOf(card, e.effectId) ?? '');
  if (n < 2 || JSON.stringify(e.action ?? null).includes('"excludeStored"')) return;
  e.declareTargets = n;
  if (stats) stats.effectTargetDeclare = (stats.effectTargetDeclare ?? 0) + 1;
}
export function stampSpellTargetDeclare(card: CardData, effects: readonly { effectId: string }[], stats?: Record<string, number>): void {
  if (!cardTypeMatches(card.Type, 'スペル')) { for (const x of effects) stampEffectTargetDeclare(card, x, stats); return; }
  const e = (effects as readonly (Record<string, unknown> & { effectId: string })[]).find(x => x.effectType === 'ACTIVATED');
  if (!e) return;
  delete e.declareTargets;
  const block = abilityBlockTextOf(card, e.effectId) ?? '';
  if (new RegExp(MODE_HEAD_RE.source).test(block.replace(/「[^」]*」/g, ''))) return;   // モードを選ぶスペルは肢ごと（`declareTarget`）
  const n = spellDeclareTargetCount(block);
  if (n === 0) return;
  e.declareTargets = n;
  if (stats) stats.spellTargetDeclare = (stats.spellTargetDeclare ?? 0) + 1;
}

/**
 * 🆕2026-12-21 §5.3 `O-601`（RULES `R-104`）＝「以下のNつから〜選ぶ」の各モードのうち、**「対象とし」で始まるモード**に `declareTarget` を刻む。
 *   総合ルール「対象」＝1つの能力で複数の対象を選ぶときは処理を始める直前に全部同時に選ぶ（「その後」があればそこまで処理してから）。
 *   公式FAQ `WX05-081`＝1つ目のモードでトラッシュに置いたシグニは2つ目のモードの対象にならない。
 *   ⚠刻むのは、対象の句より前に「、」「。」（先に行う処理・「その後」・「〜とき、」の遅れて起きる効果）が無いモードだけ＝
 *   それ以外は本体のなかで普通に選ぶ（先に処理があるモードの最初の対話は対象選択とは限らない）。
 *   ⚠判定は**アビリティブロック**。`CHOOSE` の k 番目＝ブロックの k 番目の「以下の〜選ぶ」・肢の数が合うときだけ。冪等。
 */
export const MODE_HEAD_RE = /以下(?:の?[２-９2-9]つ)?から[^。①]*?選ぶ。/g;
export function modeTargetDeclarable(modeText: string): boolean {
  const m = /対象と?し|対象する|対象の/.exec(modeText);
  if (!m) return false;
  return !/[、。]/.test(modeText.slice(0, m.index));
}
export function stampModeTargetDeclare(e: { effectId: string }, card: CardData, stats?: Record<string, number>): boolean {
  const block = abilityBlockTextOf(card, e.effectId) ?? '';
  const heads = [...block.matchAll(MODE_HEAD_RE)];
  if (heads.length === 0) return false;
  const modeLists = heads.map((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1].index : block.length;
    return block.slice(h.index! + h[0].length, end).split(/[①②③④⑤⑥⑦⑧]/).slice(1).map(x => x.trim());
  });
  let k = 0, hit = false;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) walk(x); return; }
    const o = node as Record<string, unknown>;
    if (o.type === 'CHOOSE' && Array.isArray(o.choices) && !o.opponentResponds) {
      const modes = modeLists[k++];
      const choices = o.choices as Record<string, unknown>[];
      if (modes && modes.length === choices.length) {
        choices.forEach((ch, i) => {
          if (modeTargetDeclarable(modes[i])) { if (!ch.declareTarget) { ch.declareTarget = true; hit = true; } }
          else if (ch.declareTarget) { delete ch.declareTarget; hit = true; }
        });
      }
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(e);
  if (hit && stats) stats.modeTargetDeclare = (stats.modeTargetDeclare ?? 0) + 1;
  return hit;
}

/**
 * 解決時に確かめてよい条件の型＝**盤面・このターンの記録・ターン**だけを読むもの。
 *   🆕2026-12-24＝効果元自身のパワー・場所・アップ状態も解決時に確かめる＝同時に誘発した別の効果で先にパワーが上がれば
 *   満たす。場を離れていたら `left_field_attrs`（離れる直前の値）で見る。⚠「どこから出たか」は後から変わらないので誘発時のまま。
 */
export const RESOLVE_TIME_CONDITION_TYPES: ReadonlySet<string> = new Set([
  'HAS_CARD_IN_FIELD', 'ARTS_USED_THIS_TURN', 'SPELL_USED_THIS_TURN', 'FIELD_HAS_GATE', 'TRASH_HAS_CARD',
  'ENERGY_COUNT_FILTER', 'ENERGY_COUNT', 'HAND_COUNT', 'CHECK_ZONE_COUNT', 'FIELD_COUNT', 'FIELD_LEVEL_SUM',
  'HAND_DISCARDED_THIS_TURN', 'TURN_HAND_DISCARD_GTE', 'ENERGY_TRASHED_BY_OPP', 'LRIG_TEAM_COUNT', 'CHARM_COUNT',
  'LRIG_TRASH_COUNT', 'OPP_CARDS_MOVED_TO_DECK_THIS_TURN', 'SELF_DECK_TO_TRASH_THIS_TURN', 'TURN_OWNER',
  'IS_MY_TURN', 'IS_OPPONENT_TURN', 'COUNT_THRESHOLD', 'ENERGY_COLOR_TYPES', 'ENERGY_HAS_CARD', 'VIRUS_COUNT',
  'LRIG_STORY', 'LRIG_COLOR', 'AND',
  'SELF_POWER_GTE', 'THIS_CARD_IS_UP', 'THIS_CARD_IN_CENTER_ZONE', 'THIS_CARD_IS_ARMORED', 'FRONT_SIGNI', 'SAME_ZONE_HAS_MAGIC_BOX',
]);
const resolveTimeOk = (c: unknown): boolean => {
  const o = c as { type?: string; conditions?: unknown[] } | undefined;
  return !!o?.type && RESOLVE_TIME_CONDITION_TYPES.has(o.type) && (o.type !== 'AND' || (o.conditions ?? []).every(resolveTimeOk));
};
const TURN_WINDOW_TYPES: ReadonlySet<string> = new Set(['TURN_OWNER', 'IS_MY_TURN', 'IS_OPPONENT_TURN']);
/** アビリティブロックの「（〜とき、）〜場合、」＝条件が「場合」で書かれている（「かぎり」「の間」ではない）。 */
export const CONDITION_AT_RESOLUTION_RE = /^(?:[^。「]*?(?:とき|時)、)?([^。「]*?)場合、/;

/**
 * 🆕2026-12-07（§5.8 レベル1）＝【自】【出】の「〜場合、」の条件を `resolveCondition`／`resolveActiveCondition` へ移す。
 *   公式FAQ `WX17-067`「手札の枚数や凶蟲の有無に関わらず能力はトリガーします…その処理時に…確認して」／
 *   `WX13-096`「実際に効果を処理する際に参照します」／`WX25-P2-034`「効果は何もありませんが発動はしていますので、
 *   ターン1回制限のこの能力はこのターンもう発動しません」。
 *   🔴旧＝誘発時にだけ確かめていた（通常召喚の【出】は `condition` をどこでも確かめていなかった＝`SP27-011` はレゾナが
 *   無くても選べた）。移すと誘発の収集（`triggerCollect` ほか）は条件を見なくなり、`executeEffect` が解決時に確かめる。
 *   ⚠判定は**アビリティブロック**。⚠冪等（移した後は `condition` が無いので何もしない）。
 */
export function stampConditionAtResolution(e: { effectId: string }, card: CardData, stats?: Record<string, number>): boolean {
  const eff = e as Record<string, unknown> & { effectType?: string };
  if (eff.effectType !== 'AUTO') return false;
  if (!eff.condition && !eff.activeCondition) return false;
  const block = (abilityBlockTextOf(card, e.effectId) ?? '').trim();
  if (!/^【(?:自|出|チーム自|クロス自)】/.test(block)) return false;
  const m = CONDITION_AT_RESOLUTION_RE.exec(block.replace(/^[^：]*：/, ''));
  if (!m || /かぎり|の間、?$/.test(m[1])) return false;
  // 【チーム自】の「＜チーム＞のルリグが3体いる」は能力があるかどうかの条件（「〜場合、」ではない）＝誘発時のまま残す。
  const keep: ReadonlySet<string> = /^【チーム自】/.test(block) ? new Set([...TURN_WINDOW_TYPES, 'LRIG_TEAM_COUNT']) : TURN_WINDOW_TYPES;
  let moved = false;
  for (const [key, toKey] of [['condition', 'resolveCondition'], ['activeCondition', 'resolveActiveCondition']] as const) {
    const c = eff[key] as { type?: string; conditions?: unknown[] } | undefined;
    if (!c || !resolveTimeOk(c)) continue;
    // ターンの条件（「対戦相手のターンの間、」）は誘発の窓＝誘発時のまま残す。AND は分ける。
    if (keep.has(c.type!)) continue;
    if (c.type === 'AND') {
      const parts = c.conditions ?? [];
      const turn = parts.filter(x => keep.has((x as { type?: string }).type ?? ''));
      const rest = parts.filter(x => !keep.has((x as { type?: string }).type ?? ''));
      if (rest.length === 0) continue;
      eff[toKey] = rest.length === 1 ? rest[0] : { type: 'AND', conditions: rest };
      if (turn.length === 0) delete eff[key];
      else eff[key] = turn.length === 1 ? turn[0] : { type: 'AND', conditions: turn };
    } else {
      eff[toKey] = c;
      delete eff[key];
    }
    moved = true;
  }
  if (moved && stats) stats.conditionAtResolution = (stats.conditionAtResolution ?? 0) + 1;
  return moved;
}

/**
 * 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑪）＝「能力を失い、**新たに得られない**」の `REMOVE_ABILITIES` に `noNewGain` を刻む。
 *   無い喪失は、失った後に得た能力が有効（`engine/abilityStamps.ts`）。⚠判定は**アビリティブロック**。
 */
export function stampNoNewGain(e: { effectId: string }, card: CardData, stats?: Record<string, number>): boolean {
  const block = abilityBlockTextOf(card, e.effectId) ?? '';
  if (!/新たに得られない/.test(block)) return false;
  let hit = false;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) walk(x); return; }
    const o = node as Record<string, unknown>;
    if (o.type === 'REMOVE_ABILITIES' && !o.keywords) { o.noNewGain = true; hit = true; }
    for (const v of Object.values(o)) walk(v);
  };
  walk(e);
  if (hit && stats) stats.noNewGain = (stats.noNewGain ?? 0) + 1;
  return hit;
}

/** 「〈対象〉を対象とし、〈自分側の動作〉してもよい。そうした場合、（ターン終了時まで、）それ…」 */
export const TARGET_THEN_OPTIONAL_RE = /対象とし、[^。]*てもよい。そうした場合、(?:[^。「]*?、)?それ/;
const TARGET_FIRST_OUTCOMES: ReadonlySet<string> = new Set(['BANISH', 'POWER_MODIFY', 'GRANT_EFFECT', 'ENERGY_CHARGE', 'ADD_TO_FIELD']);
/**
 * 🆕2026-12-24（§5.8 シグニのレベル1・`WX25-P3-074`）＝**対象の宣言を任意の動作より前へ**並べ替える。
 *   🔴旧＝`[〈任意の動作〉, そうした場合{対象を選ぶ効果}]`＝何を対象にするかを決める前に、ダウンするか・公開するかを聞いていた。
 *   触るのは**効果全体がその2手順だけ**で、帰結が1つの対象を取る形だけ。⚠判定はアビリティブロック・冪等（並べ替えた後は形が合わない）。
 */
export function stampTargetBeforeOptional(e: { effectId: string }, card: CardData, stats?: Record<string, number>): boolean {
  const act = (e as { action?: Record<string, unknown> }).action as { type?: string; steps?: Record<string, unknown>[] } | undefined;
  if (act?.type !== 'SEQUENCE' || act.steps?.length !== 2) return false;
  const [first, gate] = act.steps as [Record<string, unknown>, { type?: string; condition?: { type?: string }; then?: Record<string, unknown>; else?: unknown }];
  if (!(first.optional === true || (first.type === 'STUB' && first.id === 'OPTIONAL_COST'))) return false;
  if (gate.type !== 'CONDITIONAL' || gate.else || !['IS_MY_TURN', 'PAID_ADDITIONAL_COST'].includes(gate.condition?.type ?? '')) return false;
  const then = gate.then;
  if (!then || !TARGET_FIRST_OUTCOMES.has(then.type as string)) return false;
  if (then.targetsStored || then.targetsLastProcessed || then.targetsTriggerSource || then.fixedCardNums) return false;
  const tgt = (then.type === 'ADD_TO_FIELD' ? then.source : then.target) as { count?: unknown; upToCount?: boolean; filter?: { thisCardOnly?: boolean } } | undefined;
  if (!tgt || typeof tgt.count !== 'number' || tgt.filter?.thisCardOnly) return false;
  if (!TARGET_THEN_OPTIONAL_RE.test(abilityBlockTextOf(card, e.effectId) ?? '')) return false;
  // 「２体まで対象とし…それらを」＝宣言した分を全部（払ったあとに選び直させない）。
  const boundTgt = tgt.upToCount ? (({ upToCount: _u, ...rest }) => ({ ...rest, count: 'ALL' }))(tgt) : tgt;
  const bound = then.type === 'ADD_TO_FIELD' ? { source: boundTgt } : { target: boundTgt };
  act.steps = [
    { type: 'STUB', id: 'SELECT_TARGET_ONLY', selectTarget: structuredClone(tgt), ...(tgt.upToCount ? {} : { abortIfNoCandidate: true }) },
    { type: 'STUB', id: 'STORE_LAST_PROCESSED_TARGETS' },
    first,
    { ...gate, then: { ...then, ...bound, targetsStored: true } },
  ];
  if (stats) stats.targetBeforeOptional = (stats.targetBeforeOptional ?? 0) + 1;
  return true;
}

/** 「このシグニは〈条件〉かぎり、「【自】…」を得る」の引用部（【常】ブロックの中の、このシグニ自身への引用付与）。 */
export const GAINED_BY_OWN_CONTINUOUS_RE = /^【常】[^。]*?このシグニ[はが][^「。]*「【(?:自|起)】/;

/**
 * 🆕2026-12-06（§5.8 `WD04-009-E2`）＝自分の【常】で**得ている**【自】【起】に `gainedByOwnContinuous` を刻む。
 *   live の多く（37枚）は「条件つきの印刷【自】」として書かれている＝**得た能力**であることが JSON から消えていた。
 *   🔴そのため「新たに能力を得られない」（《ヴェルサ》WX14-023・WX13-029③）が掛かっていても誘発した。
 *   ⇒ 印を見て `effsOf`（`triggerCollect.ts`）が落とす。
 *   ⚠判定は**アビリティブロック**（同じカードの別の文に当てない）。
 */
export function stampGainedByOwnContinuous(e: { effectId: string }, card: CardData, stats?: Record<string, number>): boolean {
  const eff = e as { effectType?: string; gainedByOwnContinuous?: boolean };
  if (eff.gainedByOwnContinuous || (eff.effectType !== 'AUTO' && eff.effectType !== 'ACTIVATED')) return false;
  const block = (abilityBlockTextOf(card, e.effectId) ?? '').trim();
  if (!GAINED_BY_OWN_CONTINUOUS_RE.test(block)) return false;
  eff.gainedByOwnContinuous = true;
  if (stats) stats.gainedByOwnContinuous = (stats.gainedByOwnContinuous ?? 0) + 1;
  return true;
}

/**
 * 🆕2026-12-06（§5.8 `WX14-023-E1`）＝原文が【出】で始まる自分の ON_PLAY【自】に `onPlayIcon` を刻む。
 *   🔴旧＝manualEffects の手書き（182）と一部の AUTO で欠けていた（計188）＝「【出】能力は発動しない」が
 *   「このシグニが場に出たとき」の【自】まで止め（公式FAQ `WX14-023`①）、共鳴（`resonator.ts`）が【出】を写していた。
 *   ⚠【出】の判定は**アビリティブロックの先頭**（同じカードの別の文に当てない）。
 */
export function stampOnPlayIcon(e: { effectId: string }, card: CardData, stats?: Record<string, number>): boolean {
  const eff = e as { effectType?: string; timing?: string[]; triggerScope?: string; onPlayIcon?: boolean };
  if (eff.onPlayIcon || eff.effectType !== 'AUTO' || !eff.timing?.includes('ON_PLAY')) return false;
  if ((eff.triggerScope ?? 'self') !== 'self') return false;
  const block = (abilityBlockTextOf(card, e.effectId) ?? '').trim();
  if (!/^【出】/.test(block)) return false;
  eff.onPlayIcon = true;
  if (stats) stats.onPlayIcon = (stats.onPlayIcon ?? 0) + 1;
  return true;
}
