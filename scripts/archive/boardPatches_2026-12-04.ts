// 2026-12-04 の未確認効果（試験用の盤面に前提が無かった約60効果）を前提つきの盤面で回した入力。behaviorAudit.ts --board-patch 用。未確認効果ごとに前提を満たす盤面を組む（2026-12-04）。
import type { CardData, PlayerState } from '../../src/types';

type R = void | { declareName?: string; choose?: string[] };
type H = { cardMap: Map<string, CardData>; labels: Map<string, string>; find: (pred: (c: CardData) => boolean, n?: number, label?: string) => string[] };
type Ctx = { ownerState: PlayerState; otherState: PlayerState; [k: string]: unknown };

const isSigni = (c: CardData) => c.Type === 'シグニ';
const cls = (c: CardData, x: string) => (c.CardClass ?? '').includes(x);
const txt = (c: CardData) => c.EffectText ?? '';
const lv = (c: CardData) => parseInt(c.Level ?? '', 10);
const pw = (c: CardData) => parseInt(c.Power ?? '', 10);
const top = (st: PlayerState, z: number) => st.field.signi[z]?.at(-1);
const put = (st: PlayerState, z: number, stack: string[]) => { st.field.signi[z] = stack; };
const clear = (st: PlayerState, z: number) => { st.field.signi[z] = null; };

const riseOn = (ctx: Ctx, h: H, z: number, extra: (c: CardData) => boolean = () => true) => {
  const [r] = h.find(c => isSigni(c) && txt(c).includes('【ライズ】') && extra(c), 1, '自ライズ');
  const [base] = h.find(c => isSigni(c), 1, '自ライズの下');
  put(ctx.ownerState, z, [base, r]);
  return r;
};

