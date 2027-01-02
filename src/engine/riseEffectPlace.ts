import { openSigniZones } from '../screens/battle/gate/signiZoneBlock';
import { clearSigniMarks } from './signiZoneMove';
import { hasRiseIcon } from '../utils/riseIcon';
import type { CardData, PlayerState } from '../types';
import type { SimultaneousPlacement } from '../types/effects';
import { cloneAcceSlots } from '../utils/acce';
import { cardOf, getRiseRequirement, matchesRiseFilter, riseFieldTotal, type RiseRequirement } from './execUtils';
import {
  canPayRiseMaterials, riseFieldOptions, riseMaterialOptions, validateRiseField, type RiseFieldItem,
} from '../screens/battle/play/riseSummon';

/**
 * 🆕2026-12-05 §5.3 `O-584`＝**効果で【ライズ】のシグニを場に出すときの置き方**（公式FAQ `WX15-005`＝効果で出すときもライズの条件は無視できない）。
 *
 * ■ 単体ライズ（場のシグニ1体の上に置く）は `riseOnto` のゾーン選択だけで足りる（2026-12-04）。
 * ■ ここが扱うのは**複合条件**の13枚＝①場のシグニ2〜3体の上（`WX16-027` ほか9枚）
 *   ②トラッシュ／エナのカードを下に重ねる（`WXEX1-35`・`WXK05-035`・`WXDi-P06-034`・`WXDi-P15-048`）。
 *   🔴旧＝置き先0＝**効果では一切出せない**扱いにしていた。
 * ⚠**判定は手札からのライズ（`riseSummon.ts`）と同じ関数**を通す（別に書くと「手では出せるのに効果では出せない」が割れる）。
 * ⚠**出すカード自身は材料にしない**（トラッシュから出す《紅将姫　クーフーリン》が自分を下に重ねない）。
 */

/**
 * 🔴2026-12-26（公式FAQ `WX20-001`・`WX24-P4-010`・`WX16-Re20`・十字の炎槍　サナユキ）＝**同時に場に出すシグニどうしは、互いの置き場の条件にならない**
 *   ＝①【ライズ】の下に置けるのは、出す前から場にいたシグニだけ ②ライズで空いたシグニゾーンにも、同時に出す残りは置けない
 *   ③一緒に出すカードは、ライズの下に重ねる材料にならない。
 *   🔴旧＝1枚ずつ順に置いていた＝空の場に2枚出すと、2枚目が1枚目の上にライズできた。
 */
export function simultaneousStartOf(state: PlayerState, nums: readonly string[], cardMap: Map<string, CardData>): SimultaneousPlacement {
  return { nums: [...nums], tops: [0, 1, 2].map(zi => state.field.signi[zi]?.at(-1) ?? null), open: openSigniZones(state, cardMap) };
}

/** ライズの判定に使う盤面＝出し始めてから変わったゾーンのシグニと、一緒に出すカードを除いたもの。 */
export function simultaneousRiseView(state: PlayerState, start: SimultaneousPlacement | undefined): PlayerState {
  if (!start) return state;
  return {
    ...state, trash: state.trash.filter(n => !start.nums.includes(n)), energy: state.energy.filter(n => !start.nums.includes(n)),
    field: { ...state.field, signi: state.field.signi.map((st, zi) => (zi < 3 && (st?.at(-1) ?? null) !== start.tops[zi] ? null : st)) as PlayerState['field']['signi'] },
  };
}

/** 同時に出す残りを置けるゾーンだけ（空きゾーン＝出す前から空いていた所／シグニの上＝出す前からいたシグニ）。 */
export function simultaneousZones(state: PlayerState, zones: number[], start: SimultaneousPlacement | undefined): number[] {
  if (!start) return zones;
  return zones.filter(zi => {
    const top = state.field.signi[zi]?.at(-1) ?? null;
    return top === null ? start.open.includes(zi) : top === start.tops[zi];
  });
}

/** 出すカードを領域から抜いた盤面（材料の判定はこれで行う）。 */
const withoutCard = (s: PlayerState, cardNum: string): PlayerState => ({
  ...s, trash: s.trash.filter(x => x !== cardNum), energy: s.energy.filter(x => x !== cardNum),
});

export function riseRequirementOfCard(cardNum: string, cardMap: Map<string, CardData>): RiseRequirement | null | 'none' {
  const card = cardOf(cardMap, cardNum);
  if (!hasRiseIcon(card)) return 'none';
  return getRiseRequirement(card?.EffectText ?? '');
}

