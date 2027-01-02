// engine 全文 regex センサス（§5.3 `O-60`・2026-08-26新設）
//   実行: npx tsx scripts/census/censusEngineText.ts            （明細 docs/generated/_census_enginetext.txt）
//         npx tsx scripts/census/censusEngineText.ts --id X[,Y,…] （1〜N ハンドラの完全内訳＝原文と regex の当たり外れ）
//
// ねらい＝**engine が「カード全文（EffectText / BurstText）」を regex で読んで意味を決めている箇所**を
// 全数で仕分ける。この形は JSON を見ても何が起きるか分からず、**逆翻訳・census・golden・smoke・fuzz が
// 全部緑のまま意味が壊れる**（§4.3 の「計器に映らない穴」）。`O-56`（`TRAP_OP`/`TRAP_OPERATION`）と
// `O-66`③ が個別に payload 化した手口を、母集団の側から測る計器にしたもの。
//
// 3分類（機械）：
//   A🔴 SELF_TEXT ＝ **効果元自身**（`ctx.sourceCardNum` 等）の全文を読んでいる
//        ＝ parser が payload に落とすべきものを engine が読み直している＝**本命の worklist**
//   B  OTHER_CARD ＝ 効果元以外のカード（対象候補・デッキトップ等）の全文を読んでいる
//        ＝ CSV に構造化列が無い属性（アイコン・キーワード）の判定で、正当な用法が多い
//   C  COMMENT ＝ コメント行（記録のみ）
//
// A群はさらに「regex が実際に外れているか」を測る＝ハンドラ内で txt 変数に適用している regex/includes を
// 全部抜き出し、**live JSON でその STUB id を持つカードの原文**に当てて miss を数える。
// ⚠**miss=0 は「正しい」ではない**＝`O-60` の登録票のとおり「たまたま当たっている」だけで、原文の
//   言い回しが1つ違えば既定値へ落ちる。miss>0 は**いま壊れている**ことの証拠なので優先度が高い、という
//   読み方をする（miss 数は「掘る価値の指標」であって「見込み件数」ではない＝§4.3）。
//
// 🔴**ゲート＝A群の行数が基準値を超えたら exit 1**（ratchet）。新しいハンドラで全文 regex を書いたら止まる。
//   payload 化して減らしたら `BASELINE_SELF_TEXT` を実測値へ下げる（下げ忘れも exit 1 で気づく）。
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'fs';
import { join } from 'path';
import Papa from 'papaparse';
import { cardCsvRelPaths } from '../cards/cardDataFiles.mjs';   // 🆕2026-10-01 カード CSV はパック別（public/data/CardDatas/）

const root = join(import.meta.dirname, '../..');
const argv = process.argv.slice(2);
// ⚠**カンマ区切りで複数指定できる**（§5.3 `O-60` 第50バッチ・2026-09-03）＝
//   この計器は**1起動で全カードを parse する（約40秒）**ので、家族単位のバッチを取るときに
//   1ハンドラずつ起動すると待ち時間だけで十数分になる（`census:orphanmanual` の `--id` と同じ理由）。
const onlyIds = (() => {
  const i = argv.indexOf('--id');
  if (i < 0) return null;
  const ids = (argv[i + 1] ?? '').split(',').map(x => x.trim()).filter(Boolean);
  return ids.length ? ids : null;
})();

