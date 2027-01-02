// 【グロウ】条件の抽出・評価・グロウ時追加効果。BattleScreen.tsx から Stage 0 で抽出。
import type { PlayerState, CardData } from '../../../types';
import type { CardEffect, StubAction } from '../../../types/effects';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';
import { splitColors } from '../../../engine/execUtils';
import { toHalfWidth } from '../battleUtils';
import { divertRestrictedEnergyPlacements, keySlotCardNums } from '../../../engine/effectEngine';
import { recordEnergyPlacements } from '../../../engine/energyPlacement';
import { removeKeyToLrigTrash } from '../rules/keyZone';


// アクション木（SEQUENCE/CONDITIONAL等のネスト）から GROW_FREE を再帰探索する。
export function findGrowFreeAction(action: unknown): import('../../../types/effects').GrowFreeAction | null {
  if (!action || typeof action !== 'object') return null;
  const a = action as Record<string, unknown>;
  if (a.type === 'GROW_FREE') return a as unknown as import('../../../types/effects').GrowFreeAction;
  for (const key of ['steps', 'then', 'else', 'action', 'choices'] as const) {
    const v = a[key];
    if (Array.isArray(v)) {
      for (const item of v) { const found = findGrowFreeAction(item); if (found) return found; }
    } else if (v) {
      const found = findGrowFreeAction(v); if (found) return found;
    }
  }
  return null;
}

// EffectText から【グロウ】条件テキストを抽出（次の【】の手前まで）
export function extractGrowCondition(effectText?: string): string | null {
  const m = effectText?.match(/【グロウ】([^【]*)/);
  return m ? m[1].trim() : null;
}

// 【グロウ】条件を評価する。認識できないテキスト（グロウ効果など）は true（条件なし）扱い
export function checkGrowCondition(
  cond: string | null,
  myState: PlayerState,
  currentLrig: CardData | undefined,
  cardMap: Map<string, CardData>,
): boolean {
  if (!cond) return true;

  const currentLrigName = currentLrig?.CardName;

  // ライフクロスが○枚以下
  let m = cond.match(/あなたのライフクロスが([０-９\d]+)枚以下/);
  if (m) return myState.life_cloth.length <= parseInt(toHalfWidth(m[1]));

  // ライフクロスが○枚である（PR-461等）
  m = cond.match(/あなたのライフクロスが([０-９\d]+)枚である/);
  if (m) return myState.life_cloth.length === parseInt(toHalfWidth(m[1]));

  // センタールリグがカード名に《X》を含む（CardClass が混在する遊月・肆などでも正確に判定）
  m = cond.match(/あなたのセンタールリグがカード名に《([^》]+)》を含む/);
  if (m) return !!(currentLrigName?.includes(m[1]));

  // トラッシュに○の色のカードが○枚以上ある
  m = cond.match(/あなたのトラッシュに([^\s]+?)のカードが([０-９\d]+)枚以上/);
  if (m) {
    const [, color, nStr] = m;
    const n = parseInt(toHalfWidth(nStr));
    const count = myState.trash.filter(num => cardMap.get(num)?.Color?.includes(color)).length;
    return count >= n;
  }

  // エナゾーンにあるカードが持つ色が○種類以上
  m = cond.match(/あなたのエナゾーンにあるカードが持つ色が([０-９\d]+)種類以上/);
  if (m) {
    const needed = parseInt(toHalfWidth(m[1]));
    const wixossColors = ['白', '赤', '青', '緑', '黒'];
    const colorSet = new Set<string>();
    for (const num of myState.energy) {
      const card = cardMap.get(num);
      for (const c of wixossColors) {
        if (card?.Color?.includes(c)) colorSet.add(c);
      }
    }
    return colorSet.size >= needed;
  }

  // ○かつ○のルリグ（グロウ元ルリグが指定された複数色を持つ必要がある）
  m = cond.match(/([白赤青緑黒])かつ([白赤青緑黒])のルリグ/);
  if (m) {
    const lrigColor = currentLrig?.Color ?? '';
    return lrigColor.includes(m[1]) && lrigColor.includes(m[2]);
  }

  // ルリグデッキのルリグを除外する／下に置く・場のキーを下に置く＝払えるだけの候補があるか（候補は `growCardPickOf` 1本）
  const pick = growCardPickOf(cond, myState, cardMap);
  if (pick) return pick.candidates.length >= pick.count;

  // 認識できないパターン → 条件なし扱い（WXEX1-20の不正テキスト等）
  return true;
}

