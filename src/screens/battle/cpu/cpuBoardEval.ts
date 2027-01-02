import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { describeCpuMove, type CpuMove } from './cpuMoves';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';
import { evalCondition } from '../../../engine/execUtils';
import type { ExecCtx } from '../../../engine/effectExecutor';
import { liveEffectsOf } from '../../../engine/triggerCollect';
import { condAll } from '../../../engine/effectConditions';
import { collectCrossGroups, filterIconGated } from '../../../engine/effectEngine';

/**
 * 🆕2026-12-14（CPU観戦の報告 2b45d1af）＝**このターンの《ヘブン》で攻撃のキーワード（【ランサー】ほか）が渡る見込み**。
 *   クロス状態のシグニが2体以上・そのうち1体以上がアップ・味方の場（ルリグ・シグニ）に「《ヘブン》したとき」に
 *   キーワードを与える【自】がある。🔑渡る先は**まだアタックしていないシグニ**＝クロスしていないシグニを後に殴らせる
 *   （《四結獣娘　緑姫》＝「あなたのシグニが《ヘブン》したとき、あなたのシグニ１体を対象とし、それは【ランサー】を得る」）。
 *   ⚠近似（条件・ターン1回は見ない）＝アタックの順番と勝ち筋の見積もりだけに使う。
 */
export function heavenKeywordGrant(
  st: PlayerState, cardMap: Map<string, CardData>, effectsOf: (id: string) => readonly CardEffect[],
): { crossed: boolean[] } | null {
  // 🆕2026-12-21＝《ヘブン》はクロスしている組ごと＝まだヘブンできる（1体以上アップの）組のシグニだけ。
  const groups = collectCrossGroups(st, cardMap).filter(g => !g.every(z => st.field.signi_down?.[z]));
  if (groups.length === 0) return null;
  const crossed = [0, 1, 2].map(z => groups.some(g => g.includes(z)));
  const sources = [st.field.lrig.at(-1), ...[0, 1, 2].map(z => st.field.signi[z]?.at(-1))].filter((n): n is string => !!n);
  const grants = sources.some(id => effectsOf(id).some(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_HEAVEN')
    && ((j: string) => j.includes('"type":"GRANT_KEYWORD"') && /"keyword":"(ランサー|Ｓランサー|Sランサー|アサシン|ダブルクラッシュ)"/.test(j))(JSON.stringify(e.action))));
  return grants ? { crossed } : null;
}

/**
 * CPU の**選択の精緻化**（§8／§6.4 `O-1` (g)）＝「どれを出すか／どれで殴るか」を盤面から決める純関数。
 *
 * ■ 立ち位置（ここに書かないもの）
 *   - **可否の判定は書かない**＝置けるか（`deployLimitBlockReason` 等）／アタックできるか（`signiAttackGate`）は
 *     人間と共有する既存の gate が唯一の権威。ここは**通った候補の中から1つ選ぶ**だけを担う。
 *     ⚠可否をここへ写経すると「人間には出せないのに CPU は出せる」型の無言のズレになる。
 *   - **実行も書かない**＝配置は CPU メインフェイズのループ、アタックは `performSigniAttack`（人間と同じ）。
 *
 * ■ (a)〜(f) までの CPU は**定義順／ゾーン順の決定論**で、盤面をまったく見ていなかった：
 *   - 召喚＝手札を**レベル昇順**に並べて「入る最初の1枚」＝**わざと弱い順に出す**形になっていた。
 *   - アタック＝**ゾーン0→1→2 の順に全部**＝正面に格上がいても突っ込んで自分だけ落ちる。
 *   本モジュールはその2点を盤面評価に置き換える。**評価は決定論**（同点は必ずゾーン／候補順で解決）＝
 *   実機シナリオが再現可能であることを優先する（乱択は入れない）。
 */

