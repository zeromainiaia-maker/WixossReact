import type { PlayerState, UsingCard } from '../types';

/**
 * **使用中のカードをチェックゾーンに置いておく**（2026-12-27・ユーザー指示）。
 *
 * アーツ・ピースは使ったら効果の処理が終わるまで使った側のチェックゾーンにあり、終わってからルリグトラッシュ
 * （アンコールならルリグデッキ・ピースとクラフトは除外＝`isExiledAfterUse`）へ移る。旧＝使った瞬間に行き先へ置いていた。
 * - 札は `field.check_rest` に置く（チェックゾーンの枚数・表示・置き場の走査がそのまま効く）。
 * - 行き先は `using_cards` に控える。片付けは `reduceBattle` の `settleUsingCards` が全部の書き込みで行う。
 * - 「このカードをルリグデッキに戻す」など自分を動かす効果は、実行の直前に `releaseUsingCard` で行き先へ置いてから動かす（`execStub`）。
 * 🆕2026-12-30（公式FAQ `WX24-P2-050`・`WX21-054`）＝**ライフバーストを発動中のカード**も同じ（`burst`）。旧＝発動した瞬間にエナへ置いていたので、
 *   「あなたのエナゾーンから〜を手札に加える」でそのカード自身を取れ、エナの枚数・コストにも数え、
 *   「対戦相手のエナゾーンに置かれたとき」がバーストで場を離れたシグニからも発動していた。
 * ⚠手札などから使うふつうのスペルは `spell_in_check_zone`（行き先は `finalizeUsedCardPlacement`）。
 */
type Pair = [user: PlayerState, other: PlayerState];
const without = (xs: readonly string[] | undefined, id: string) => (xs ?? []).filter(x => x !== id);
const PLACES = ['lrig_trash', 'lrig_deck', 'trash', 'excluded', 'energy'] as const;

/** 「いま使った」印を進める（画面の表示用）。 */
export const markUsedInCheck = (s: PlayerState, id: string): PlayerState =>
  ({ ...s, last_used_in_check: { id, n: (s.last_used_in_check?.n ?? 0) + 1 } });

/** もう行き先に置いてある使用カードを、使った側のチェックゾーンへ移す（どこにも見つからなければ何もしない）。 */
export function holdUsingCard(user: PlayerState, other: PlayerState, id: string, opts: { by?: string; exile?: boolean; burst?: boolean; /** 使った印は付け済み（窓を開いたとき） */ marked?: boolean } = {}): Pair {
  for (const mine of [true, false]) {
    const st = mine ? user : other;
    const at = PLACES.find(z => (st[z] ?? []).includes(id));
    if (!at) continue;
    const taken: PlayerState = { ...st, [at]: (st[at] ?? []).filter((_, i, xs) => i !== xs.lastIndexOf(id)) };
    const u = mine ? taken : user;
    const mark: UsingCard = { id, place: opts.exile && at !== 'lrig_deck' ? 'excluded' : at,
      ...(mine ? {} : { ownerIsOpponent: true }), ...(opts.burst ? { burst: true as const } : {}), ...(opts.by && opts.by !== id ? { by: opts.by } : {}) };
    return [
      { ...(opts.marked ? u : markUsedInCheck(u, id)), using_cards: [...(u.using_cards ?? []).filter(c => c.id !== id), mark],
        field: { ...u.field, check_rest: [...without(u.field.check_rest, id), id] } },
      mine ? other : taken,
    ];
  }
  return [user, other];
}

/** 効果で別の場所へ動いたか（手札・場の下・付属など）。 */
function movedElsewhere(s: PlayerState, id: string): boolean {
  const f = s.field;
  const inAny = (xs: readonly (string | null | undefined)[] | null | undefined) => !!xs?.includes(id);
  return [s.hand, s.deck, s.energy, s.life_cloth, s.trash, s.lrig_trash, s.lrig_deck, s.excluded].some(inAny)
    || f.signi.some(inAny) || inAny(f.lrig) || inAny(f.assist_lrig_l) || inAny(f.assist_lrig_r)
    || f.cheer === id || inAny(f.cheer_under) || inAny(f.signi_charms) || inAny(f.signi_soul)
    || !!f.signi_acce?.some(inAny) || !!f.signi_facedown_attached?.some(inAny)
    || f.key_piece === id || inAny(f.key_piece_extra);
}

