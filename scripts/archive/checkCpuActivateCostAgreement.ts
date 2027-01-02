// 実カードで「提示ゲート → CPU の選択 → 支払いの検算」が通るか（第3段で載せたキーだけ）
import fs from 'fs';
import { join } from 'path';
import Papa from 'papaparse';
import type { CardData, PlayerState } from '../../src/types';
import type { CardEffect } from '../../src/types/effects';
import { mergeManualEffects } from '../../src/data/manualEffects';
import { listActivatableSigniEffects } from '../../src/screens/battle/gate/signiActivateGate';
import { listActivatableLrigEffects } from '../../src/screens/battle/gate/lrigActivateGate';
import { cpuCanAutoPayActivatedCost, pickCpuDiscardCostIndices, pickCpuUnderSelfTrashKeys, pickCpuFieldTrashZones, pickCpuTrashArtsNums, pickCpuTrashExileIndices } from '../../src/screens/battle/cpu/cpuActivate';
import { cpuCanAutoPayLrigCost } from '../../src/screens/battle/cpu/cpuLrigActivate';
import { payUnderSelfTrash } from '../../src/screens/battle/cost/underAnySigniCost';
import { payDeckTrashCost } from '../../src/screens/battle/cost/deckTrashCost';

const root = join(import.meta.dirname, '../..');
const cardMap = new Map<string, CardData>();
for (const f of [...Array.from({ length: 11 }, (_, i) => `CardData_Sheet${i + 1}.csv`), 'CardData_TK.csv']) {
  const p = join(root, 'public/data', f);
  if (!fs.existsSync(p)) continue;
  const text = fs.readFileSync(p, 'utf-8').replace(/^﻿/, '');
  const { data } = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
  for (const r of data) { const id = r.CardNum?.trim(); if (id && !cardMap.has(id)) cardMap.set(id, r as unknown as CardData); }
}
const effectsMap = new Map<string, CardEffect[]>();
for (const f of ['effects_WX.json', 'effects_WXDi.json', 'effects_WX24_26.json', 'effects_WXK.json', 'effects_misc.json']) {
  const j = JSON.parse(fs.readFileSync(join(root, 'public/data', f), 'utf-8'));
  for (const [id, effs] of Object.entries(j)) effectsMap.set(id, effs as CardEffect[]);
}
for (const [id] of cardMap) {
  const m = mergeManualEffects(id, (effectsMap.get(id) ?? []) as never[]);
  if (m.length > 0) effectsMap.set(id, m as CardEffect[]);
}

const fill = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `WD01-010#${tag}${i}`);
const mk = (o: Partial<{ signi: (string[] | null)[]; lrig: string[]; charms: (string | null)[]; virus: number[] }> = {}): PlayerState => ({
  deck: fill(20, 'd'), lrig_deck: [], hand: fill(5, 'h'), life_cloth: fill(7, 'l'),
  trash: fill(3, 't'), lrig_trash: [], energy: fill(8, 'e'), coins: 3, bonds: [],
  field: {
    lrig: o.lrig ?? [], signi: o.signi ?? [null, null, null],
    signi_down: [false, false, false], signi_frozen: [false, false, false],
    signi_charms: o.charms ?? [null, null, null], signi_virus: o.virus ?? [0, 0, 0],
    assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null, free_zone: [], signi_traps: [null, null, null],
  },
} as unknown as PlayerState);

// 🆕§5.7 `S-31` ② 第4段＝アーツとレゾナの素材（色は全部そろえる＝色指定の徴収コストで落ちないように）
const artsPool = [...cardMap.values()].filter(c => (c.Type ?? '').includes('アーツ')).slice(0, 40).map(c => c.CardNum);
const resonaNum = [...cardMap.values()].find(c => c.Type === 'レゾナ')?.CardNum ?? null;

// 🆕§5.7 `S-31` ② 第6段＝種別・色・クラスが散らばる厚い手札／トラッシュ（指定つきコストを落とさない）
const richHand = [...cardMap.values()].filter(c => c.Type === 'シグニ' || c.Type === 'スペル').slice(0, 60).map(c => c.CardNum);
const richTrash = [...cardMap.values()].filter(c => c.Type === 'シグニ' || c.Type === 'スペル').slice(60, 140).map(c => c.CardNum);
const trapNum = richHand[0] ?? null;

const KEYS = ['underSelfTrash', 'charmTrash', 'removeOppVirus', 'selfPowerDown', 'deckTrash', 'fieldBanish', 'fieldToDeckTop',
  // 🆕§5.7 `S-31` ② 第4段
  'selfToDeckBottom', 'chargeCounterRemove',
  // 🆕§5.7 `S-31` ② 第5段
  'underAnySigniTrash', 'exceed', 'multiZoneExile', 'fieldDown', 'costSubstitute',
  // 🆕§5.7 `S-31` ② 第6段
  'discardGroups', 'discardVariable', 'discardUpTo', 'handBottomDeck', 'trashExile',
  'fieldTrashGroups', 'beat_signi', 'charmTrashVariable'] as const;