/** `pickCpuDeployCard` に渡す候補（**すでに「置ける」ことが確定した札だけ**を入れる）。 */
export interface CpuDeployCandidate {
  /** 手札のインスタンスID（`performGrow` 等と同じ綴り）。 */
  id: string;
  /** シグニのレベル。 */
  level: number;
  /** 🆕2026-12-20＝リミット消費（省略＝レベルと同じ・`cardLimitCost`）。 */
  limitCost?: number;
  /** 実効パワー（`calcFieldPowers` の値。無ければ印刷パワー）。`∞` は `Infinity`。 */
  power: number;
  /** 🆕§5.7 `S-1`＝強さ（パワー＋効果の点数＝`cpuCardStrength.ts`）。あればパワーの代わりに比べる。 */
  value?: number;
  /** 🆕§5.7 `S-1`＝【ガード】を持つ札（手札に残してルリグのアタックを防ぐ札）。 */
  guard?: boolean;
}

/**
 * 手札に残す【ガード】の枚数（最後の1枚は場に出さない）。
 * 🔴**実体は `cpuPolicy.DEFAULT_CPU_POLICY.keepGuards`**（§5.7 `S-9`）＝**値をここに書かない**。
 */
export const CPU_KEEP_GUARDS = DEFAULT_CPU_POLICY.keepGuards;

/**
 * 🆕2026-09-25（ユーザー報告「CPU がガード持ちを場に出しすぎて弱い」）＝**この札を出すと手札の【ガード】が
 * `keep` 枚を割り込むか**。探索（`cpuSearch.searchCpuMove`）が召喚の候補から外すのに使う。
 * 🔑規則は `pickCpuDeployCard` の `keepGuards` と同じ（手札の【ガード】が `keep` 枚以下なら、【ガード】は出さない）。
 * ⚠`keep` が 0 なら常に false（＝制限なし）。
 */
export function isGuardDeployHeldBack(
  id: string, hand: readonly string[], cardMap: Map<string, CardData>, keep: number,
): boolean {
  if (keep <= 0) return false;
  const isGuard = (n: string) => (cardMap.get(n) ?? cardMap.get(n.split('#')[0]))?.Guard === '1';
  if (!isGuard(id)) return false;
  return hand.filter(isGuard).length <= keep;
}

/**
 * いまのゾーンに置く1枚を選ぶ＝**「残りゾーンを埋められる範囲でいちばん強い札」**。
 *
 * 🔴**旧実装は「レベル昇順の最初の1枚」**だった＝リミットが余っていても弱い札から出すので、
 * 「Lv1×3体（合計パワー小）」に固定され、**強い札は一生手札で腐る**（実測＝Lv4のP12000を持っていても
 * Lv1のP3000から出す）。かといって単純に「パワー最大」にすると**リミットを1枚で食い潰して場が埋まらない**。
 *
 * そこで **「置ける体数」を落とさない範囲で最強**を選ぶ＝
 *   ① まずリミット内で**最大何体置けるか**（`bestCount`）を出す（レベル昇順の貪欲＝最大体数はこれで最適）
 *   ② その体数を維持できる札（＝`1 + 残りで置ける体数 >= bestCount`）だけに絞り
 *   ③ その中で**パワー最大**（同点はレベル大 → 候補配列の順＝決定論）
 *
 * ⚠**「体数」は残りゾーン数で頭打ちにする**（`zonesRemaining`）＝空きゾーンより多く数えると
 * 取り置きが過剰になり、いつまでも弱い札しか出せなくなる。
 * ⚠**取り置きは「他の候補の実レベル」で計算する**（`1` 固定にしない）＝手札が Lv3 ばかりのときに
 * 「Lv1が来る前提」で取り置くと、結局2体目が置けずリミットだけ余る。
 * 🔑体数が同じなら強い方が良い＝リミット5・Lv1(P3000)/Lv1(P2000)/Lv4(P12000) なら
 * **Lv4＋Lv1（2体・合計15000）**を選ぶ（Lv1×2体＝2体・5000 と体数は同じ）。
 *
 * @param zonesRemaining このゾーンを**含む**、これから埋められる残ゾーン数（1以上）。
 * @returns 選んだ候補の `id`。置ける札が無ければ `null`。
 */