// ── ratchet ─────────────────────────────────────────────────────────────────
// 2026-08-26 の実測値。**増やしてはいけない**（減らしたらこの数値を下げる）。
// 150 → 149 ＝ §5.3 `O-60` 第1バッチ（`LOOK_OPP_LIFE_TOP`）
// 149 → 146 ＝ 同 第2〜4バッチ（`LRIG_UNDER_CARD_OP` / `COPY_LRIG_NAME_ABILITY` / `DEPLOY_RESTRICT`）。
//   ⚠**行数の減りは「消費地点の数」とは一致しない**＝`COPY_LRIG_NAME_ABILITY` は消費が4地点あったが
//   `EffectText` を読む行は各1本、`DEPLOY_RESTRICT` は2地点＝**撤去した regex は行数より多い**。
// 146 → 143 ＝ 同 第5〜7バッチ（`DOUBLE_POWER_MINUS` / `PLACE_CARD_UNDER_SIGNI` / `TRAP_TO_HAND`）。
// 143 → 142 ＝ 同 第8バッチ（`CONDITIONAL_ARTS_COST`）。⚠**撤去した regex は2本だが行数は1しか減らない**
//   （`EffectText` を読む行＝`txtCAC` の代入1行だけが A群に数えられる）＝**行数は「撤去量」ではない**。
// 142 → 141 ＝ §5.3 `O-87`（`CHOOSE_COLOR_FROM_LIST` の `最大N色`）。「エナゾーンにある色から最大N色まで選ぶ」を
//   typed アクション `SELECT_COLOR{from:'energy',count}` へ移し、engine の全文読みを撤去した（残る枝は固定リスト表記のみ＝live 0）。
// 131 → 130 ＝ §5.3 `O-173` 主群（`POWER_MOD_BY_DISCARD_COUNT_HIGH`）。対象・捨て札filter/上限・単価を
//   `SELECT_TARGET_ONLY`→`TRASH`→`POWER_MODIFY{deltaPerLastProcessedCount}` の payload へ移した。
// 🆕130→129＝2026-09-02（索引 B 第2巡・§5.3 `O-163`）＝`OPP_DECLARE_CHOICE` のカード全文 regex 枝を撤去し、
//   ウリス系3効果を `DECLARE_ICON_REVEAL_CHECK`（宣言軸と一致軸数ごとの帰結を JSON に持つ）へ移した分。
// 🆕59→51＝2026-09-03（索引 A 第11巡・§5.3 `O-60` 第51バッチ）＝**「手札から〈条件〉のカード」family 8ハンドラ**を
//   共有 payload（`handCardPick` / `discardPenalty` / `discardIfNoSigni` / `handToUnderSigni`）へ寄せた分。
// 🆕51→39＝2026-09-03（索引 A 第12巡・§5.3 `O-60` 第52バッチ）＝**「原文から数値ひとつを読むだけ」family 12ハンドラ**を
//   スカラー payload9本へ寄せ、`EFFECT_LIMIT`（→`POWER_MODIFY_PER_TRASH_COUNT.maxUnits`）と
//   `LRIG_LIMIT_MODIFY`（→ typed `LrigLimitModifyAction`）の2ハンドラは撤去した分。
// 🆕39→29＝2026-09-03（索引 A 第13巡・§5.3 `O-60` 第53バッチ）＝**「ゾーン移動・公開」＋「属性の書き換え」family
//   10ハンドラ**（`ADD_CARD_TO_LRIG_DECK` ほか・live 21効果）を payload 化した分。
// 🆕29→22＝2026-09-03（索引 A 第14巡・§5.3 `O-60` 第54バッチ）＝**「使用コスト・追加支払い・維持コスト」
//   family 7ハンドラ**（`CONDITIONAL_COST_REDUCTION_BY_FIELD` / `REDUCE_PLAY_ABILITY_COST` /
//   `EXTRA_COST_REMOVE_VIRUS` / `UPKEEP_OR_NO_UP` / `GAIN_COIN_AND_DISCARD` /
//   `CONDITIONAL_TRASH_TO_ENERGY` / `CHOOSE_HAND_OR_ENERGY`・live 13効果）を payload 化／撤去した分。
// 🆕22→19＝2026-09-03（索引 A 第15巡・§5.3 `O-60` 第55バッチ）＝**「引用能力の付与・使用」family 3ハンドラ**
//   （`SONG_FRAGMENT`＝候補判定を `SONG_ICON` 効果へ／`SIGNI_GRANT_QUOTED_CONSTANT_ABILITY`＝parser が
//   `GRANT_EFFECT{rawText}` を出す／`GRANT_QUOTED_ACTIVATE_ABILITY`＝真 no-op なので `DEFERRED_` へ改名）。
// 🆕🔴19→**35**＝2026-09-03（索引 A 第16巡・§5.3 `O-60` 第56バッチ）＝**計器の較正であって退化ではない**。
//   走査の入口に `sourceAbilityText(ctx)` を足した（上の for ループの注記）ところ、**16ハンドラが
//   丸ごと計器の外**にいたことが分かった（`SOUL_OP` live24/miss6・`LIMIT_CHANGE_UNTIL_ENERGY_PHASE_END` live10・
//   `TRASH_SIGNI_UNDER_FIELD_SIGNI` live9・`COLLAB` live6 ほか）。**engine のコードは1行も増えていない。**
// 🆕35→33＝同バッチの消化＝**「クラフトをルリグデッキへ」family（`CRAFT_TO_LRIG_DECK` /
//   `ADD_CRAFT_TO_LRIG_DECK`・live9）**と**「シグニの配置替え」family（`SIGNI_REPOSITION` /
//   `MOVE_TARGET_SIGNI_TO_OTHER_ZONE`・live7）**を payload 化し、
//   `SWAP_OPTIONAL`（＝入れ替え2効果）を `DEFERRED_SWAP_*` へ分離した分。
//   撤去したのは `execStubPart1` の GRANT_QUOTED_* 本体（204行）と `effectEngine.collectGrantedFromLayer` の
//   同 STUB 分岐。**消化であって較正ではない**（live 27効果を第64〜68で受け皿／明示 defer へ移し、
//   第69で parser の生成地点31箇所を畳んでから消した）。旧 13 は 2026-09-03 第61バッチで 17→13。
const BASELINE_SELF_TEXT = 14;   // 2026-12-28 15 → 14 は「分類の移動」＝英知のレベル読み替えをカード1枚を受け取る関数（`eichiLevelOptionsOf`）へ出した（A群 → B群・原文を読むことは変わらない）。／🏁2026-12-26 17 → 15 は「消化」＝組み合わせ検査の修正で `effectEngine` の守りの判定2行を JSON から読む形にした。／🏁2026-12-25 18 → 17 は「消化（payload 化）」＝グロウコストの代替（`SP07-001`）を `growCostSubstitute` から読む。／🆕🏁**2026-12-12 19 → 18 は「消化（payload 化）」**＝`collectDrawLimits` の枚数 regex を撤去し `drawLimit` から読む（`WXK06-004`）。／🆕🏁**2026-09-14（§5.3 `O-344` 第317バッチ）20 → 19 は「消化（payload 化）」**＝`collectAllColorSigni` の原文 regex（種類数・カード名）を撤去し `activeCondition`（`TRASH_HAS_CARD`）から読むようにした。／（以下は履歴）🏁2026-09-13 第314で 22 → 20（`LRIG_LIMIT_UP_AND_COLOR_GAIN`／`INHERIT_UNDER_SIGNI_COLOR` を payload 化）。🆕🔴同日 0 → 22 は「較正」であって退化ではない＝ID 門で選ばれた宣言元カードの原文参照を A に入れた。🏁同日 `O-356` 払い戻し④で 1 → 0。／第71で 9→7・第72で 7→6・第73で 6→5・第74で 5→2・第75で 2→1・第76で 1→0。

