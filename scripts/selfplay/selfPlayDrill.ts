/**
 * 効果1つにつき1つの短い対戦を組む（2026-12-26新設・`selfPlayInvariants.ts --drill <効果IDのファイル>`）。
 *
 * 普通のデッキ同士では条件の重い効果がほとんど発動しない（35戦で新しく約10効果）。ここでは狙った札の
 * 限定・クラス・名前の相方・コストの色を満たす札だけで席を組み、発動しやすい場所（手札／場／ライフ／トラッシュ）へ置いて始める。
 * 発動してからの処理・ルール処理・対話は普通の対戦と同じ関数を通る。⚠席はデッキ構築のルールに従わない（検査専用）。
 */
import type { BattleStateRow, CardData, CardEffect, PlayerState } from '../../src/types';
import { meetsRestriction } from '../../src/screens/battle/play/growLogic';
import { normalizeCpuDeckPlan } from '../../src/screens/battle/cpu/cpuDeckPlan';
import type { SelfPlayDeck } from './selfPlayDecks';

const numOf = (id: string) => id.split('#')[0];
type Rand = () => number;
export interface Drill { effect: CardEffect; card: CardData; variant: number }
const lvOf = (c?: CardData) => Number(c?.Level) || 0;
const classesOf = (c?: CardData) => (c?.CardClass ?? '').split(/[/／]/).map(s => s.split(/[：:]/).pop()!.trim()).filter(Boolean);
const textOf = (c: CardData) => `${c.EffectText ?? ''}\n${c.BurstText ?? ''}`;
const COLORS = '白赤青緑黒';

/** 誘発の種類 → その出来事を起こす札の文（狙った札だけでは起きない出来事の相方を探す）。 */
const CAUSE: [RegExp, RegExp][] = [
  [/ON_REVEALED_FROM_HAND|ON_SELF_REVEAL_FROM_HAND/, /手札から[^。]{0,40}公開/],
  [/ON_DISCARDED_AS_COST|ON_HAND_DISCARDED|ON_SELF_DISCARD/, /手札(?:から[^。：]{0,24})?を?[１-３]枚捨てる：/],
  [/ON_ZONE_MOVED/, /場所を入れ替え|配置し直/], [/ON_BLOOM/, /開花/], [/ON_MATERIAL_USED/, /【改造素材】/],
  [/ON_BECOME_BEAT/, /【ビート】にする/], [/ON_ACCE/, /【アクセ】にする/], [/ON_SONG_ACTIVATE/, /【歌のカケラ】を使用/],
  [/ON_TRAP_ACTIVATE/, /《トラップアイコン》を発動|【トラップ】[^。]{0,30}表向き/], [/ON_SIGNI_DOWN/, /シグニ[^。]{0,16}ダウンする/],
  [/ON_CHARM/, /【チャーム】[^。]{0,16}トラッシュ/], [/ON_COIN/, /《コインアイコン》：/], [/DRIVE/, /【ライド】|乗機/],
];
/** 「〜から場に出たとき」「場から〜へ置かれたとき」の文 → 相方の文。 */
const CAUSE_TEXT: [RegExp, RegExp][] = [
  [/トラッシュから[^。]{0,24}場に出たとき/, /トラッシュから[^。]{0,60}場に出す/], [/エナゾーンから[^。]{0,16}場に出たとき/, /エナゾーンから[^。]{0,60}場に出す/],
  [/効果によって[^。]{0,20}場に出たとき|手札以外の領域から/, /デッキ[^。]{0,60}場に出す|トラッシュから[^。]{0,60}場に出す/],
  [/場からトラッシュに置かれたとき/, /シグニ１体を場からトラッシュに置く/], [/デッキからトラッシュに置かれたとき/, /デッキの上からカードを[^。]{0,4}トラッシュに置く/],
  [/エナゾーンからトラッシュに置かれたとき/, /エナゾーンから[^。]{0,30}トラッシュに置く/], [/レゾナ[^。]{0,8}場に出たとき/, /【出現条件】/],
];

