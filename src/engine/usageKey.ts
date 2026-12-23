import type { CardEffect } from '../types/effects';
import type { PlayerState } from '../types';
import { fieldSigniStacks } from './cheerZoneView';

/**
 * 《ターン１回》《ターン２回》《ゲーム１回》の回数＝**カード1枚ごとに数える**（2026-12-23）。
 *
 * 🔴旧＝`actions_done`／`game_actions_done` に**効果の番号（effectId）だけ**を書いていたので、同じシグニが2体いると
 *   回数を共有し、1体が使うともう1体は使えなかった（《ターン１回》等を持つシグニ 約590効果）。いちど場を離れて出直しても使えなかった。
 * 個体の鍵は、盤面の効果表を作るとき（`battleMaterials.ts`）に `CardEffect.usageKey` として付ける。
 * ⚠鍵の無い効果（カード表から直接読んだもの・ルリグ・キー・アーツ）は従来どおり効果の番号で数える。
 *   鍵の有る記録とも突き合わせる＝読み方が違う経路で回数が無制限になることは無い。
 */
type UsageRef = Pick<CardEffect, 'effectId' | 'usageKey'>;
export const usageIdOf = (e: UsageRef): string => e.usageKey ?? e.effectId;
export const usageKeyFor = (effectId: string, instId: string): string => `${effectId}@${instId}`;

/** 記録のうち、この効果の使用回数。 */
export function usedCount(done: readonly string[] | undefined, e: UsageRef): number {
  if (!done?.length) return 0;
  const prefix = `${e.effectId}@`;
  return done.filter(id => id === e.effectId || (e.usageKey ? id === e.usageKey : id.startsWith(prefix))).length;
}

const cache = new WeakMap<CardEffect[], Map<string, CardEffect[]>>();
const originals = new WeakMap<CardEffect, CardEffect>();
/** 個体の鍵を付けるために写した効果の、写す前の効果（写しでなければそのまま）＝「印刷の効果か」を同じ物かどうかで比べる読み手が使う。 */
export const unkeyedEffect = (e: CardEffect): CardEffect => originals.get(e) ?? e;
/** 回数の制限がある効果に個体の鍵を付ける（制限が無ければ同じ配列を返す）。 */
export function withUsageKeys(effects: CardEffect[], instId: string): CardEffect[] {
  if (!effects.some(e => e.usageLimit && e.usageKey !== usageKeyFor(e.effectId, instId))) return effects;
  let per = cache.get(effects);
  if (!per) cache.set(effects, per = new Map());
  let out = per.get(instId);
  if (!out) per.set(instId, out = effects.map(e => {
    if (!e.usageLimit) return e;
    const keyed = { ...e, usageKey: usageKeyFor(e.effectId, instId) };
    originals.set(keyed, unkeyedEffect(e));
    return keyed;
  }));
  return out;
}

/** 新しく場に出たシグニは新しいカード＝前に場にいたときの回数の記録を消す（同じ書き込みで使った分は残す）。 */
export function resetUsageOfArrivals(before: PlayerState | null | undefined, after: PlayerState): PlayerState {
  if (!before?.field || !after.field || (!before.actions_done?.length && !before.game_actions_done?.length)) return after;
  const tops = (s: PlayerState) => fieldSigniStacks(s).map(z => z?.at(-1)).filter((n): n is string => !!n && n.includes('#'));
  const was = new Set(tops(before));
  const arrived = tops(after).filter(n => !was.has(n));
  if (arrived.length === 0) return after;
  const drop = (prev: string[] | undefined, now: string[] | undefined): string[] | undefined => {
    if (!prev?.length || !now?.length) return now;
    const old = prev.filter(id => arrived.some(n => id.endsWith(`@${n}`)));
    if (old.length === 0) return now;
    const out = [...now];
    for (const id of old) { const i = out.indexOf(id); if (i >= 0) out.splice(i, 1); }
    return out.length === now.length ? now : out;
  };
  const actions = drop(before.actions_done, after.actions_done), game = drop(before.game_actions_done, after.game_actions_done);
  return actions === after.actions_done && game === after.game_actions_done ? after
    : { ...after, actions_done: actions ?? [], ...(game ? { game_actions_done: game } : {}) };
}
