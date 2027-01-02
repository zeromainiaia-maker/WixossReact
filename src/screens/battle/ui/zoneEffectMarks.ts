/**
 * シグニゾーンそのものに掛かっている効果の印（2026-12-28 ユーザー要望・報告 `1692ea5f` の「パワー±N」を全種類へ広げた）。
 *
 * 「（指定した／中央の／左の）シグニゾーンにあるシグニは〜」は、シグニがいない間もゾーンに残り、後から出たシグニにも効く。
 *  - パワー±N／【ダブルクラッシュ】などを得る／能力を失う／アタックできない
 * 「配置不可」は `zoneBlockMarks.ts`、【ゲート】やウィルスなど置かれている物は `PlayerField` が出す。
 *
 * 🔑実際に効かせている材料をそのまま読む（印と挙動が食い違わない）：
 *  - `field_grants_*`（`activeFieldGrantsForSigni` が読むもの）と、その予約（「次のターン」＝薄く出す）
 *  - アタックの制限＝`zoneAttackBans`（`signiAttackBan.ts`）
 *  - 場のカード・ゲーム中得た能力の【常】のうち、ゾーンを指すもの
 * ⚠ゾーンを指さない効果（「対戦相手のすべてのシグニのパワーを－N」）は出さない＝どのゾーンの話でもない。
 */
import type { CardData, FieldGrant, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect, EffectAction, TargetFilter } from '../../../types/effects';
import {
  activeKeyAbilitySources, checkActiveCondition, collectContinuousAbilitiesRemovedSigni, filterIconGated,
} from '../../../engine/effectEngine';
import { effectsSurvivingLoss, lrigLossOf, survivingEffects } from '../../../engine/abilityStamps';
import { lrigZoneTops } from '../../../engine/execUtils';
import { fieldSigniStacks } from '../../../engine/cheerZone';
import { acAll } from '../../../engine/effectConditions';
import { signiNoun } from './filterText';
import { zoneAttackBans } from '../gate/signiAttackBan';

export interface ZoneEffectMark {
  kind: 'power' | 'keyword' | 'ability' | 'abilityLoss' | 'attackBan';
  icon: string;
  /** 「-7000」「Lv×-2000」「ダブルクラッシュ」「能力消去」「アタック不可」。 */
  text: string;
  /** 対象の条件（「＜怪異＞」）。 */
  lead?: string;
  /** 期間・条件（「次のターン」「正面にチャーム」「無×1で可」）。 */
  note?: string;
  title: string;
  /** 良い効果か（色）。 */
  up: boolean;
  /** 次のターンから効く＝薄く出す。 */
  later?: boolean;
  /** シグニがいるゾーンでも札の上に出す1行（シグニ自身の表示には出ないものだけ）。 */
  badge?: string;
}

type Item =
  | { kind: 'power'; delta: number; perLevel?: boolean }
  | { kind: 'keyword'; keyword: string }
  | { kind: 'ability' }
  | { kind: 'abilityLoss'; noNewGain?: boolean }
  | { kind: 'attackBan'; pay?: string };
type Entry = Item & { zone: number; filter?: TargetFilter; cond?: string; later: boolean };

/** 絞り込みが指すゾーン（指さなければ undefined）。 */
function zoneOfFilter(f: TargetFilter | undefined): number | undefined {
  if (f?.centerZoneOnly) return 1;
  return f?.zoneSide ? (f.zoneSide === 'left' ? 0 : 2) : undefined;
}

/** 「＜怪異＞」「《ディソナアイコン》」（種類だけなら無し）。 */
function leadOf(f: TargetFilter | undefined): string | undefined {
  return signiNoun(f).replace(/シグニ$/, '').replace(/の$/, '').replace('《ディソナアイコン》', 'ディソナ') || undefined;
}

function grantItem(g: FieldGrant): Item | undefined {
  switch (g.kind) {
    case 'power': return { kind: 'power', delta: g.delta, perLevel: g.perTargetLevel };
    case 'keyword': return g.keyword.includes(':') ? undefined : { kind: 'keyword', keyword: g.keyword };
    case 'abilityLoss': return { kind: 'abilityLoss', noNewGain: g.noNewGain };
    case 'blockAction': return g.actionId === 'ATTACK' ? { kind: 'attackBan' } : undefined;
    default: return undefined;
  }
}