/** 【グロウ】条件で動かすカードの選択（`growCardPickOf`）。 */
export interface GrowCardPick {
  source: 'lrig_deck' | 'key';
  dest: 'excluded' | 'under_center';
  count: number;
  /** 選べるカード（自動で選ぶときの優先順＝レベルの低い順）。 */
  candidates: string[];
  label: string;
}

/**
 * 🆕2026-12-24（報告 c9dc453d）＝【グロウ】条件で**どのカードを**除外する／下に置くかの候補。提示の可否・選択画面・支払いが同じ関数を読む。
 * 🔴旧＝ルリグデッキの先頭から自動で選んでいた（`PR-469`・`WX05-001`・`WX09-001`・`WXEX2-84`・`WX25-P3-015`・`WXEX2-03`）。
 * ⚠`state` はグロウ先を除いた後のもの（`withoutGrowTarget`）を渡す＝グロウ先自身は数えない。
 */
export function growCardPickOf(growCond: string | null, state: PlayerState, cardMap: Map<string, CardData>): GrowCardPick | null {
  if (!growCond) return null;
  const classesOf = (id: string): string[] => (cardOf(cardMap, id)?.CardClass ?? '').split(/[/／]/).map(c => c.trim());
  const levelOf = (id: string): number => parseInt(cardOf(cardMap, id)?.Level ?? '') || 0;
  const lrigs = (ok: (classes: string[]) => boolean): string[] => state.lrig_deck
    .filter(id => (cardOf(cardMap, id)?.Type ?? '').includes('ルリグ') && ok(classesOf(id)))
    .map((id, i) => ({ id, i })).sort((a, b) => levelOf(a.id) - levelOf(b.id) || a.i - b.i).map(x => x.id);

  let m = growCond.match(/あなたのルリグデッキから(?:＜([^＞]+)＞ではない、)?＜([^＞]+)＞か＜([^＞]+)＞のルリグ１枚(?:を公開し、それ)?をあなたのセンタールリグの下に置く/);
  if (m) {
    const [, excludeRaw, class1, class2] = m;
    const exclude = excludeRaw ? excludeRaw.split(/[／/]/).map(c => c.trim()) : [];
    return {
      source: 'lrig_deck', dest: 'under_center', count: 1, label: 'センタールリグの下に置くルリグを選択',
      candidates: lrigs(cs => (cs.includes(class1) || cs.includes(class2)) && !(exclude.length > 0 && exclude.every(e => cs.includes(e)))),
    };
  }
  m = growCond.match(/あなたのルリグデッキにある＜([^＞]+)＞のルリグ([０-９\d]+)枚をゲームから除外する/);
  if (m) {
    const cls = m[1];
    return {
      source: 'lrig_deck', dest: 'excluded', count: parseInt(toHalfWidth(m[2])), label: `ゲームから除外する＜${cls}＞のルリグを選択`,
      candidates: lrigs(cs => cs.includes(cls)),
    };
  }
  m = growCond.match(/あなたの場にあるカード名に《([^》]+)》か《([^》]+)》を含むキー１枚をあなたのセンタールリグの下に置く/);
  if (m) {
    const [, name1, name2] = m;
    // 🔴2026-12-12＝増設枠のキーも（旧＝メイン枠だけ・名前の合わないメイン枠のキーがあると増設枠を見なかった）。
    return {
      source: 'key', dest: 'under_center', count: 1, label: 'センタールリグの下に置くキーを選択',
      candidates: keySlotCardNums(state).filter(k => { const n = cardOf(cardMap, k)?.CardName ?? ''; return n.includes(name1) || n.includes(name2); }),
    };
  }
  // 🔴2026-12-26（`WXK05-001`・公式FAQ）＝《一途の巫女　ユキ》は**キー**。旧＝センター・アシストのルリグだけを見ていた＝一度もグロウできなかった。
  m = growCond.match(/あなたの場にある《([^》]+)》をあなたのセンタールリグの下に置く/);
  if (m) {
    const name = m[1];
    return {
      source: 'key', dest: 'under_center', count: 1, label: 'センタールリグの下に置くキーを選択',
      candidates: keySlotCardNums(state).filter(k => cardOf(cardMap, k)?.CardName === name),
    };
  }
  return null;
}

