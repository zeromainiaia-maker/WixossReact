// めったに出ない窓を開く盤面（`npm run play:ui -- --scenes`）。中盤の盤面に「その窓が開く条件」だけを足す。
// ⚠下の説明どおりの条件を満たせば自然に開く形にする＝`pending_*` を直接書かない（窓を出す側の判定も一緒に確かめるため）。
import type { BattleStateRow, CardData, PlayerState } from '../types';

export interface Scene { window: string; phase: string; /** 押す物を寄せる（窓までの道が長いとき） */ tap?: RegExp; set: (h: PlayerState, g: PlayerState, k: SceneKit, row: Partial<BattleStateRow>) => void }
export interface SceneKit { id: (num: string) => string; find: (f: (c: CardData) => boolean, n?: number) => string[] }

const signi = (k: SceneKit, f: (c: CardData) => boolean = () => true, n = 1) => k.find(c => c.Type === 'シグニ' && !((c as { effects?: unknown[] }).effects?.length) && f(c), n);
const pw = (c: CardData) => parseInt(c.Power ?? '', 10) || 0;
/** 攻撃側＝パワーの高いシグニ1体、守備側＝正面に低いシグニ1体。 */
const duel = (h: PlayerState, g: PlayerState, k: SceneKit, def?: string) => {
  h.field.signi = [null, [...signi(k, c => pw(c) >= 10000)], null];
  g.field.lrig = k.find(c => c.Type === 'ルリグ' && c.Level === '4' && Number(c.Limit) >= 11);
  g.field.signi = [null, [def ? k.id(def) : signi(k, c => pw(c) > 0 && pw(c) <= 3000)[0]], null];
};
const open = (h: PlayerState, g: PlayerState, k: SceneKit) => { duel(h, g, k); g.field.signi = [null, null, null]; g.life_cloth = g.life_cloth.slice(0, 3); };
const lowered = (nums: string[]) => nums.map(cardNum => ({ cardNum, delta: -99000 }));
const ban = (o: Record<string, unknown>) => [{ ...o, label: '検査' }] as never;
const crash = (o: Record<string, unknown>) => [{ kind: 'mill', count: 5, optional: true, ...o }] as never;

const leaveAuto: Scene['set'] = (h, g, k) => { h.hand = []; h.energy = []; h.actions_done = []; h.field.signi = [null, [k.id('WX08-078')], null]; g.field.signi = [null, signi(k), null]; };

const SPELL_TAP = /^my-hand-card-0|^発動|^spellcost-energy|^①|^②|^pick|^決定/;
const cutinBoard = (h: PlayerState, g: PlayerState, k: SceneKit, spell: string) => {
  duel(h, g, k); h.hand = [k.id(spell)]; h.actions_done = [];
  const ena = (color: string, n: number) => signi(k, c => c.Color === color, n);
  h.energy = ena(spell === 'WX15-067' ? '黒' : '青', 2); g.energy = [...ena('白', 2), ...ena('青', 2), ...ena('赤', 2)];
  g.lrig_deck = ['WD13-010', 'SP26-002', 'WD21-007'].map(k.id);
};

/** 追加ターンの側（`tp`）のアーツステップに、もう一方が《ペナルティ・チャンス》③を使う。 */
const PENALTY_TAP = /^my-lrig-dk|使用$|^③|^zone-card-0/;
const penalty = (tp: PlayerState, other: PlayerState, k: SceneKit) => {
  tp.in_extra_turn_this_turn = true; tp.field.signi = signi(k, () => true, 3).map(x => [x]); tp.field.lrig_down = false;
  other.hand = signi(k); other.energy = []; other.trash = []; other.field.signi = [null, null, null]; other.lrig_deck = [k.id('WX10-026')];
};

