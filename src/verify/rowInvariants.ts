// 盤面データの不変条件（自己対戦の走査 `scripts/selfplay/selfPlayInvariants.ts` と、画面の通し対戦 `src/verify/match.tsx` で共用）。
import type { BattleStateRow, CardData, PlayerState } from '../types';

export const numOf = (id: string) => id.split('#')[0];
export const LRIG_TYPES = new Set(['ルリグ', 'アシストルリグ', 'アーツ', 'ピース', 'チームピース', 'キー', 'レゾナ', 'クラフト']);

export function locate(r: BattleStateRow) {
  const loc = new Map<string, string>();
  const dup = new Map<string, string>();
  const put = (id: string | null | undefined, where: string) => {
    if (!id || typeof id !== 'string') return;
    const prev = loc.get(id);
    const base = (w: string) => w.replace(/\[\d+\]/, '').replace(/\((上|下)\)$/, '');
    if (prev !== undefined && base(prev) !== base(where)) dup.set(id, `${dup.get(id) ?? prev} / ${where}`);
    loc.set(id, where);
  };
  for (const [side, s] of [['H', r.host_state], ['G', r.guest_state]] as [string, PlayerState][]) {
    s.deck.forEach(id => put(id, `${side}デッキ`));
    s.hand.forEach(id => put(id, `${side}手札`));
    s.life_cloth.forEach(id => put(id, `${side}ライフ`));
    s.trash.forEach(id => put(id, `${side}トラッシュ`));
    s.lrig_trash.forEach(id => put(id, `${side}ルリグトラッシュ`));
    s.energy.forEach(id => put(id, `${side}エナ`));
    // ⚠`bonds`（絆）は**カード名の一覧**で置き場ではない＝数えない（数えると NEW の誤検出になる）
    s.field.lrig.forEach(id => put(id, `${side}ルリグ`));
    s.field.signi.forEach((st, z) => (st ?? []).forEach((id, d) => put(id, `${side}シグニ${z}${d === st!.length - 1 ? '(上)' : '(下)'}`)));
    (s.field.assist_lrig_l ?? []).forEach(id => put(id, `${side}アシストL`));
    (s.field.assist_lrig_r ?? []).forEach(id => put(id, `${side}アシストR`));
    put(s.field.check, `${side}チェック`);
    (s.field.check_rest ?? []).forEach(id => put(id, `${side}チェック`));
    put(s.field.key_piece, `${side}キー`);
    (s.field.key_piece_extra ?? []).forEach(id => put(id, `${side}キー`));
    (s.field.free_zone ?? []).forEach(id => put(id, `${side}フリー`));
    put(s.field.cheer, `${side}チア`);
    (s.field.cheer_under ?? []).forEach(id => put(id, `${side}チア下`));
    (s.field.beat_zone ?? []).forEach(id => put(id, `${side}ビート`));
    (s.field.signi_traps ?? []).forEach((id, z) => put(id, `${side}トラップ${z}`));
    (s.field.signi_soul ?? []).forEach((id, z) => put(id, `${side}ソウル${z}`));
    (s.field.signi_charms ?? []).forEach((id, z) => put(id, `${side}チャーム${z}`));
    (s.field.signi_acce ?? []).forEach((ids, z) => (ids ?? []).forEach(id => put(id, `${side}アクセ${z}`)));
    (s.field.signi_facedown_attached ?? []).forEach((ids, z) => (ids ?? []).forEach(id => put(id, `${side}裏向き付け${z}`)));
    (s.field.signi_magic_boxes ?? []).forEach((id, z) => put(id, `${side}マジックボックス${z}`));
    (s.field.signi_seeds ?? []).forEach((id, z) => put(id, `${side}シード${z}`));
    (s.field.facedown_signi ?? []).forEach((id, z) => put(id, `${side}裏向きシグニ${z}`));
    Object.values(s.field.trap_under ?? {}).flat().forEach(id => put(id, `${side}トラップの下`));
    (s.field.facedown_under ?? []).forEach((ids, z) => (ids ?? []).forEach(id => put(id, `${side}裏向きシグニの下${z}`)));
    (s.excluded ?? []).forEach(id => put(id, `${side}除外`));
    (s.lrig_deck ?? []).forEach(id => put(id, `${side}ルリグデッキ`));
    (s.facedown_lrig_zone_cards ?? []).forEach(id => put(id, `${side}ルリグゾーン裏向き`));
    (s.pending_crashed_cards ?? []).forEach(id => { if (!loc.has(id)) put(id, `${side}クラッシュ待ち`); });
  }
  return { loc, dup };
}