// ── 1) engine を全走査して EffectText 読み出しを拾う ────────────────────────
type Row = {
  file: string; line: number; handler: string; cls: 'SELF_TEXT' | 'OTHER_CARD' | 'COMMENT';
  varName: string | null; snippet: string; literals: string[];
  selfGateIds?: string[];
  /** この読み出し地点へ到達する条件（変数ごとの id 集合）。同一変数＝OR・別変数＝AND。 */
  gates: Map<string, Set<string>>;
};
const rows: Row[] = [];
const gateSelectedSelfRows: Array<{ file: string; line: number; ids: string[] }> = [];

/** 現在行を囲う最も内側の `{ ... }` の開始行。閉じた兄弟ブロックまで門を遡らないための下限。 */
function innermostOpenBlockStart(lines: string[], lineIndex: number): number {
  let closed = 0;
  for (let j = lineIndex; j >= 0; j--) {
    const line = lines[j];
    for (let p = line.length - 1; p >= 0; p--) {
      if (line[p] === '}') closed++;
      else if (line[p] === '{') {
        if (closed > 0) closed--;
        else return j;
      }
    }
  }
  return Math.max(0, lineIndex - 500);
}

/** `openLine` の最初の `{` と対になる `}` の行。リテラル探索を次の兄弟ブロックへ漏らさない。 */
function matchingBlockEnd(lines: string[], openLine: number): number {
  let depth = 0;
  let opened = false;
  for (let j = openLine; j < lines.length; j++) {
    for (const c of lines[j]) {
      if (c === '{') { depth++; opened = true; }
      else if (c === '}' && opened) {
        depth--;
        if (depth === 0) return j;
      }
    }
  }
  return Math.min(lines.length, openLine + 250);
}

function containingHandler(lines: string[], lineIndex: number): string {
  for (let j = lineIndex; j >= 0 && j > lineIndex - 500; j--) {
    const cs = lines[j].match(/^\s*case\s+'([A-Za-z0-9_]+)'\s*:/);
    if (cs) return 'case:' + cs[1];
    const fn = lines[j].trim().match(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/);
    if (fn) return 'fn:' + fn[1];
  }
  return '(top)';
}

/**
 * ID 門で選ばれた効果宣言元カードの原文参照かを、関数内のデータフローで判定する。
 * 変数名そのもの（top/card/cn 等）には依存せず、原文参照元 → cardMap.get のキー →
 * effectsMap.get の同じキー → eff.action の ID 門、の順に対応を確認する。
 */