export function pickCpuDeployCard(p: {
  candidates: readonly CpuDeployCandidate[];
  /** 残りリミット（`cpuLimit - fieldTotal`）。 */
  remainingLimit: number;
  zonesRemaining: number;
  /** 🆕§5.7 `S-1`＝いま手札にある【ガード】の枚数。指定すると最後の `keepGuards` 枚は場に出さない。 */
  handGuardCount?: number;
  /** 🆕§5.7 `S-9`＝手札に残す【ガード】の枚数（席ごとのポリシー）。省略時は `CPU_KEEP_GUARDS`。 */
  keepGuards?: number;
}): string | null {
  const { remainingLimit, zonesRemaining } = p;
  const keepGuards = p.keepGuards ?? CPU_KEEP_GUARDS;
  // 🔑【ガード】は手札で使う札＝場に出すのは余っている分だけ（2026-09-17 実機＝CPU がサーバント Ｏ を2枚とも場に出した）。
  const candidates = p.handGuardCount !== undefined && p.handGuardCount <= keepGuards
    ? p.candidates.filter(c => !c.guard)
    : p.candidates;
  const costOf = (c: CpuDeployCandidate) => c.limitCost ?? c.level;
  const fits = candidates.filter(c => costOf(c) <= remainingLimit);
  if (fits.length === 0) return null;
  /** レベル昇順の貪欲＝この予算・枠数で置ける**最大体数**（最大体数問題は昇順貪欲が最適）。 */
  const maxCount = (levels: readonly number[], budget: number, slots: number): number => {
    let used = 0, n = 0;
    for (const lv of [...levels].sort((a, b) => a - b)) {
      if (n >= slots || used + lv > budget) break;
      used += lv; n++;
    }
    return n;
  };
  const bestCount = maxCount(candidates.map(costOf), remainingLimit, zonesRemaining);
  const better = (a: CpuDeployCandidate, b: CpuDeployCandidate) =>
    ((b.value ?? b.power) - (a.value ?? a.power)) || (b.level - a.level) || (candidates.indexOf(a) - candidates.indexOf(b));
  // ①「置ける体数」を落とさない札の中で最強。
  const keepsBoardWide = fits.filter(c => {
    const others = candidates.filter(o => o !== c).map(costOf);
    return 1 + maxCount(others, remainingLimit - costOf(c), zonesRemaining - 1) >= bestCount;
  });
  if (keepsBoardWide.length > 0) return [...keepsBoardWide].sort(better)[0].id;
  // ②理屈上ここには来ない（体数最大を達成する札は必ず1枚はある）が、保険として最強を出す。
  return [...fits].sort(better)[0].id;
}

/**
 * アタック1回ぶんの見積り（`pickCpuAttackZone` の内部表現・golden から読めるよう export）。
 *
 * 🔑**バトルの公式ルール**（[タカラトミー ルール解説「バトル」](https://www.takaratomy.co.jp/products/wixoss/library/rule/word_051/)）＝
 * 「アタックしているシグニのパワーが**相手のシグニのパワー以上**の場合…相手のシグニをバニッシュします。
 * **未満**の場合…**両方のシグニが残ります**」。
 * ⚠つまり **同値はアタック側の勝ち**／**格下で殴っても自分は落ちない**（＝突っ込んでも損はしない）。
 * engine の `myPower >= opPower` はこの規則どおりで、**ここは engine に合わせてある**。
 * ⚠「相打ち」「自爆」という直感でこの表を書き換えないこと（実装も規則もそうなっていない）。
 */
export type CpuAttackValue =
  /** 正面が空＝ライフクロスに通る（最優先）。 */
  | 'life'
  /** 正面にいて**こちらのパワーが以上**＝相手シグニをバニッシュできる（同値も勝ち）。 */
  | 'winBattle'
  /** 正面が**格上**＝両方残る＝**何も起こらない**（損もしないので最後に撃つ）。 */
  | 'noEffect';