/** グロウ先を1枚だけルリグデッキから除いた盤面（【グロウ】条件の候補にグロウ先自身を数えないため）。 */
export function withoutGrowTarget(state: PlayerState, growCardNum: string): PlayerState {
  const i = state.lrig_deck.findIndex(id => getCardNum(id) === getCardNum(growCardNum));
  return i < 0 ? state : { ...state, lrig_deck: state.lrig_deck.filter((_, k) => k !== i) };
}

// グロウ時の追加効果を実行する（ルリグデッキから置く・除外する等）
export function applyGrowEffect(
  growCond: string | null,
  state: PlayerState,
  cardMap: Map<string, CardData>,
  /** 人間が選んだカード（省略・不足は候補の優先順で補う＝CPU）。 */
  picks: string[] = [],
): { state: PlayerState; log: string | null } {
  const pick = growCardPickOf(growCond, state, cardMap);
  if (pick) {
    const chosen = [...new Set(picks.filter(n => pick.candidates.includes(n)))].slice(0, pick.count);
    for (const n of pick.candidates) if (chosen.length < pick.count && !chosen.includes(n)) chosen.push(n);
    if (chosen.length < pick.count) return { state, log: null };
    const names = chosen.map(n => `《${cardOf(cardMap, n)?.CardName ?? n}》`).join('');
    const field = pick.source === 'key' ? chosen.reduce((f, n) => removeKeyToLrigTrash(f, [], n).field, state.field) : state.field;
    const base: PlayerState = { ...state, field, lrig_deck: state.lrig_deck.filter(n => !chosen.includes(n)) };
    return pick.dest === 'excluded'
      ? { state: { ...base, excluded: [...(base.excluded ?? []), ...chosen] }, log: `グロウ条件：ルリグデッキの${names}をゲームから除外した` }
      // 「下に置く」= スタックの最下部
      : { state: { ...base, field: { ...field, lrig: [...chosen, ...field.lrig] } }, log: `グロウ条件：${names}をセンタールリグの下に置いた` };
  }

  return { state, log: null };
}

/**
 * いま有効な「追加で得たルリグタイプ」（§6.4 O-3）。
 *
 * 恒久版（`lrig_gained_types`＝`ALL_CENTER_LRIG_GAIN_TYPE_GAME_WIDE`）と期間つき版
 * （`lrig_gained_types_timed`＝`GAIN_LRIG_TYPE`）を**1つの funnel** にまとめる。
 * ⚠軸ごとに読み手を増やさない＝「片方の軸しか見ないゲート」が生まれて無言ですり抜ける。
 */
export function activeGainedLrigTypes(state: Pick<PlayerState, 'lrig_gained_types' | 'lrig_gained_types_timed'>): string[] {
  const out = [...(state.lrig_gained_types ?? [])];
  for (const g of state.lrig_gained_types_timed ?? []) {
    if (g.turnsRemaining > 0 && !out.includes(g.lrigType)) out.push(g.lrigType);
  }
  return out;
}

/**
 * センタールリグの**実効ルリグタイプ**＝印刷 CardClass ＋ 追加で得たタイプ（`/` 連結）。
 * ⚠`lrigClassesCompatible` も `meetsRestriction` も `/` で split するので、この1本で両方に効く。
 */
export function effectiveLrigClass(
  state: Pick<PlayerState, 'lrig_gained_types' | 'lrig_gained_types_timed'>,
  printedClass: string | undefined,
): string {
  const gained = activeGainedLrigTypes(state).filter(t => !t.startsWith('__'));
  const base = (printedClass ?? '').trim();
  if (gained.length === 0) return base;
  const parts = base ? base.split(/[/／]/).map(s => s.trim()).filter(Boolean) : [];
  for (const g of gained) if (!parts.includes(g)) parts.push(g);
  return parts.join('/');
}

// ルリグのグロウ互換性チェック: CardClass に共通する名前（"/"区切り、全角"／"もあり）が1つでもあれば true
/**
 * 🆕**§5.3 `O-278`（2026-09-08）＝無料グロウの権利がこの候補に効くか。**
 *
 * 🔴**`free_grow_this_turn === true` で判定してはいけない**＝範囲つきの権利（`{sameLrigTypeExact:true}`）が
 *   丸ごと落ちて「無料にならない」に倒れる。逆に範囲を見ずに truthy 判定だけすると
 *   `WX03-024-BURST` が**次の自分ターンの全グロウを無料**にする（この軸を足す前の実際の挙動）。
 * 🔑「**完全に同一のルリグタイプ**」＝集合が一致すること（`lrigClassesCompatible` の「1つでも重なる」より狭い）。
 *   例＝センターが `リメンバ/ピルルク` のとき `ピルルク` は**同一ではない**（重なりはあるので通常グロウは可）。
 * ⚠実機の返済は `V-183`（`scripts/browser/verifyBattleDrive.mjs`）＝**エナ0枚で押せるか**で観測する。
 */