function gateSelectedSourceText(lines: string[], lineIndex: number): string[] {
  let functionStart = 0;
  for (let j = lineIndex; j >= 0; j--) {
    if (/^(?:export\s+)?(?:async\s+)?function\s+\w+/.test(lines[j].trim())) {
      functionStart = j;
      break;
    }
  }

  const latestInitializer = (name: string, before: number): { line: number; rhs: string } | null => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const decl = new RegExp(`\\b(?:const|let)\\s+${escaped}(?:\\s*:[^=]+)?\\s*=\\s*(.*)`);
    for (let j = before; j >= functionStart; j--) {
      const m = lines[j].match(decl);
      if (m) return { line: j, rhs: m[1] };
    }
    return null;
  };

  const resolveOrigin = (name: string, before: number, seen = new Set<string>()): string | null => {
    if (name === 'ctx.sourceCardNum' || name === 'sourceCardNum') return '@sourceCardNum';
    if (!/^[$A-Z_a-z][$\w]*$/.test(name) || seen.has(name)) return name;
    seen.add(name);
    const init = latestInitializer(name, before);
    if (!init) return name;
    if (/\bctx\.sourceCardNum\b/.test(init.rhs)) return '@sourceCardNum';
    const mapGet = init.rhs.match(/(?:\bctx\.)?\bcardMap\.get\(\s*([$A-Z_a-z][$\w]*)(?:\s*\?\?[^)]*)?\s*\)/);
    if (mapGet) return resolveOrigin(mapGet[1], init.line - 1, seen);
    const alias = init.rhs.trim().match(/^([$A-Z_a-z][$\w]*)\s*;?$/);
    return alias ? resolveOrigin(alias[1], init.line - 1, seen) : name;
  };

  const line = lines[lineIndex];
  const directGet = line.match(/(?:\bctx\.)?\bcardMap\.get\(\s*([$A-Z_a-z][$\w]*)\s*\)\??\.EffectText/);
  let origin: string | null = directGet ? resolveOrigin(directGet[1], lineIndex - 1) : null;
  if (!origin) {
    const receiver = line.match(/\b([$A-Z_a-z][$\w]*)\??\.EffectText/)?.[1];
    if (receiver) {
      const init = latestInitializer(receiver, lineIndex - 1);
      if (init) {
        const mapGet = init.rhs.match(/(?:\bctx\.)?\bcardMap\.get\(\s*([$A-Z_a-z][$\w]*)(?:\s*\?\?[^)]*)?\s*\)/);
        if (mapGet) origin = resolveOrigin(mapGet[1], init.line - 1);
      }
    }
  }
  if (!origin) return [];

  const collectGateIds = (from: number, to: number, requireEffAction: boolean): string[] => {
    const scope = lines.slice(from, to + 1).join('\n');
    let latestIds: string[] = [];
    let offset = 0;
    for (const gateLine of lines.slice(from, to + 1)) {
      const idsOnLine: string[] = [];
      for (const m of gateLine.matchAll(/\b([$A-Z_a-z][$\w]*)\.id\s*(?:===|!==)\s*'([A-Z0-9_]+)'/g)) {
        const gateVar = m[1];
        if (!requireEffAction) {
          idsOnLine.push(m[2]);
          continue;
        }
        const beforeGate = scope.slice(0, offset + m.index);
        const escaped = gateVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const fromEffect = new RegExp(`(?:const\\s+${escaped}(?:\\s*:[^=]+)?\\s*=\\s*eff\\.action|for\\s*\\(\\s*const\\s+${escaped}\\s+of[\\s\\S]*?eff\\.action)`).test(beforeGate);
        if (fromEffect) idsOnLine.push(m[2]);
      }
      if (idsOnLine.length) latestIds = idsOnLine;
      offset += gateLine.length + 1;
    }
    return [...new Set(latestIds)];
  };

  // execStub 系: ctx.sourceCardNum の別名から取得し、直前の stub/action ID 門を通っている。
  if (origin === '@sourceCardNum') {
    return collectGateIds(Math.max(functionStart, lineIndex - 80), lineIndex, false);
  }

  // collector 系: 同じカード番号で effectsMap を走査した地点以降だけを見る。
  const escapedOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const effectsGet = new RegExp(`\\beffectsMap\\.get\\(\\s*${escapedOrigin}\\s*\\)`);
  let anchor = -1;
  for (let j = lineIndex; j >= functionStart; j--) {
    if (effectsGet.test(lines[j])) {
      anchor = j;
      break;
    }
  }
  if (anchor < 0) return [];
  const directIds = collectGateIds(anchor, lineIndex, true);
  if (directIds.length) return directIds;

  // action を引数に取る局所 funnel が ID 門を持ち、0件なら continue する形も同じ宣言元選別。
  const between = lines.slice(anchor, lineIndex + 1).join('\n');
  for (const call of between.matchAll(/\b([$A-Z_a-z][$\w]*)\(\s*eff\.action\s*\)/g)) {
    const helper = call[1];
    let helperStart = -1;
    const helperDecl = new RegExp(`\\bconst\\s+${helper}\\s*=`);
    for (let j = anchor - 1; j >= functionStart; j--) {
      if (helperDecl.test(lines[j])) {
        helperStart = j;
        break;
      }
    }
    if (helperStart >= 0) {
      const helperIds = collectGateIds(helperStart, anchor - 1, false);
      if (helperIds.length) return helperIds;
    }
  }
  return [];
}