let okCount = 0, ngCount = 0;
for (const [num, effs] of effectsMap) {
  const card = cardMap.get(num);
  if (!card || (card.Type !== 'シグニ' && card.Type !== 'レゾナ')) continue;
  for (const e of effs) {
    if (e.effectType !== 'ACTIVATED' || !e.cost) continue;
    const keys = KEYS.filter(k => (e.cost as Record<string, unknown>)[k] !== undefined);
    if (keys.length === 0) continue;
    // 十分に緩い盤面（下敷き2枚・チャーム3・相手ウィルス3・仲間2体）
    const my = mk({
      signi: [[`${num}#u0`, `${num}#u1`, num], [`WD01-010#z1`], [`WD01-010#z2`]],
      charms: [`WD01-010#c0`, `WD01-010#c1`, `WD01-010#c2`],
      // 🆕§5.7 `S-31` ② 第5段＝**ルリグの下**を積む（エクシードの候補が0だと提示ゲートで落ちて母集団から消える）
      lrig: ['WD01-001', 'WD01-002', 'WD01-003', 'WD01-004', 'WD01-005'],
    });
    // 🆕§5.7 `S-31` ② 第4段＝【貯菌】を積んでおく（0個だと提示ゲートで落ちて母集団から消える）
    my.field.signi_chokkin = [5, 0, 0];
    // 🆕§5.7 `S-31` ② 第6段＝手札・トラッシュを**全カードから厚く**取る（色・クラス・種別の指定つきコストが
    //   「候補が無い」で提示ゲートに落ちると、母集団から静かに消えて計器が緑に見える）。
    my.hand = richHand;
    my.trash = richTrash;
    const op = mk({ signi: [[`${num}#o0`], null, null], virus: [3, 0, 0] });
    const shown = listActivatableSigniEffects({ my, op, zoneIndex: 0, phase: 'MAIN', isMyTurn: true, effectsMap, cardMap })
      .some(x => x.effectId === e.effectId);
    const auto = cpuCanAutoPayActivatedCost(e, my, num);
    if (!auto) continue;
    const under = pickCpuUnderSelfTrashKeys({ effect: e, actor: my, sourceZone: 0, cardMap });
    const zones = pickCpuFieldTrashZones({ effect: e, actor: my, sourceZone: 0, cardMap });
    // 🆕§5.7 `S-31` ② 第6段＝手札・トラッシュから払う選択器も通す
    const hand = pickCpuDiscardCostIndices({ hand: my.hand, cost: e.cost, cardMap });
    const trashEx = pickCpuTrashExileIndices({ trash: my.trash, cost: e.cost, cardMap });
    const payable = !!under && !!zones && !!hand && !!trashEx
      && (!e.cost.underSelfTrash || !!payUnderSelfTrash(my, 0, under, e.cost.underSelfTrash.count, cardMap, e.cost.underSelfTrash.filter, e.cost.underSelfTrash.selectionConstraint))
      && (!e.cost.deckTrash || payDeckTrashCost(my, e.cost.deckTrash).state.deck.length === my.deck.length - e.cost.deckTrash);
    if (shown && !payable) { ngCount++; console.log(`🔴 提示は通るのに払えない ${num} ${e.effectId} ${keys.join('/')}`); }
    else if (shown && payable) okCount++;
  }
}
// ルリグ側
let lok = 0, lng = 0;
for (const [num, effs] of effectsMap) {
  const card = cardMap.get(num);
  if (!card || card.Type !== 'ルリグ') continue;
  for (const e of effs) {
    if (e.effectType !== 'ACTIVATED' || !e.cost) continue;
    const keys = (['fieldTrash', 'fieldBanish', 'removeOppVirus', 'exceedColors', 'deckTrash',
      // 🆕§5.7 `S-31` ② 第4段
      'fieldToLrigTrash', 'trashArtsFromLrigDeck',
      // 🆕§5.7 `S-31` ② 第5段
      'fieldDown', 'life_crash',
      // 🆕§5.7 `S-31` ② 第6段
      'discardGroups', 'trashExile', 'beat_signi', 'trapToHand'] as const).filter(k => (e.cost as Record<string, unknown>)[k] !== undefined);
    if (keys.length === 0) continue;
    const my = mk({ signi: [['WD01-010#f0'], ['WD01-010#f1'], ['WD01-010#f2']], lrig: [num], charms: ['WD01-010#c0', null, null] });
    // 🆕§5.7 `S-31` ② 第4段＝ルリグデッキに全色のアーツを積む（空だとアーツ徴収が提示ゲートで落ちる）
    my.lrig_deck = artsPool;
    my.hand = richHand;
    my.trash = richTrash;
    my.field.signi_traps = [trapNum, trapNum, trapNum];
    // レゾナを場に置く（`fieldToLrigTrash` は「レゾナ1体」を要求する）
    if (resonaNum) my.field.signi = [[resonaNum], ['WD01-010#f1'], ['WD01-010#f2']];
    const op = mk({ virus: [3, 0, 0] });
    const shown = listActivatableLrigEffects({ my, op, phase: 'MAIN', effectsMap, cardMap, blockedSelf: new Set<string>() })
      .some(x => x.effectId === e.effectId);
    if (!cpuCanAutoPayLrigCost(e)) continue;
    const zones = pickCpuFieldTrashZones({ effect: e, actor: my, sourceZone: null, cardMap });
    const arts = pickCpuTrashArtsNums({ effect: e, actor: my, cardMap });
    // 🆕§5.7 `S-31` ② 第6段
    const handLg = pickCpuDiscardCostIndices({ hand: my.hand, cost: e.cost, cardMap });
    const trashExLg = pickCpuTrashExileIndices({ trash: my.trash, cost: e.cost, cardMap });
    if (shown && (!zones || !arts || !handLg || !trashExLg)) { lng++; console.log(`🔴 ルリグ：提示は通るのに払えない ${num} ${e.effectId} ${keys.join('/')}`); }
    else if (shown && zones && arts && handLg && trashExLg) lok++;
  }
}
console.log(`場のシグニ：提示も支払いも通った ${okCount} / 食い違い ${ngCount}`);
console.log(`ルリグ　　：提示も支払いも通った ${lok} / 食い違い ${lng}`);