export function freeGrowAppliesTo(
  entitlement: boolean | { sameLrigTypeExact: true } | undefined,
  currentLrigClass: string | undefined,
  candidateClass: string | undefined,
): boolean {
  if (!entitlement) return false;
  if (entitlement === true) return true;
  const split = (s: string | undefined) =>
    new Set((s ?? '').split(/[/／]/).map(x => x.trim()).filter(Boolean));
  const from = split(currentLrigClass);
  const to = split(candidateClass);
  if (from.size === 0 || from.size !== to.size) return false;
  for (const c of from) if (!to.has(c)) return false;
  return true;
}

export function lrigClassesCompatible(fromClass: string, toClass: string): boolean {
  const fromSet = new Set(fromClass.split(/[/／]/).map(s => s.trim()).filter(Boolean));
  return toClass.split(/[/／]/).map(s => s.trim()).some(c => fromSet.has(c));
}

/** 候補ルリグ自身が宣言する「このルリグへのグロウ時はルリグタイプを無視」を読む。 */
export function ignoresLrigTypeForGrow(cardNum: string, effectsMap: Map<string, CardEffect[]>): boolean {
  return (effectsMap.get(getCardNum(cardNum)) ?? []).some(effect => {
    if (effect.effectType !== 'CONTINUOUS') return false;
    const action = effect.action as unknown as { type?: string; actionId?: string };
    return action.type === 'BLOCK_ACTION' && action.actionId === 'IGNORE_LRIG_TYPE';
  });
}

// カードの Restriction チェック: "-" または空なら常に使用可。
// それ以外は「〇〇限定」形式で、現在ルリグの CardClass（"/"区切り）に含まれる名前が
// Restriction 文字列中に存在すれば使用可。
// 例: Restriction="タマ限定", lrigClass="タマ" → true
//     Restriction="タマ限定", lrigClass="タマ/イオナ" → true
//     Restriction="タマ限定", lrigClass="花代" → false
/**
 * 🆕**§5.3 `O-226`（2026-09-04）＝「宣言したシグニ」への2つの恒久宣言の**読み手**。
 *
 * 原文＝「無色ではないシグニのカード名１つを**宣言する**。このゲームの間、あなたのメインデッキと手札と
 * 場にある**宣言したシグニの基本レベルは０になり**、あなたは**宣言したシグニを限定条件を無視して場に出せる**」
 * （`WXK09-001-E3`）。
 *
 * 🔴**`game_declared_signi_level_zero` / `game_declared_signi_ignore_restriction` には
 *   読み手が1人もいなかった**（`npm run census:deadstate` で検出）＝宣言だけ立って盤面は動かない真 no-op。
 * 🔑**宣言した名前そのものは `declared_card_name` に保存済み**（`STUB{DECLARE_CARD_NAME}`）＝
 *   足りなかったのは「その名前と突き合わせて読む側」だけだった。
 * ⚠**名前が一致したときだけ**効く（フラグだけ見ると**全シグニ**がレベル0＆限定無視になる＝過剰実行）。
 */
// 🆕**2026-09-18（`O-534`）に実装を `src/engine/declaredSigni.ts` へ移した**＝
//   配置レベル制限（`R-48`①）を engine 側でも見るようになったため（engine は `src/screens/` を import できない）。
//   ここは互換のための re-export＝**判定は1本**。
export { declaredSigniOverride } from '../../../engine/declaredSigni';

/**
 * 限定条件（「〜限定」）を満たすか。**限定条件の判定はすべてここを通る**（召喚・アーツ・スペル・カットイン・ルール処理・CPU）。
 * 🔴2026-10-24＝**全角・半角を揃えて比べる**（NFKC）。旧＝そのまま比べていた＝カードの限定は全角「ＬｏＶ限定」（21枚）・
 *   ルリグのクラスは半角「LoV」＝**優羽莉のデッキで「ＬｏＶ限定」が召喚もアーツも使えず、場に出てもルール処理でトラッシュされた**。
 *   同じ形＝「？限定」（《紡槍　アークエナジェ》）と《紡ぐ者》のクラス「?」。自己対戦の生成デッキに1枚も入らないことで見つけた。
 */