const P: Record<string, (ctx: Ctx, h: H) => R> = {
  // ── トラッシュに前提のカード ──
  'WX19-064-BURST': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => txt(c).includes('《トラップアイコン》：'), 1, '自トラップ')); },
  'WX20-002-E1': (ctx, h) => {
    const names = new Set<string>();
    ctx.ownerState.trash.push(...h.find(c => isSigni(c) && txt(c).includes('【アクセ】') && !names.has(c.CardName) && !!names.add(c.CardName), 3, '自アクセ'));
  },
  'WXEX2-09-E2': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => isSigni(c) && txt(c).includes('【ライズ】'), 1, '自ライズ')); clear(ctx.ownerState, 2); },
  'WXDi-P15-006-E2': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => isSigni(c) && txt(c).includes('【ライズ】'), 1, '自ライズ')); clear(ctx.ownerState, 2); },
  'WXEX2-14-E1': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => isSigni(c) && cls(c, '原子'), 1, '自原子'), ...h.find(c => c.Type === 'スペル', 1, '自スペル')); },
  'WXEX2-19-E1': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => isSigni(c) && txt(c).includes('【アクセ】') && lv(c) <= 2, 1, '自アクセLv2')); },
  'WXK02-002-E1': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => isSigni(c) && txt(c).includes('【ライズ】'), 1, '自ライズ'), ...h.find(c => isSigni(c) && cls(c, 'アーム'), 1, '自アーム')); },
  'WDK15-001-E2': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => isSigni(c) && txt(c).includes('【ライズ】') && (c.Color ?? '').includes('黒'), 1, '自黒ライズ'), ...h.find(c => isSigni(c) && cls(c, 'ウェポン'), 1, '自ウェポン')); },
  'WXK05-016-E2': (ctx, h) => {
    const d = h.find(c => isSigni(c), 1, '自このターン捨てた');
    ctx.ownerState.trash.push(...d); ctx.ownerState.turn_hand_discarded_cards = d; clear(ctx.ownerState, 2);
  },
  'WDK13-008-E1': (ctx, h) => {
    // レベル 1+2+4＝7 の＜宇宙＞を3枚だけ置く（自動操作は先頭から取る）
    const out: string[] = [];
    for (const L of [1, 2, 4]) out.push(...h.find(c => isSigni(c) && cls(c, '宇宙') && lv(c) === L, 1, `自宇宙Lv${L}`));
    ctx.ownerState.trash = [...out, ...ctx.ownerState.trash];
  },
  // ── トリガー元 ──
  'WX25-P1-018-E1': (ctx, h) => {
    const [w] = h.find(c => isSigni(c) && cls(c, 'ウェポン'), 1, '自出たウェポン'); put(ctx.ownerState, 1, [w]); ctx.triggeringCardNum = w;
    ctx.ownerState.trash.push(...h.find(c => isSigni(c) && cls(c, 'ウェポン') && txt(c).includes('【クロス'), 1, '自クロスウェポン')); clear(ctx.ownerState, 2);
  },
  'SPDi44-08-E1': (ctx, h) => P['WX25-P1-018-E1'](ctx, h),
  'WX24-P1-013-E1': (ctx, h) => {
    const [d] = h.find(c => isSigni(c) && cls(c, '電機') && c.Color === '青', 1, '自出た電機'); put(ctx.ownerState, 1, [d]); ctx.triggeringCardNum = d; ctx.isOwnerTurn = true;
    ctx.ownerState.trash.push(...h.find(c => c.Type === 'スペル' && c.Color === '青', 1, '自青スペル'), ...h.find(c => c.Type === 'スペル' && c.Color === '赤', 1, '自赤スペル'));
  },
  'WX24-P1-015-E1': (ctx, h) => {
    const [d] = h.find(c => isSigni(c) && cls(c, '悪魔') && lv(c) === 2, 1, '自トラッシュされた悪魔Lv2'); ctx.ownerState.trash.push(d); ctx.triggeringCardNum = d; ctx.isOwnerTurn = true;
    ctx.ownerState.trash.push(...h.find(c => isSigni(c) && cls(c, '悪魔') && lv(c) === 1, 1, '自悪魔Lv1'), ...h.find(c => isSigni(c) && cls(c, '悪魔') && lv(c) === 3, 1, '自悪魔Lv3'));
    clear(ctx.ownerState, 2);
  },
  'WX21-004-E2': (ctx, h) => {
    const [d] = h.find(c => isSigni(c) && cls(c, '英知') && lv(c) === 3, 1, '自離れた英知Lv3'); ctx.ownerState.trash.push(d); ctx.triggeringCardNum = d; ctx.currentPhase = 'ATTACK';
    ctx.ownerState.energy.push(...h.find(c => isSigni(c) && cls(c, '英知') && lv(c) === 2, 1, '自エナ英知Lv2'), ...h.find(c => isSigni(c) && cls(c, '英知') && lv(c) === 3, 1, '自エナ英知Lv3'));
    clear(ctx.ownerState, 2);
  },
  'WXEX1-18-E1': (ctx, h) => {
    const [d] = h.find(c => isSigni(c) && cls(c, '英知'), 1, '自バニッシュされた英知'); ctx.ownerState.energy.push(d); ctx.triggeringCardNum = d; ctx.currentPhase = 'ATTACK';
    clear(ctx.ownerState, 2);
  },
  'WXEX2-18-E1': (ctx, h) => {
    const [d] = h.find(c => isSigni(c) && cls(c, '遊具'), 1, '自アタックした遊具'); put(ctx.ownerState, 1, [d]); ctx.ownerState.field.signi_down![1] = true; ctx.triggeringCardNum = d;
  },
  'WXK11-015-E3': (ctx) => { const t = top(ctx.otherState, 0)!; ctx.otherState.field.signi_down![0] = true; ctx.triggeringCardNum = t; },
  'WXK11-006-E4': (ctx) => { ctx.ownerState.field.lrig_down = true; ctx.triggeringCardNum = ctx.ownerState.field.lrig.at(-1); },
  'WXDi-P11-063-E2': (ctx, h) => {
    const src = String(ctx.sourceCardNum);
    for (let z = 0; z < 3; z++) if (ctx.ownerState.field.signi[z]?.includes(src)) clear(ctx.ownerState, z);
    const [host] = h.find(c => isSigni(c), 1, '自上のシグニ'); put(ctx.ownerState, 1, [src, host]);
  },
  'WX04-004-E2': (ctx, h) => {
    for (let z = 0; z < 3; z++) clear(ctx.ownerState, z);
    ctx.ownerState.hand.push(...h.find(c => isSigni(c) && cls(c, '美巧'), 1, '自手札美巧'));
    ctx.triggeringCardNum = top(ctx.otherState, 0); ctx.otherState.pending_signi_battle = { zoneIndex: 0 } as never;
  },
  'WX05-013-E2': (ctx) => { ctx.otherState.pending_signi_battle = { zoneIndex: 0 } as never; ctx.triggeringCardNum = top(ctx.otherState, 0); },
  // ── 場の前提 ──
  'WX10-060-E1': (ctx, h) => { put(ctx.otherState, 0, h.find(c => isSigni(c) && txt(c).includes('【クロス'), 1, '相クロス')); },
  'WX10-066-E1': (ctx, h) => { put(ctx.otherState, 0, h.find(c => c.Type === 'レゾナ', 1, '相レゾナ')); },
  'WXEX1-16-E2': (ctx, h) => { put(ctx.ownerState, 1, h.find(c => c.Type === 'レゾナ', 1, '自レゾナ')); },
  'WXK02-002-E2': (ctx, h) => { riseOn(ctx, h, 1); },
  'WD17-001-E2': (ctx, h) => { riseOn(ctx, h, 1); },
  'WDK06-R08-E1': (ctx, h) => { riseOn(ctx, h, 1, c => pw(c) >= 15000); },
  'WXDi-P06-059-E1': (ctx, h) => {
    const [r] = h.find(c => isSigni(c) && txt(c).includes('【ライズ】'), 1, '自ライズ');
    const [red] = h.find(c => isSigni(c) && c.Color === '赤', 1, '自下の赤');
    put(ctx.ownerState, 1, [red, r]);
  },
  'WXDi-P15-063-E1': (ctx, h) => {
    const [t] = h.find(c => isSigni(c) && cls(c, '解放派'), 1, '自解放派'); const [u] = h.find(c => isSigni(c), 1, '自下のカード');
    put(ctx.ownerState, 1, [u, t]);
  },
  'WXDi-P15-071-E1': (ctx, h) => { put(ctx.ownerState, 1, h.find(c => isSigni(c) && cls(c, '闘争派'), 1, '自闘争派')); },
  'WXDi-P15-083-E1': (ctx) => { (ctx.ownerState as PlayerState & { own_gate_zones?: number[] }).own_gate_zones = [1]; },
  'WX25-P2-079-E1': (ctx, h) => { put(ctx.ownerState, 1, h.find(c => isSigni(c) && cls(c, '電機'), 1, '自電機')); },
  'WX03-001-E1': (ctx, h) => { ctx.ownerState.last_field_trash_level = lv(h.cardMap.get(top(ctx.otherState, 0)!)!); },
  'WX09-Re01-E3': (ctx) => { ctx.otherState.field.signi_frozen![0] = true; ctx.otherState.field.signi_frozen![1] = true; },
  'WXK05-010-E2': (ctx, h) => { ctx.otherState.field.key_piece = h.find(c => c.Type === 'キー', 1, '相キー')[0]; },
  'WXK09-023-E1': (ctx, h) => {
    ctx.ownerState.energy = ctx.ownerState.energy.filter(n => !cls(h.cardMap.get(n)!, '電機'));
    ctx.ownerState.energy.unshift(...h.find(c => isSigni(c) && cls(c, '電機') && pw(c) === 5000, 1, '自エナ電機5000'), ...h.find(c => isSigni(c) && cls(c, '電機') && pw(c) === 7000, 1, '自エナ電機7000'));
    clear(ctx.ownerState, 1); clear(ctx.ownerState, 2);
  },
  'WXK11-077-E1': (ctx, h) => { ctx.ownerState.field.lrig = h.find(c => c.Type === 'ルリグ' && c.Color === '黒' && lv(c) === 3, 1, '自黒ルリグ'); },
  'WX24-P2-040-E1': (ctx, h) => {
    // 相手の場の1体と同じカードの別の1枚（別インスタンス）を相手のトラッシュへ
    const t = top(ctx.otherState, 1)!; ctx.otherState.trash.push(`${t}#2`); h.labels.set(`${t}#2`, '相同名のトラッシュ');
  },
  'WX25-P1-030-E2': (ctx) => { ctx.ownerState.last_cost_field_trash_count = 2; clear(ctx.ownerState, 1); clear(ctx.ownerState, 2); },
  'SPDi44-16-E2': (ctx) => { ctx.ownerState.last_cost_field_trash_count = 2; clear(ctx.ownerState, 1); clear(ctx.ownerState, 2); },
  'WX25-P3-015-E1': (ctx, h) => { ctx.ownerState.lrig_trash.push(...h.find(c => c.Type === 'アーツ' && !!c.Color && c.Color !== '無', 2, '自色アーツ'), ...h.find(c => c.Type === 'アーツ' && c.Color === '無', 1, '自無色アーツ')); },
  'WXDi-P06-077-E2': (ctx) => {
    const src = String(ctx.sourceCardNum);
    for (let z = 0; z < 3; z++) if (ctx.ownerState.field.signi[z]?.includes(src)) clear(ctx.ownerState, z);
    ctx.ownerState.energy.push(src);
  },
  'WXDi-P16-013-E2': (ctx, h) => { ctx.ownerState.trash.push(...h.find(c => (c.Color ?? '') === '黒', 20, '自黒')); },
  'PR-380-E1': (ctx, h) => {
    const [w] = h.find(c => isSigni(c) && c.Color === '白', 1, '自支払った白'); ctx.ownerState.trash.push(w); ctx.ownerState.last_cost_trashed_cards = [w];
    ctx.ownerState.lrig_trash.push(...h.find(c => c.Type === 'アーツ' && c.Color === '白', 1, '自白アーツ'), ...h.find(c => c.Type === 'レゾナ' && c.Color === '白', 1, '自白レゾナ'), ...h.find(c => c.Type === 'アーツ' && c.Color === '赤', 1, '自赤アーツ'));
  },
  // ── アシストルリグ ──
  'WXDi-D06-004-E3': (ctx, h) => { ctx.ownerState.field.assist_lrig_l = h.find(c => c.Type === 'アシストルリグ' && (c.Team ?? '').includes('DIAGRAM') && lv(c) === 1, 1, '自DIAGRAM Lv1'); },
  'WXDi-P02-030-E3': (ctx, h) => P['WXDi-D06-004-E3'](ctx, h),
  'WXDi-P03-030-E3': (ctx, h) => P['WXDi-D06-004-E3'](ctx, h),
  'WXDi-P05-010-E3': (ctx, h) => {
    ctx.ownerState.field.assist_lrig_l = h.find(c => c.Type === 'アシストルリグ' && !txt(c).includes('アタックフェイズアイコン') && !!c.GrowCost && !/×０$/.test(c.GrowCost), 1, '自アシスト');
  },
  'WD20-008-E1': () => ({ choose: ['self-3', 'opp-3'] }),
  'WX11-017-E1': () => ({ choose: ['c1'] }),
  // ── カード名の宣言 ──
  'WX18-028-E1': (ctx, h) => (clear(ctx.ownerState, 2), { declareName: h.cardMap.get(ctx.ownerState.deck[4])!.CardName }),
};
export default P;