const condText = (g: FieldGrant): string | undefined =>
  g.condition?.type === 'FRONT_SIGNI_HAS_CHARM' ? '正面にチャーム'
    : g.condition?.type === 'FRONT_SIGNI_POWER_GTE' ? `正面が${g.condition.value}以上` : undefined;

function grantEntries(state: PlayerState): Entry[] {
  const read = (grants: readonly FieldGrant[] | undefined, reserved: boolean): Entry[] => (grants ?? []).flatMap(g => {
    const zone = g.zone ?? zoneOfFilter(g.filter);
    const item = grantItem(g);
    return zone === undefined || !item ? [] : [{ ...item, zone, filter: g.filter, cond: condText(g), later: reserved || !!g.fromMainPhase }];
  });
  return [
    ...read(state.field_grants_active, false),
    ...read([...(state.field_grants_next_turn ?? []), ...(state.field_grants_next_opp_turn ?? []), ...(state.field_grants_after_next_turn ?? [])], true),
  ];
}

const flatten = (a: EffectAction): EffectAction[] => (a.type === 'SEQUENCE' ? a.steps.flatMap(flatten) : [a]);

/** `source` 側の【常】のうち、`target`（自分か相手）のゾーンを指すもの。 */
function continuousEntries(
  source: PlayerState, other: PlayerState, isSourceTurn: boolean, side: 'self' | 'opponent',
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, powers: Map<string, number> | undefined, turnPhase: TurnPhase | undefined,
): Entry[] {
  const pointed = (e: CardEffect): Entry[] => e.effectType !== 'CONTINUOUS' ? [] : flatten(e.action).flatMap((a): Entry[] => {
    const filter = a.type === 'GRANT_FIELD_SIGNI_ABILITY' ? a.filter : a.type === 'POWER_MODIFY' || a.type === 'GRANT_KEYWORD' ? a.target.filter : undefined;
    const zone = zoneOfFilter(filter);
    if (zone === undefined) return [];
    if (a.type === 'GRANT_FIELD_SIGNI_ABILITY') return side === 'self' ? [{ kind: 'ability', zone, filter, later: false }] : [];
    if (a.type !== 'POWER_MODIFY' && a.type !== 'GRANT_KEYWORD') return [];
    if (a.target.count !== 'ALL' || (a.target.owner !== side && a.target.owner !== 'any')) return [];
    if (a.type === 'GRANT_KEYWORD') return a.keyword.includes(':') ? [] : [{ kind: 'keyword', keyword: a.keyword, zone, filter, later: false }];
    return typeof a.delta === 'number' ? [{ kind: 'power', delta: a.delta, zone, filter, later: false }] : [];
  });
  const holds = (e: CardEffect, num: string) =>
    checkActiveCondition(acAll(e), source, other, isSourceTurn, cardMap, num, powers, undefined, turnPhase);
  const out = (source.game_granted_effects ?? []).filter(e => pointed(e).length > 0 && holds(e, '')).flatMap(pointed);
  const lrigs = lrigZoneTops(source.field).filter((n): n is string => !!n);
  const signi = fieldSigniStacks(source).flatMap(s => s?.at(-1) ?? []);
  let removed: ReturnType<typeof collectContinuousAbilitiesRemovedSigni> | undefined;
  for (const num of new Set([...signi, ...lrigs, ...activeKeyAbilitySources(source)])) {
    const all = effectsMap.get(num) ?? [];
    if (!all.some(e => pointed(e).length > 0)) continue;
    const alive = lrigs.includes(num) ? effectsSurvivingLoss(all, lrigLossOf(source, num))
      : survivingEffects(removed ??= collectContinuousAbilitiesRemovedSigni(source, other, isSourceTurn, effectsMap, cardMap, '常', turnPhase), num, all);
    out.push(...filterIconGated(alive, source, num, cardMap).filter(e => pointed(e).length > 0 && holds(e, num)).flatMap(pointed));
  }
  return out;
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** 同じ対象・同じ期間のものを1つにまとめる（パワーは足す・同じ能力は1つ）。 */
function toMarks(entries: Entry[]): ZoneEffectMark[] {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const key = [e.kind, e.later, leadOf(e.filter), e.cond, e.kind === 'keyword' ? e.keyword : '', e.kind === 'attackBan' ? e.pay : ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups.values()].flatMap((g): ZoneEffectMark[] => {
    const { kind, later, filter, cond } = g[0];
    const lead = leadOf(filter);
    const head = g[0];
    const pay = head.kind === 'attackBan' ? head.pay : undefined;
    const note = [later ? '次のターン' : '', cond ?? '', pay ? `${pay}で可` : ''].filter(Boolean).join(' ');
    const base = { kind, ...(lead ? { lead } : {}), ...(note ? { note } : {}), ...(later ? { later: true } : {}) };
    const who = `${later ? '次のターン、' : ''}${cond ? `${cond}があるかぎり、`.replace('以上があるかぎり', '以上であるかぎり') : ''}このシグニゾーンにある${signiNoun(filter)}`;
    const badgeOf = (text: string) => `${later ? '次ターン' : ''}${lead ?? ''}${text}`;
    const mark = (m: Pick<ZoneEffectMark, 'icon' | 'text' | 'title' | 'up'>): ZoneEffectMark[] =>
      [{ ...base, ...m, ...(later || kind === 'attackBan' ? { badge: badgeOf(pay ? `アタック${pay}` : m.text) } : {}) }];
    switch (head.kind) {
      case 'power': {
        let flat = 0, per = 0;
        for (const e of g) if (e.kind === 'power') { if (e.perLevel) per += e.delta; else flat += e.delta; }
        if (!flat && !per) return [];
        const up = flat + per > 0;
        return mark({ icon: up ? '📈' : '📉', up, text: [flat ? signed(flat) : '', per ? `Lv×${signed(per)}` : ''].filter(Boolean).join(' '),
          title: `${who}のパワーを${[flat ? signed(flat) : '', per ? `レベル１につき${signed(per)}` : ''].filter(Boolean).join('・')}する` });
      }
      case 'keyword': return mark({ icon: '✨', up: true, text: head.keyword, title: `${who}は【${head.keyword}】を得る` });
      case 'ability': return mark({ icon: '✨', up: true, text: '能力取得', title: `${who}は能力を得る` });
      case 'abilityLoss': return mark({ icon: '🌀', up: false, text: '能力消去',
        title: `${who}は能力を失う${g.some(e => e.kind === 'abilityLoss' && e.noNewGain) ? '（新たに得られない）' : ''}` });
      case 'attackBan': return mark({ icon: '⛔', up: false, text: 'アタック不可',
        title: `${who}は${pay ? `${pay}を支払わないかぎり` : ''}アタックできない` });
    }
  });
}

/** 左から順に3ゾーンぶん。`isOwnTurn`＝`state` の持ち主のターンか。 */
export function collectZoneEffectMarks(
  state: PlayerState, opponent: PlayerState, isOwnTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, powers?: Map<string, number>, turnPhase?: TurnPhase,
): ZoneEffectMark[][] {
  const entries = [
    ...grantEntries(state),
    ...continuousEntries(state, opponent, isOwnTurn, 'self', cardMap, effectsMap, powers, turnPhase),
    ...continuousEntries(opponent, state, !isOwnTurn, 'opponent', cardMap, effectsMap, powers, turnPhase),
    ...zoneAttackBans(state, isOwnTurn, cardMap, { defender: opponent, effectsMap }).flatMap(({ zones, later, pay }) =>
      zones.map((zone): Entry => ({ kind: 'attackBan', zone, later, pay }))),
  ];
  return [0, 1, 2].map(z => {
    const marks = toMarks(entries.filter(e => e.zone === z));
    // 「このターンと次のターンの間」＝同じ中身が今と次にある＝1つにまとめる。
    const same = (a: ZoneEffectMark, b: ZoneEffectMark) => a.kind === b.kind && a.text === b.text && a.lead === b.lead;
    return marks.filter(m => !m.later || !marks.some(n => !n.later && same(n, m)))
      .map(m => (!m.later && !m.note && marks.some(n => n.later && same(n, m)) ? { ...m, note: '次のターンも', title: `${m.title}（次のターンも）` } : m));
  });
}