/** 単体ライズ（場のシグニ1体の上に置くだけ）か。 */
export function isSimpleRise(req: RiseRequirement): boolean {
  return req.materials.length === 0 && req.base.kind === 'field' && riseFieldTotal(req.base) === 1;
}

/** 配置先 `zone` を含む「場のシグニ N体」の割り当て（ゾーンの組ごとに1つ）。 */
export function riseFieldSetsWith(my: PlayerState, req: RiseRequirement, zone: number, cardMap: Map<string, CardData>): number[][] {
  if (req.base.kind !== 'field') return [];
  const groups = req.base.groups;
  const need: number[] = [];
  groups.forEach((g, gi) => { for (let k = 0; k < g.count; k++) need.push(gi); });
  const options = groups.map(g => riseFieldOptions(my, g, cardMap));
  const sets = new Map<string, number[]>();
  const chosen: RiseFieldItem[] = [];
  const used = new Set<number>();
  const walk = (i: number): void => {
    if (i === need.length) {
      if (used.has(zone) && validateRiseField(my, req, chosen, cardMap)) {
        const zs = chosen.map(c => c.zoneIndex).sort((a, b) => a - b);
        sets.set(zs.join(','), zs);
      }
      return;
    }
    for (const zi of options[need[i]]) {
      if (used.has(zi)) continue;
      used.add(zi); chosen.push({ zoneIndex: zi, group: need[i] });
      walk(i + 1);
      used.delete(zi); chosen.pop();
    }
  };
  walk(0);
  return [...sets.values()];
}

/**
 * 効果で出すときの置き先ゾーン（`null`＝【ライズ】を持たない／空＝場に出せない）。
 * 場のシグニ N体型＝条件を満たす組に入るゾーン／空きゾーン型＝空いているシグニゾーン／それ以外＝条件を満たすシグニのゾーン。
 */
export function riseDestZonesForEffect(cardNum: string, state: PlayerState, cardMap: Map<string, CardData>): number[] | null {
  const req = riseRequirementOfCard(cardNum, cardMap);
  if (req === 'none') return null;
  if (!req) return [];
  const my = withoutCard(state, cardNum);
  if (req.materials.length > 0 && !canPayRiseMaterials(my, req, cardMap)) return [];
  if (req.base.kind === 'empty') return openSigniZones(my, cardMap);
  if (riseFieldTotal(req.base) === 1) {
    const filter = req.base.groups[0].filter;
    return [0, 1, 2].filter(zi => {
      const top = my.field.signi[zi]?.at(-1);
      return !!top && matchesRiseFilter(top, filter, cardMap);
    });
  }
  return [0, 1, 2].filter(zi => riseFieldSetsWith(my, req, zi, cardMap).length > 0);
}

/** その材料枠でいま選べるカード（`taken` は先の枠で選んだもの）。 */
export function riseMaterialCandidates(
  state: PlayerState, req: RiseRequirement, group: number, taken: readonly string[], cardMap: Map<string, CardData>,
): string[] {
  const spec = req.materials[group];
  const zone = spec.from === 'trash' ? state.trash : state.energy;
  return riseMaterialOptions(state, spec, cardMap).map(i => zone[i]).filter(c => !taken.includes(c));
}

const levelOf = (n: string, cardMap: Map<string, CardData>) => parseInt(cardOf(cardMap, n)?.Level ?? '', 10) || 0;

/** 選んだ材料が枠の条件（枚数・レベル相異）を満たすか。 */
export function riseMaterialPickValid(
  picked: readonly string[], cands: readonly string[], req: RiseRequirement, group: number, cardMap: Map<string, CardData>,
): boolean {
  const spec = req.materials[group];
  if (picked.length !== spec.count || new Set(picked).size !== picked.length) return false;
  if (!picked.every(c => cands.includes(c))) return false;
  if (spec.distinctLevel && new Set(picked.map(c => levelOf(c, cardMap))).size !== picked.length) return false;
  return true;
}

/** 決定論の材料選び（自動配置用）＝候補の先頭から（「それぞれレベルの異なる」はレベルごとに1枚）。 */
export function autoRiseMaterialPick(cands: readonly string[], req: RiseRequirement, group: number, cardMap: Map<string, CardData>): string[] | null {
  const spec = req.materials[group];
  const out: string[] = [];
  const levels = new Set<number>();
  for (const c of cands) {
    if (out.length >= spec.count) break;
    if (spec.distinctLevel) { const lv = levelOf(c, cardMap); if (levels.has(lv)) continue; levels.add(lv); }
    out.push(c);
  }
  return out.length === spec.count ? out : null;
}

