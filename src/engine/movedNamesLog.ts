import type { CardData, PlayerState } from '../types';
import { cardOf, getCardNum } from './execUtils';

/**
 * 🆕2026-12-15（ユーザー要望「`WD15-001` のようにトラッシュに送られたカードも、エナチャージのようにカード名をログに出す」）。
 *
 * 🔑**盤面の差分から名前を足す**＝トラッシュへ置く処理は engine だけで約200か所あり、枚数だけを書く行（「デッキトップ2枚をトラッシュへ」
 *   「手札からランダム1枚を…」「残り3枚を…」）が散っている。1か所ずつ書き足すと書き忘れが静かに残るので、
 *   解決の前後で**新しくトラッシュ（ルリグトラッシュ・エナ）に入った札のうち、ログにまだ名前が出ていないもの**を足す。
 * 🔑トラッシュ・ルリグトラッシュ・エナゾーンは公開領域＝名前を出しても漏れない（`hiddenInfo.ts`）。
 */
interface MovedGroup {
  /** 付ける行が無いときに作る行の見出し。 */
  label: string;
  /** どちら側の話か（両側が同時に動いたとき、付ける行を見分ける語）。 */
  side: RegExp;
  /** 行き先が分かる行。 */
  line: RegExp;
  ids: string[];
  /** 付ける行が無いときに新しい行を作る札（エナの支払いで置いた札は作らない＝支払いのたびに行が増えるため）。 */
  standalone: string[];
}

/** これから選ぶ・できなかった、を伝える行には付けない。 */
const NOT_DONE = /選択|選ぶ|選び|選んで|してもよい|できない|対象なし|無い|なし|にない|いない|スキップ|予約|ブロック/;

const nameOf = (id: string, cardMap: Map<string, CardData>) => (cardMap.get(id) ?? cardOf(cardMap, id))?.CardName ?? getCardNum(id);

export const quotedNames = (ids: readonly string[], cardMap: Map<string, CardData>): string =>
  ids.map(id => `《${nameOf(id, cardMap)}》`).join('・');

/** `after` に増えた札（同じ番号が複数あれば枚数で数える＝番号だけで組んだ盤面でも正しい）。 */
function added(before: readonly string[], after: readonly string[]): string[] {
  if (before === after) return [];
  const had = new Map<string, number>();
  for (const id of before) had.set(id, (had.get(id) ?? 0) + 1);
  return after.filter(id => {
    const n = had.get(id) ?? 0;
    if (n > 0) { had.set(id, n - 1); return false; }
    return true;
  });
}

/** 解決中に出た行へ、名前の出ていない札を足した行を返す（足すものが無ければ同じ配列）。 */
function nameMoved(lines: readonly string[], groups: MovedGroup[], cardMap: Map<string, CardData>): string[] {
  const said = (id: string) => { const n = nameOf(id, cardMap); return lines.some(l => l.includes(n)); };
  const missing = groups.map(g => ({ ...g, ids: g.ids.filter(id => !said(id)), anySaid: g.ids.some(said) })).filter(g => g.ids.length > 0);
  if (missing.length === 0) return lines as string[];
  const out = [...lines];
  const taken = new Set<number>();
  for (const g of missing) {
    const at = g.anySaid ? -1 : out.findLastIndex((l, i) => i < lines.length && !taken.has(i) && g.line.test(l) && !NOT_DONE.test(l)
      && (missing.length === 1 || g.side.test(l)));
    if (at >= 0) { taken.add(at); out[at] = `${out[at]}：${quotedNames(g.ids, cardMap)}`; continue; }
    const own = g.ids.filter(id => g.standalone.includes(id));
    if (own.length > 0) out.push(`${g.label}：${quotedNames(own, cardMap)}`);
  }
  return out;
}

function groupsOf(before: PlayerState, after: PlayerState, who: '自分' | '相手'): MovedGroup[] {
  const side = who === '相手' ? /相手/ : /自分|あなた/;
  const out: MovedGroup[] = [];
  const trash = added(before.trash, after.trash);
  if (trash.length > 0) {
    out.push({ label: `${who}のトラッシュへ`, side, line: /トラッシュ|捨て/, ids: trash, standalone: trash.filter(id => !before.energy.includes(id)) });
  }
  const lrig = added(before.lrig_trash ?? [], after.lrig_trash ?? []);
  if (lrig.length > 0) out.push({ label: `${who}のルリグトラッシュへ`, side, line: /ルリグトラッシュ/, ids: lrig, standalone: lrig });
  const energy = added(before.energy, after.energy);
  if (energy.length > 0) out.push({ label: '', side, line: /エナ/, ids: energy, standalone: [] });
  return out;
}

/** 効果の解決結果に、トラッシュ等へ動いた札の名前を足す（`executeAction`・対話の再開の出口で掛ける）。 */
export function withMovedCardNames<T extends { ownerState: PlayerState; otherState: PlayerState; logs: string[] }>(
  ctx: { ownerState: PlayerState; otherState: PlayerState; logs: string[]; cardMap: Map<string, CardData> }, r: T,
): T {
  if (r.ownerState === ctx.ownerState && r.otherState === ctx.otherState) return r;
  // 呼び出しの前からある行は触らない（途中で行の列を作り直す処理では、出てきた行を全部この解決のものとみなす）。
  const keep = r.logs.length >= ctx.logs.length && ctx.logs.every((l, i) => r.logs[i] === l) ? ctx.logs.length : 0;
  const fresh = r.logs.slice(keep);
  // 🆕2026-12-26＝同じ解決でエナを支払った回は、支払いでトラッシュへ置いた札を名前の付け足しに数えない
  //   （旧＝「デッキトップ1枚をトラッシュへ：《めくれた札》：《支払った札》」のように、関係のない行に付いていた）。
  const paidHere = fresh.some(l => l.startsWith('コスト支払い: '));
  const groups = [...groupsOf(ctx.ownerState, r.ownerState, '自分'), ...groupsOf(ctx.otherState, r.otherState, '相手')]
    .map(g => (paidHere && /のトラッシュへ$/.test(g.label) && !/ルリグ/.test(g.label)
      ? { ...g, ids: g.ids.filter(id => !(g.label.startsWith('自分') ? ctx.ownerState : ctx.otherState).energy.includes(id)) } : g))
    .filter(g => g.ids.length > 0);
  if (groups.length === 0) return r;
  const named = nameMoved(fresh, groups, ctx.cardMap);
  return named === fresh ? r : { ...r, logs: [...r.logs.slice(0, keep), ...named] };
}

/**
 * コストの支払いで出す行（【起】【出】など）＝`lines` に、支払いでトラッシュ・ルリグトラッシュへ動いた札の名前を足す。
 * ⚠エナの支払いは数えない（毎回の支払いで行が増える）。行が無ければ「コストでトラッシュへ：…」を作る。
 */
export function costLogLines(before: PlayerState, after: PlayerState, lines: readonly string[], cardMap: Map<string, CardData>): string[] {
  const groups = groupsOf(before, after, '自分').filter(g => g.label).map(g => {
    const ids = g.ids.filter(id => !before.energy.includes(id));
    return { ...g, label: g.label.replace('自分の', 'コストで'), ids, standalone: ids };
  }).filter(g => g.ids.length > 0);
  return nameMoved(lines, groups, cardMap);
}