export function makeDrillBuilder(all: CardData[]) {
  const cards = all.filter(c => !/-TK|^PR-K065B$/.test(c.CardNum));   // 裏面専用の札は山に入らない
  const byName = new Map<string, CardData>();
  for (const c of cards) if (!byName.has(c.CardName)) byName.set(c.CardName, c);
  const signi = cards.filter(c => c.Type === 'シグニ' && lvOf(c) > 0);
  const lrigs = cards.filter(c => c.Type === 'ルリグ');
  const lrigClasses = [...new Set(lrigs.filter(c => lvOf(c) >= 3).map(c => c.CardClass ?? ''))].filter(cls => lrigs.some(l => l.CardClass === cls && lvOf(l) === 0));
  const has = (c: CardData, cls: string) => (c.CardClass ?? '').includes(cls);
  const pickN = <T,>(xs: T[], n: number, rand: Rand) => { const o = [...xs], out: T[] = []; while (o.length && out.length < n) out.push(...o.splice(Math.floor(rand() * o.length), 1)); return out; };

  /** 引き金を引く相方（狙った札のクラス・色に合うものから最大4種類）。 */
  function causes(d: Drill, okColor: Set<string>, center: string, top: number, cls: string[], rand: Rand): CardData[] {
    const text = textOf(d.card), tm = (d.effect.timing ?? []).join('|');
    const res = [...CAUSE.filter(([k]) => k.test(tm)).map(x => x[1]), ...CAUSE_TEXT.filter(([k]) => k.test(text)).map(x => x[1])];
    if (res.length === 0) return [];
    const fit = cards.filter(c => c.CardNum !== d.card.CardNum && ['シグニ', 'スペル', 'レゾナ'].includes(c.Type) && lvOf(c) <= top && meetsRestriction(c.Restriction ?? '-', center)
      && [...(c.Color ?? '')].every(ch => okColor.has(ch) || ch === '無') && res.some(r => r.test(textOf(c))));
    const own = classesOf(d.card), near = fit.filter(c => [...cls, ...own].some(x => textOf(c).includes(`＜${x}＞`)));
    return [...new Set([...pickN(near, 3, rand), ...pickN(fit, 2, rand)])].slice(0, 4);
  }

  /** 条件に出てくる状態（ウィルス・凍結・チャーム・【ビート】・ゲート・絆・キー・ドライブ など）を両者の盤面に付ける。型の番号で強弱を変える。 */
  function dress(d: Drill, me0: PlayerState, op0: PlayerState, cardMap: Map<string, CardData>): [PlayerState, PlayerState] {
    const me = structuredClone(me0), op = structuredClone(op0), t = d.card, v = d.variant, text = textOf(t);
    const card = (id: string) => cardMap.get(numOf(id)), full = v % 3 !== 2;
    const pull = (s: PlayerState, pred: (id: string) => boolean, n: number, from: ('deck' | 'trash' | 'hand')[] = ['deck', 'trash']) => {
      const out: string[] = [];
      for (const k of from) { s[k] = s[k].filter(id => { if (out.length < n && numOf(id) !== t.CardNum && pred(id)) { out.push(id); return false; } return true; }); }
      return out;
    };
    const isSigni = (id: string) => card(id)?.Type === 'シグニ';
    const small = (id: string) => isSigni(id) && lvOf(card(id)) <= 2 && !/【ライズ】/.test(card(id)?.EffectText ?? '');
    if (v % 2 === 0) for (const s of [me, op]) for (const z of [0, 1, 2]) if (!s.field.signi[z]?.length && (s === op || (d.effect.timing ?? []).every(x => x !== 'ON_PLAY'))) { const f = pull(s, small, 1)[0]; if (f) s.field.signi[z] = [f]; }
    if (t.Type === 'キー' && !(d.effect.timing ?? []).includes('ON_PLAY')) { const i = me.lrig_deck.findIndex(id => numOf(id) === t.CardNum); if (i >= 0) me.field.key_piece = me.lrig_deck.splice(i, 1)[0]; }
    if (/ウィルス|感染/.test(text)) op.field.signi_virus = full ? [1, 1, 1] : [0, 0, 0];
    if (/凍結/.test(text) && full) op.field.signi_frozen = [true, true, true];
    if (/ダウン状態/.test(text) && full) op.field.signi_down = [true, true, true];
    if (/ゲート/.test(text) && full) { op.signi_gate_zones = [0, 1, 2]; me.signi_gate_zones = [0, 1, 2]; me.own_gate_zones = [0, 1, 2]; }
    if (/【チャーム】/.test(text) && full) for (const s of [me, op]) s.field.signi_charms = [0, 1, 2].map(z => s.field.signi[z]?.length ? pull(s, isSigni, 1)[0] ?? null : null);
    if (/【アクセ】|アクセされて/.test(text) && full) me.field.signi_acce = [0, 1, 2].map(z => me.field.signi[z]?.length ? pull(me, id => /【アクセ】/.test(card(id)?.EffectText ?? '') || isSigni(id), 1) : null);
    if (/ビート/.test(text)) me.field.beat_zone = v % 3 === 1 ? pull(me, isSigni, 1) : [1, 2, 3, 4].flatMap(l => pull(me, id => isSigni(id) && lvOf(card(id)) === l, 1));
    if (/【トラップ】|トラップアイコン/.test(text)) {
      const own = d.effect.effectType === 'TRAP_ICON' ? me.hand.filter(id => numOf(id) === t.CardNum).slice(0, 2) : [];
      me.hand = me.hand.filter(id => !own.includes(id));
      me.field.signi_traps = [own[0] ?? pull(me, isSigni, 1)[0] ?? null, own[1] ?? pull(me, isSigni, 1)[0] ?? null, null];
    }
    if (/登録者数/.test(text)) me.subscriber_count = full ? 100 : 20;
    if (/【絆|絆を/.test(text)) me.bonds = [...new Set([...me.deck, ...me.hand, ...me.trash, ...me.field.signi.flatMap(z => z ?? [])].map(id => card(id)?.CardName ?? '').filter(Boolean))];
    if (/ドライブ/.test(text) && full && me.field.signi[1]?.length) me.lrig_riding_signi = [me.field.signi[1]!.at(-1)!];
    if (/手札が[０-２]枚/.test(text) && full) { const keep = me.hand.filter(id => numOf(id) === t.CardNum).slice(0, 1); me.trash.push(...me.hand.filter(id => !keep.includes(id))); me.hand = keep; }
    const lack = text.match(/英知=([０-９]+)/)?.[1];
    if (lack) {
      const want = Number([...lack].map(c => '０１２３４５６７８９'.indexOf(c)).join('')) - (t.Type === 'シグニ' && (t.CardClass ?? '').includes('英知') ? lvOf(t) : 0);
      const eichi = (l: number) => (id: string) => isSigni(id) && (card(id)?.CardClass ?? '').includes('英知') && lvOf(card(id)) === l;
      const inField = me.field.signi[1]?.some(id => numOf(id) === t.CardNum);
      for (let a = 0; a <= 4; a++) { const b = want - a; if (b < 0 || b > 4) continue;
        const xa = a ? pull(me, eichi(a), 1, ['deck', 'trash', 'hand']) : [], xb = b ? pull(me, eichi(b), 1, ['deck', 'trash', 'hand']) : [];
        if ((a === 0 || xa.length) && (b === 0 || xb.length)) { for (const z of [0, 2]) me.trash.push(...(me.field.signi[z] ?? [])); me.field.signi = [xa.length ? xa : null, inField ? me.field.signi[1] : null, xb.length ? xb : null]; break; }
        me.deck.push(...xa, ...xb);
      }
    }
    return [me, op];
  }

  /** 1席ぶん。`target` が無ければ普通の相手役。 */
  function side(d: Drill | null, rand: Rand): { deck: SelfPlayDeck; place: (s: PlayerState, cardMap: Map<string, CardData>) => PlayerState; helpers: string[] } {
    const t = d?.card, v = d?.variant ?? 0, text = t ? textOf(t) : '';
    const names = t ? [...text.matchAll(/《([^》]+)》/g)].map(m => byName.get(m[1])).filter((c): c is CardData => !!c && c.CardNum !== t.CardNum) : [];
    const cls = t ? [...new Set([...text.matchAll(/＜([^＞]+)＞/g)].map(m => m[1]))] : [];
    const isLrig = t?.Type === 'ルリグ', timing = d?.effect.timing ?? [];
    const onPlay = timing.includes('ON_PLAY') || timing.includes('ON_LRIG_GROW');
    // ── センタールリグの系統 ──
    const nameLrig = names.find(c => c.Type === 'ルリグ' && lvOf(c) > 0);
    const okCls = lrigClasses.filter(c => !t || t.Type === 'ルリグ' || meetsRestriction(t.Restriction ?? '-', c));
    const want = okCls.filter(c => cls.some(x => c.includes(x)));
    const center = isLrig ? t!.CardClass! : nameLrig?.CardClass ?? (want.length ? pickN(want, 1, rand)[0] : pickN(okCls.length ? okCls : lrigClasses, 1, rand)[0]);
    const fixed = isLrig ? t! : nameLrig;
    const same = lrigs.filter(c => c.CardClass === center);
    const top = fixed ? lvOf(fixed) : Math.min(4, Math.max(...same.map(lvOf)));
    const line: CardData[] = [];
    for (let l = 0; l <= top; l++) {
      const at = same.filter(c => lvOf(c) === l), sameColor = at.filter(c => fixed && [...(fixed.Color ?? '')].some(ch => (c.Color ?? '').includes(ch)));
      const c = fixed && lvOf(fixed) === l ? fixed : pickN(sameColor.length ? sameColor : at, 1, rand)[0] ?? pickN(lrigs.filter(x => lvOf(x) === l), 1, rand)[0];
      if (c) line.push(c);
    }
    // チームの条件（「＜チーム名＞のルリグが３体」）＝同じチームのレベル0を両脇に置く。
    const team = line[line.length - 1]?.Team && line[line.length - 1].Team !== '-' ? line[line.length - 1].Team : undefined;
    const mates0 = team && t && /チーム|ルリグが[２３]体|＞のルリグ/.test(text) ? pickN(lrigs.filter(c => lvOf(c) === 0 && c.Team === team && c.CardClass !== center), 2, rand) : [];
    const assist0 = t?.Type === 'アシストルリグ' ? lrigs.find(c => lvOf(c) === 0 && c.CardClass === t.CardClass) : mates0[0];
    const assist1 = t?.Type === 'アシストルリグ' ? undefined : mates0[1];
    // ── ルリグデッキの残り・メインの札 ──
    const lrigExtra = [...(t && !isLrig && !['シグニ', 'スペル'].includes(t.Type) ? [t] : []), ...names.filter(c => !['シグニ', 'スペル', 'ルリグ'].includes(c.Type))];
    const okColor = new Set([...line.flatMap(c => [...(c.Color ?? '')]), ...[...(t?.Color ?? '')]].filter(ch => COLORS.includes(ch)));
    const helperAll = d ? causes(d, okColor, center, top, cls, rand) : [];
    if (d && /ARTS_USE/.test(timing.join())) helperAll.push(...pickN(cards.filter(c => c.Type === 'アーツ' && meetsRestriction(c.Restriction ?? '-', center) && [...(c.Color ?? '')].every(ch => okColor.has(ch) || ch === '無')), 3, rand));
    const helperLrig = helperAll.filter(c => !['シグニ', 'スペル'].includes(c.Type)), helperMain = helperAll.filter(c => ['シグニ', 'スペル'].includes(c.Type));
    const lrigDeck = [...new Set([...line, ...(assist0 ? [assist0] : []), ...(assist1 ? [assist1] : []), ...lrigExtra, ...helperLrig].map(c => c.CardNum))];
    const lrigColor = new Set([...line.flatMap(c => [...(c.Color ?? '')]), ...[...(t?.Color ?? '')], ...[...(t?.Cost ?? '')], ...[...text.matchAll(/《([白赤青緑黒])/g)].map(m => m[1])].filter(ch => COLORS.includes(ch)));
    const mainT = t && ['シグニ', 'スペル'].includes(t.Type) ? t : undefined;
    const partners = names.filter(c => ['シグニ', 'スペル'].includes(c.Type));
    const placeable = signi.filter(c => lvOf(c) <= top && !/【ライズ】/.test(c.EffectText ?? '') && meetsRestriction(c.Restriction ?? '-', center));
    const own = mainT?.Type === 'シグニ' ? classesOf(mainT).at(-1) : undefined;
    const friends = cls.filter(x => signi.some(c => has(c, x))).flatMap(x => pickN(placeable.filter(c => has(c, x)), 4, rand));
    const mates = own ? pickN(placeable.filter(c => has(c, own)), 3, rand) : [];
    const colored = (ch: string) => pickN(placeable.filter(c => c.Color === ch), 2, rand);
    const energyKinds = [...lrigColor].flatMap(colored);
    const spells = pickN(cards.filter(c => c.Type === 'スペル' && [...(c.Color ?? '')].every(ch => lrigColor.has(ch)) && meetsRestriction(c.Restriction ?? '-', center)), 2, rand);
    const guards = pickN(signi.filter(c => c.Guard === '1' && lvOf(c) <= top && (c.Restriction ?? '-') === '-'), 1, rand);
    const kinds: [CardData | undefined, number][] = [[mainT, 5], ...helperMain.map(c => [c, 4] as [CardData, number]), ...partners.map(c => [c, 3] as [CardData, number]), ...friends.map(c => [c, 3] as [CardData, number]), ...mates.map(c => [c, 2] as [CardData, number]),
      ...energyKinds.map(c => [c, 3] as [CardData, number]), ...spells.map(c => [c, 2] as [CardData, number]), ...guards.map(c => [c, 3] as [CardData, number])];
    const mainDeck = kinds.flatMap(([c, n]) => c ? Array.from({ length: n }, () => c.CardNum) : []);
    const filler = pickN(placeable.filter(c => [...(c.Color ?? '')].some(ch => lrigColor.has(ch)) || c.Color === '無'), 8, rand);
    for (let i = 0; mainDeck.length < 50 && filler.length; i++) mainDeck.push(filler[i % filler.length].CardNum);
    const deck = { name: t ? `${d!.effect.effectId}_v${v}` : 'aite', lrigDeck, mainDeck,
      roles: { centerLrig: line[0].CardNum, assistLrigL: assist0?.CardNum ?? null, assistLrigR: assist1?.CardNum ?? null },
      plan: { ...normalizeCpuDeckPlan(undefined), cardUse: Object.fromEntries([...lrigExtra, ...helperLrig].filter(c => c.Type === 'アーツ' || c.Type === 'アシストルリグ' || c.Type === 'ピース').map(c => [c.CardNum, 'both'])) } } as unknown as SelfPlayDeck;

    const place = (s0: PlayerState, cardMap: Map<string, CardData>): PlayerState => {
      const s = structuredClone(s0), card = (id: string) => cardMap.get(numOf(id));
      const goal = isLrig && onPlay ? top - 1 : top;
      s.field.lrig = []; const from = [...s0.field.lrig, ...s0.lrig_deck];
      for (const c of line.filter(c => lvOf(c) <= goal)) { const i = from.findIndex(id => numOf(id) === c.CardNum); if (i >= 0) s.field.lrig.push(...from.splice(i, 1)); }
      s.lrig_deck = from.filter(id => id !== s0.field.assist_lrig_l?.[0] && id !== s0.field.assist_lrig_r?.[0]);
      const pool = [...s0.deck, ...s0.hand, ...s0.life_cloth];
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      const take = (pred: (id: string) => boolean, n: number) => { const out: string[] = []; for (let i = 0; i < pool.length && out.length < n;) { if (pred(pool[i])) out.push(...pool.splice(i, 1)); else i++; } return out; };
      const isT = (id: string) => !!mainT && numOf(id) === mainT.CardNum;
      const isHelper = (id: string) => helperMain.some(c => c.CardNum === numOf(id));
      const isFriend = (id: string) => partners.some(c => c.CardNum === numOf(id)) || isHelper(id) || cls.some(x => has(card(id)!, x)) || (!!own && has(card(id)!, own));
      const canStand = (id: string) => card(id)?.Type === 'シグニ' && lvOf(card(id)) <= goal && !/【ライズ】/.test(card(id)?.EffectText ?? '');
      const burst = d?.effect.effectType === 'LIFE_BURST';
      s.life_cloth = [...take(id => burst && isT(id), 3), ...take(id => !isT(id), burst ? 2 : v % 4 === 3 ? 1 : 4)];
      const onField = mainT?.Type === 'シグニ' && !burst && (!onPlay || v % 3 === 2);
      const rise = /【ライズ】/.test(mainT?.EffectText ?? '');
      s.field.signi = [null, null, null];
      if (onField) s.field.signi[1] = [...(rise || /下に/.test(text) ? take(id => !isT(id) && isFriend(id) && canStand(id), 2) : []), ...take(isT, 1)];
      const friendsN = v % 2 === 0 ? 2 : 1;
      for (const z of [0, 2].slice(0, friendsN)) { const f = take(id => !isT(id) && isFriend(id) && canStand(id) && lvOf(card(id)) <= 2, 1)[0] ?? take(id => !isT(id) && canStand(id) && lvOf(card(id)) <= 2, 1)[0]; if (f) s.field.signi[z] = [f]; }
      s.hand = [...take(isT, onField ? 1 : 2), ...take(isHelper, 3), ...take(id => !isT(id) && isFriend(id), v % 4 === 1 ? 1 : 3), ...take(id => card(id)?.Type === 'スペル', 1), ...take(id => card(id)?.Guard === '1', 1)];
      s.trash = [...take(isT, 1), ...take(id => !isT(id) && isFriend(id), 5), ...take(id => !isT(id), 5)];
      s.energy = [...[...lrigColor].flatMap(ch => take(id => !isT(id) && card(id)?.Color === ch, lrigColor.size > 2 ? 3 : 4)), ...take(id => !isT(id) && isFriend(id), 2)];
      while (s.energy.length < 8 && pool.length > 12) s.energy.push(...take(id => !isT(id), 1));
      s.coins = 5; s.deck = pool;
      return s;
    };
    return { deck, place, helpers: helperAll.map(c => c.CardNum) };
  }
  return { side, dress };
}