/** ゾーン1つのアタック価値。`facingPower` が `null` なら正面が空。 */
export function cpuAttackValueOf(attackerPower: number, facingPower: number | null): CpuAttackValue {
  if (facingPower === null) return 'life';
  return attackerPower >= facingPower ? 'winBattle' : 'noEffect';
}

/**
 * CPU が**次にアタックさせるシグニのゾーン**を選ぶ（アタックさせる札が無ければ `null`）。
 *
 * 🔴**旧実装は `findIndex`＝ゾーン0から順**＝盤面をまったく見ずに並び順で殴っていた。
 * 🔴**v1（〜2026-12-02）は「ライフに通る」を最優先**にしていた＝**正面が空のシグニが真っ先にライフを割り、
 *   開いたライフバーストでまだアタックしていないシグニが退かされる**（バグ報告 7d1f3f0a・ユーザー指摘）。
 *
 * v2 の順（上ほど先）：
 *   0. **強制アタック**（ルール由来の義務）
 *   1. **相手のライフが0** ならライフを割るアタック＝通れば勝ち（クラッシュ数の多い順）
 *   2. **アタック時の【自】で相手のシグニを除ける札**（`opensLane`）＝**正面を塞がれた味方が残っているときだけ**
 *      （先に除けば、塞がれていた味方がライフへ通る）
 *   3. **勝てるバトル**（ライフを割らない＝バーストを開かない）
 *   4. **何も起こらないが、アタック時の【自】がある**（`benefit`）
 *   5. **ライフを割るアタック**（正面が空・アサシン・ランサーで勝てる）＝**最後にまとめる**＝バーストで
 *      退かされても、もうアタックし終えた札しか残っていない。クラッシュ数の多い順（ダブルクラッシュを先に通す）。
 *   ✖ **何も起こらず【自】も無い**（格上の正面へ突っ込むだけ）＝**撃たない**（バグ報告 7d1f3f0a「無意味に攻撃」）。
 *     ⚠規則上アタッカーは落ちないが、**ダウンのまま相手のターンを迎える**（「ダウン状態のシグニを〜」の的になる）
 *     うえ、相手の「アタックされたとき」の【自】を誘発させるだけ＝得が無い。
 *
 * ⚠`crashes` も `benefit` も渡さないと **v1 の順**（ライフに通る → 勝てるバトル → 何も起きない・全部撃つ）＝`CpuPolicy.attackOrderV2: false`。
 * ⚠**同点は必ずゾーン番号昇順**で解決する（実機シナリオの再現性）。
 */
