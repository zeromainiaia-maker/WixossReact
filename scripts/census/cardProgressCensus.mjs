/**
 * cardProgressCensus.mjs — **カード単位の進捗計器**（2026-08-22 続き595 新設）
 *
 * ## 何を答える計器か
 * 「全カード約7000枚のうち、どれだけ出来ているのか」への**分解した回答**。
 * ⚠**単一の「完成度○%」は出さない**（PLAN §3 の原則＝件数メトリクスを完了指標にしない）。
 * 代わりに **母数 → 効果の parseStatus → 懸念フラグ別のカード数** の3段で出す。
 *
 * ## 使い方
 *   npm run census:cards                       … 全カードの現在地
 *   npm run census:cards -- --sheet 1          … **1枚の CSV だけを母数にする**（Sheet1 = WX01〜WX11＋WD01〜05）
 *   npm run census:cards -- --sheet 1 --list   … そのスコープで懸念フラグが立つカードを列挙（次バッチの取り出し口）
 *
 * ## `--sheet` は何のためにあるか（2026-08-27 続き679 新設）
 * 全6,666枚を分母にすると、計器が新しい findings を生み続けて **0 に向かうカウンタにならない**
 * （＝「終わりが見えない」）。**1シートを分母に固定すると有限で単調減少するカウンタになる**。
 * ⚠**シートの帰属は「先勝ち」**＝`CardData_Sheet1.csv` に先に出たカードは Sheet1 のもの
 *   （decompile / build:effects と同じ規約）。同じカードが後のシートにも載っていても二重に数えない。
 * ⚠**「懸念ゼロ」は「正しい」ではない**＝計器が見ていないだけ。シートを閉じるには
 *   フラグの立たない残りへの**検出パス**（そのシート限定の意味照合再監査）が別途要る。
 *
 * ## 実測して踏んだ罠（同じ数え違いを繰り返さないために残す）
 * 1. 🔴**CSV は効果なしカードを `--` で表す**（空文字ではない）＝空判定だけだと
 *    「6712枚 全部に効果テキストがある」という誤った母数になる。
 * 2. 🔴**`docs/generated/_vocab_census.txt` は「### 高シグナル」の *次の行以降* に effectId が
 *    スペース区切りで並ぶ**＝行頭アンカーで拾うと1行1件しか取れず 604→108 と過小に出る。
 * 3. 🔴**STUB を「未実装」と数えない**（CLAUDE.md）＝実装済みハンドラの表示名でもある。
 *    無言 no-op は `census:stubs` の A群🔴 が測っており現在0件。ここでは参考値として出すだけ。
 *    STUB を懸念に数えると clean 率が 80.9% → 52.2% に化ける（実測）。
 * 4. **「効果テキストがあるのに live に効果が無い」56枚は実害なし**＝全部が括弧内の注釈だけ
 *    （【マルチエナ】52枚＋コイン／リミットアッパー／バリアのトークン4枚）で、能力自体は別機構。
 * 5. 🔴**意味照合の残 OPEN を自前で数えない**（2026-08-27 続き679 に実測して修正）。
 *    従来このファイルは `stage2_closed.txt` を素の Set で読んでいたため、
 *    **`EFFECTID :: <quote>` 形（488件中332件）を1件も消化として数えられず**、
 *    未消化 findings を **643 → 948**、影響カードを **485 → 695** と大幅に過大報告していた。
 *    ⇒ **判定は `scripts/archive/semanticAuditLedger.mjs`（唯一の残件カウンタ）から import する。**
 *    同じ「インライン実装が合流点から乖離する」型は同日の Sheet1 B1 でも踏んでいる（BUGFIXES 参照）。
 */
import fs from 'fs';
import Papa from 'papaparse';
// 🔴意味照合の残 OPEN は**この1本だけ**が正（罠5）。import しても何も印字しない作りにしてある。
import { open as ledgerOpen } from '../archive/semanticAuditLedger.mjs';
import { cardDataIndex, tokenCsvPath, CARD_DATA_DIR } from '../cards/cardDataFiles.mjs';
import { join } from 'node:path';