export function meetsRestriction(restriction: string, lrigClass: string, ignoreRestriction = false): boolean {
  if (ignoreRestriction || !restriction || restriction === '-') return true;
  const r = restriction.normalize('NFKC');
  return lrigClass.split(/[/／]/).map(s => s.trim().normalize('NFKC')).some(cls => r.includes(cls));
}


/**
 * センターグロウの**候補ルリグ**（§8／§6.4 `O-1` (d)）。
 *
 * ⚠**必ず人間のグロウ候補一覧と CPU の候補フィルタの両方から同じ関数を呼ぶこと**
 * （`signiActivateGate.ts` / `artsUseGate.ts` と同じ規律）。写経すると
 * 「人間には出ないのに CPU はグロウできる」（またはその逆）という無言のズレになる。
 *
 * ⚠**ここは「レベル・クラス・【グロウ】条件・色制限」だけ**＝**コストの支払い可否は含めない**
 * （人間UIは払えない候補もグレーで出すため）。CPU 側は呼び出し元で `canAffordGrowCost` を重ねる。
 */
export function listGrowCandidates(p: {
  my: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  /** `'same'`＝ゲット・グロウ等の横グロウ（現センターと同レベル）。`'plus1'`／`'plus1_paid'`／`null`＝通常のレベル+1。 */
  freeGrowFilter?: 'same' | 'plus1' | 'plus1_paid' | null;
  /**
   * 🆕**グロウ先をカード名で限定する**（2026-09-13・§5.3 `O-345`・`WX19-007-E2`
   * 「あなたのルリグデッキから《炎・タマヨリヒメ・伍》か《炎・タマヨリヒメ・伍改》に」）。
   * ⚠**レベル・クラス・【グロウ】条件の判定は据え置いたまま重ねる**（名前限定は追加の絞りであって置換ではない）。
   * 省略時は従来どおり限定なし。
   */
  restrictNames?: string[] | null;
}): CardData[] {
  const { my, cardMap, effectsMap } = p;
  const currentLrigNum = my.field.lrig.at(-1) ?? null;
  const currentLrig = currentLrigNum ? cardMap.get(currentLrigNum) ?? null : null;
  const currentLevel = currentLrig ? parseInt(currentLrig.Level) || 0 : 0;
  // 現在のルリグのグロウ色制限（「このルリグは〜のルリグにしかグロウできない」）
  const colorRestrict = currentLrig?.EffectText?.match(/このルリグは(.+?)の?ルリグにしかグロウできない/)?.[1] ?? null;
  const restrictSet = p.restrictNames?.length ? new Set(p.restrictNames) : null;
  return my.lrig_deck
    .filter((num, i, arr) => arr.indexOf(num) === i)
    .map(num => cardOf(cardMap, num))
    .filter((c): c is CardData =>
      !!c &&
      c.Type === 'ルリグ' &&
      // 🆕名前限定（§5.3 `O-345`）＝**他の判定を緩めずに重ねる**。
      (!restrictSet || restrictSet.has(c.CardName)) &&
      (p.freeGrowFilter === 'same'
        ? parseInt(c.Level) === currentLevel
        : parseInt(c.Level) === currentLevel + 1 ||
          // 🆕§5.3 `O-549`（`PR-477`③）＝レベル `fromLevel` のセンターは完全に同一のルリグタイプへレベルを無視してグロウできる。
          (!!my.grow_ignore_level_this_turn && !!currentLrig && currentLevel === my.grow_ignore_level_this_turn.fromLevel
            && freeGrowAppliesTo({ sameLrigTypeExact: true }, currentLrig.CardClass, c.CardClass)) ||
          // GROW_FROM_LEVEL0: このルリグはレベル0からグロウできる
          (currentLevel === 0 && (effectsMap.get(c.CardNum) ?? []).some(e =>
            e.effectType === 'CONTINUOUS' &&
            (e.action as StubAction).type === 'STUB' &&
            (e.action as StubAction).id === 'GROW_FROM_LEVEL0',
          ))) &&
      // CardClass 互換チェック。⚠実効クラス＝印刷クラス＋**追加で得たルリグタイプ**（§6.4 O-3）。
      (!currentLrig || ignoresLrigTypeForGrow(c.CardNum, effectsMap)
        || lrigClassesCompatible(effectiveLrigClass(my, currentLrig.CardClass), c.CardClass)) &&
      // 【グロウ】条件（ライフクロス枚数・カード名・トラッシュ色数・エナ色種数・複数色制限）
      checkGrowCondition(extractGrowCondition(c.EffectText), withoutGrowTarget(my, c.CardNum), currentLrig ?? undefined, cardMap) &&
      // グロウ色制限（「青かつ黒のルリグにしかグロウできない」等）
      // 🔴**Color 列は「赤緑」のような連結形式**（区切り文字は入らない）＝2026-08-19 続き567 まで
      //   `split(/[・,、]/)` で読んでおり `['赤緑']` になっていたため、**条件を満たす札まで弾いて
      //   「どのルリグにもグロウできない」**（過剰制限）になっていた。色の分解は `splitColors` 1本に寄せる。
      (!colorRestrict || (() => {
        // 🆕§5.3 `O-564`（2026-12-03）＝名前で限る形（`WX17-002`「カード名に《アロス》を含むルリグにしかグロウできない」）。
        //   🔴旧実装は正規表現が「〜**の**ルリグ」しか拾わず、「含む**ルリグ**」（「の」が無い）では制限ごと無視していた
        //   ＝**名前に《アロス》を含まない Lv5（`WX05-003` コード・ピルルク ＡＣＲＯ）にもグロウできた**。
        const nameIncl = colorRestrict.match(/カード名に《([^》]+)》を含む/)?.[1];
        if (nameIncl) return c.CardName.includes(nameIncl);
        const colors = colorRestrict.split(/かつ|と/).map(x => x.trim()).filter(Boolean);
        const cColors = splitColors(c.Color);
        return colors.every(col => cColors.includes(col));
      })())
    );
}