export function pickCpuAttackZone(p: {
  /** `canSigniAttack` を通ったゾーン（**可否はここで再判定しない**）。 */
  attackable: readonly number[];
  /** `collectForcedAttackZones` の結果。 */
  forced?: readonly number[];
  /** ゾーンのアタッカーの実効パワー。 */
  attackerPower: (zone: number) => number;
  /** 正面（`2 - zone`）の実効パワー。**正面が空なら `null`**。 */
  facingPower: (zone: number) => number | null;
  /** そのアタックで割るライフの枚数（0＝割らない）。省略＝正面が空なら1。 */
  crashes?: (zone: number) => number;
  /** アタックすると誘発する味方の【自】がある。省略＝あるとみなす（v1 互換）。 */
  benefit?: (zone: number) => boolean;
  /** アタック時の【自】で相手のシグニを除ける。 */
  opensLane?: (zone: number) => boolean;
  /** 相手のライフクロスの枚数。 */
  oppLife?: number;
  /**
   * 🆕2026-12-06（CPU観戦の報告 `804f410e`）＝アタック時の【自】が「手札が N 枚になるまで引く」（`untilHandCount`）。
   * 🔑**ほかに「アタックしたとき引く」味方が残っていれば、こちらを先に撃つ**＝先に枚数で引く札が足すぶんだけ、後で「N 枚まで」の引く枚数が減る
   *   （《幻水　ホタルイカ》で1枚引いてから《青幻水　リヴァイア》だと7枚、逆なら8枚）。
   *   ⚠ライフバーストで後の札が退かされても、先に「N 枚まで」引いた分は減らない＝順番を入れ替えて損をすることはない。
   */
  fillsHand?: (zone: number) => boolean;
  /** アタック時の【自】でカードを（枚数で）引く。`fillsHand` と組で使う。 */
  drawsOnAttack?: (zone: number) => boolean;
  /**
   * 🆕2026-12-14（報告 2b45d1af）＝《ヘブン》で攻撃のキーワードが渡るときのクロス状態（`heavenKeywordGrant`）。
   *   🔑**クロスしているシグニを先に**殴らせる＝ヘブンで渡るキーワードを、まだアタックしていないシグニが受け取れる。
   */
  heavenCrossed?: readonly boolean[];
  /** 🆕2026-12-25（CP-25）＝クロスの組を**後に**殴る（ヘブンでアップするシグニを先に殴らせて2回使う・`heavenForecast`）。 */
  heavenLast?: readonly boolean[];
  /** 🆕2026-12-29（報告 783962a3）＝クロスの組の中で殴る順番（`heavenForecast` の `seq`）。 */
  heavenSeq?: readonly number[];
  /**
   * 🆕2026-12-19（CPU観戦の報告 c3ab7f1c）＝アタック時の【自】で**味方のシグニをアップする**。
   *   🔑ほかにアタックできる味方がいれば最後に殴る＝先に殴ってダウンした味方をもう一度使える。
   *   🔴旧＝《黒幻獣　コザクラ》が先に殴り、アップする相手がいなかった（24000 の【ランサー】がもう一度殴れば勝ちだった）。
   */
  upsAlly?: (zone: number) => boolean;
  /**
   * 🆕2026-12-27（CP-31）＝シグニであと何回アタックできるか（`signiAttacksLeft`・省略＝制限なし）。
   *   🔑**全員が殴れないなら「割るのは最後」にしない**＝残り1回をライフを割るアタックに使う。
   *   🔴旧＝《白羅星　フルムーン》（合計一度しかアタックできない）を受けて、ライフ2の相手の空いた正面を殴らず、シグニを1体倒して終わった。
   */
  attacksLeft?: number;
  /** 🆕2026-12-28＝強制されているシグニが複数いるときも、その中で得な順に選ぶ（省略＝ゾーン番号順）。 */
  orderForced?: boolean;
  /**
   * 🆕2026-12-29（CPU観戦の報告 773e732b）＝シグニのアタックがあと何回無効になるか（`pendingSigniAttackNegations`）。
   *   🔑無効にされる分は**通っても得の小さいアタックから**使わせる（格上の正面でも、無効になるだけなので損が無い）。
   *   🔴旧＝《暴風警報》（一度目か二度目のアタックを無効）を受けて、空いた正面のシグニから殴って無効にされた（ライフ0の相手に3回目を当てれば勝ちだった）。
   */
  negated?: { count: number; lrig: boolean };
}): number | null {
  const attackable = [...p.attackable].sort((a, b) => a - b);
  if (attackable.length === 0) return null;
  const forced = attackable.filter(z => (p.forced ?? []).includes(z));
  if (forced.length > 0) return (p.orderForced ? pickCpuAttackZone({ ...p, attackable: forced, forced: [] }) : null) ?? forced[0];
  const rows = attackable.map(z => {
    const v = cpuAttackValueOf(p.attackerPower(z), p.facingPower(z));
    const crashes = p.crashes ? p.crashes(z) : (v === 'life' ? 1 : 0);
    return { z, v, crashes, benefit: p.benefit ? p.benefit(z) : true, opens: p.opensLane?.(z) ?? false };
  });
  const blockedAlly = (z: number) => rows.some(r => r.z !== z && r.crashes === 0);
  // v1（見立てを1つも渡さない呼び出し・`attackOrderV2: false`）＝ライフに通る → 勝てるバトル → 何も起きない、全部撃つ。
  const v2 = p.crashes !== undefined || p.benefit !== undefined;
  const fillFirst = (z: number) => !!p.fillsHand?.(z) && rows.some(o => o.z !== z && !p.fillsHand?.(o.z) && !!p.drawsOnAttack?.(o.z));
  const rank = (r: typeof rows[number]): number | null => {
    if (!v2) return r.v === 'life' ? 0 : r.v === 'winBattle' ? 1 : 2;
    if (r.crashes > 0 && (p.oppLife === 0 || (p.attacksLeft !== undefined && p.attacksLeft < rows.length))) return 1;
    if (p.upsAlly?.(r.z) && (r.crashes > 0 || r.v === 'winBattle' || r.benefit) && rows.some(o => o.z !== r.z && !p.upsAlly!(o.z))) return 6;
    if (fillFirst(r.z)) return 1.5;
    if (p.heavenCrossed?.[r.z] && rows.some(o => !p.heavenCrossed![o.z])) return 1.8;
    if (p.heavenLast?.[r.z] && rows.some(o => !p.heavenLast![o.z] && (o.crashes > 0 || o.v === 'winBattle' || o.benefit))) return 5.5;
    if (r.opens && blockedAlly(r.z)) return 2;
    if (r.crashes > 0) return 5;
    if (r.v === 'winBattle') return 3;
    return r.benefit ? 4 : null;
  };
  // 無効にされるアタックを先に済ませる＝守りたいアタック（ライフを割る・バトルに勝つ・ルリグ）が残っているときだけ。
  const wasted = v2 ? p.negated?.count ?? 0 : 0;
  const worth = (r: typeof rows[number]) => (r.crashes > 0 ? 10 + r.crashes : r.v === 'winBattle' ? 2 : 0);
  if (wasted > 0 && (p.negated!.lrig || rows.some(r => worth(r) > 0))) {
    // アタック時の【自】は無効にされても働く＝先に相手を除けるシグニから。
    return [...rows].sort((a, b) => Number(b.opens && blockedAlly(b.z)) - Number(a.opens && blockedAlly(a.z)) || worth(a) - worth(b) || a.z - b.z)[0].z;
  }
  const scored = rows
    .map(r => ({ ...r, rank: rank(r) }))
    .filter((r): r is typeof r & { rank: number } => r.rank !== null)
    .sort((a, b) => (a.rank - b.rank) || (b.crashes - a.crashes) || (a.z - b.z));
  const top = scored[0];
  // 組の中の順番＝先に殴る側がまだ残っていれば、そちらから（とどめになるアタックは入れ替えない）。
  const lead = p.heavenSeq?.find(z => attackable.includes(z));
  return top && lead !== undefined && top.rank !== 1 && p.heavenSeq!.includes(top.z) ? lead : top?.z ?? null;
}