const engineDir = join(root, 'src/engine');
for (const f of readdirSync(engineDir).filter(n => n.endsWith('.ts'))) {
  const lines = readFileSync(join(engineDir, f), 'utf-8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    // 🆕🔴**`sourceAbilityText(ctx)` も数える**（§5.3 `O-60` 第56バッチ・2026-09-03＝**計器の較正**）。
    // 🔴**この funnel は「原文を引数で受け取る関数」なので、行に `EffectText` が出ない**＝
    //   初版から **16ハンドラが丸ごと計器の外**にいた（`CLAUDE.md` が `census:costtext` の罠③として
    //   既に書いていた同じ穴＝「原文を引数で受け取る関数を数えないと `parse*` 群が丸ごと消える」）。
    // 🔑`sourceAbilityText` は **効果元自身のアビリティブロック**を返す（`abilityBlockTextOf`）＝
    //   カード全文より狭い（§6.4 `O-20` の成果）が、**engine が原文を読んで意味を決める**という
    //   `O-60` の定義そのもの。⇒ 無条件に **A群（SELF_TEXT）** として数える。
    // ⚠**この行が増えたぶんは「退化」ではなく「可視化」**（実挙動は1ビットも変えていない）。
    // 🆕🔴**2026-09-13（`O-356` の着手中）＝この検出が「引数名 `ctx`」に依存していた。**
    //   `effectExecutor.ts:6559` は `sourceAbilityText(cur)` と書いており、**1ハンドラが丸ごと計器の外**にいた
    //   （`OPTIONAL_TRASH_ENERGY_CLASS`＝live **33ノード / 33カード**。エナから払うクラスと枚数を
    //    アビリティ原文の regex で決めている＝`O-60` の定義そのもの）。
    // 🔑**第56バッチで「funnel も数える」と較正したのに、引数名を焼き込んだせいで穴が残った**＝
    //   **funnel は「関数名」で数える。呼び出し側の変数名に依存しない。**
    //   ⚠**funnel の宣言そのものは数えない**（`export function sourceAbilityText(ctx: ExecCtx)`＝
    //     消費地点ではなく funnel の定義。数えると live 0 の偽の行が1本増える）。
    const isAbilityFunnel = /\bsourceAbilityText\s*\(/.test(lines[i])
      && !/\b(?:export\s+)?function\s+sourceAbilityText\b/.test(lines[i]);
    if (!lines[i].includes('EffectText') && !isAbilityFunnel) continue;
    const trimmed = lines[i].trim();
    const isComment = /^(\/\/|\*|\/\*)/.test(trimmed);

    const selfGateIds = isComment ? [] : gateSelectedSourceText(lines, i);

    // ── 到達条件（gates）の収集 ──
    // ⚠**素朴に「直近の `stub.id === 'X'`」だけを見ると母集団が化ける**（初版がこれで誤検出した）＝
    //   ディスパッチャの分岐の**内側**に `stubN.id === 'Y' && contN.id === 'Z'` のような入れ子の門があり、
    //   実際にこのコードへ来るのは **その全部を満たすカードだけ**。`OPPONENT_PAY_OPTIONAL`（live 78効果）
    //   に見えた地点の真の到達条件は `OPTIONAL_TRASH_ENERGY_CLASS` ＋ `ARTS_EXTRA_COST_CONDITION` の
    //   隣接だった＝母集団を70カードと数えて miss 68 の偽の1位になっていた。
    // 規約＝**同じ変数への `=== 'X'` は OR（`stub.id === 'A' || stub.id === 'B'`）／別変数どうしは AND**。
    const gates = new Map<string, Set<string>>();
    const addGate = (v: string, id: string) => {
      if (!gates.has(v)) gates.set(v, new Set());
      gates.get(v)!.add(id);
    };
    // 🔴**後方へ1回だけ走査し、ディスパッチャ（`stub.id === 'X'`）に当たったら必ず打ち切る**。
    //   打ち切らずに固定幅の窓で拾うと、**直前の兄弟ハンドラの `if (stub.id === 'PREV')` を門として
    //   数えてしまう**（`LOOK_OPP_LIFE_TOP` が `REVEAL_EACH_PLAYER_DECK_TOP` との AND に化けた）。
    let handler = containingHandler(lines, i);
    // 🆕🔴**1行に収まらない門も全部拾う**（§5.3 `O-60` 第63バッチ・2026-09-04＝**計器の較正**）。
    //   ①**`||` で折り返した `if`**＝後方走査は「`stub.id === 'X'` を含む行」で打ち切るので、
    //     `if (stub.id === 'A' || stub.id === 'B' ||⏎    stub.id === 'C') {` は **C しか拾えなかった**
    //     （`GRANT_ABILITY_INNER_TEXT` の live が 8 と出ていたが、同じハンドラは
    //      `GRANT_QUOTED_ABILITY`(16)／`GRANT_QUOTED_AUTO_ABILITY`(3) も受けており**真の母集団は27効果**）。
    //   ②**`['A','B'].includes(x.id)` 形**＝`x.id === 'A'` の形しか見ていなかったので門が0個になり、
    //     `fn:collectGrantedFromLayer` が **live 0** と出ていた（実際は上と同じ27効果の一部）。
    //   🔑**この2つは `census:costtext` の罠②（複数行呼び出しは行単位では拾えない）と同型**＝
    //     罠は計器ごとではなく横断で読む（`CLAUDE.md`）。⚠**engine のコードは1行も変えていない＝可視化。**
    const scanIds = (ln: string): boolean => {
      let disp = false;
      const g = /\b(\w+)\.id\s*(?:===|!==)\s*'([A-Z0-9_]+)'/g;
      let mg: RegExpExecArray | null;
      while ((mg = g.exec(ln))) {
        addGate(mg[1], mg[2]);
        if (mg[1] === 'stub') disp = true;
      }
      const gi = /\[([^\]]*)\]\s*\.includes\(\s*(\w+)\.id\s*\)/g;
      let mi: RegExpExecArray | null;
      while ((mi = gi.exec(ln))) {
        const v = mi[2];
        for (const idm of mi[1].matchAll(/'([A-Z0-9_]+)'/g)) {
          addGate(v, idm[1]);
          if (v === 'stub') disp = true;
        }
      }
      return disp;
    };
    // 🔴同じ関数の前半にある、すでに閉じた別ループの門を背負わせない。
    // 現在行を囲う最内ブロックまでで打ち切り、宣言元カードのデータフローで確定した門は
    // 下でその行専用の `sourceAction` 門として置き換える。
    const scopeStart = innermostOpenBlockStart(lines, i);
    for (let j = i; j >= scopeStart; j--) {
      const dispatcher = scanIds(lines[j]);
      if (dispatcher) {
        // 直上が `||`／`&&` で折り返しているなら、その行の門も同じ条件式の一部として拾う。
        for (let k = j - 1; k >= 0 && /(\|\||&&)\s*$/.test(lines[k].trim()); k--) scanIds(lines[k]);
        handler = [...(gates.get('stub') ?? [])].join('|');
        break;
      }
    }
    if (selfGateIds.length) {
      gates.clear();
      gates.set('sourceAction', new Set(selfGateIds));
      handler = containingHandler(lines, i);
    }
    // 入れ子の門があるならラベルにも出す（母集団はそちらで絞る）
    const nested = [...gates.entries()].filter(([v]) => v !== 'stub');
    if (nested.length) handler = [handler, ...nested.map(([, s]) => [...s].join('|'))].filter(x => x && x !== '(top)').join(' + ');

    // 読んでいるカードが「効果元自身」か（代入行の前後3行で判定）
    const win = lines.slice(Math.max(0, i - 3), i + 2).join('\n');
    const isSelf = isAbilityFunnel || selfGateIds.length > 0 || /sourceCardNum|sourceCard\b|srcCard\b|ctx\.sourceCard/.test(win);
    const varName = lines[i].match(/const\s+(\w+)\s*=/)?.[1] ?? null;

    // その変数に適用している regex / includes リテラルを、ハンドラ末尾まで走査して収集
    const literals: string[] = [];
    if (varName) {
      const scopeEnd = matchingBlockEnd(lines, scopeStart);
      for (let k = i + 1; k < Math.min(lines.length, i + 250, scopeEnd + 1); k++) {
        if (/stub\.id\s*===\s*'/.test(lines[k])) break;                    // 次のハンドラで打ち切り
        if (/^(export\s+)?function\s/.test(lines[k])) break;
        const re = new RegExp('\\b' + varName + '\\b\\s*\\.\\s*(match|matchAll|search|split)\\s*\\(/');
        if (re.test(lines[k])) {
          const src = extractRegexLiteral(lines[k], lines[k].search(re));
          if (src) literals.push('re:' + src);
        }
        const inc = new RegExp('\\b' + varName + '\\b\\s*\\.\\s*(includes|startsWith)\\s*\\((["\'`])((?:\\\\.|(?!\\2).)*)\\2', 'g');
        let mi: RegExpExecArray | null;
        while ((mi = inc.exec(lines[k]))) literals.push('str:' + mi[3]);
        // `/…/.test(txt)` 形
        if (new RegExp('\\.test\\s*\\(\\s*' + varName + '\\s*\\)').test(lines[k])) {
          const src = extractRegexLiteral(lines[k], 0);
          if (src) literals.push('re:' + src);
        }
      }
    }
    if (selfGateIds.length) gateSelectedSelfRows.push({ file: f, line: i + 1, ids: selfGateIds });
    rows.push({
      file: f, line: i + 1, handler,
      cls: isComment ? 'COMMENT' : isSelf ? 'SELF_TEXT' : 'OTHER_CARD',
      varName, snippet: trimmed.slice(0, 130), literals, gates, selfGateIds,
    });
  }
}

/** 行の from 以降から最初の `/…/` 正規表現リテラルの中身を取り出す（文字クラス内の `/` を無視）。 */
function extractRegexLiteral(line: string, from: number): string | null {
  const start = line.indexOf('/', from);
  if (start < 0) return null;
  let inClass = false;
  for (let p = start + 1; p < line.length; p++) {
    const c = line[p];
    if (c === '\\') { p++; continue; }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return line.slice(start + 1, p);
  }
  return null;
}

// ── 2) live JSON の STUB 母集団 ─────────────────────────────────────────────
const SHEETS = ['misc', 'WX', 'WX24_26', 'WXDi', 'WXK'];
const liveCount = new Map<string, number>();
const liveCards = new Map<string, Set<string>>();
for (const s of SHEETS) {
  const data = JSON.parse(readFileSync(join(root, `public/data/effects_${s}.json`), 'utf-8')) as Record<string, unknown[]>;
  for (const [cardNum, effects] of Object.entries(data)) {
    const walk = (o: unknown): void => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach(walk); return; }
      const rec = o as Record<string, unknown>;
      if (rec.type === 'STUB' && typeof rec.id === 'string') {
        liveCount.set(rec.id, (liveCount.get(rec.id) ?? 0) + 1);
        if (!liveCards.has(rec.id)) liveCards.set(rec.id, new Set());
        liveCards.get(rec.id)!.add(cardNum);
      }
      for (const v of Object.values(rec)) walk(v);
    };
    (effects ?? []).forEach(walk);
  }
}