export const SCENES: Record<string, Scene> = {
  'アタックの《無》': { window: 'AttackEnergyCostModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { open(h, g, k); h.signi_attack_bans_this_turn = ban({ unlessPayColorless: 2 }); } },
  'アタックの《無》（ルリグ）': { window: 'AttackEnergyCostModal', phase: 'ATTACK_LRIG', set: (h, g, k) => { open(h, g, k); h.signi_attack_bans_this_turn = ban({ appliesTo: 'LRIG', unlessPayColorless: 2, cardNums: [h.field.lrig.at(-1)] }); } },
  'アタックの手札': { window: 'AttackHandDiscardCostModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { open(h, g, k); h.signi_attack_bans_this_turn = ban({ unlessPayHandDiscard: 2 }); } },
  'アタックの場のシグニ（ルリグ）': { window: 'AttackFieldTrashCostModal', phase: 'ATTACK_LRIG', set: (h, g, k) => {
    open(h, g, k); h.field.signi[0] = signi(k, c => c.Level === '1'); h.signi_attack_bans_this_turn = ban({ appliesTo: 'LRIG', unlessPayFieldTrash: 1, cardNums: [h.field.lrig.at(-1)] }); } },
  'アタックの場のシグニ': { window: 'AttackFieldTrashCostModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { open(h, g, k); h.field.signi[0] = signi(k, c => c.Level === '1'); h.field.signi[2] = signi(k, c => c.Level === '2'); h.signi_attack_bans_this_turn = ban({ unlessPayFieldTrash: 1 }); } },
  '無効の回避': { window: 'NegateEscapeModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { open(h, g, k); h.negated_attacks_escape = { [h.field.signi[1]![0]]: 2 }; } },
  '無効の回避（ルリグ）': { window: 'NegateEscapeModal', phase: 'ATTACK_LRIG', set: (h, g, k) => { open(h, g, k); h.negated_attacks_escape = { [h.field.lrig.at(-1)!]: 2 }; } },
  'クラッシュの置き換え': { window: 'LifeCrashReplaceModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { open(h, g, k); g.life_crash_replacements = crash({ damageSource: 'signi' }); } },
  'クラッシュの置き換え（支払い）': { window: 'LifeCrashReplaceModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { open(h, g, k); g.life_crash_replacements = crash({ kind: 'pay_cost', count: 0, payOptions: [{ handDiscard: 1 }, { costColors: ['無'] }] }); } },
  'クラッシュの置き換え（ルリグ）': { window: 'LifeCrashReplaceModal', phase: 'ATTACK_LRIG', set: (h, g, k) => { open(h, g, k); g.life_crash_replacements = crash({}); } },
  '身代わり（スペル）': { window: 'BanishSubstituteModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { duel(h, g, k, 'WX10-033'); h.field.signi[1] = signi(k, c => pw(c) >= 15000); g.hand.push(...k.find(c => c.Type === 'スペル', 2)); } },
  '身代わり（他のシグニ）': { window: 'BanishSubstituteModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { duel(h, g, k, 'WX12-024'); h.field.signi[1] = signi(k, c => pw(c) >= 15000); g.field.signi[0] = signi(k, c => /電機/.test(c.CardClass ?? '') && c.Level === '1'); } },
  '身代わり（アクセ）': { window: 'BanishSubstituteModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { duel(h, g, k); g.field.signi_acce = [null, [k.id('WXDi-P09-TK03A')], null]; } },
  'バニッシュの行き先': { window: 'BanishDestinationModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { duel(h, g, k); h.banish_redirect = true; h.banish_redirect_to_exile = true; } },
  'パワー0の置き換え': { window: 'RuleLeaveModal', phase: 'MAIN', set: (h, _g, k) => { h.field.signi = [null, [k.id('WXDi-P08-046')], null]; h.temp_power_mods = lowered(h.field.signi[1]!) as never; } },
  'パワー0で残す1体': { window: 'RuleLeaveModal', phase: 'MAIN', set: (h, _g, k, r) => { r.active_user_id = r.guest_id; h.field.lrig = [k.id('WX16-001')]; h.field.signi = signi(k, c => /怪異/.test(c.CardClass ?? '') && c.Level !== '5', 3).map(x => [x]); h.temp_power_mods = lowered(h.field.signi.map(z => z![0])) as never; } },
  '同じルリグタイプ': { window: 'LrigTypeClashModal', phase: 'MAIN', set: (h, _g, k) => { const [a, b] = k.find(c => c.Type === 'アシストルリグ' && c.CardClass === 'タマゴ', 2); h.field.assist_lrig_l = [a]; h.field.assist_lrig_r = [b]; h.field.lrig = k.find(c => c.Type === 'ルリグ' && c.CardClass === 'ヒラナ' && c.Level === '3'); } },
  'アクセの超過': { window: 'AcceExcessModal', phase: 'MAIN', set: (h, _g, k) => { h.field.signi = [null, signi(k), null]; h.field.signi_acce = [null, k.find(c => /アクセ/.test(c.EffectText ?? '') && c.Type === 'シグニ', 2), null]; } },
  'アップの支払い': { window: 'UpkeepPayDialog', phase: 'UP', set: h => { h.lrig_upkeep_condition = 'discard_or_colorless1'; h.field.lrig_down = true; } },
  'アップの支払い（2つ）': { window: 'UpkeepPayDialog', phase: 'UP', set: h => { h.lrig_upkeep_condition = 'pay_colorless3'; h.lrig_upkeep_more = ['discard_or_colorless1']; h.field.lrig_down = true; } },
  'ガードを捨ててバリア': { window: 'GuardBarrierActModal', phase: 'MAIN', tap: /^my-lrig-slot-center|^【起】ガード|^✓?$/, set: (h, _g, k) => { h.game_guard_barrier_act = true; h.hand.push(...k.find(c => c.Guard === '1', 2)); } },
  'チアゾーンのアタック': { window: 'CheerAttackTargetModal', phase: 'ATTACK_SIGNI', set: (h, g, k) => { duel(h, g, k); h.field.signi = [null, null, null]; h.field.cheer = signi(k, c => pw(c) >= 10000)[0]; } },
  'アンコールのキー': { window: 'EncoreKeyPicker', phase: 'MAIN', tap: /lrig-deck|ルリグデッキ|セレクト|使用|アンコール|^encore-key/, set: (h, _g, k) => { h.hand = []; h.lrig_deck = [k.id('SPK01-13')]; h.field.key_piece = k.id('WDK06-R09'); h.field.key_piece_extra = [k.id('WX20-021')]; } },
  // 2026-12-29＝場のシグニをエナに置く・リムーブすると「場を離れたとき」が発動する（FAQ WX08-078）
  'エナに置いて場を離れる': { window: 'EffectInteractionModal:-', phase: 'ENERGY', tap: /^my-signi-zone|エナに送る/, set: leaveAuto },
  // 2026-12-30 報告 7d166a5c＝レゾナはエナに置かれずルリグデッキへ戻る（FAQ WX10-024）。誘発は無い＝窓は出ず、ログで見る
  'レゾナをエナチャージ': { window: 'EffectInteractionModal:-', phase: 'ENERGY', tap: /^my-signi-zone|エナに送る/, set: (h, _g, k) => { h.hand = []; h.field.signi = [null, [k.id('WX10-024')], null]; } },
  'リムーブで場を離れる': { window: 'EffectInteractionModal:-', phase: 'MAIN', tap: /リムーブ|トラッシュ|ゾーン/, set: leaveAuto },
  'ターン終了時に場を離れる': { window: 'EffectInteractionModal:-', phase: 'ATTACK_LRIG', tap: /^エンドフェイズへ/, set: (h, g, k, r) => { leaveAuto(h, g, k, r); h.field.lrig_down = true; h.turn_end_field_trash_targets = [h.field.signi[1]![0]]; } },
  // 2026-12-30＝処理するものが無いエンドフェイズは「ターン終了」を押さずに進む（手札超過なら捨てる画面が直接開く）
  'エンドフェイズの自動進行': { window: 'EndDiscardModal', phase: 'ATTACK_LRIG', tap: /^エンドフェイズへ/, set: (h, _g, k) => { h.field.lrig_down = true; h.field.signi = [null, null, null]; h.hand = k.find(c => c.Type === 'シグニ', 8); } },
  // 2026-12-30 報告 4eb05226＝クラッシュのあとに選択が続く効果。相手のクラッシュ確認が選択画面を覆わず、最後まで進んでからバーストの確認が出る
  'クラッシュのあとの選択': { window: 'LifeBurstCheckModal', phase: 'MAIN', set: (h, g, k, r) => {
    const src = signi(k)[0]; h.field.signi = [null, [src], null]; const [a, b] = signi(k, () => true, 2); g.field.signi = [[a], null, [b]];
    r.effect_stack = { turnPlayerId: r.host_id, pendingTurn: [], pendingOpp: [], orderTurnDone: true, orderOppDone: true, queue: [{ id: 'scene', playerId: r.host_id, cardNum: src, effectId: 'SCENE-E1', label: '検査',
      effect: { effectId: 'SCENE-E1', effectType: 'AUTO', duration: 'INSTANT', mandatory: true, action: { type: 'SEQUENCE', steps: [{ type: 'LIFE_CRASH', owner: 'opponent', count: 1, triggerBurst: true },
        { type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1, filter: { cardType: 'シグニ' } } }] } } }] } as never; } },
  // 2027-01-03＝相手のスペルで宣言したモード・対象・効果の文面が、カットインの窓に出る（応じる側は使えるアーツを3枚持つ）
  'スペルカットイン（モード）': { window: 'CutinModal', phase: 'MAIN', tap: SPELL_TAP, set: (h, g, k) => { cutinBoard(h, g, k, 'WX06-031'); } },
  'スペルカットイン（モードと対象）': { window: 'CutinModal', phase: 'MAIN', tap: SPELL_TAP, set: (h, g, k) => { cutinBoard(h, g, k, 'WX15-067'); } },
  // 2027-01-03＝《ミルルン・ケミストリー》で許可された相手のトラッシュのスペルを、相手のトラッシュの一覧から使う（支払い → カットイン → 2枚引く）
  '許可された相手のトラッシュのスペル': { window: 'EffectInteractionModal:-', phase: 'MAIN', tap: /^op(p)?-trash|^【使用】|^zone-card-0|^使用する|^pick|^決定/, set: (h, g, k) => {
    duel(h, g, k); h.hand = []; h.trash = []; h.field.signi = [null, null, null]; h.field.lrig = [k.id('WX25-P1-022')]; h.energy = signi(k, c => c.Color === '青', 2);
    const spell = k.id('WXDi-P15-067'); g.trash = [spell]; h.trash_spells_usable_this_turn = [{ cardNum: spell, from: 'opponent' }]; } },
  // 2027-01-03＝「このアタックフェイズを終了する」＝相手の追加ターンで使うと、アタックされずにエンドフェイズへ進む（ログで見る）
  'アタックフェイズの終了（相手の追加ターン）': { window: 'EffectInteractionModal:-', phase: 'ATTACK_ARTS_OP', tap: PENALTY_TAP, set: (h, g, k) => { penalty(h, g, k); } },
  'アタックフェイズの終了（CPU の追加ターン）': { window: 'EffectInteractionModal:-', phase: 'ATTACK_ARTS_OP', tap: PENALTY_TAP, set: (h, g, k, r) => { r.active_user_id = r.guest_id; penalty(g, h, k); } },
};