// ── 引数：--sheet <1|Sheet1|CardData_Sheet1.csv> / --list ──
const argv = process.argv.slice(2);
const sheetArg = (() => {
  const i = argv.indexOf('--sheet');
  if (i < 0) return null;
  const raw = (argv[i + 1] ?? '').trim();
  if (!raw || raw.startsWith('--')) { console.error('--sheet には 1 / Sheet1 / CardData_Sheet1.csv のいずれかを渡す'); process.exit(1); }
  const m = raw.match(/^(?:CardData_)?(?:Sheet)?([0-9]+|TK)(?:\.csv)?$/i);
  if (!m) { console.error(`--sheet の指定が不正: ${raw}`); process.exit(1); }
  return m[1].toUpperCase() === 'TK' ? 'CardData_TK.csv' : `CardData_Sheet${m[1]}.csv`;
})();
const listMode = argv.includes('--list');

// ── 母数：CSV の全カード（先勝ち＝decompile/build と同じ規約）──
const rows = new Map();
const sheetOf = new Map();   // cardNum -> 最初に出会った CSV 名（＝先勝ちの帰属）
// 🆕2026-10-01＝CSV はパック別（public/data/CardDatas/）。帰属の名前は**旧シート名のまま**（`legacySheet`）＝`--sheet N` は不変。
const loadCsv = (file, p = `public/data/${file}`) => {
  if (!fs.existsSync(p)) return false;
  for (const r of Papa.parse(fs.readFileSync(p, 'utf-8').replace(/^﻿/, ''), { header: true, skipEmptyLines: true }).data) {
    const id = (r.CardNum ?? '').trim();
    if (id && !rows.has(id)) { rows.set(id, r); sheetOf.set(id, file); }
  }
  return true;
};
for (const pk of cardDataIndex().packs) {
  const label = pk.legacySheet == null ? `pack:${pk.pack}` : `CardData_Sheet${pk.legacySheet}.csv`;
  loadCsv(label, join(CARD_DATA_DIR, pk.file));
}
loadCsv('CardData_TK.csv', tokenCsvPath());
if (sheetArg && ![...sheetOf.values()].includes(sheetArg)) {
  console.error(`--sheet ${sheetArg} に該当するカードが1枚も無い（ファイル名を確認）`); process.exit(1);
}
// スコープ述語＝`--sheet` 無指定なら全カード。指定時は**そのシートに帰属するカードだけ**。
const inScope = id => !sheetArg || sheetOf.get(id) === sheetArg;

const live = {};
for (const k of ['WX', 'WXDi', 'WX24_26', 'WXK', 'misc']) Object.assign(live, JSON.parse(fs.readFileSync(`public/data/effects_${k}.json`, 'utf-8')));

// ⚠CSV は効果なしカードを **`--`** で表す（空文字ではない）。空判定だけだと
//   「6712枚 全部に効果テキストがある」という誤った母数になる（実測して修正）。
const isBlank = v => { const t = (v ?? '').trim(); return t === '' || /^-+$/.test(t); };
const hasText = id => {
  const r = rows.get(id) ?? {};
  return !(isBlank(r.EffectText) && isBlank(r.BurstText));
};

// ── 効果・parseStatus の内訳 ──
const status = {}; let effTotal = 0;
const stubEffects = new Set(), stubCards = new Set();
for (const c of Object.keys(live).filter(inScope)) for (const e of live[c] ?? []) {
  effTotal++; status[e.parseStatus ?? '?'] = (status[e.parseStatus ?? '?'] ?? 0) + 1;
  if (/"type":"STUB"/.test(JSON.stringify(e))) { stubEffects.add(e.effectId); stubCards.add(c); }
}

// ── 計器ごとの「懸念があるカード」──
const flags = new Map();  // cardNum -> Set<flag>
const mark = (card, f) => { if (!flags.has(card)) flags.set(card, new Set()); flags.get(card).add(f); };

