/**
 * boardScene.ts — 盤面を手で組み、実際の対戦の進行（`createHeadlessMatch`）で動かす道具（2026-12-26 新設）。
 *
 * 公式FAQの「〜を使ったあとに」「〜がいるときにアタックしたら」を、そのままの順番で動かして確かめるために使う。
 * `goldenTest.ts` のテストと `censusOverlap.ts`（効果の重なりの検査）が使う。
 *
 * - 席＝A が先手側（人間の席）・B が CPU の席。どちらの対話にも CPU の判断が答える。答えを決めたいときは `answer`。
 * - `push` はきっかけを待たずに効果をスタックへ積む。`atk` / `latk` / `summon` / `spell` は対戦と同じ実行関数を通す。
 */
import { isEnaMultiStripped } from '../../src/screens/battle/cost/costs';
import { getResonaSummonCandidate } from '../../src/screens/battle/play/resonaSummon';
import type { CardData, PlayerState } from '../../src/types';
import type { CardEffect } from '../../src/types/effects';
import { createHeadlessMatch } from '../../src/screens/battle/controller/headlessMatch';
import { doPhaseAdvance } from '../../src/screens/battle/controller/phaseAdvance';
import { performSigniAttack } from '../../src/screens/battle/controller/performSigniAttack';
import { performLrigAttack } from '../../src/screens/battle/controller/performLrigAttack';
import { performKeyPiece } from '../../src/screens/battle/controller/performKeyPiece';
import { performGrow } from '../../src/screens/battle/controller/performGrow';
import { performSpell } from '../../src/screens/battle/controller/performSpell';
import { performSummonSigni } from '../../src/screens/battle/controller/performSummonSigni';
import { calcContinuousBlockedActions } from '../../src/engine/effectEngine';
import { CPU_PLAYER_ID } from '../../src/screens/battle/battleUtils';
import { setRngSeed } from '../../src/engine/rng';
import type { CpuPolicy } from '../../src/screens/battle/cpu/cpuPolicy';

/* eslint-disable @typescript-eslint/no-explicit-any -- 盤面の行と対話の答えは、壊れた形も含めて素のまま扱う */
export interface SideSetup {
  signi?: (string | string[] | null)[]; hand?: string[]; energy?: string[]; deck?: string[]; trash?: string[]; life?: string[];
  lrig?: string[]; lrigDeck?: string[]; down?: number[];
  /** `field` と `PlayerState` への上書き。 */
  field?: Record<string, unknown>; state?: Record<string, unknown>;
}
type Seat = 'A' | 'B';
export type SceneAct =
  | { push: string; by?: Seat; trig?: string }
  | { atk: number; by?: Seat; extraOpZone?: number; targetOpZone?: number } | { latk: true; by?: Seat }
  | { resona: string; pay: { zone: 'hand' | 'energy' | 'field'; index: number; group?: number }[]; zone: number; by?: Seat }
  | { summon: number; zone: number; by?: Seat } | { spell: number; cost?: number[]; by?: Seat }
  | { piece: string; by?: Seat }
  /** 人間の画面のフェイズ進行（ボタン1回）。`onDiscard`＝手札上限の捨てる画面が開いた枚数。 */
  | { advance: true; by?: Seat; onDiscard?: (n: number) => void }
  | { phase: string; active?: Seat } | { steps: number }
  | { edit: (row: any) => void };
export interface SceneOpts { active?: Seat; phase?: string; seed?: number; answer?: (pe: any, res: any, row: any) => any; /** 両席の CPU の判断（省略＝既定）。 */ policy?: CpuPolicy }
export interface SceneResult { row: any; A: PlayerState; B: PlayerState; logs: string[] }

export const SEAT_A = 'host-a', SEAT_B = CPU_PLAYER_ID;
const baseOf = (id: string) => id.split('#')[0];
const cardNumOfEffect = (id: string) => id.replace(/-(E\d+\w*|BURST|TRAP).*$/, '');