/** 使用中のカードを控えておいた行き先へ置く（使用中でなければ何もしない＝同じ参照を返す）。 */
export function releaseUsingCard(user: PlayerState, other: PlayerState, id: string | null | undefined): Pair {
  const mark = id ? user.using_cards?.find(c => c.id === id) : undefined;
  if (!mark) return [user, other];
  const inCheck = (user.field.check_rest ?? []).includes(mark.id);
  const rest = user.using_cards!.filter(c => c.id !== mark.id);
  const u: PlayerState = { ...user, using_cards: rest.length > 0 ? rest : undefined,
    ...(inCheck ? { field: { ...user.field, check_rest: without(user.field.check_rest, mark.id) } } : {}) };
  if (!inCheck || movedElsewhere(u, mark.id) || movedElsewhere(other, mark.id)) return [u, other];
  const put = (s: PlayerState): PlayerState => mark.place === 'lrig_deck'
    ? { ...s, lrig_deck: [mark.id, ...s.lrig_deck] }
    : { ...s, [mark.place]: [...(s[mark.place] ?? []), mark.id] };
  return mark.ownerIsOpponent ? [u, put(other)] : [put(u), other];
}

/**
 * 使用中のカード自身を、そのカードの効果で別の場所へ動かす直前に取り上げる（使用中でなければ null）。
 * - 「チェックゾーンから別の領域に移動される場合、代わりにゲームから除外される」（`WX14-014`・`WXDi-P06-066`）で使ったカードなら、
 *   ここで除外して `exiled` を返す＝呼び出し側は動かさずに終わる。
 * - 相手のカードを使っていたなら `user` に `borrowed_cards` の印を残す（持ち主の領域へ直接置くなら `ownerIsOpponent` を見る）。
 */
export function takeUsingCard(user: PlayerState, other: PlayerState, id: string | null | undefined):
{ user: PlayerState; other: PlayerState; exiled: boolean; ownerIsOpponent: boolean } | null {
  const mark = id ? user.using_cards?.find(c => c.id === id) : undefined;
  if (!mark || !(user.field.check_rest ?? []).includes(mark.id)) return null;
  const ownerIsOpponent = !!mark.ownerIsOpponent;
  if (mark.place === 'excluded') {
    const [u, o] = releaseUsingCard(user, other, mark.id);
    return { user: u, other: o, exiled: true, ownerIsOpponent };
  }
  const rest = user.using_cards!.filter(c => c.id !== mark.id);
  return {
    user: { ...user, using_cards: rest.length > 0 ? rest : undefined, field: { ...user.field, check_rest: without(user.field.check_rest, mark.id) },
      ...(ownerIsOpponent ? { borrowed_cards: [...(user.borrowed_cards ?? []).filter(x => x !== mark.id), mark.id] } : {}) },
    other, exiled: false, ownerIsOpponent,
  };
}

const OWNER_ZONES = ['trash', 'energy', 'hand', 'deck', 'life_cloth', 'excluded', 'lrig_trash'] as const;

/**
 * 相手のカード（`borrowed_cards`＝使った相手のスペルを自分のシグニの下・【チャーム】などにしたもの）が場を離れて自分の領域へ
 * 置かれていたら、**持ち主の同じ領域**へ移す。場にある間は何もしない＝いつ呼んでもよい。
 */
function returnBorrowed(user: PlayerState, owner: PlayerState): Pair {
  if (!user.borrowed_cards?.length) return [user, owner];
  let u = user;
  let o = owner;
  const keep: string[] = [];
  for (const id of user.borrowed_cards) {
    if (OWNER_ZONES.some(z => (o[z] ?? []).includes(id))) continue;
    const at = OWNER_ZONES.find(z => (u[z] ?? []).includes(id));
    if (!at) { keep.push(id); continue; }
    const top = at === 'deck' && u.deck[0] === id;
    u = { ...u, [at]: (u[at] ?? []).filter(x => x !== id) };
    o = { ...o, [at]: top ? [id, ...o.deck] : [...(o[at] ?? []), id] };
  }
  return keep.length === user.borrowed_cards.length ? [user, owner] : [{ ...u, borrowed_cards: keep.length > 0 ? keep : undefined }, o];
}

/** 両プレイヤーぶんの `returnBorrowed`。 */
export function sweepBorrowedCards(a: PlayerState, b: PlayerState): { a: PlayerState; b: PlayerState } {
  if (!a.borrowed_cards?.length && !b.borrowed_cards?.length) return { a, b };
  const [a1, b1] = returnBorrowed(a, b);
  const [b2, a2] = returnBorrowed(b1, a1);
  return { a: a2, b: b2 };
}

/** チェックゾーンに留まっている札のうち、使用中のカードを除いたもの（ターン終了時の片付け・「チェックゾーンから」の自動選択用）。 */
export function idleCheckRest(state: PlayerState): string[] {
  const rest = state.field.check_rest ?? [];
  return state.using_cards?.length ? rest.filter(n => !state.using_cards!.some(c => c.id === n)) : rest;
}