/** 開始の行を狙った盤面にする（狙った席＝host。偶数の型は host の番から、奇数の型は guest の番から）。 */
export function drillRow(row: BattleStateRow, host: PlayerState, guest: PlayerState, variant: number): BattleStateRow {
  const active = Math.floor(variant / 2) % 2 === 0 ? row.host_id : row.guest_id;
  return { ...row, host_state: host, guest_state: guest, turn_count: 4, active_user_id: active, first_player_id: row.guest_id } as BattleStateRow;
}

/**
 * 🆕2026-12-26＝`--push`＝**きっかけを待たず**、狙った効果をスタックへ直接積んで始める（解決・選択・支払い画面・後始末は対戦の本物の経路）。
 * ⚠「きっかけが起きたら積まれるか」は見ていない（それは `collect*Triggers` の golden と `--drill` の本来の流れが見る）。
 *   【起】の支払いも済んだものとして始める。
 */
export function pushRow(row: BattleStateRow, d: Drill): BattleStateRow {
  const me = structuredClone(row.host_state), op = row.guest_state, t = d.card, tm = (d.effect.timing ?? []).join('|'), text = t.EffectText ?? '';
  const isT = (id: string) => numOf(id) === t.CardNum;
  const pull = (ks: ('hand' | 'deck' | 'trash' | 'energy' | 'lrig_deck')[]) => { for (const k of ks) { const i = me[k].findIndex(isT); if (i >= 0) return me[k].splice(i, 1)[0]; } return undefined; };
  let src = [...me.field.signi.flatMap(z => z?.at(-1) ?? []), me.field.lrig.at(-1), me.field.assist_lrig_l?.at(-1), me.field.key_piece].find((id): id is string => !!id && isT(id));
  const left = /ON_TRASH|ON_BANISH|ON_LEAVE|DISCARD|LIFE_BURST/.test(tm) || d.effect.effectType === 'LIFE_BURST';
  if (left) { if (!src) { src = pull(['hand', 'deck', 'trash']); if (src) me.trash.push(src); } }
  else if (/REVEAL/.test(tm)) src = me.hand.find(isT) ?? src;
  else if (!src && /シグニ|レゾナ/.test(t.Type)) { src = pull(['hand', 'deck', 'trash', 'lrig_deck']); if (src) { if (me.field.signi[1]?.length) me.trash.push(...me.field.signi[1]!); me.field.signi[1] = [src]; } }
  else if (!src && t.Type === 'キー') { src = pull(['lrig_deck']); if (src) me.field.key_piece = src; }
  else if (!src) { src = pull(['hand', 'lrig_deck', 'deck']); if (src && /ピース/.test(t.Type)) me.excluded = [...(me.excluded ?? []), src]; else if (src) (/ルリグ|アーツ/.test(t.Type) ? me.lrig_trash : me.trash).push(src); }
  const own = me.field.signi.flatMap(z => z?.at(-1) ?? []), opp = op.field.signi.flatMap(z => z?.at(-1) ?? []);
  const scope = d.effect.triggerScope ?? 'self', trig = /opp/.test(scope) ? opp[0] : /any/.test(scope) ? own.find(id => id !== src) ?? src : src;
  const oppTurn = /相手のターン|対戦相手のアタックフェイズ/.test(text) && !/ON_PLAY/.test(tm) && d.variant % 2 === 1;
  const owner = row.host_id, turnId = oppTurn ? row.guest_id! : owner;
  const entry = { id: `push-${d.effect.effectId}`, playerId: owner, cardNum: src ?? t.CardNum, effectId: d.effect.effectId, label: `${t.CardName} の効果（直接）`, effect: d.effect, ...(trig ? { triggeringCardNum: trig } : {}) };
  const phase = /ATTACK_SIGNI/.test(tm) ? 'ATTACK_SIGNI' : /ATTACK/.test(tm) || oppTurn ? 'ATTACK_ARTS' : 'MAIN';
  return { ...row, host_state: me, turn_phase: phase, active_user_id: turnId, pending_effect: null,
    effect_stack: { turnPlayerId: turnId, pendingTurn: [], pendingOpp: [], orderTurnDone: true, orderOppDone: true, queue: [entry] } } as unknown as BattleStateRow;
}