const REMOVAL_ACTION_RE = /"type":"(BANISH|BOUNCE|EXILE|TRASH)"/;

/**
 * アタック時の【自】の見立て（`pickCpuAttackZone` の `benefit`／`opensLane`）。
 * - `selfEffects`＝アタッカー自身の効果（`liveEffectsOf`）／`allyEffects`＝味方の場の他の札（ルリグ・アシスト・他のシグニ）の効果。
 * - **benefit**＝自身の `ON_ATTACK_SIGNI`（`any_opp` 以外）か、味方の「あなたのシグニがアタックしたとき」（`any_ally`/`any`）がある。
 * - **opensLane**＝自身の `ON_ATTACK_SIGNI` の帰結に、対戦相手を指す除去（バニッシュ・バウンス・除外・トラッシュ）がある。
 * ⚠**近似**（条件・コスト・ターン1回は見ない）＝順番と「撃つかどうか」の見立てにだけ使う。
 */
export function attackTriggerProfile(selfEffects: readonly CardEffect[], allyEffects: readonly CardEffect[]): { benefit: boolean; opensLane: boolean; fillsHand: boolean; drawsCards: boolean; upsAlly: boolean } {
  const onAttack = (e: CardEffect) => e.effectType === 'AUTO' && !!e.timing?.includes('ON_ATTACK_SIGNI');
  const own = selfEffects.filter(e => onAttack(e) && e.triggerScope !== 'any_opp');
  const ally = allyEffects.some(e => onAttack(e) && (e.triggerScope === 'any_ally' || e.triggerScope === 'any'));
  const opensLane = own.some(e => {
    const j = JSON.stringify(e.action);
    return REMOVAL_ACTION_RE.test(j) && j.includes('"opponent"');
  });
  // 🆕2026-12-06（報告 `804f410e`）＝「手札が N 枚になるまで引く」と「（枚数で）引く」を分けて見る（`pickCpuAttackZone` の `fillsHand`）。
  const draws = own.map(e => JSON.stringify(e.action));
  const fillsHand = draws.some(j => /"type":"DRAW"[^}]*"untilHandCount":\d/.test(j));
  const drawsCards = draws.some(j => /"type":"DRAW"[^}]*"count":[1-9]/.test(j));
  // 🆕2026-12-19（報告 c3ab7f1c）＝味方のシグニをアップする（「このシグニをアップする」は除く）。
  const upsAlly = draws.some(j => /"type":"UP","target":\{"type":"SIGNI","owner":"self"(?![^}]*"thisCardOnly":true)/.test(j));
  return { benefit: own.length > 0 || ally, opensLane, fillsHand, drawsCards, upsAlly };
}