/** 「グロウできない」を受けているか（効果によるグロウも、アシストルリグのグロウもできない＝公式FAQ `WX10-011`。グロウフェイズのスキップは含まない）。 */
export const growForbidden = (s: PlayerState): boolean => !!s.no_grow || !!s.blocked_actions?.includes('GROW');

/** ピースを裏返した面（`backNum`）へグロウできるか＝通常のグロウの条件が要る（公式FAQ `WXDi-P13-003A`・`WXDi-P16-001A`）。 */
export function canFlipGrowTo(my: PlayerState, backNum: string, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>): boolean {
  return !growForbidden(my) && listGrowCandidates({ my: { ...my, lrig_deck: [backNum] }, cardMap, effectsMap }).length > 0;
}

/** グロウが**いま封じられていないか**（静的封じ＋CONTINUOUS＋`no_grow`＋消化済み）。 */
export function canGrowNow(my: PlayerState, blockedSelf: Set<string>): boolean {
  if (my.actions_done?.includes('GROW')) return false;
  if (my.blocked_actions?.includes('GROW')) return false;
  if (blockedSelf.has('GROW')) return false;
  // 🆕2026-12-07＝グロウフェイズをスキップしている（`GROW_PHASE`）なら、そのフェイズのグロウも無い。
  if (my.blocked_actions?.includes('GROW_PHASE') || blockedSelf.has('GROW_PHASE')) return false;
  return !my.no_grow;
}
/**
 * 「あなたのターンの間、あなたのルリグがグロウしたとき、それがそのターンであなたの**最初の**グロウである場合、【エナチャージN】をする」（`WXDi-P03-002`）。
 * `state`＝グロウした後（`lrig_grow_count_this_turn` を数えたあと）。起きなければ null。
 * 🆕2027-01-03＝センターとアシストの両方から呼ぶ（公式FAQ＝「どちらの場合も発動します」）。旧＝センターの経路にだけ直書きしてあった。
 */
export function firstGrowCharge(
  state: PlayerState, op: PlayerState, isOwnerTurn: boolean, effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { state: PlayerState; log: string } | null {
  const n = state.game_first_grow_energy_charge ?? 0;
  if (!isOwnerTurn || n <= 0 || state.lrig_grow_count_this_turn !== 1 || state.deck.length === 0) return null;
  const charged = state.deck.slice(0, n);
  const after = recordEnergyPlacements({ ...state, deck: state.deck.slice(charged.length), energy: [...state.energy, ...charged] }, charged, 'rule');
  // 相手の場の宣言色の制限で「代わりにトラッシュ」（`WXK09-037-E3`）。
  return { state: divertRestrictedEnergyPlacements(state, after, op, effectsMap, cardMap).state, log: `このターン最初のグロウ：【エナチャージ${charged.length}】（このゲーム）` };
}
