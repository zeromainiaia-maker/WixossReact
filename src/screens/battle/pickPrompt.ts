/**
 * カードを選ぶ画面の見出し「どこから・どうするカードを・何枚」（2026-12-25・`npm run census:promptui` で見つけた形をまとめて直した）。
 *
 * 🔑**「どこから」は候補が実際に置かれている場所から作る**＝`targetScope` は効果の持ち主から見た大まかな範囲なので、
 *   ①相手が答える選択では「相手の〜」が自分のカードを指す ②ルリグや下のカード・デッキの札が混ざっても「シグニゾーンから」と出る。
 * ⚠React 非依存の純関数＝golden から直接検査する。
 */
import type { PendingInteractionDef, PlayerState, TargetScope } from '../../types';
import type { EffectAction } from '../../types/effects';

export type PickZone = 'signi' | 'cheer' | 'underSigni' | 'lrig' | 'underLrig' | 'key' | 'trap' | 'seed' | 'check' | 'attached'
  | 'hand' | 'energy' | 'trash' | 'deck' | 'life' | 'lrigDeck' | 'lrigTrash';
export interface PickLocation { mine: boolean; zone: PickZone; /** シグニゾーンの番号（チアゾーンは3） */ index?: number }

const ZONE_NAMES: Record<PickZone, string> = {
  signi: 'シグニゾーン', cheer: 'チアゾーン', underSigni: 'シグニの下', lrig: 'ルリグ', underLrig: 'ルリグの下', key: 'キー',
  trap: '【トラップ】', seed: '【シード】', check: 'チェックゾーン', attached: 'シグニに付いているカード',
  hand: '手札', energy: 'エナゾーン', trash: 'トラッシュ', deck: 'デッキ', life: 'ライフクロス', lrigDeck: 'ルリグデッキ', lrigTrash: 'ルリグトラッシュ',
};
const ZONE_ORDER = Object.keys(ZONE_NAMES) as PickZone[];

function locateOn(id: string, s: PlayerState): { zone: PickZone; index?: number } | null {
  const f = s.field;
  for (let z = 0; z < f.signi.length; z++) {
    const st = f.signi[z];
    if (st?.at(-1) === id) return { zone: 'signi', index: z };
    if (st?.includes(id)) return { zone: 'underSigni', index: z };
  }
  if (f.cheer === id) return { zone: 'cheer', index: 3 };
  if (f.cheer_under?.includes(id)) return { zone: 'underSigni', index: 3 };
  for (const l of [f.lrig, f.assist_lrig_l, f.assist_lrig_r]) {
    if (l?.at(-1) === id) return { zone: 'lrig' };
    if (l?.includes(id)) return { zone: 'underLrig' };
  }
  if (f.key_piece === id || f.key_piece_extra?.includes(id)) return { zone: 'key' };
  if (f.signi_traps?.includes(id)) return { zone: 'trap' };
  if (f.signi_seeds?.includes(id)) return { zone: 'seed' };
  if (f.check === id || f.check_rest?.includes(id)) return { zone: 'check' };
  if (f.signi_charms?.includes(id) || f.signi_soul?.includes(id) || f.signi_acce?.some(a => a?.includes(id))
    || f.signi_facedown_attached?.some(a => a?.includes(id))) return { zone: 'attached' };
  const piles: [PickZone, readonly string[] | undefined][] = [['hand', s.hand], ['energy', s.energy], ['trash', s.trash], ['life', s.life_cloth],
    ['deck', s.deck], ['lrigDeck', s.lrig_deck], ['lrigTrash', s.lrig_trash]];
  for (const [zone, pile] of piles) if (pile?.includes(id)) return { zone };
  return null;
}

/** 候補が置かれている場所（画面を見ている人から見て）。どこにも無ければ null。 */
export function locatePick(id: string, my: PlayerState, op: PlayerState, preferOpponent = false): PickLocation | null {
  for (const mine of preferOpponent ? [false, true] : [true, false]) {
    const at = locateOn(id, mine ? my : op);
    if (at) return { mine, ...at };
  }
  return null;
}

/** 範囲（`targetScope`＝効果の持ち主から見て）が、見ている人から見て相手側か。 */
export function scopeIsOpponents(scope: TargetScope, viewerIsSource: boolean): boolean {
  return scope.startsWith('opp_') === viewerIsSource;
}

function whereText(locs: readonly PickLocation[]): string {
  const zones = ZONE_ORDER.filter(z => locs.some(l => l.zone === z) && !(z === 'cheer' && locs.some(l => l.zone === 'signi')));
  const sides = new Set(locs.map(l => l.mine));
  const names = zones.length > 1 ? zones.map(z => (z === 'signi' ? 'シグニ' : ZONE_NAMES[z])) : zones.map(z => ZONE_NAMES[z]);
  return `${sides.size > 1 ? '自分か相手の' : sides.has(true) ? '自分の' : '相手の'}${names.join('か')}から`;
}