/** 自動配置用の置き方（場のシグニの組と材料）。満たせなければ null。 */
export function autoRisePlan(state: PlayerState, cardNum: string, zone: number, cardMap: Map<string, CardData>): { fieldZones: number[]; materials: string[] } | null {
  const req = riseRequirementOfCard(cardNum, cardMap);
  if (!req || req === 'none') return null;
  const my = withoutCard(state, cardNum);
  let fieldZones = [zone];
  if (req.base.kind === 'field' && riseFieldTotal(req.base) >= 2) {
    const sets = riseFieldSetsWith(my, req, zone, cardMap);
    if (sets.length === 0) return null;
    fieldZones = sets[0];
  }
  const materials: string[] = [];
  for (let g = 0; g < req.materials.length; g++) {
    const pick = autoRiseMaterialPick(riseMaterialCandidates(my, req, g, materials, cardMap), req, g, cardMap);
    if (!pick) return null;
    materials.push(...pick);
  }
  return { fieldZones, materials };
}

/**
 * 複合ライズの配置（手札からのライズ `performSummonSigni` と同じ積み方）＝
 * 潰すゾーンのスタック（配置先が一番下）→ 下に重ねる材料 → このカード。潰した他のゾーンは空にし、
 * 付随状態（ダウン・凍結）を落とし、チャーム・アクセはトラッシュ、【ソウル】はルリグトラッシュへ。
 */
export function placeRiseComplex(state: PlayerState, zone: number, cardNum: string, fieldZones: readonly number[], materials: readonly string[]): PlayerState {
  const fold = [zone, ...fieldZones.filter(z => z !== zone).sort((a, b) => a - b)];
  const signi = [...state.field.signi] as (string[] | null)[];
  const under = fold.flatMap(z => state.field.signi[z] ?? []);
  signi[zone] = [...under, ...materials, cardNum];
  for (const z of fold) if (z !== zone) signi[z] = null;
  const down = [...(state.field.signi_down ?? [false, false, false])];
  const frozen = [...(state.field.signi_frozen ?? [false, false, false])];
  const charms = [...(state.field.signi_charms ?? [null, null, null])];
  const acce = cloneAcceSlots(state.field);
  const soul = [...(state.field.signi_soul ?? [null, null, null])];
  const toTrash: string[] = [];
  const toLrigTrash: string[] = [];
  for (const z of fold) {
    down[z] = false; frozen[z] = false;
    if (charms[z]) { toTrash.push(charms[z]!); charms[z] = null; }
    if (acce[z]) { toTrash.push(...acce[z]!); acce[z] = null; }
    if (soul[z]) { toLrigTrash.push(soul[z]!); soul[z] = null; }
  }
  const mat = new Set(materials);
  return {
    ...state,
    field: { ...clearSigniMarks(state.field, ...fold), signi, signi_down: down, signi_frozen: frozen, signi_charms: charms, signi_acce: acce, signi_soul: soul },
    trash: [...state.trash.filter(x => !mat.has(x)), ...toTrash],
    energy: state.energy.filter(x => !mat.has(x)),
    lrig_trash: toLrigTrash.length ? [...(state.lrig_trash ?? []), ...toLrigTrash] : state.lrig_trash,
  };
}

/**
 * 🆕2026-12-21（公式FAQ `WX15-005`＝《サンゾウ》の上に《オダノブ》を効果でライズする）＝
 * **効果で場に出た【ライズ】のシグニ `riser` にライズされたシグニ**（下敷き）を盤面差分から取る。
 * 単体ライズ＝すぐ下の1枚（同じ解決の中で出たばかりのシグニでもよい）／複合＝直前に場のシグニだったカード（トラッシュ・エナの材料は数えない）。
 */
export function risenBasesOf(before: PlayerState, after: PlayerState, riser: string, cardMap: Map<string, CardData>): string[] {
  const req = riseRequirementOfCard(riser, cardMap);
  if (!req || req === 'none') return [];
  const under = after.field.signi.find(z => z?.at(-1) === riser)?.slice(0, -1) ?? [];
  if (isSimpleRise(req)) return under.slice(-1);
  const tops = new Set(before.field.signi.map(z => z?.at(-1)).filter((n): n is string => !!n));
  return under.filter(n => tops.has(n));
}
