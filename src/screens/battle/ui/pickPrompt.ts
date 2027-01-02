/**
 * カードを選ぶ画面の見出し「どこから・どうするカードを・何枚」（2026-12-25・`npm run census:promptui` で見つけた形をまとめて直した）。
 *
 * 🔑**「どこから」は候補が実際に置かれている場所から作る**＝`targetScope` は効果の持ち主から見た大まかな範囲なので、
 *   ①相手が答える選択では「相手の〜」が自分のカードを指す ②ルリグや下のカード・デッキの札が混ざっても「シグニゾーンから」と出る。
 * ⚠React 非依存の純関数＝golden から直接検査する。
 */
import type { CardData, PendingInteractionDef, PlayerState, TargetScope } from '../../../types';
import type { EffectAction, TargetFilter } from '../../../types/effects';
import { keywordDisplayLabel } from '../../../utils/keywords';
import { constraintNote, filterNoun } from './filterText';
import { matchesFilter } from '../../../engine/execUtils';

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
  if (f.check === id || f.check_rest?.includes(id) || s.spell_in_check_zone === id) return { zone: 'check' };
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
  INTERNAL_DEPLOY_LIMIT_TRASH: 'トラッシュに置く', INTERNAL_KEEP_ON_DECK_TOP: 'デッキの一番上に戻す',
  INTERNAL_SEEDS_PLACE_LOOP: '【シード】にする', INTERNAL_ASK_ACCE_HOST: '【アクセ】にする', PLAY_FREE: '使用する', CHECK_ZONE_FREE_CAST: '使用する',
  INTERNAL_GRANT_TRASH_SPELL_USE: '使用する', TRIGGER_LIFE_BURST: 'チェックゾーンに置く', PLACE_FACEDOWN_SIGNI: '裏向きで置く', ADD_TO_BEAT: '【ビート】にする',
  ADD_TO_ENERGY: 'エナに置く', INTERNAL_DIRC_DECLARE_ICON: '選ぶ', INTERNAL_DECLARED_ICON_DECLARE: '選ぶ', TRAP_OP: '《トラップアイコン》を発動する',
  INTERNAL_TOSFC_AFTER_SELECT: '手札に戻すかトラッシュに置く', ACTIVATE_COST_ZERO_BLACK: '【起】のコストを《黒×0》にする',
  DRIVE_SIGNI_PREVENT_DOWN: 'ダウンしないようにする', BANISH_REDIRECT: 'バニッシュの行き先を変える',
};

const TARGET_ONLY = '対象にする';

/** 【】で書かないもの（能力ではなく「〜できない」「〜されない」状態）。 */
const STATE_VERBS: Record<string, string> = { アタックできない: 'アタックできなくする', バニッシュされない: 'バニッシュされないようにする' };
/** 原文に【X】と書くキーワード（これ以外は内部の呼び名を含むので「能力を与える」のまま）。 */
const NAMED_KEYWORD = /^(ランサー|Sランサー|アサシン|ダブルクラッシュ|トリプルクラッシュ|マルチエナ|シャドウ|シュート|チアガール)(:|$)/;

/** 与える能力の名前まで書く（2027-01-01 報告 b11cb6df＝3つ続けて「能力を与えるシグニ」と出て、どれの話か分からなかった）。 */
function grantVerb(keyword: unknown): string {
  if (typeof keyword !== 'string') return VERBS.GRANT_KEYWORD;
  if (STATE_VERBS[keyword]) return STATE_VERBS[keyword];
  return NAMED_KEYWORD.test(keyword) ? `【${keywordDisplayLabel(keyword)}】を与える` : VERBS.GRANT_KEYWORD;
}

/** 候補が条件に合うかを調べる関数（画面が渡す）。合わない候補が混ざる条件は、選ぶ札の条件ではないので文に出さない。 */
export type FitsFilter = (id: string, filter: TargetFilter) => boolean;

/** カードに書かれている情報だけで条件に合うか（パワー・状態は盤面で変わるので見ない＝候補は engine が絞り込み済み）。 */
export function fitsPrintedFilter(card: CardData | undefined, f: TargetFilter): boolean {
  const { cardType, level, color, story, cardClass, cardName, cardNames } = f;
  return matchesFilter(card, { cardType, level, color, story, cardClass, cardName, cardNames } as TargetFilter);
}

/** 処理の対象の条件（「レベル1のシグニ」）。対象を取る処理でなければ undefined。 */
function targetFilterOf(action: EffectAction | undefined): TargetFilter | undefined {
  const a = action as { type?: string; target?: { filter?: TargetFilter }; source?: { filter?: TargetFilter }; steps?: EffectAction[] } | undefined;
  if (a?.type === 'SEQUENCE') return a.steps?.map(targetFilterOf).find(f => f !== undefined);
  return a?.target?.filter ?? a?.source?.filter;
}