const VERBS: Record<string, string> = {
  BANISH: 'バニッシュする', BOUNCE: '手札に戻す', TRASH: 'トラッシュに置く', ADD_TO_HAND: '手札に加える', ENERGY_CHARGE: 'エナに置く',
  SEND_TO_ENERGY: 'エナに置く', ADD_TO_FIELD: '場に出す', DOWN: 'ダウンする', UP: 'アップする', FREEZE: '凍結する', DRAW: '引く',
  ADD_TO_LIFE: 'ライフに加える', BANISH_SUBSTITUTE: 'バニッシュ代わりの', REVEAL: '公開する', TRANSFER_TO_DECK: 'デッキに加える',
  RETURN_ASSIST_LRIG_TO_DECK: 'ルリグデッキに戻す', BLOOD_CRYSTAL_ARMOR: '血晶武装する', EXILE: 'ゲームから除外する',
  GRANT_KEYWORD: '能力を与える', GRANT_EFFECT: '能力を与える', GRANT_PROTECTION: '耐性を与える', REMOVE_ABILITIES: '能力を失わせる',
  NEGATE_ATTACK: 'アタックを無効にする', FORCE_SIGNI_ATTACK: 'アタックさせる', POWER_SET: 'パワーを変更する', POWER_MULTIPLY: 'パワーを変更する',
  POWER_MODIFY_BY_TARGET_LEVEL: 'パワーを変更する', POWER_MOD_BY_ATTACKER_LEVEL: 'パワーを変更する', SET_OPP_SIGNI_POWER_BY_SELF_POWER: 'パワーを変更する',
  LEVEL_MODIFY: 'レベルを変更する', SET_BASE_LEVEL: 'レベルを変更する', CHANGE_SIGNI_COLOR: '色を変更する', SIGNI_LOSE_COLOR: '色を失わせる',
  PLACE_UNDER_SOURCE_SIGNI: 'シグニの下に置く', PLACE_CARD_UNDER_SIGNI: 'シグニの下に置く', ATTACH_FACEDOWN_FROM_HAND: '裏向きで付ける',
  FACE_DOWN_OPP_SIGNI: '裏向きにする', SIGNI_FLIP_FACEDOWN: '裏向きにする', PLACE_MAGIC_BOX: '【マジックボックス】にする',
  INTERNAL_ASK_TRAP_ZONE: '【トラップ】にする', INTERNAL_OPP_SIGNI_TO_TRAP: '【トラップ】にする', PLACE_FACEDOWN_LRIG_ZONE: '裏向きで置く',
  FIELD_SIGNI_TO_CHECK_ZONE: 'チェックゾーンに置く', HAND_TO_CHECK_ZONE: 'チェックゾーンに置く', FIELD_SIGNI_TO_ACCE: '【アクセ】にする',
  MAKE_SERVANT_ZERO: '《サーバント　ＺＥＲＯ》にする', INTERNAL_APPLY_CLASS_CHANGE: 'クラスを変更する', INTERNAL_WD007_APPLY: '能力を与える',
  INTERNAL_PTSUAW_PLACE: 'シグニの下に置く', INTERNAL_LTOCT_APPLY: 'トラッシュに置く', INTERNAL_OTEC_MOVE_SELECTED: 'トラッシュに置く',
  INTERNAL_EACH_REVEAL_HAND_OPP: '公開する', INTERNAL_EACH_REVEAL_HAND_APPLY: '公開する', BLOCK_ACTION: '行動を制限する',
  INTERNAL_PICK_FOR_ENERGY: 'エナに置く', INTERNAL_PICK_FOR_HAND: '手札に加える', INTERNAL_PICK_FOR_DECK_BOTTOM: 'デッキの一番下に置く',
  INTERNAL_DEPLOY_LIMIT_TRASH: 'トラッシュに置く', DRIVE_SIGNI_PREVENT_DOWN: 'ダウンしないようにする', BANISH_REDIRECT: 'バニッシュの行き先を変える',
};

/** 選んだカードをどうするか。決められないものは「対象にする」（選んだあとで別の処理が使う）。 */
export function pickVerb(action: EffectAction | undefined, zones: readonly PickZone[] = []): string {
  if (!action) return VERBS.ADD_TO_HAND;
  const a = action as { type: string; id?: string; value?: unknown; steps?: EffectAction[]; delta?: unknown };
  const onField = zones.length > 0 && zones.every(z => z === 'signi' || z === 'cheer' || z === 'attached');
  switch (a.type) {
    case 'POWER_MODIFY':
      return typeof a.delta === 'number' && a.delta !== 0 ? `パワーを${a.delta > 0 ? '+' : ''}${a.delta}する` : 'パワーを変更する';
    case 'TRANSFER_TO_HAND': return onField ? VERBS.BOUNCE : VERBS.ADD_TO_HAND;
    case 'TAKE_FROM_UNDER_SIGNI': return '取り除く';
    // 付ける側（場のシグニ）を選んでいるのか、付けるカードを選んでいるのか
    case 'ATTACH_CHARM': return onField ? '【チャーム】を付ける' : '【チャーム】にする';
    case 'ATTACH_ACCE': return onField ? '【アクセ】を付ける' : '【アクセ】にする';
    case 'SEQUENCE': {
      const v = (a.steps ?? []).map(s => pickVerb(s, zones)).find(x => x !== '対象にする');
      return v ?? '対象にする';
    }
    case 'STUB':
      if (a.id === 'INTERNAL_OTEC_MOVE_SELECTED' && a.value !== 'trash') return '対象にする';
      return VERBS[a.id ?? ''] ?? '対象にする';
    default: return VERBS[a.type] ?? '対象にする';
  }
}