/**
 * 🆕2026-12-06＝**アタックできる各ゾーンの【自】の見立て**（`cpuTurn` から移設＝golden から直接呼べる）。
 * 味方の場の他の札（ルリグ・アシスト・他のシグニ）の「あなたのシグニがアタックしたとき」も見る。
 * 🔴**【自】の条件はいまの盤面で確かめる**（CPU観戦の報告 `be8c0ede`）＝旧は条件を見ずに「アタックすると得がある」と数え、
 *   《幻獣　セイリュ》（「場のシグニ3体がそれぞれ15000以上なら、アタックしたときバニッシュ」）が 14000 で 18000 の正面へ突っ込んでいた。
 */
export function cpuAttackProfiles(
  zones: readonly number[], cpuSt: PlayerState, huSt: PlayerState,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>, powers: Map<string, number>,
  /**
   * 🆕2026-12-14（バグ報告 5af7b64c）＝**《ヘブン》で誘発する能力が残っているクロスのシグニは、アタックに得がある**（`crossAwareEval`）。
   *   《ヘブン》＝クロス状態のシグニが全部ダウンしたとき＝どれか1体でも「格上の正面だから撃たない」と残すと起きない。
   */
  crossAware = false,
): Map<number, ReturnType<typeof attackTriggerProfile>> {
  const reachable = crossAware ? collectCrossGroups(cpuSt, cardMap).filter(g => g.every(z => cpuSt.field.signi_down?.[z] || zones.includes(z))) : [];
  const crossZones = [0, 1, 2].filter(z => reachable.some(g => g.includes(z)));
  const heavenReachable = crossZones.length >= 2
    && [...crossZones.map(z => cpuSt.field.signi[z]?.at(-1)), cpuSt.field.lrig.at(-1)].some(id => !!id
      && liveEffectsOf(effectsMap, id, cpuSt, huSt).some(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_HEAVEN')));
  return new Map(zones.map(zone => {
    const top = (cpuSt.field.signi[zone] ?? []).at(-1) ?? '';
    const allies = [
      ...cpuSt.field.signi.map(st => st?.at(-1)).filter((n, i): n is string => !!n && i !== zone),
      cpuSt.field.lrig.at(-1), cpuSt.field.assist_lrig_l?.at(-1), cpuSt.field.assist_lrig_r?.at(-1),
    ].filter((n): n is string => !!n);
    const condOk = (src: string) => (e: CardEffect) => !condAll(e) || evalCondition(condAll(e)!, {
      ownerState: cpuSt, otherState: huSt, cardMap, effectsMap, effectivePowers: powers,
      sourceCardNum: src, triggeringCardNum: top, currentPhase: 'ATTACK_SIGNI', isOwnerTurn: true, logs: [],
    } as ExecCtx);
    const profile = attackTriggerProfile(
      // 🔴2026-12-14＝クロスしていないシグニの【クロス自】は誘発しない（実戦の収集 `collectAttackerSelfTriggers` と同じ）。
      filterIconGated(liveEffectsOf(effectsMap, top, cpuSt, huSt), cpuSt, top, cardMap).filter(condOk(top)),
      allies.flatMap(n => filterIconGated(liveEffectsOf(effectsMap, n, cpuSt, huSt), cpuSt, n, cardMap).filter(condOk(n))),
    );
    return [zone, heavenReachable && crossZones.includes(zone) ? { ...profile, benefit: true } : profile] as const;
  }));
}

/**
 * 盤面のゾーン `zi` の正面（`2 - zi`）にいる相手シグニの実効パワー（空なら `null`）。
 *
 * ⚠**盤面は左右反転する**＝facing は `2 - zi`（engine 共通規約）。ここを `zi` にすると
 * 「正面が空だと思って突っ込む」形の静かな誤判定になる（`hasIncomingThreat` と同じ罠）。
 */
export function facingSigniPower(
  defender: PlayerState,
  zone: number,
  powers: Map<string, number>,
  cardMap: Map<string, CardData>,
): number | null {
  const facing = defender.field.signi[2 - zone]?.at(-1);
  if (!facing) return null;
  return effectivePowerOf(facing, powers, cardMap);
}

/** 実効パワー（`calcFieldPowers` にあればそれ／無ければ印刷パワー。`∞` は `Infinity`）。 */
export function effectivePowerOf(
  instId: string,
  powers: Map<string, number>,
  cardMap: Map<string, CardData>,
): number {
  const fromMap = powers.get(instId);
  if (fromMap !== undefined) return fromMap;
  const raw = cardMap.get(instId)?.Power ?? '';
  if (raw === '∞') return Infinity;
  return parseInt(raw, 10) || 0;
}

/**
 * 🆕2026-12-02（バグ報告 44bbae0e「無意味にリムーブ」）＝探索の読み筋の先頭がリムーブのとき、**いま打ってよいか**。
 * - 読み筋で次に出す札（`deploy`）が**いま手札にある** ⇒ リムーブをそのまま打つ（返り値＝`line[0]`）。
 * - 手札に無い（公開・ドローで手に入る見込み＝伏せた山を1通り仮定しただけ）⇒ **読み筋の次の手を先に打つ**
 *   （返り値＝その手。ただし `available`＝いまの盤面で打てる手に同じものが無ければ `null`＝何もしない）。
 * - 読み筋に出す札が無い（リムーブの得が他にある）⇒ そのまま打つ。
 * ⚠リムーブは取り返しがつかない＝運に賭けて先に打たない。結果を見てから探索し直せば、当たっていれば同じリムーブをまた選ぶ。
 */
export function deferSpeculativeRemove(line: readonly CpuMove[], hand: readonly string[], available: readonly CpuMove[]): CpuMove | null {
  const [first, ...rest] = line;
  if (!first || first.kind !== 'remove') return first ?? null;
  const deploy = rest.find(m => m.kind === 'deploy');
  if (!deploy || hand.includes(deploy.id)) return first;
  const next = rest.find(m => m.kind !== 'remove' && m.kind !== 'deploy');
  if (!next) return null;
  const key = describeCpuMove(next);
  return available.find(m => describeCpuMove(m) === key) ?? null;
}