/** 選ぶものの名詞（「レベル1のシグニ」「赤の＜天使＞のシグニ」）。条件が無い・候補と合わないときは `noun` のまま。 */
function pickNoun(noun: string, filter: TargetFilter | undefined, candidates: readonly string[], fits?: FitsFilter): string {
  if (!filter || !['シグニ', 'ルリグ', 'カード'].includes(noun)) return noun;
  const text = filterNoun(noun === 'カード' ? filter : { ...filter, cardType: undefined }, noun);
  if (text === noun) return noun;
  return fits && !candidates.every(c => fits(c, filter)) ? noun : text;
}

/** 選んだカードをどうするか。決められないものは「対象にする」（選んだあとで別の処理が使う）。 */
export function pickVerb(action: EffectAction | undefined, zones: readonly PickZone[] = []): string {
  if (!action) return VERBS.ADD_TO_HAND;
  const a = action as { type: string; id?: string; value?: unknown; steps?: EffectAction[]; delta?: unknown; pickVerb?: string; trapOp?: string;
    splitTotal?: unknown; destination?: string; position?: string; shuffle?: boolean };
  if (a.pickVerb) return a.pickVerb;
  if (a.type === 'GRANT_KEYWORD') return grantVerb((action as { keyword?: unknown }).keyword);
  const onField = zones.length > 0 && zones.every(z => z === 'signi' || z === 'cheer' || z === 'attached');
  switch (a.type) {
    case 'POWER_MODIFY':
      // 増減0＝対象を選ぶだけの印（`WX16-033-BURST` ほか）。合計を割り振る形は1体ごとの数ではない。
      // 🔴2026-12-27＝「カード１枚につき－3000」は数えて決まる（`delta` は0のまま）＝対象の印と区別する。
      if (Object.keys(a).some(k => /^delta[A-Z]/.test(k))) return 'パワーを変更する';
      if (a.delta === 0) return TARGET_ONLY;
      if (a.splitTotal && typeof a.delta === 'number') return `パワーを合計${a.delta > 0 ? '+' : ''}${a.delta}する`;
      return typeof a.delta === 'number' ? `パワーを${a.delta > 0 ? '+' : ''}${a.delta}する` : 'パワーを変更する';
    case 'TRANSFER_TO_HAND': return onField ? VERBS.BOUNCE : VERBS.ADD_TO_HAND;
    case 'TAKE_FROM_UNDER_SIGNI':
      return a.destination === 'hand' ? VERBS.ADD_TO_HAND : a.destination === 'energy' ? VERBS.ENERGY_CHARGE : a.destination === 'field' ? VERBS.ADD_TO_FIELD : VERBS.TRASH;
    case 'TRANSFER_TO_DECK':
      return a.shuffle || !a.position ? VERBS.TRANSFER_TO_DECK
        : `デッキの${a.position === 'top' ? '一番上' : a.position === 'bottom' ? '一番下' : a.position === 'second' ? '上から2番目' : '上から3番目'}に置く`;
    case 'TRASH': return zones.length > 0 && zones.every(z => z === 'hand') ? '捨てる' : VERBS.TRASH;
    // 付ける側（場のシグニ）を選んでいるのか、付けるカードを選んでいるのか
    case 'ATTACH_CHARM': return onField ? '【チャーム】を付ける' : '【チャーム】にする';
    case 'ATTACH_ACCE': return onField ? '【アクセ】を付ける' : '【アクセ】にする';
    case 'SEQUENCE': {
      const vs = (a.steps ?? []).map(s => pickVerb(s, zones)).filter(x => x !== TARGET_ONLY);
      // 「公開し手札に加える」＝公開だけの見出しにしない
      return vs[0] === VERBS.REVEAL && vs[1] ? `公開して${vs[1]}` : vs[0] ?? TARGET_ONLY;
    }
    case 'STUB':
      if (a.id === 'INTERNAL_OTEC_MOVE_SELECTED' && a.value !== 'trash') return TARGET_ONLY;
      if (a.id === 'TRAP_OPERATION') return a.trapOp === 'to_check' ? 'チェックゾーンに置く' : TARGET_ONLY;
      return VERBS[a.id ?? ''] ?? TARGET_ONLY;
    default: return VERBS[a.type] ?? TARGET_ONLY;
  }
}

/** 対象の場所が引けないとき（盤面に無い札）の言い方。 */
function scopeText(scope: TargetScope, viewerIsSource: boolean): string {
  if (scope.startsWith('both_')) return '自分か相手のカードから';
  return `${scopeIsOpponents(scope, viewerIsSource) ? '相手の' : '自分の'}カードから`;
}