/** 値の中の文字列を全部（盤面データの外に一時的に持たれたカード ID を拾う）。 */
export function findStrings(o: unknown, out: string[] = []): string[] {
  if (typeof o === 'string') out.push(o);
  else if (o && typeof o === 'object') for (const x of Object.values(o)) findStrings(x, out);
  return out;
}

export function findPaths(o: unknown, id: string): string[] {
  const hits: string[] = [];
  (function walk(v: unknown, path: string) {
    if (hits.length > 4) return;
    if (v === id) { hits.push(path); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? path : `${path}.${k}`);
  })(o, '');
  return hits;
}

export function shapeIssues(r: BattleStateRow, cardMap: Map<string, CardData>): string[] {
  const out: string[] = [];
  for (const [side, s] of [['H', r.host_state], ['G', r.guest_state]] as [string, PlayerState][]) {
    if (s.field.signi.length !== 3) out.push(`${side} signi長さ${s.field.signi.length}`);
    // ⚠裏返し・コピー（`card_identity_overrides`＝個体を別のカードとして扱う）を当てて種別を見る（REV＝スペルの個体が裏面のシグニになる）
    const ov = { ...(r.host_state.card_identity_overrides ?? {}), ...(r.guest_state.card_identity_overrides ?? {}) } as Record<string, string>;
    const ty = (id: string) => cardMap.get(numOf(ov[id] ?? id))?.Type ?? '?';
    for (const [z, arr] of [['手札', s.hand], ['デッキ', s.deck], ['エナ', s.energy], ['ライフ', s.life_cloth], ['トラッシュ', s.trash]] as [string, string[]][])
      // 🔴2026-12-30＝レゾナも数える（旧＝除外していた＝エナチャージしたレゾナがエナに残る報告 `7d166a5c` を検査が見逃した）。
      for (const id of arr) if ((LRIG_TYPES.has(ty(id)) && ty(id) !== 'クラフト') || /レゾナ/.test(ty(id))) out.push(`${side}${z}にルリグデッキ系 ${id}(${ty(id)})`);
    // 《レゾネーター》は原文で「場を離れる場合、代わりにルリグトラッシュに置かれる」。
    for (const id of s.lrig_trash) if (['シグニ', 'スペル'].includes(ty(id)) && numOf(id) !== 'PR-K065B') out.push(`${side}ルリグトラッシュにメイン系 ${id}(${ty(id)})`);
    s.field.signi.forEach((st, z) => { const top = st?.at(-1); if (top && !/^(シグニ|レゾナ)/.test(ty(top))) out.push(`${side}シグニ${z}の上が ${top}(${ty(top)})`); });
    const lt = s.field.lrig.at(-1); if (lt && !['ルリグ'].includes(ty(lt))) out.push(`${side}ルリグゾーンの上が ${lt}(${ty(lt)})`);
    // 🆕付いている札が浮いている＝シグニのいないゾーンに【チャーム】【アクセ】【ソウル】が残る（場を離れる処理が後始末をしていない）
    for (let z = 0; z < 3; z++) {
      if (s.field.signi[z]?.length) continue;
      if (s.field.signi_charms?.[z]) out.push(`${side}ゾーン${z}にシグニがいないのに【チャーム】 ${s.field.signi_charms[z]}`);
      const ac = s.field.signi_acce?.[z]; if (Array.isArray(ac) ? ac.length : ac) out.push(`${side}ゾーン${z}にシグニがいないのに【アクセ】 ${ac}`);
      if (s.field.signi_soul?.[z]) out.push(`${side}ゾーン${z}にシグニがいないのに【ソウル】 ${s.field.signi_soul[z]}`);
    }
    if (!Number.isFinite(s.coins ?? 0) || (s.coins ?? 0) < 0) out.push(`${side} coins=${s.coins}`);
    for (const id of [...s.hand, ...s.deck, ...s.trash, ...s.energy]) if (!cardMap.has(numOf(id))) out.push(`${side} 未知のカード ${id}`);
  }
  // NaN をどこかに持っていないか
  (function walk(v: unknown, path: string) {
    if (typeof v === 'number' && !Number.isFinite(v)) out.push(`NaN/Inf at ${path}`);
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  })({ h: r.host_state, g: r.guest_state }, '');
  return out;
}