export function createBoardScene(cards: CardData[], effectsOf: (num: string) => CardEffect[] | undefined) {
  const byNum = new Map<string, CardData>();
  for (const c of cards) if (!byNum.has(c.CardNum)) byNum.set(c.CardNum, c);
  const blank = (t?: string) => !t || t === '-';
  const vanilla = [...byNum.values()].filter(c => c.Type === 'シグニ' && blank(c.EffectText) && blank(c.BurstText));
  /** 効果もライフバーストも無いシグニ（レベル・何枚目）。 */
  const plain = (level: number, i = 0) => vanilla.filter(c => Number(c.Level) === level)[i].CardNum;
  const name = (id?: string | null) => id ? byNum.get(baseOf(id))?.CardName ?? id : '-';
  let uid = 0;
  const inst = (n: string) => n.includes('#') ? n : `${n}#${++uid}`;
  const side = (o: SideSetup): any => ({
    deck: [...(o.deck ?? []), ...Array(20).fill(plain(1))].map(inst), lrig_deck: (o.lrigDeck ?? []).map(inst), hand: (o.hand ?? []).map(inst),
    life_cloth: (o.life ?? Array(5).fill(plain(1))).map(inst), trash: (o.trash ?? []).map(inst), lrig_trash: [], energy: (o.energy ?? []).map(inst),
    coins: 3, bonds: [], actions_done: ['ENERGY', 'GROW'],
    field: {
      lrig: (o.lrig ?? ['WD01-001']).map(inst), signi: (o.signi ?? [null, null, null]).map(s => s ? (Array.isArray(s) ? s : [s]).map(inst) : null),
      signi_down: [0, 1, 2].map(i => !!o.down?.includes(i)), signi_frozen: [false, false, false], assist_lrig_l: [], assist_lrig_r: [],
      check: null, key_piece: null, free_zone: [], signi_traps: [null, null, null], ...(o.field ?? {}),
    },
    ...(o.state ?? {}),
  });

  async function scene(a: SideSetup, b: SideSetup, acts: SceneAct[], o: SceneOpts = {}): Promise<SceneResult> {
    setRngSeed(o.seed ?? 1); uid = 0;
    let row: any = {
      room_id: 'scene', host_id: SEAT_A, guest_id: SEAT_B, global_phase: 'PLAYING', setup_phase: null, turn_phase: o.phase ?? 'MAIN',
      active_user_id: o.active === 'B' ? SEAT_B : SEAT_A, turn_count: 5, host_state: side(a), guest_state: side(b), game_logs: [],
      pending_spell: null, pending_effect: null, effect_stack: null, winner_id: null,
    };
    // 使うカードだけを渡す（全カードだと1手ごとの準備に時間がかかる）
    const text = JSON.stringify([row, acts.map(x => 'push' in x ? x.push : 'piece' in x ? x.piece : 'edit' in x ? String(x.edit) : '')]);
    const used = new Set([...text.matchAll(/[A-Z][A-Za-z0-9]*-(?:[A-Za-z0-9]+-)*[A-Za-z0-9]+/g)].map(m => cardNumOfEffect(m[0])));
    const few = [...byNum.values()].filter(c => used.has(c.CardNum) || /-TK/.test(c.CardNum))
      .map(c => ({ ...c, effects: effectsOf(c.CardNum) ?? [] }));
    const deps = { cards: few, policy: o.policy ? { host: o.policy, guest: o.policy } : undefined, reviseAnswer: o.answer ? (pe: any, res: any) => o.answer!(pe, res, row) : undefined } as any;
    const logs: string[] = [];
    // 盤面を外から触るまでは同じ対戦を続けて進める（作り直すとカードの準備が毎手かかる）
    let live: ReturnType<typeof createHeadlessMatch> | null = null;
    const step = async () => { const m = live ??= createHeadlessMatch(structuredClone(row), deps); return { kind: await m.step(), m }; };
    let read = 0;
    const take = (m: ReturnType<typeof createHeadlessMatch>) => {
      if (m !== live) { live = m; read = 0; }
      row = structuredClone(m.row()); logs.push(...m.logs.slice(read).map(l => String(l).replace(/^\u200b/, ''))); read = m.logs.length;
    };
    const settle = async () => {
      for (let i = 0; i < 80; i++) {
        const [h, g] = [row.host_state.field, row.guest_state.field];
        const busy = row.effect_stack || row.pending_effect || row.pending_spell || h.check || g.check || h.lrig_attacked || g.lrig_attacked
          || row.host_state.pending_signi_battle || row.guest_state.pending_signi_battle;   // 2026-12-28＝CPU 側のアタックは解決待ちのまま終わっていた
        const { kind, m } = await step();
        if (kind === 'idle' || kind === 'finished' || (kind === 'cpu' && !busy)) return;
        take(m);
      }
      throw new Error('80手で落ち着かない');
    };
    await settle();
    for (const act of acts) {
      if ('steps' in act) { for (let i = 0; i < act.steps; i++) take((await step()).m); continue; }
      live = null; read = 0;
      if ('edit' in act) act.edit(row);
      else if ('phase' in act) { row.turn_phase = act.phase; if (act.active) row.active_user_id = act.active === 'A' ? SEAT_A : SEAT_B; }
      else {
        const isA = (act.by ?? 'A') === 'A', id = isA ? SEAT_A : SEAT_B, key = isA ? 'host_state' : 'guest_state', other = isA ? 'guest_state' : 'host_state';
        if ('push' in act) {
          const num = cardNumOfEffect(act.push), s = row[key];
          const effect = (effectsOf(num) ?? []).find(e => e.effectId === act.push);
          if (!effect) throw new Error(`効果が無い: ${act.push}`);
          const src = [...s.field.signi.flatMap((z: any) => z ?? []), ...s.field.lrig, s.field.key_piece, ...s.trash, ...s.hand, ...s.energy].filter(Boolean).find((x: string) => baseOf(x) === num) ?? inst(num);
          row.effect_stack = { turnPlayerId: row.active_user_id, pendingTurn: [], pendingOpp: [], orderTurnDone: true, orderOppDone: true,
            queue: [{ id: `scene-${++uid}`, playerId: id, cardNum: src, effectId: act.push, label: 'scene', effect, ...(act.trig ? { triggeringCardNum: act.trig } : {}) }] };
        } else {
          const m = createHeadlessMatch(structuredClone(row), deps), r = m.row() as any, ctx = m.ctxOf(id);
          const seat = { attacker: r[key], defender: r[other], actor: r[key], opponent: r[other], attackerId: id, defenderId: isA ? SEAT_B : SEAT_A, actorId: id, opponentId: isA ? SEAT_B : SEAT_A, attackerKey: key, actorKey: key, isActorTurn: row.active_user_id === id } as any;
          if ('atk' in act) await performSigniAttack(act.atk, { ...seat, extraOpZone: act.extraOpZone, targetOpZone: act.targetOpZone }, ctx);
          else if ('advance' in act) await doPhaseAdvance(undefined, ctx, { openEndDiscard: n => act.onDiscard?.(n) });
          else if ('latk' in act) await performLrigAttack(seat, ctx);
          else if ('piece' in act) await performKeyPiece(byNum.get(act.piece)!, new Set(), { ...seat, energyPayPool: [], coinNeeded: 0,
            growForMayu: (c: any, idx: any, opt: any) => performGrow(c, idx, opt, { ...seat, energyPayPool: [], onCostOnPlay: 'auto' }, ctx) }, ctx);
          else if ('spell' in act) {
            const energyPayPool = r[key].energy.map((c: string, i: number) => ({ cardNum: c, origin: 'energy', energyIndex: i }));
            await performSpell(byNum.get(baseOf(r[key].hand[act.spell]))!, { costIndices: new Set(act.cost ?? []), handIdx: act.spell },
              { ...seat, energyPayPool, blockedSelf: calcContinuousBlockedActions(r[key], r[other], row.active_user_id === id, ctx.effectsMap, ctx.cardMap).forSelf, enaAllMulti: false, enaMultiStripped: isEnaMultiStripped(r[key], r[other], row.active_user_id === id, ctx.effectsMap, ctx.cardMap) }, ctx);
          } else if ('resona' in act) {
            const cardNum = r[key].lrig_deck.find((x: string) => baseOf(x) === act.resona);
            const candidate = getResonaSummonCandidate(cardNum, r[key], ctx.cardMap, ctx.effectsMap, row.turn_phase === 'MAIN' ? 'MAIN' : 'ATTACK');
            if (!candidate) throw new Error(`レゾナを出せない: ${act.resona}`);
            await performSummonSigni(0, act.zone, { candidate, selection: { items: act.pay } }, undefined, seat, ctx);
          } else await performSummonSigni(act.summon, act.zone, undefined, undefined, seat, ctx);
          take(m);
        }
      }
      await settle();
    }
    return { row, A: row.host_state, B: row.guest_state, logs };
  }

  /** 名前に `names` のどれかを含む札を先に選び、任意の支払い・発動は「する」を選ぶ（`option` を含む選択肢を優先）。 */
  const prefer = (names: string[] = [], option = '') => (pe: any, res: any, row: any): any => {
    const i = pe.interaction ?? pe;
    if (i.type === 'CHOOSE') {
      const opts = (i.options ?? []).filter((q: any) => q.available !== false && !/skip|^no$|decline/.test(q.id));
      const x = (option && opts.find((q: any) => q.label.includes(option))) || opts[0];
      if (!x || res.selected?.[0] === x.id) return res;
      const energy: string[] = (pe.effectPlayerId === SEAT_B ? row.guest_state : row.host_state).energy;
      return { ...res, selected: [x.id, ...(x.costColors ?? []).map((_: unknown, k: number) => energy.at(-1 - k)).filter(Boolean)] };
    }
    const cands: string[] = i.candidates ?? [];
    const hit = names.flatMap(n => cands.filter(c => name(c).includes(n)));
    return hit.length ? { ...res, selected: [...hit, ...cands.filter(c => !hit.includes(c))].slice(0, i.maxCount ?? i.count ?? 1) } : res;
  };
  const tops = (s: PlayerState) => s.field.signi.map(z => z?.at(-1) ? baseOf(z.at(-1)!) : null);
  return { scene, plain, name, prefer, tops, byNum };
}