/** `SELECT_TARGET` の見出し。 */
export function selectTargetPrompt(inter: Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>, p: {
  my: PlayerState; op: PlayerState; viewerIsSource: boolean; maxPick: number; fits?: FitsFilter;
}): string {
  const preferOpp = scopeIsOpponents(inter.targetScope, p.viewerIsSource);
  const locs = inter.candidates.map(c => locatePick(c, p.my, p.op, preferOpp)).filter((l): l is PickLocation => l !== null);
  const total = /_hand_energy$/.test(inter.targetScope);   // 手札とエナを合わせた1つの枠（`WXK06-067-E1`）
  const from = total ? `${preferOpp ? '相手の' : '自分の'}手札とエナから合計` : locs.length ? whereText(locs) : scopeText(inter.targetScope, p.viewerIsSource);
  const zones = [...new Set(locs.map(l => l.zone))];
  const allIn = (...zs: PickZone[]) => zones.length > 0 && zones.every(z => zs.includes(z));
  const kind = allIn('signi', 'cheer') ? 'シグニ' : allIn('lrig') ? 'ルリグ' : allIn('signi', 'cheer', 'lrig') ? 'シグニかルリグ' : 'カード';
  const unit = kind === 'カード' ? '枚' : '体';
  const noun = pickNoun(kind, targetFilterOf(inter.thenAction), inter.candidates, p.fits);
  const verb = pickVerb(inter.thenAction, zones);
  if (p.maxPick <= 0) return verb === TARGET_ONLY ? `${from.replace(/から$/, 'に')}条件に合う${noun}がありません` : `${from}${verb}${noun}がありません`;
  if (inter.totalPowerMax !== undefined) return `${from}${verb}${noun}を好きな数選択してください（条件：パワーの合計が${inter.totalPowerMax}以下）`;
  // 「N体〜してもよい」＝N体そろえるか、しないか（途中の数では決定できない）
  const c = inter.selectionConstraint, fixed = c?.minCountUnlessNone !== undefined && c.minCountUnlessNone >= p.maxPick;
  const upTo = inter.optional && p.maxPick > 1 && !fixed ? 'まで' : '';
  const count = p.maxPick > 1 || total ? `${p.maxPick}${unit}${upTo}` : '';
  const note = [...(inter.totalLevelMax !== undefined ? [`レベルの合計が${inter.totalLevelMax}以下`] : [])];
  return `${from}${verb}${noun}を${count}選択してください${constraintNote(fixed ? { ...c, minCountUnlessNone: undefined } : c, unit, note)}`;
}

/** 選んだカードを動かさず、公開した結果だけを見る続き（カードを引く・場のシグニをバニッシュする など）。 */
const NOT_MOVING_PICK: ReadonlySet<string> = new Set(['DRAW', 'BANISH', 'REMOVE_ABILITIES', 'REARRANGE_SIGNI', 'POWER_MODIFY', 'BOUNCE', 'FREEZE', 'DOWN', 'UP']);

/**
 * `SEARCH`（デッキを探す・公開した札や見た札から選ぶ）の見出し（2026-12-27）。
 * 🔴旧＝動かし方が表に無いと「デッキから1枚まで選択してください」とだけ出て何のために選ぶか分からず（約350効果）、
 *   候補が無いときは「0枚まで選択してください」と出ていた。
 */
export function searchPrompt(inter: Extract<PendingInteractionDef, { type: 'SEARCH' }>, p: { my: PlayerState; op: PlayerState; maxPick: number; fits?: FitsFilter }): string {
  const cards = inter.visibleCards;
  const seen = inter.revealRemainder?.cards ?? inter.lookedCards;
  const locs = cards.map(c => locatePick(c, p.my, p.op, false)).filter((l): l is PickLocation => l !== null);
  const noun = pickNoun('カード', inter.pickFilter, cards, p.fits);
  const step = inter.pickStep ? `（${inter.pickStep.total}回選ぶうちの${inter.pickStep.index}回目）` : '';
  const from = seen?.length ? `${inter.revealLookOnly || inter.lookedCards ? '見た' : '公開した'}${seen.length}枚から`
    : locs.length === cards.length && locs.length > 0 ? whereText(locs) : 'デッキから';
  const act = inter.thenAction;
  const verb = inter.opponentChoosesPileToTrash ? '表向きの束にする' : inter.handOrField ? '手札に加えるか場に出す' : inter.handOrEnergy ? '手札に加えるかエナに置く'
    : NOT_MOVING_PICK.has(act?.type ?? '') ? '条件に合う' : act?.type === 'CHOOSE' ? 'デッキの上に置く' : pickVerb(act, ['deck']);
  const c = inter.selectionConstraint, need = c?.minCountUnlessNone;
  if (p.maxPick <= 0) return verb === TARGET_ONLY ? `${from.replace(/から$/, 'に')}条件に合うカードがありません` : `${from}${verb}${noun}がありません${step}`;
  if (need !== undefined && need > p.maxPick) return `${from}${verb}${noun}が足りません（${need}枚必要）`;
  const fixed = need !== undefined && need >= p.maxPick;
  const upTo = inter.optional && !fixed ? 'まで' : '';
  return `${from}${verb}${noun}を${p.maxPick}枚${upTo}選択してください${constraintNote(fixed ? { ...c, minCountUnlessNone: undefined } : c)}${step}`;
}