/** 対象の場所が引けないとき（盤面に無い札）の言い方。 */
function scopeText(scope: TargetScope, viewerIsSource: boolean): string {
  if (scope.startsWith('both_')) return '自分か相手のカードから';
  return `${scopeIsOpponents(scope, viewerIsSource) ? '相手の' : '自分の'}カードから`;
}

function constraintText(c: NonNullable<Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>['selectionConstraint']>): string {
  return c.groups?.length ? '指定された各条件の枚数に収まるように'
    : c.levelMultiset !== undefined ? `レベルが${c.levelMultiset.join('・')}の組になるように`
    : c.totalLevelExact !== undefined ? `レベルの合計が${c.totalLevelExact}になるように`
    : c.totalLevelMax !== undefined ? `レベルの合計が${c.totalLevelMax}以下になるように`
    // 🆕§5.3 `O-212`＝パワー合計の制約も見出しに出す（出ないと「決定が押せない理由」が分からない）。
    : c.totalPowerExact !== undefined ? `パワーの合計が${c.totalPowerExact}になるように`
    : c.totalPowerMax !== undefined ? `パワーの合計が${c.totalPowerMax}以下になるように`
    : c.same === 'level' ? '同じレベルの'
    : c.distinct === 'level' ? 'それぞれレベルの異なる'
    : c.distinct === 'name' ? 'それぞれ名前の異なる'
    : c.distinct === 'class' ? 'それぞれ共通するクラスを持たない'
    : c.distinct === 'classDiffers' ? 'それぞれ異なるクラスを持つ'
    : c.sharedColor === 'all' ? '全てに共通する色を持つ'
    : c.sharedColor === 'none' ? 'それぞれ共通する色を持たない'
    : c.distinct === 'costSum' ? 'それぞれコストの合計が異なる'
    : c.same === 'name' ? '同じ名前の'
    : c.same === 'power' ? '同じパワーの'
    : c.same === 'ability' ? '同じ能力の'
    : c.sharedClass === 'all' ? '共通するクラスを持つ'
    : c.minCount !== undefined ? `${c.minCount}枚以上、`
    : c.minCountUnlessNone !== undefined ? `${c.minCountUnlessNone}枚以上、`
    : '条件に合う';
}

/** `SELECT_TARGET` の見出し。 */
export function selectTargetPrompt(inter: Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>, p: {
  my: PlayerState; op: PlayerState; viewerIsSource: boolean; maxPick: number;
}): string {
  const preferOpp = scopeIsOpponents(inter.targetScope, p.viewerIsSource);
  const locs = inter.candidates.map(c => locatePick(c, p.my, p.op, preferOpp)).filter((l): l is PickLocation => l !== null);
  const total = /_hand_energy$/.test(inter.targetScope);   // 手札とエナを合わせた1つの枠（`WXK06-067-E1`）
  const from = total ? `${preferOpp ? '相手の' : '自分の'}手札とエナから合計` : locs.length ? whereText(locs) : scopeText(inter.targetScope, p.viewerIsSource);
  const zones = [...new Set(locs.map(l => l.zone))];
  const allIn = (...zs: PickZone[]) => zones.length > 0 && zones.every(z => zs.includes(z));
  const noun = allIn('signi', 'cheer') ? 'シグニ' : allIn('lrig') ? 'ルリグ' : allIn('signi', 'cheer', 'lrig') ? 'シグニかルリグ' : 'カード';
  const unit = noun === 'カード' ? '枚' : '体';
  const verb = pickVerb(inter.thenAction, zones);
  if (inter.totalPowerMax !== undefined) return `${from}パワーの合計が${inter.totalPowerMax}以下になるように${verb}${noun}を好きな数選択してください`;
  const upTo = inter.optional && p.maxPick > 1 ? 'まで' : '';
  const count = p.maxPick > 1 || total ? `${p.maxPick}${unit}${upTo}` : '';
  return `${from}${inter.selectionConstraint ? constraintText(inter.selectionConstraint) : ''}${verb}${noun}を${count}選択してください`;
}