// ── 3) カード原文（EffectText + BurstText） ─────────────────────────────────
const cardText = new Map<string, string>();
for (const p of cardCsvRelPaths().map(f => `public/data/${f}`)) {
  const full = join(root, p);
  if (!existsSync(full)) continue;
  const { data } = Papa.parse<Record<string, string>>(readFileSync(full, 'utf-8').replace(/^﻿/, ''), { header: true, skipEmptyLines: true });
  for (const r of data) if (r.CardNum) cardText.set(r.CardNum, (r.EffectText ?? '') + ' ' + (r.BurstText ?? ''));
}
const baseNum = (n: string) => n.replace(/-[A-Z]+\d*$/, '');
const textOf = (n: string) => cardText.get(n) ?? cardText.get(baseNum(n)) ?? '';

// ── 4) ソース行単位で miss を測り、表示だけハンドラ単位に畳む ─────────────────
type RowMeasure = { row: Row; effects: number; cards: string[]; missCards: string[]; gateLabel: string; routeKey: string };
type H = { handler: string; rows: RowMeasure[]; literals: string[]; effects: number; cards: string[]; missCards: string[] };
const selfRows = rows.filter(r => r.cls === 'SELF_TEXT');
const measureRow = (row: Row): RowMeasure => {
  // 母集団＝この行自身の gates を **変数ごとに OR（union）→ 変数どうしは AND（intersection）**。
  let pop: Set<string> | null = null;
  let popEffects = 0;
  for (const [, ids] of row.gates) {
    const u = new Set<string>();
    let n = 0;
    for (const id of ids) { for (const c of liveCards.get(id) ?? []) u.add(c); n += liveCount.get(id) ?? 0; }
    pop = pop === null ? u : new Set([...pop].filter(c => u.has(c)));
    popEffects = popEffects === 0 ? n : Math.min(popEffects, n);
  }
  const cards = [...(pop ?? new Set<string>())].sort();
  const missCards: string[] = [];
  for (const c of cards) {
    const t = textOf(c);
    // 🔴**miss ＝ 抽出したリテラルが「1本も」当たらない**（`some` ではなく `every`）。
    //   ハンドラは同じ意味の言い回しを複数の regex で受けるのが普通なので、「1本外れた」を miss に
    //   すると母集団がまるごと赤くなって計器として使えない（初版がこれで 359 件を誤検出した）。
    //   1本も当たらない＝engine は原文から何も読めず**既定値へ落ちている**＝確実に危ない。
    const miss = row.literals.length > 0 && row.literals.every(l => {
      try {
        if (l.startsWith('str:')) return !t.includes(l.slice(4));
        return !new RegExp(l.slice(3)).test(t);
      } catch { return false; }
    });
    if (miss) missCards.push(c);
  }
  const gateParts = [...row.gates.entries()].map(([v, ids]) => `${v}=${[...ids].sort().join('|')}`);
  return {
    row,
    effects: popEffects,
    cards,
    missCards,
    gateLabel: gateParts.join(' & ') || '(門なし)',
    routeKey: gateParts.sort().join('&'),
  };
};