// (1) 語彙センサス（高シグナル欠落）
const cardOf = eid => Object.keys(live).find(c => (live[c] ?? []).some(e => e.effectId === eid));
// ⚠明細は「### 高シグナル（対応語彙なし）」の**次の行以降にスペース区切りで effectId が並ぶ**形式。
// 行頭アンカーで拾うと1行1件しか取れず 108カードに見える（実測して修正）。
const censusLines = fs.readFileSync('docs/generated/_vocab_census.txt', 'utf-8').split(/\r?\n/);
const censusEffects = new Set();
const effToCard = new Map();
for (const c of Object.keys(live)) for (const e of live[c] ?? []) effToCard.set(e.effectId, c);
for (let i = 0; i < censusLines.length; i++) {
  if (!/^### 高シグナル/.test(censusLines[i])) continue;
  for (let j = i + 1; j < censusLines.length && !/^#/.test(censusLines[j]); j++) {
    for (const id of censusLines[j].trim().split(/\s+/).filter(Boolean)) censusEffects.add(id);
  }
}
for (const eid of censusEffects) { const card = effToCard.get(eid); if (card) mark(card, 'census'); }

// (2) 意味照合監査の未消化 findings
// 🔴**自前で数えない**（罠5）＝残 OPEN の判定は `semanticAuditLedger.mjs` が唯一の実装。
//   従来ここに置いていたローカル版は `stage2_closed.txt` の `EFFECTID :: <quote>` 形（488件中332件）を
//   見落としており、未消化を 643→948 と過大に報告していた。
const D = 'scripts/archive/scratchpad/semantic_audit_clean_round1/';
let openFindings = 0;
for (const f of ledgerOpen) {
  const card = f.cardNum ?? effToCard.get(f.effectId);
  if (!card || !live[card]) continue;
  mark(card, 'audit');                 // フラグは全カードに立てる（byFlag 側がスコープで絞る）
  if (inScope(card)) openFindings++;   // ⚠件数だけは**スコープ内に限る**（旧＝全体の643件を出していた）
}
// (3) ⚠**STUB は「未実装」ではない**（実装済みハンドラの表示名でもある＝CLAUDE.md）。
//     無言 no-op（`census:stubs` の A群🔴）は現在0件なので、**懸念フラグには数えない**（別枠で表示）。
// (4) 収穫マージの温存キュー
for (const c of Object.keys(JSON.parse(fs.readFileSync('docs/generated/_held_fresh.json', 'utf-8')))) mark(c, 'held');
for (const c of Object.keys(JSON.parse(fs.readFileSync('docs/generated/_partial_fresh.json', 'utf-8')))) mark(c, 'partial');
// (5) 🆕**id 集合が live と fresh でズレたカード**（§6.4 O-39）＝収穫マージが effectId で
//     突き合わせられず、そのカードへの parser 改善が届いていない。「parser を直したのに live が
//     変わらない」ときの三大容疑者のひとつ（held / partial / idset）なので懸念フラグに数える。
if (fs.existsSync('docs/generated/_idset_fresh.json')) {
  for (const c of Object.keys(JSON.parse(fs.readFileSync('docs/generated/_idset_fresh.json', 'utf-8')))) mark(c, 'idset');
}

let mechOpenIds = [];
// (6) 🆕**PLAN §5.3 の機構 worklist（`O-nn`）に名指しされているカード**（2026-08-30 続き736 新設）。
//     ここに載るカードは「JSON を直すだけでは閉じられない＝engine/型に受け皿が要る」と判定済みなので、
//     **カード単位のバッチから外して取る**（外さないと「調べ直して → 機構待ちと再確認 → 据置」に時間を使う。
//     実測＝§5.2 Sheet2 バッチ6 は 54件の triage で 19件が既登録の機構待ちで、閉じられたのは6件だった）。
// ⚠**この判定は下限**＝登録票は代表カードしか書いていないものが多い（「母集団未計測」が頻出）。
//     **`mech` が立たない ≠ 機構待ちでない。** 開いた先で機構待ちと分かるカードは依然として出る。
// 🆕⚠**逆に「立つ ＝ 機構待ち」でもない**＝登録票の本文は**先行実装例・反例・事故の実例**としてもカード番号を
//     引く（`O-187`）。**開いた項目の本文だけ**に絞ってなお残る引用は数え続けるので、開く前に本文を読むこと。
// ⚠**部分一致の罠**＝`WX24-P2` は `WX24-P2-009` の部分文字列なので、直後が英数字なら別カードとして弾く
//     （`-E1` / `-BURST` のような接尾辞つき表記は同じカードなので拾う）。
// 🔴**2026-09-01 に読む範囲を2ファイルへ広げた。** §5.3 は同日の再編で「索引表（PLAN.md）＋登録票の全文
//     （PLAN_DETAIL.md）」に分割されており、**カード番号はほぼ全部が登録票の側にある**。PLAN.md だけを読むと
//     「§5.3 から本文が消えた」＝「機構待ちが解消した」に見える（実測＝旧「未採番の機構在庫」30件を採番して
//     登録票へ移しただけで Sheet1 の要対応が 18 → 1 に化けた）。**登録票は §5.3 の一部**なので両方読む。
{
  const planText = fs.readFileSync('docs/PLAN.md', 'utf-8');
  const from = planText.indexOf('### 5.3'), to = planText.indexOf('### 5.4');
  const sec53 = from >= 0 && to > from ? planText.slice(from, to) : '';
  if (!sec53) console.error('⚠ PLAN.md の §5.3 節を切り出せなかった＝mech フラグは索引ぶんが0件になる（節見出しが変わった可能性）');

  const detailText = fs.readFileSync('docs/history/PLAN_DETAIL.md', 'utf-8');
  const dFrom = detailText.indexOf('## 2026-09-01 整理：PLAN §5.3 機構 worklist 登録票の全文');
  const dTo = dFrom >= 0 ? detailText.indexOf('\n### 恒久指標（退避）', dFrom) : -1;
  const tickets = dFrom >= 0 ? detailText.slice(dFrom, dTo > dFrom ? dTo : detailText.length) : '';
  if (!tickets) console.error('⚠ PLAN_DETAIL.md の §5.3 登録票節を切り出せなかった＝mech フラグが大幅に過少になる（節見出しが変わった可能性）');

  // 🆕🔴**「まだ開いている項目」の正は §5.3 の索引テーブルだけ**（2026-09-05 `O-187` でクローズ）。
  //   旧実装は登録票の**見出し直後の 🏁**でクローズを判定していたが、**PLAN の運用はそこに 🏁 を書かない**
  //   （「消化したら索引の行ごと消す」だけで、登録票は無改変のまま PLAN_DETAIL に残る）。
  //   ⇒ 実測＝登録票 114件のうち 🏁 判定で落ちたのは 64件で、**残り50件のうち 44件は既にクローズ済み**。
  //     その44件の本文（`O-60` 62枚・`O-185` 34枚・`O-128` 32枚…）に出てくる**引用カードまで全部** `mech` に化け、
  //     **カード数 316 / Sheet1 17枚**を機構待ちに数えていた（＝正しく動いているカードが要対応に居座る）。
  //   ⇒ **索引テーブルの行（`| \`O-nn\` |`）に出る ID だけを開いているものとして扱う。**
  //   ⚠**この経路は fail-closed**＝索引の書式を表以外（箇条書き等）に変えると**その項目が丸ごと数から消える**。
  //     0件になったら異常なので下で止める。**新規登録は必ず索引に1行（表）で足すこと**（§5.3 の登録ルール）。
  const openIds = new Set([...sec53.matchAll(/^\|\s*`(O-\d+)`/gm)].map(m => m[1]));
  mechOpenIds = [...openIds];
  // 🆕🔴**「書式が壊れた」と「本当に残0」を区別する**（2026-09-06 第195バッチ）＝
  //   この fail-closed 警告は**索引が空になった瞬間に必ず鳴る**ので、worklist を全部消化すると
  //   **正常な状態で永久に警告が出続ける**（＝計器が狼少年になる）。
  //   🔑**判定材料は索引セクションの `🏁**残0**` 宣言**＝PLAN §5.3 は各索引（A/A'/B/G/E）を消化したとき
  //     行を消して「🏁**残0**」と書く運用なので、**索引見出しの数だけ残0宣言があれば「本当に空」**。
  //   ⚠**残0宣言が索引見出しより少ない**なら、消したのに宣言を書き忘れたか書式が変わった＝従来どおり警告する。
  const indexHeads = (sec53.match(/^#### 索引 /gm) ?? []).length;
  const emptyDecls = (sec53.match(/^🏁\*\*残0\*\*/gm) ?? []).length;
  const allIndexesEmpty = indexHeads > 0 && emptyDecls >= indexHeads;
  if (sec53 && openIds.size === 0 && !allIndexesEmpty) {
    console.error('⚠ PLAN.md §5.3 の索引テーブルから O-nn を1件も拾えなかった＝mech フラグが登録票ぶん0件になる（索引の書式が変わった可能性）');
  }
  if (sec53 && openIds.size === 0 && allIndexesEmpty) {
    console.log(`  ℹ §5.3 の索引は ${indexHeads} 本すべてが「🏁残0」＝機構 worklist は空（書式の異常ではない）`);
  }
  const openTickets = tickets
    .split(/\n(?=### `O-\d+`)/)
    .filter(block => {
      const m = block.match(/^### `(O-\d+)`/);
      return m ? openIds.has(m[1]) : true;   // 見出し以外（節の前文）はそのまま
    })
    .join('\n');

  // 🆕**「■ 監視だけしている項目（着手不要・壊れたら気付く）」は数えない**（2026-09-05 `O-187`）＝
  //   あの節に並ぶカードは**挙動が正しいと確認済み**の反例・偽陽性・表示だけの不足であって機構待ちではない
  //   （実測11枚＝`WX08-020` `WX18-039` `WXK01-102` ほか）。⚠**据置（過少のまま）の項目だけは
  //   「■ 個別カードの機構待ち」側へ移してある**＝節をまたいで分類が混ざらないようにすること。
  const watchFrom = sec53.indexOf('**■ 監視だけしている項目');
  const sec53Work = watchFrom >= 0 ? sec53.slice(0, watchFrom) : sec53;
  const haystack = sec53Work + '\n' + openTickets;
  for (const c of rows.keys()) {
    for (let i = haystack.indexOf(c); i >= 0; i = haystack.indexOf(c, i + 1)) {
      const next = haystack[i + c.length];
      if (!next || !/[0-9A-Za-z]/.test(next)) { mark(c, 'mech'); break; }
    }
  }
}

// ── 集計（`--sheet` 指定時はすべてそのシートに帰属するカードだけ）──
const all = [...rows.keys()].filter(inScope);
const withText = all.filter(hasText);
const withEffects = Object.keys(live).filter(inScope);
const scopeLabel = sheetArg ? `${sheetArg} スコープ` : '全カード';
const audited = new Set(fs.readFileSync(D + 'audited_clean_cards_cumulative.txt', 'utf-8').split('\n').map(s => s.trim()).filter(Boolean));

const flagged = withEffects.filter(c => flags.has(c));
const clean = withEffects.filter(c => !flags.has(c));
const byFlag = f => withEffects.filter(c => flags.get(c)?.has(f)).length;
const pct = (n, d) => d ? `${(n / d * 100).toFixed(1)}%` : '—';

console.log(`===== カード母数（${scopeLabel}）=====`);
console.log(`CSV の全カード              : ${all.length}`);
console.log(`  効果テキストを持つ        : ${withText.length}`);
console.log(`  live に効果が載っている    : ${withEffects.length}  （効果 ${effTotal}件）`);
console.log(`  効果テキスト無し（バニラ等）: ${all.length - withText.length}`);
console.log('\n===== 効果の parseStatus =====');
for (const [k, v] of Object.entries(status).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(8)} ${String(v).padStart(6)}  (${pct(v, effTotal)})`);
console.log('\n===== 「懸念フラグ」が立つカード（重複あり）=====');
console.log(`  census（語彙の欠落疑い）    : ${byFlag('census')}`);
console.log(`  意味照合の未消化 findings   : ${byFlag('audit')}   （このスコープの findings ${openFindings}件／台帳の残 OPEN 全体 ${ledgerOpen.length}件）`);
console.log(`  （参考）STUB を含むカード   : ${stubCards.size}（STUB効果 ${stubEffects.size}件）※STUB＝未実装ではない。無言 no-op は census:stubs A群🔴＝0`);
console.log(`  held（parser 改善の未採用）  : ${byFlag('held')}`);
console.log(`  partial（同上・MANUAL 混在） : ${byFlag('partial')}`);
console.log(`  idset（id 集合ズレ＝§6.4 O-39）: ${byFlag('idset')}`);
console.log(`  🆕mech（PLAN §5.3 に登録済み＝機構待ち）: ${byFlag('mech')}  ※JSON 修正では閉じない。開く前に §5.3 を読む（この判定は**下限**）`);
console.log(`     └ 参照した §5.3 索引の未クローズ項目: ${mechOpenIds.length ? mechOpenIds.join(' ') : '（0件＝上の ℹ／⚠ でどちらか判別できる）'}`);
console.log(`\n===== 束ねた現在地（${scopeLabel}）=====`);
console.log(`  🎯要対応カード（フラグ1つ以上）: ${flagged.length} / ${withEffects.length}  (${pct(flagged.length, withEffects.length)})`);
console.log(`  どのフラグも立たないカード     : ${clean.length} / ${withEffects.length}  (${pct(clean.length, withEffects.length)})`);
{
  // 🆕**バッチの取り出し口はここ**＝機構待ち（mech）を除いた「JSON 修正で閉じうる」母集団。
  const actionable = flagged.filter(c => !flags.get(c).has('mech'));
  const both = actionable.filter(c => flags.get(c).has('census') && flags.get(c).has('audit'));
  console.log(`  🎯うち機構待ち(mech)を除く即着手可能   : ${actionable.length}`);
  console.log(`     └ census と audit が**両方**立つ    : ${both.length}  ★2つの独立した検出器が一致＝最優先`);
}
if (!sheetArg) {
  console.log(`  意味照合監査を通したカード  : ${audited.size}（clean群）＋ 2401（stub群・PLAN 記載）= ${audited.size + 2401} / ${withEffects.length}  (${pct(audited.size + 2401, withEffects.length)})`);
} else {
  // ⚠**「どのフラグも立たない」＝「正しい」ではない**（計器が見ていないだけ）。シートを閉じるには
  //   この残りへの検出パス（シート限定の意味照合再監査）が別途要る＝ここで毎回言う。
  console.log(`  ⚠うち意味照合監査を通したのは ${withEffects.filter(c => audited.has(c)).length} 枚`);
  console.log(`  ⚠「フラグ0 = 正しい」ではない（計器が見ていないだけ）。このシートを閉じるには`);
  console.log(`    残り ${clean.length} 枚への検出パス（シート限定の意味照合再監査）が別途要る。`);
}

if (listMode) {
  console.log(`\n===== 要対応カード一覧（${scopeLabel}・${flagged.length}枚）=====`);
  console.log('  ※次バッチはここから取る。フラグの並びは census / audit / held / partial / idset / mech。');
  console.log('  ※🆕mech が立つカードは PLAN §5.3 の機構待ち＝**バッチから外す**（`grep -v mech` で絞れる）。');
  const order = ['census', 'audit', 'held', 'partial', 'idset', 'mech'];
  for (const c of flagged.sort()) {
    const fs_ = order.filter(f => flags.get(c).has(f));
    const name = (rows.get(c)?.CardName ?? '').trim();
    console.log(`  ${c.padEnd(18)} ${fs_.join(',').padEnd(24)} ${name}`);
  }
}