const rowMeasures = selfRows.map(measureRow);
const handlers = new Map<string, H>();
for (const rm of rowMeasures) {
  const r = rm.row;
  if (!handlers.has(r.handler)) handlers.set(r.handler, { handler: r.handler, rows: [], literals: [], effects: 0, cards: [], missCards: [] });
  const h = handlers.get(r.handler)!;
  h.rows.push(rm);
  for (const l of r.literals) if (!h.literals.includes(l)) h.literals.push(l);
}
for (const h of handlers.values()) {
  const seenRoutes = new Set<string>();
  const cards = new Set<string>();
  const misses = new Set<string>();
  for (const rm of h.rows) {
    if (!seenRoutes.has(rm.routeKey)) {
      h.effects += rm.effects;
      seenRoutes.add(rm.routeKey);
    }
    for (const c of rm.cards) cards.add(c);
    for (const c of rm.missCards) misses.add(c);
  }
  h.cards = [...cards].sort();
  h.missCards = [...misses].sort();
}

// ── 5) 出力 ─────────────────────────────────────────────────────────────────
const nSelf = selfRows.length;
const nOther = rows.filter(r => r.cls === 'OTHER_CARD').length;
const nComment = rows.filter(r => r.cls === 'COMMENT').length;

if (onlyIds) {
  const missingIds = onlyIds.filter(id => !handlers.has(id));
  if (missingIds.length) {
    console.error(`[census:enginetext] ハンドラが A群に無い: ${missingIds.join(', ')}`);
    process.exit(1);
  }
  for (const onlyId of onlyIds) {
  const h = handlers.get(onlyId)!;
  console.log(`=== ${onlyId} ===`);
  console.log(`読み出し地点: ${h.rows.map(({ row }) => `${row.file}:${row.line}`).join(', ')}`);
  console.log(`live: ${h.effects}効果 / ${h.cards.length}カード`);
  for (const rm of h.rows) {
    console.log(`\n--- ${rm.row.file}:${rm.row.line} / 門 ${rm.gateLabel} / live ${rm.effects}効果 / miss ${rm.missCards.length} ---`);
    for (const l of rm.row.literals) console.log(`  ${l}`);
    for (const c of rm.cards) {
      const t = textOf(c);
      const hits = rm.row.literals.map(l => {
        try {
          const ok = l.startsWith('str:') ? t.includes(l.slice(4)) : new RegExp(l.slice(3)).test(t);
          return `${ok ? 'o' : 'X'} ${l}`;
        } catch { return `? ${l}`; }
      });
      console.log(`\n[${c}] ${t.replace(/\s+/g, ' ').slice(0, 200)}`);
      for (const x of hits) console.log(`    ${x}`);
    }
  }
  console.log('');
  }
  process.exit(0);
}

const ranked = [...handlers.values()].sort((a, b) =>
  (b.missCards.length - a.missCards.length) || (b.effects - a.effects) || a.handler.localeCompare(b.handler));

let out = '';
out += `# engine 全文 regex センサス（O-60）\n`;
out += `A🔴 SELF_TEXT（効果元の全文で意味を決める）: ${nSelf}行 / ${handlers.size}ハンドラ\n`;
out += `B  OTHER_CARD（他カードの属性判定）      : ${nOther}行\n`;
out += `C  COMMENT                              : ${nComment}行\n`;
out += `合計 ${rows.length}行\n\n`;
out += `## A群ランキング（miss降順→live効果数降順）\n`;
out += `miss = 各ソース行について、その行の門から来る live カードへ、その行自身の regex/includes が1本も当たらないもの\n`;
out += `      ＝別の門・別の行のリテラルを混ぜない。既定値へ落ちる、または既定枝を通るため要確認\n\n`;
out += `| ハンドラ | 行 | live効果 | liveカード | リテラル | miss |\n|---|---|---|---|---|---|\n`;
for (const h of ranked) {
  out += `| ${h.handler} | ${h.rows.map(({ row }) => `${row.file}:${row.line}`).join(' ')} | ${h.effects} | ${h.cards.length} | ${h.literals.length} | ${h.missCards.length} |\n`;
}
out += `\n## A群 明細\n`;
for (const h of ranked) {
  out += `\n### ${h.handler}  (live ${h.effects}効果 / ${h.cards.length}カード / miss ${h.missCards.length})\n`;
  for (const rm of h.rows) {
    const r = rm.row;
    out += `  ${r.file}:${r.line}  [門 ${rm.gateLabel}] live ${rm.effects}効果 / ${rm.cards.length}カード / miss ${rm.missCards.length}\n`;
    out += `    ${r.snippet}\n`;
    for (const l of r.literals) out += `    lit ${l}\n`;
    if (rm.missCards.length) out += `    miss [門 ${rm.gateLabel}]: ${rm.missCards.join(', ')}\n`;
  }
}
out += `\n## B群（他カードの属性判定＝正当寄り）\n`;
for (const r of rows.filter(x => x.cls === 'OTHER_CARD')) out += `  ${r.file}:${r.line} <${r.handler}> ${r.snippet}\n`;

writeFileSync(join(root, 'docs/generated/_census_enginetext.txt'), out, 'utf-8');

console.log(`[census:enginetext] A🔴 SELF_TEXT ${nSelf}行 / ${handlers.size}ハンドラ・B ${nOther}行・C ${nComment}行（明細 docs/generated/_census_enginetext.txt）`);
console.log(`[census:enginetext] ID門→宣言元原文の較正規則: ${gateSelectedSelfRows.length}行に命中`);
for (const r of gateSelectedSelfRows) console.log(`  ${r.file}:${r.line} <= ${r.ids.join('|')}`);
console.log(`[census:enginetext] 行単位 miss 規則: ${rowMeasures.length}行 / 門つき ${rowMeasures.filter(r => r.row.gates.size > 0).length}行 / live ${rowMeasures.filter(r => r.cards.length > 0).length}行に適用`);
const missTotal = ranked.filter(h => h.missCards.length > 0);
console.log(`[census:enginetext] regex が実際に外れているハンドラ: ${missTotal.length}（miss カード計 ${missTotal.reduce((s, h) => s + h.missCards.length, 0)}）`);
console.log(`  上位: ${ranked.slice(0, 8).map(h => `${h.handler}(miss${h.missCards.length}/live${h.effects})`).join(', ')}`);

if (nSelf > BASELINE_SELF_TEXT) {
  console.error(`\n[census:enginetext] 🔴 GATE FAIL: A群が基準 ${BASELINE_SELF_TEXT} を超えた（現在 ${nSelf}）`);
  console.error(`  engine で「効果元の EffectText を regex で読む」新しい箇所が増えている。`);
  console.error(`  parser が判別子を payload へ吐き、engine は payload で分岐する形にする（§5.3 O-60 / O-56 が雛形）。`);
  process.exit(1);
}
if (nSelf < BASELINE_SELF_TEXT) {
  console.error(`\n[census:enginetext] 🔴 GATE FAIL: A群が基準 ${BASELINE_SELF_TEXT} を下回った（現在 ${nSelf}）`);
  console.error(`  払い戻しは歓迎。BASELINE_SELF_TEXT を ${nSelf} へ下げてコミットすること（下げ忘れ防止のため止めている）。`);
  process.exit(1);
}
