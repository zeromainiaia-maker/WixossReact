
> **ここに置くのは「現在地・手順・ルール・生きている worklist（残数と一行）」だけ。** 経緯・教訓・日付つきの実績は書かない
> （経緯＝[BUGFIXES.md](./BUGFIXES.md)／登録票と消化済み項目＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)／過去の §1＝[PLAN_PROGRESS.md](./history/PLAN_PROGRESS.md)／教訓＝[LESSONS.md](./LESSONS.md)・[DRIVE_TRAPS.md](./guides/DRIVE_TRAPS.md)）。
> **節番号・索引の文字・`O-nn`／`V-nn` は住所**＝他ファイルから参照されるので詰めない・再利用しない（欠番＝§2.3・§5.5・§5.6.0〜§5.6.2b・§5.7.3）。

---

## 1. 現在地（直近1セッション）

> **運用**＝直近1件だけを置く入れ替え式。作業したら ①この要約を [PLAN_PROGRESS.md](./history/PLAN_PROGRESS.md) の先頭へ移す ②今回の要約へ書き換える。

**直近＝2027-01-03＝フォルダと文書を整理した（`docs/`・`scripts/`・`src/screens/battle/` の分類、作業ファイルの `scratch/` への集約、`CLAUDE.md` と本書の短縮・ユーザー要望）**＝次は、ユーザーの指示待ち（`WXEX` ほかの試作デッキを登録するか）。経緯は [BUGFIXES.md](./BUGFIXES.md)。

| 軸 | いまの値 |
|---|---|
| 🔥**次に取るもの** | [CPU_PLAN.md](./cpu/CPU_PLAN.md) §6（使われない札 `CP-08` は完了）。待ち＝①`S-36`（作戦の「効果の狙い方」の拡張＝ユーザーの指示待ち・§5.7）②リリース作業1件（[RELEASE.md](./guides/RELEASE.md)） |
| 📊**進捗3計器** | Sheet1 要対応 **0 / 862**／台帳 残 OPEN **0**／census 高シグナル **2 / BASELINE 2** |
| 📦**在庫** | 機構 `O-nn` **0**・ルール解釈待ち（索引H）**0**・見つけたが直していないもの（索引I）**0**／実機 `V-nn` **0**／意味照合の未監査 **4 / 6,221**（`PR-Di094`・`PR-Di098`・`WX15-Re09`・`WX25-CP1-094`＝4枚とも [CARD_REVIEW.md](./cards/CARD_REVIEW.md) では照合済み） |
| 🔧**ゲート** | `npm run gates` 全緑（golden **5641**・2027-01-03）｜実機 CPU 戦の通し1戦 PASS（2026-12-26） |

## 2. 作業の流れ（1巡の定義）

1巡＝**①取る → ②母集団を実測 → ②'レーンを決める → ③実装 → ④ゲート → ⑤実機（要るときだけ） → ⑥簿記 → ⑦通知**。

### 2.0 実装レーンの選び方 ★③に入る前に必ず決める

| レーン | 使う条件 | 書く先 | 検証 |
|---|---|---|---|
| **速い（既定）** | **同型が2枚以下** | **`manualEffects.ts` に手書き** | `build:effects` → **逆翻訳を目視** → `golden -- --only` ＋ `smoke`（約5秒） |
| **遅い（例外）** | 同型が3枚以上 ／ 新しいアクション型・条件型を足す ／ `src/engine/` か `src/screens/` を触る | `effectParser.ts` ほか | `npm run gates`（＋§2.2 で要れば実機） |

- 根拠＝`npm run census:clusters` の実測で **1テンプレあたり約1効果**＝parser に regex を1本足しても平均1効果しか直らない。**新カードで同型が増えたら遅いレーンへ戻す。**
- 🔴**「移設だけ」の manual 化は禁止**＝parser の出力をそのままコピーしても何も直らず、計器から消え、以後の parser 改善も届かなくなる。**原文を読み直して正しい JSON を手で書く。** トップレベル効果の `parseStatus` は `MANUAL`／`PARTIAL` のみ（`manual-fields` ゲート）。
- **「あと何割か」には答えない**＝在庫の総量を測る手段は無い。残項目数だけを報告する。

### 2.1 1巡＝1バッチの手順

| # | 工程 | やること |
|---|---|---|
| ① | **取る** | §5 から**1件**。§5.3 は索引の並び順に取る |
| ② | **数える** | 着手前に母集団を実測する（`npm run census:population` ほか・[LESSONS.md](./LESSONS.md) §4.1）。登録票の件数は仮説＝**別名で grep し直す** |
| ②' | **レーンを決める** | §2.0 |
| ③ | **実装** | 型を足すなら**型＋両評価器＋golden**（条件型は6箇所＝§5.3「1〜3枚の項目の取り方」） |
| ④ | **ゲート** | 速いレーン＝1件ごとに `golden -- --only` ＋ `smoke`、`gates` は10件ごとに1回。遅いレーン＝`npm run gates`。parser を触ったら `npm run regen` ＋ live の A/B 差分 |
| ⑤ | **実機** | §2.2 で要る回だけ `node scripts/browser/verifyBattleDrive.mjs <シナリオID>`（着手前に [DRIVE_TRAPS.md](./guides/DRIVE_TRAPS.md)） |
| ⑥ | **簿記** | 速いレーンは10件まとめて1回（BUGFIXES＝真因1行／影響枚数／検証コマンド／反転確認の有無）。遅いレーン・機構変更は `/baton` |
| ⑦ | **通知** | 手が止まったら停止通知メール（§2.5）。push が要る作業は push してから |

- 🔴**`golden -- --only` の結果は全件実行と等価ではない**（POOL カーソルがテスト間で共有される）＝**1巡を閉じる前にフィルタなしで全件を回す。**
- `BASELINE_HIGH` を更新する回は、先に `npm run census` 単独で実数へ直してから `gates` を1回。

### 2.2 完了の定義 ★実機の要否は触ったディレクトリで決める

| 触ったもの | 完了に要るもの |
|---|---|
| **`src/screens/`** | 🔴**⑤実機まで**（golden で反転確認を取っていても省かない） |
| **新しいアクション型・条件型・機構を足した** | 🔴**⑤実機まで** |
| **`src/data/` `src/engine/` `public/data/` だけ** | **④まで**（実機不要・`V-nn` も不要） |

- `src/screens/` を触ったのに実機を省いてよいのは、**実機から原理的に観測できない**ときだけ。そのときは golden で両方向を固定し、理由を §5.1 に `V-<次番号>` で残す。
- ④までと判定した回はそれで完了＝判定した理由を BUGFIXES に1行書く。
- 1巡のスコープの目安＝速いレーン10件／遅いレーン15〜20効果。

### 2.4 作業中にバグを見つけたとき

**その場で直すのが既定。** 登録して先送りしてよいのは ①新しい機構が要る（§5.3 に `O-nn`）②母集団が別（§5 の該当節へ1行）のときだけ。
⚠**監査ラウンドの findings は例外**＝直さずに `O-nn` で登録する（§2.6）。登録には見立てではなく実測値を書く。

### 2.5 停止通知メール（工程⑦）

手が止まって指示待ちになったら送る（完了／測定だけで終わった／判断待ち／ブロッカー）。途中経過では送らない。

```bash
node C:/Users/zerom/.claude-shared/notify-mail.mjs --subject "[WixossReact] <状態> — <一行主題>" --body "<本文>"
node C:/Users/zerom/.claude-shared/notify-mail.mjs --subject "件名" --body-file <絶対パス>   # 長文
node C:/Users/zerom/.claude-shared/notify-mail.mjs --check                                   # 設定だけ確認
```

- **件名の先頭**＝`完了`／`指示待ち`／`要判断`／`ブロック`。
- **本文**＝①終わったこと・終わっていないこと ②次の選択肢（推奨） ③判断が要る点 ④commit SHA と push 済みか。実装した回は加えて真因／ゲートと3計器＋在庫／実機シナリオと反転確認／登録した `O-nn`。監査ラウンド中は5行以内。
- ⚠宛先 `MAIL_TO` は書き換えない／`notify-mail.mjs` に `process.exit()` を足さない／`--body-file` に `$TMPDIR` を使わない／`notify.env` をリポジトリへコピーしない。

### 2.6 監査ラウンドの軽量運用

- 🔑**LLM は「まだ知らない型」を見つけるためだけに使い、型の全数は grep／census／機械走査で取る。**
- 🔴**止め時は残枚数ではなく「新型数」**（ラウンドごとの単位は §5.2）。
- **findings の出口**＝①**BUG** → 直さずに §5.3 へ `O-nn`（`semantic_bug_deferred.txt` に `REGISTERED`）②**ASK**（ルール解釈に依存）→ **先に原文コーパス（`docs/generated/_effect_srctext.json`）で minimal pair を探し**、見つからなければ §5.3 索引 H ③**FP** → `file:line` か原文の実測値を書けるものだけ閉じ、読み方ルールへ還元（書けないなら FP にしない）。round6 はこれに ④**HARNESS** を加える（§5.2）。`triaged.txt` は `BUG`／`ASK`／`FP` で書き、`BUG`・`ASK` には O 番号を併記。
- **固定費はセッション単位**＝作業中は `golden -- --only` ＋ `smoke`、full `gates` と簿記はセッション末に1回、メールは5行以内。
- ⚠この軽量運用は監査ラウンド中だけ。`src/engine/` `src/screens/` を触る回は §2.1〜§2.5 に戻る。

---

## 3. 不変の運用ルール

- **`effects_*.json` の curated 値は上書きされない**＝`build:effects` は `MANUAL`/`PARTIAL` を含むカードを温存し、fresh が curated の純粋な上位集合でなければ held へ送る（`buildEffectsJson.ts:158-162`）。**変わるのは `heldReview --adopt` で明示採用したものだけ。**
- **逆翻訳を直したらエンジン実装までセット**。語彙が無ければ §5.3 で機構にするか、`engineUnwiredTimings` に登録して逆翻訳へ `【※engine未配線】` を付ける。
- **型チェックは `npm run typecheck`**（plain `tsc --noEmit` は空振り）。`scripts/` は対象外＝**`scripts/` を直したら `npm run golden` を走らせるまで直ったと言わない。**
- 🔴**一括置換は禁止**（全再生成系も、ソースの文字列置換も）＝行番号を指定した1行だけの置換にする。`git diff --stat` が想定より多い行を言ったら止まる。
- **系統ごとの直し方**＝機構を1回確立 → 同パターンに適用 → 各カードを verify。
- **日本語を含むスクリプトは `.mjs` ファイルに書いて `node <path>`**（Git Bash の `node -e` は文字化けする）。使い捨ては `scratch/` の中。
- **CSV の順番を維持する**。
- **件数メトリクスを完了指標にしない**＝判断は該当カードの逆翻訳が原文と一致するか（目視／grep）で行う。

### 進捗の報告の仕方

**「3計器＋在庫3本」を併記する。** どれか1本を進捗指標に固定しない。

| | 指標 | 取り方 |
|---|---|---|
| ① | Sheet1 の要対応カード数 | `npm run census:cards -- --sheet 1` |
| ② | 意味照合 段2 台帳の残 OPEN | `node scripts/archive/semanticAuditLedger.mjs` |
| ③ | census 高シグナル数 | `npm run census` |
| ④ | 機構 worklist の残項目数 | §5.3 の索引 |
| ⑤ | 実機の残 `V-nn` 数 | §5.1 |
| ⑥ | 実装キューの残効果数 | `node scripts/archive/semanticAuditBugList.mjs` |

- ①〜③は底を打っている＝**動かないことを停滞と読まない**。進捗は④〜⑥で見る。
- 在庫は実測すると割れて増えることがある＝**増減の理由を1行書く**。バッチ着手時に「どれが動く見込みか」を宣言する。

### 横展開（系統バグ）のときの追加手順

①全シート走査で同じ壊れ方を機械抽出 → ②付録B の偽陽性を除外して系統を確定 → ③`effectId` をアンカーにパッチ → ④§2.1 ④〜⑤ → ⑤`BUGFIXES.md` へ追記 → §1 を入れ替え → commit / push。

### 機構実装の「型」

1. `src/types/effects.ts`（アクション/条件/timing の型）→ 2. `src/types/index.ts`（`PlayerState`）→ 3. `src/engine/effectExecutor.ts`／`execUtils.ts`（`evalCondition`/`matchesFilter`）／`effectEngine.ts`（CONTINUOUS収集）→ 4. ターン限定のキーは `src/screens/battle/phase/turnScopedState.ts` に登録（ターン境界のリセットはここが唯一の入口＝golden が型との一致を検査）。画面側の読み取りは `src/screens/battle/`→ 5. `scripts/effects/decompileEffects.ts`（表示）→ 6. JSON 配線 → 検証。

### 主要ファイル

- 語彙: `src/types/effects.ts` / `src/types/index.ts`
- エンジン: `src/engine/effectExecutor.ts`・`execUtils.ts`・`effectEngine.ts`
- UI/ルール: `src/screens/BattleScreen.tsx` ＋ `src/screens/battle/`
- 逆翻訳器: `scripts/effects/decompileEffects.ts`、グルーピング: `scripts/effects/group{Similar,BySentence}.mjs`
- 監査: `scripts/audit/behaviorAudit.ts`（`npm run audit`／`--json-out`）、`scripts/audit/semanticAuditExtract.mjs`（JSON 軸）、`scripts/audit/semanticAuditTraceExtract.mjs`（実行結果軸）

---

## 4. 教訓集 → 別ファイル

**この節に教訓を書かない。** 節番号 `§4.1`〜`§4.8` は住所として別ファイル側で維持している。

| ファイル | 中身 | 読むタイミング |
|---|---|---|
| **[LESSONS.md](./LESSONS.md)** | §4.1 着手前／§4.2 実装／§4.3 計器の読み方／§4.5 live へ届ける経路／§4.6 Codex への委譲（記録・もう使っていない）／§4.7 意味照合と triage／§4.8 監視だけしている項目 | 🔑§5 のどの項目に着手するときも先に読む |
| **[DRIVE_TRAPS.md](./guides/DRIVE_TRAPS.md)** | §4.4 実機シナリオの罠（番号つき・末尾に採番） | 実機シナリオを書く／直す回だけ |

---

## 5. 作業キュー（単一・上から取る）

> **上から1件**。並行して別の節から取らない。**消化したら行ごと消す**（全文は PLAN_DETAIL と BUGFIXES が正）。
> **残数は毎回コマンドで数え直して書く**（表の数字を足し引きしない）。経緯はこの節に書かない。

### 残作業の全体像 ★まずここを見る

| 順 | キュー | 残 | 中身 | 測り直すコマンド |
|---|---|---|---|---|
| **①** | **§5.1 実機 `V-nn`** | **0** | `src/screens/` を触った回・機構を足した回の返済先 | §5.1 の表 |
| **②** | **§5.3 機構 worklist `O-nn`** | **0** | 新しい型・評価器・engine が要るもの | §5.3 の索引 |
| **③** | **§5.0 実装キュー** | **0** | triage で BUG と確定した未修正の効果 | `node scripts/archive/semanticAuditBugList.mjs` |
| **④** | 🆕**§5.6 CPU 完成度 `C-nn`** | **0** | **プレイ駆動の発見器**＝CPU が撃たない機構＝未検査な向き | 開いている項目は無い（新しく見つけたら §5.6 に表を足す） |
| **④b** | 🆕**§5.7 CPU の強さ `S-nn`** | **1**（`S-36`＝ユーザーの指示待ち） | 探索＋評価のゲーム AI（対戦中に LLM は呼ばない） | §5.7.1 の表 |
| **⑤** | **§5.2 意味照合** | **round6 完了** | 監査による新しい型の発見 | `semantic_audit_round6/TYPE_LEDGER.md` |
| **⓪** | 🆕🔥**§5.8 カード1枚ずつの照合（やり直し）** | **0**（全フォーマット完了・2026-12-24） | 原文 → JSON → engine → 画面・CPU の使用経路を1枚ずつ読む（ユーザー指示） | [CARD_REVIEW.md](./cards/CARD_REVIEW.md) |
| **⑥** | **ルール解釈の残件** | **0** | 裁定は全部済み。新しい食い違いは台帳へ足す | [RULES.md](./RULES.md) §2 |
| — | §5.4 構造混線 | **0** | 新しく見つけたときだけ足す | — |

**取る順**＝①実機（寝かせるほど切り分けが高くつく）→ ②機構（索引の並び順）→ ③実装キュー（機構不要の候補だけ）→ ④CPU 完成度 → ④b CPU の強さ → ⑤意味照合（①〜④b が空のとき）。
🔥**すぐ取れるものは無い**（④b の1件はユーザーの指示待ち）。⚠**「フラグ0＝正しい」ではない**（計器が見ていないだけ）＝
  次の一手は**新しい発見器を作るか、ユーザーの設計判断**（CPU をさらに強くする方向・作戦データの入力・リリース作業）。作業中に見つけた engine/parser のバグは**その場で直す**（既定）か、新機構が要るなら §5.3 へ `O-nn` で登録する（§2 の1巡と同じ）。
索引 H（カード原文の解釈待ち）はユーザーの判断が出るまで取らない。

---

### 5.0 実装キュー（triage 済みの確定バグ）

**残0**（`node scripts/archive/semanticAuditBugList.mjs`＝在庫カウンタ と `semanticAuditQueue.mjs`＝候補プール は**一致するのが正**）。

- **per-effect の正本**＝各ラウンド dir の `triaged.txt` の `:: BUG ::` 行。finding を BUG と triage した瞬間に `semanticAuditPool.mjs` からも `census:cards` からも消えるので、**ここが唯一の追跡先**。
- **行を消してよいのは** (a) 直して golden を張った (b) 偽陽性と確定した (c) §5.3 へ `O-nn` で登録し直した ときだけ。

#### 1バッチの回し方

- 候補を組む＝`node scripts/archive/semanticAuditQueue.mjs --take 30 --out <scratch の中>`（引数なしなら残数・優先度だけ）。
- 候補の母集団＝`triaged.txt` の `:: BUG ::` − `semantic_bug_fixed.txt` − `semantic_bug_deferred.txt`（外部状態に依存しない）。
- `pri=2`（機構が要ると明言）は既定で候補から外れる。

#### 記録の付け方

- **直した** → `scripts/archive/scratchpad/semantic_bug_fixed.txt` に `<effectId> :: <日付> :: <一言>`。
- **直さないと判定した** → `semantic_bug_deferred.txt`（`MECH`／`STALE`／`FP`／`REGISTERED`）。在庫からは引かない（次バッチの候補から外すだけ）。
- 🔴**`MECH` には必ず `O-nn` を併記する**（無ければ同じ回に §5.3 へ新設）。
- 🔴**`O-nn` をクローズした回は、その登録票が引用する effectId を `semantic_bug_fixed.txt` へ書き、最後に在庫カウンタと §5.3 の残数を突き合わせる。**
- `triaged.txt` の行は消さない。
- モデルは1セッション内で切り替えない（簿記 → commit → `/clear` → `/model` の順）。

---

### 5.1 実機で確かめる（`V-nn`）

> 着手前に [DRIVE_TRAPS.md](./guides/DRIVE_TRAPS.md) を読む。`verifyBattleDrive.mjs` は**必ず明示シナリオIDで**実行する（引数なしのフルバッチはフリーズ報告あり）。
> **FAIL の切り分け**＝(a) シナリオの腐り → その場で直す (b) engine/parser のバグ → その場で直す (c) 未実装 → §5.3 へ登録。

🏁**残0**
**返済済み `V-nn` の一覧は [PLAN_DETAIL.md](./history/PLAN_DETAIL.md)「§5.1 返済済み `V-nn`（退避）」**（シナリオ名の正は `scripts/browser/verifyBattleDrive.mjs`）。

- `src/screens/` を触った回・新しい型や機構を足した回は `V-<次番号>` で登録する。**採番は `grep -o "scenarios\.v[0-9]\+" scripts/browser/verifyBattleDrive.mjs | sort -n | tail` で実測する。**
- 観測点は**反転側まで**書く（効かないはずの側・帰結の数値＝DRIVE_TRAPS 109〜110）。
- **リリース前の通し対戦**＝`node scripts/browser/verifyFullMatch.mjs`（`cpu`／`pvp` 片方も可。CPU 約4分／PvP 約33分）。`src/screens/` や engine の再入経路を触ってリリースする前に1回。
- `order` に入れたシナリオは返済後も外さない（壊れたら気づく番人）。

- 🆕**対戦モード選択・オープンマッチを触ったら `node scripts/browser/verifyOpenMatch.mjs`**（2ブラウザ・約1分。プライベートマッチの入口は下の `verifyRewind.mjs` が通る）。
- 🆕**2人の同意が要る機構は `node scripts/browser/verifyRewind.mjs`**（`V-287`＝PvP 2ブラウザ・約3分）。
  🔑**通し対戦と分ける**＝確かめたいのは勝敗ではなく「申請 → 同意 → 盤面が戻る」なので決着まで回さない。
  プラミング（build/preview/login/セットアップ進行）は `verifyFullMatch.mjs` から **import して共有**する
  （🔴あちらの main は「直接実行したときだけ」走る＝import で対戦が始まらない）。

| ID | 何を見るか | 観測点（反転まで） |
|---|---|---|

---

### 5.2 意味照合監査（semantic audit）

**現状**＝round4（全11シート）・段2 台帳・round5（全5,976枚）・**round6（R6-0／R6-1／R6-3・2026-09-16）は完了**。R6-2（LLM 監査）は R6-0 の再現率 6/16 で未達のためやらなかった。総括は `round6/TYPE_LEDGER.md`。
過去ラウンドの置き場＝`scripts/archive/scratchpad/semantic_audit_*`（round5 の総括は `semantic_audit_round5/TYPE_LEDGER.md`）。

#### round6（原文 × 実行結果）＝🏁完了

- **R6-0（ハーネス整備）／R6-1（不変条件センサス）／R6-3（締め）は 2026-09-16 に完了。** R6-2（LLM 監査）は R6-0 の再現率 6/16 で未達のためやらなかった。
- 成果＝**`npm run census:traceinv`**（I1＝カード保存則は `gates` でゲート化・I2〜I5 は候補出し）。
- 🔑**triage の出口に HARNESS を足した**＝テスト盤面・自動操縦・差分器のせいで出た偽陽性は **`behaviorAudit.ts` を直す**（読み方ルールに逃がさない）。
- 計画の全文・再現率の測り方（worktree の手順）は [PLAN_DETAIL.md](./history/PLAN_DETAIL.md)「§5.2 round6 計画（退避）」。

#### JSON 軸（round5 まで）を回すとき

```
node scripts/audit/semanticAuditExtract.mjs --out <dir> --cards-file <dir>/card_order.txt --batch-size 10
node scripts/audit/semanticAuditRun.mjs --out <dir> --batches 1,2,...   # claude -p＝月額プランの枠を使う
```
- 読み方ルールを足したらプロンプトを作り直す（`raw/` のあるバッチは再実行されない）。消化したら `audited_cards_cumulative.txt` にカード番号、`TYPE_LEDGER.md` に1行。
- 🔴**findings をそのまま直さない**＝引き当てたら engine の受け皿を読んでから triage する。
- 止め時＝連続3バッチで新型0（§2.6）。

---

### 5.3 機構 worklist（新しい型・評価器・engine が要るもの）

> **索引（ここ）＝残数と一行だけ／登録票の全文＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)**。🔴**ID を決めたら着手前に登録票を読む。**

**使い方**
1. 索引 **A' → A → B → G** の順に取る（母集団の大きい順）。**H＝ユーザーの判断待ち・I＝見つけたが直していないもの・E＝計器の掃除**。欠番の C/D/F は閉じた枠＝再利用しない。
2. **母集団を実測し直す**（§2.1 ②）＝索引の数字は登録時点の上限値。**別名で grep し直す**（型のコメント・golden・`manualEffects.ts` まで）。
3. **レーンを決める**（§2.0）＝索引 G は速いレーンが既定、A/B は遅いレーン。

**登録のルール**
- 新規登録＝**索引に1行（表）＋ PLAN_DETAIL に登録票**。索引に経緯を書かない。
- 登録時に**母集団を実測して書く**（`S`/`M`/`L` は実装量の見立てであって母集団ではない）。
- **消化したら索引の行ごと消し**、§1／§6／この節の残数を直すところまでがクローズ。
- 実機で確かめるだけの項目はここに書かない（§5.1 へ `V-nn`）。

> 🔴**書式を守る（`census:cards` の `mech` フラグがこの節を機械で読む）**
> - 開いている項目は必ず `| \`O-nn\` |` で始まる表の行（ID セルの先頭に絵文字を置かない）。
> - **クローズ注記を残さない・不要なカード番号を書かない**（本文のカード番号は全部「機構待ち」に数えられる）。
> - 索引を全部消化したら見出しの下に `🏁**残0**` と書く（「書式が壊れた」と区別するため）。
> - 編集したら `npm run census:cards` で差分を見る。

**母集団の測り直し方**＝`node scripts/archive/censusMechPopulation.mjs [--id O-nn]`。「原文にフレーズがあるのに live にキーが無い」型の計器は受け皿の別名を知らないと必ず過大に出る＝**着手前のふるいであって残量の答えではない。**

#### 1〜3枚の項目の取り方（型を足す前に読む）

1. 🔑**まず受け皿を疑う**＝原文の言い回しで `src/` と `scripts/test/goldenTest.ts` を grep する。
2. **アクション側は `STUB` ハンドラ1本で書く**（`execStubPart*.ts`）。
3. 🔴**条件側には STUB の道が無い**＝`COND_STUB` は `return true`（無条件成立）。条件は**型＋`CONDITION_TYPES`＋`evalCondition`＋`checkActiveCondition`＋golden＋parser の6箇所**を揃える。
4. 1枚のために機構を作らないと決めてよい＝そのときは無言 no-op にせず id を `DEFERRED_*` へ改名し、理由をこの節に書く。

#### 索引 A'. 実機が出した配線ギャップ

🏁**残0**

#### 索引 A. 母集団2桁（遅いレーン）

🏁**残0**（クローズした項目の全文＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)・[BUGFIXES.md](./BUGFIXES.md)。新規登録は下の表の書式で行を足す）

| ID | 何が無いか | 母集団 | 規模 |
|---|---|---|---|

#### 索引 B. 母集団 3〜8効果

🏁**残0**（クローズした項目の全文＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)・[BUGFIXES.md](./BUGFIXES.md)。新規登録は下の表の書式で行を足す）

| ID | 何が無いか | 母集団 | 規模 |
|---|---|---|---|

#### 索引 G. 母集団 1〜2効果（速いレーンが既定）

🏁**残0**（クローズした項目の全文＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)・[BUGFIXES.md](./BUGFIXES.md)。新規登録は下の表の書式で行を足す）

| ID | 何が無いか | 母集団 | 規模 |
|---|---|---|---|

#### 索引 H. ルール解釈待ち（Claude は取らない）

🔴**登録する前に公式のカード詳細ページの Q&A を読む**（`https://www.takaratomy.co.jp/products/wixoss/card_list.php?card=card_detail&card_no=<番号>`・2026-12-04 ユーザー指摘＝`O-580` は FAQ に答えがあった）。**原文コーパスで minimal pair が見つからず、FAQ にも答えが無いものだけ**を置く（§2.6）。ユーザーの判断が出たら、BUG なら索引 A/B/G へ移して母集団を測り直し、FP なら行を消して読み方ルールへ還元する。
**書き方**＝表の行の下に、項目ごとに「カード・原文・いまの実装の読み・読みA/B・コーパスで試したこととその結果」。
**裁定済みのルール解釈は [RULES.md](./RULES.md) §2（`R-nn`）が正本**＝同じ問いを再登録しない（直近＝`O-572` イノセンス＝公式 FAQ どおり `src/engine/innocence.ts`）。

| ID | カード | 問い |
|---|---|---|

🏁**残0**

裁定済みの項目の一覧＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)「2027-01-03 整理」。

#### 索引 I. 見つけたが直していないもの（作業の範囲外で見つけた疑い）

🔴**作業中に見つけて、その回では直さなかったものは必ずここへ書く**（2026-12-14 ユーザー指示＝最終報告で「直していない」と言うだけで終えない）。**書き方**＝表の行の下に、項目ごとに「どこで見つけたか・何が起きているか（`file:line`）・影響するカード・まだ確かめていないこと・取り方」。直したら行を消し、全文は BUGFIXES へ。

🏁**残0**

次の番号は `O-632`。直した項目の一覧＝[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)「2027-01-03 整理」。

| ID | 内容 |
|---|---|

#### 索引 E. 計器の較正・掃除（カードの挙動は変わらない）

🏁**残0**

⚠「計器が嘘をつく」形を見つけたらここへ足す。挙動を直したい回にここから取らない。

#### 個別カードの機構待ち・監視項目（worklist ではない）

> ここに実作業を置かない。残してよいのは根拠つき defer と監視だけ。stale と分かった記述はその場で消すか索引へ `O-nn` で出す。

**■ 根拠つき defer（着手前に理由が今も有効か再判定する）**

- **CPU 盤面評価 v2＝着手不要**（カードの正しさの穴ではない。v1＝`src/screens/battle/cpu/cpuBoardEval.ts`）。
- **`doPhaseAdvance` の pure 抽出＝やらない**（必要になった部分だけ切り出す）。
- **BEHAVIOR_AUDIT キューの消化＝休眠**＝高シグナルはシナリオの空振りがほとんど（[LESSONS.md](./LESSONS.md) §4.3）。盤面の変種は §5.2 round6 の R6-0 で作る。
  測り直す＝`npx tsx scripts/audit/behaviorAudit.ts --queue > docs/generated/_behavior_queue.txt` → `node scripts/effects/_bqTriage.mjs`。

**■ 監視だけしている項目（着手不要・壊れたら気付く）**

[LESSONS.md](./LESSONS.md) §4.8 にある（ここへ書き戻さない＝本文のカード番号が `mech` に数えられる）。

**■ 測り直す計器（異常が出たら索引へ出す）**

- **同型★**＝`node scripts/effects/groupSimilar.mjs --all`（いま **0**）。
- **BURST丸ごと欠落**＝**0**（CSV の BurstText あり × live に `LIFE_BURST` 無し）。
- **保護系キーワードの owner 誤り**＝測るコマンドが無い（測るなら計器を先に作る）。

### 5.4 原文照合テール（構造混線）

**残0**。原文と JSON の構造がズレた効果を新しく見つけたときだけ足す（着手前に現在の逆翻訳を読み直す）。
**測り直し方**＝`parseCardEffects` → `mergeManualEffects` を回して `parseStatus==='PARTIAL'` と `"type":"UNKNOWN"` を数える使い捨て（`scratch/` の中）。

---

### 5.6 CPU 完成度（`C-nn`）＝プレイ駆動の発見器

🏁**`C-0`〜`C-13` は全クローズ**（最後＝`C-10`〜`C-13` カットイン窓＝2026-09-22 第452〜454バッチ・golden `§5.6 C-10`〜`C-13`）。
**経緯・実測・クローズ注記は [PLAN_DETAIL.md](./history/PLAN_DETAIL.md)「§5.6 CPU 完成度（退避）」と [BUGFIXES.md](./BUGFIXES.md)。**

🔑**残す原則**＝**人間が遊ぶと人間側の経路は全部踏まれる。踏まれないのは CPU 側の半分だけ**＝CPU が撃たない機構は「相手から撃たれたとき」が一度も試されていない。
ルールの食い違いを見つけたら [RULES.md](./RULES.md) §2 へ足し、**純関数＋golden で固定する**（`BattleScreen.tsx` に写経しない）。

#### 5.6.3 規律（`cpu*.ts` の既存5本と同じ＝[DESIGN.md](./DESIGN.md) §4）

1. 🔴**可否の判定は書かない**＝`*Gate.ts`（`signiActivateGate` / `artsUseGate` / `spellUseGate` / `signiAttackGate` …）が唯一の権威。
   ⚠写経すると「**人間には見えないのに CPU は使える**」型の無言のズレになり、ゲートにも census にも映らない。
2. 🔴**実行も書かない**＝人間と同じ関数（`performSigniActivated` / `handleGuardResponse` / `performSigniAttack` …）を呼ぶ。**CPU 専用の実行経路を作らない。**
3. CPU 側が担うのは「**通った候補から1つ選ぶ**」だけ＝純関数として `src/screens/battle/cpu/` に置き、**golden から import して固定する**。
4. 🔴**コストは allowlist**（`cpuActivate.ts` の規約）＝「CPU が支払い内訳を自動で決められるキー」だけを載せる。denylist にすると**新しいコストキーが増えたとき CPU が黙って踏み倒す**側へ倒れる。
5. 🔴**半分だけ実装しない**＝選択経路を与えられないなら fail-closed で候補から外す（`O-147` の CPU ライズがこの形）。

#### 5.6.4 進捗指標と止め時

- 📊**指標は `C-3` の機構踏破表1本**（既存の3計器はどれも静的に読むので**動かない**＝「停滞」と読まない）。
- 🏁**止め時**＝①**機構踏破表が全機構 ≥1回**（機械判定）かつ ②**連続3バッチで新しい型0**（§2.6 と同じ規約）。
  ⚠**「CPU が強くなったら」を止め時にしない**＝目的は発見であって AI の強さではない。

#### 5.6.4b 報告の流れ（🏁`C-0`・2026-09-16 完了）

1. **アプリ**＝右上「終了」（`SystemOverlays`・`zIndex 9998`・「エラーで画面が固まっても操作できる」）→ 確認ダイアログ（`zIndex 9999`）
   → **「バグを報告（対戦は続きます）」** → タグ5択（進まない／出ない／起きるはずがない／順番／その他）＋任意コメント → 送信 → **対戦に戻る**。
   🔑**報告しても終了しない**＝終了に同居させると「変だったけど続けられる」型が報告されなくなる。
2. **取り込み**＝`npm run reports`（`--list` は下見・`--keep-open` は消化印を書かない）→ `scratch/reports/` に落として `OPEN → TRIAGED`。
   🔴🔑**RLS は既定が「本人の行だけ」**＝**遊ぶ人と取り込む人が別アカウントなら、DB に届いていても1件も出ない**
   （2026-09-16 に実際に踏んだ）。⇒ 取り込み用アカウント（`claude1`＝`a523368e-…`）に「全件読める」ポリシーを足してある。
   ⚠**0件を「報告が無い」と即断しない**（スクリプトがその切り分けを促す警告を出す）。
3. 🔥**撃ち直す**＝`node scripts/reports/replayReport.mjs <file> --replay`（実体＝`scripts/reports/replayReportEngine.ts`・**engine だけ・数秒・無料**）＝
   ログに出てくる効果を報告の盤面で1つずつ撃ち直し、**原文 × 提示 × 請求 × 盤面差分 × engine ログ**を並べる。
   🔴🔑**コードを読んで推論する前に必ずこれを回す**（2026-09-20 ユーザー提案）＝報告 `c32a37ce` は**推論で2往復ムダにした**。
   出る型＝「原文は"場に出す"なのに盤面差分なし」「原文は《黒×0》なのに請求が満額」「撃てないはずなのに撃てる」。
   ⚠**盤面は報告を送った時点の1枚**＝ログ各行の時点ではない＝「数ターン前の状態に依存する」型は出ない。
4. **triage**＝**複数件なら先に `node scripts/reports/replayReport.mjs`（引数なし）**＝溜まった報告を1画面で一覧し、
   **同じ症状らしい束**（タグ×フェイズ×開いている対話×最後のログ）をまとめる。⚠束は「同じバグ」の保証ではない＝代表1件を読んで確かめる。
   1件を詳しく＝`node scripts/reports/replayReport.mjs <file>`＝局面・開いている対話・ログ末尾を出す。
   ⚠**1件 ≒ 20KB**（実測）＝生の JSON を何件も開かない。取り込みは何件でも通る（実測6件・消化印は50件ずつに分割）。
   **実機で見たい**＝`--inject`＝claude1 の PLAYING ルームへ**全行復元**（ID は再帰的に張り替える）。
   🔴**`injectScenario` は使わない**＝あちらはシナリオ汚染対策で**一時状態を全部消す**が、報告の再現で欲しいのは真逆。

#### 5.6.5 デッキ（ユーザー担当・2026-09-16 決定）

- **CPU のデッキはアプリ内で作れる**（既存の `MatchmakingScreen` の `CPU_DECK_SELECT` ステップ＝`decks` テーブルから選ぶ）。条件は `validDecks` の2つだけ＝**メイン40枚**かつ**ルリグデッキに Lv0 のルリグがある**こと。
- 🔑**選定基準はカードではなく「機構」**＝カードの網羅は生成器（将来）に任せ、手作りデッキは**踏む機構が重ならないこと**を狙う（上の踏破表の軸）。
- 🆕🔑**実戦的な CPU デッキはユーザーが作っている**（2026-09-20 共有）＝**アカウント `カルカドール`**。実測 **27件（CPU 21 / プレイヤー 6・うち26件がメイン40枚・作戦データ `cpu_plan` つき5件）**。
  🔴**認証情報は `verify-accounts.json`（`.gitignore` 圏内）にだけ置く＝docs にもスクリプトにも書かない。** クローンし直した環境では付いてこないので、ユーザーに再共有してもらう。
  **見る**＝`node scripts/decks/listDecks.mjs`（一覧）／`--cpu`（CPU 用だけ）／`--name <名前の一部>`（中身をカード名つき）／`--user <別アカウント>`／`--export <dir>`（JSON 書き出し・gitignore 圏内）。
  ⚠**RLS は既定が「本人の行だけ」**＝ログインしたアカウントのデッキしか返らない（0件を「無い」と即断しない）。
  ⚠**`deck_format` は全件 `null`**（v0.512 で新設した列＝既存デッキには未設定）。
- 🏁**ハーネスとの往復は通った**（2026-09-20）＝**`node scripts/decks/importDecks.mjs --apply`** で `カルカドール` のデッキを `claude1` へ取り込み、
  **`DECK="<名前>" node scripts/browser/verifyFullMatch.mjs cpu`** で通し対戦が回る（実測＝`ケトッシー軸` で **PASS・6ターン/125手**）。
  取り込みは**冪等**（同一なら何もしない）で、**`player` と `cpu` の両方**を作る（通し対戦は種別の違う2つの山から選ぶ）。
  🔴**書き込み先は `harnessAccounts()` に限る**＝`harness:false`（ユーザー本人）へは書かない。
  ⚠`verify-deck.json` は **`.gitignore` 圏内**＝クローンし直すと `VERIFY_DECK` は再現できない（`verify-accounts.json` があれば `importDecks.mjs` で作り直せる）。
  🆕**機構踏破も測れる**＝`npm run census:play -- --file scratch/verify/playlogs-cpu-<デッキ名>.json`
  （`ケトッシー軸` の初回実測＝**踏破 7 / 23 機構**＝スペル・アーツ・【起】・アシスト系が未踏＝**山にその札が無い**）。

#### 5.6.6 いまはやらないと決めたこと

- 🔴**`BattleScreen.tsx` の完全ヘッドレス化**＝本体 4,459行（2026-10-24）に対し `reduceBattle` は **18 action**、投資が桁で大きい。
  ブラウザ実行でも **1戦232秒＝一晩で約120戦**回るので、**回してみて「遅すぎる」と数字で言えてから**着手する。
- **LLM 監査バッチ**＝§2.6 の実績（precision 50%／266バッチ ≒ 940万トークン）から割に合わない。
  🔑この線での LLM（Opus）の役割は**「人間が遊んで見つけた型を、その場で機械の全数検出に翻訳する」ことだけ**。

### 5.7 CPU の強さ（`S-nn`）＝強い CPU を作る

#### 5.7.0 決めたこと（2026-09-17）

- 🔴**対戦中に LLM を呼ばない**＝有料 API はプレイ数に比例して費用が増える／無料枠は上限・規約が変わる／ブラウザ内の小型 LLM は日本語のカード文とルール判断が弱い。
  ⇒ **チェス・将棋の CPU と同じ「探索＋評価」のゲーム AI**を作る（端末で軽く動き、人数が増えても費用ゼロ）。
- 🔑LLM（Claude Code）は**作るときだけ**使う＝CPU デッキの作戦データの下書き等（プラン枠内・API 料金なし）。
- 🆕🔴**2026-12-07 ユーザー決定＝ローカル LLM は開発にも使わない**（Ollama で qwen3.5:9b／qwen3:30b-a3b に知識帳100枚を書かせて Claude 版と比べた＝`role` 一致度 31%／38%・「自分で使う札か」を両方とも取り違える）。
- 🆕**2026-12-07 ユーザー決定＝CPU の改善は「観戦・対戦で見つけて報告 → 直す」で回す**（ターン終了までの全数探索への作り直しはしない＝`searchAttacks` の A/B で勝率が動かなかった前例）。直すたびに原因を分類し、「先読みの範囲が短い」が溜まったら探索の拡張を提案する。
  🔑**報告の盤面で CPU に考え直させる道具＝`npm run replay:cpu -- <report.json>`**（候補ごとの点数・何もしない場合の点数・選んだ手順）。CPU 対戦の報告は**CPU の山と作戦データも保存**する（2026-12-07〜・`snapshot.cpu.deck`）＝報告のあとに作戦を直しても同じ判断を考え直せる。
- 🔑**機械学習は `S-3` のシミュレータができてから**＝どの方式も「画面なしで対戦を大量に回す」ことが前提。順は ①評価の重みを自己対戦で調整 → ②カード／コンボの強さを対戦統計から学ぶ → ③強化学習（重い・最後）。
- 🔴**規律は §5.6.3 のまま**＝可否の判定・実行は書かない（`*Gate.ts`／人間と同じ実行関数）。CPU は「通った候補から選ぶ」純関数だけを強くする。
- 🆕🔴**2026-09-19 ユーザー決定＝ターンを2ブロックに割って探索する**（第2版）。🔑**割る場所は実装のフェイズ境界とそのまま一致する**（`TurnPhase`＝`src/types/index.ts:83`）＝
  `ENERGY → GROW → MAIN → ATTACK_ARTS`｜**`ATTACK_ARTS_OP`（相手の妨害）**｜`ATTACK_SIGNI → ATTACK_LRIG`。**新しい配管は要らない。**
  **根拠（ユーザー）＝ウィクロスは自分のターンに相手が動くことが少ない**＝メインフェイズの割り込みは相手の【自】とスペルカットインだけで、まとまった妨害は相手のアーツステップに来る。
  ⇒ **前半は相手の応答を無視して探索してよい**（近似として妥当）／**後半は妨害された実際の盤面から探索し、そこで初めて相手の返しを見る**。
  🔑**ターン全体を1本で探索する必要が消える**＝枝の積が和に落ちる（`S-16` と `S-17` が独立した探索になる）。
- 🆕**到達点は「読み落としが少ない中級者」**（2026-09-19 ユーザー決定）＝相手の手札・ライフバースト・デッキは非公開なので**真の最善は原理的に不可能**（不完全情報ゲーム）。
  🔑**上限を決めるのは探索幅ではなく評価関数の質**＝だから `S-10`／`S-18` を探索より前・直後に置く。
- 🆕🔴**カンニングの線引き＝「山の中身（集合）は知ってよい／山の順序は見てはいけない」**＝デッキを組んだのは CPU 自身なので集合は正当な情報
  （サーチの価値は「山に残るキーカード枚数 ÷ 山の残枚数」の期待値で出せる＝`S-2` の作戦データのキーカード指定とそのまま繋がる）。
  ⚠**いまの先読みはこの線を既に越えている**＝`simulateEffect` は実 state を clone して engine に渡すので、**ドローをシミュレートすると本物の山の一番上を引く**（`S-16` の前提）。

#### 5.7.1 取る順

**残1**（`S-36`＝第1段は済み・続きはユーザーの指示待ち）。次の番号は `S-42`。
🆕**CPU 対戦を見ながらのバグとりと強化は [CPU_PLAN.md](./cpu/CPU_PLAN.md)（`CP-nn`・2026-12-25〜）**＝手順・勝率・見つけたもの・次に取るものはそちらに置く。

| ID | 何をするか | 出所 |
|---|---|---|
| `S-36` | 🟡**第1段 済（2026-09-26・BUGFIXES 第473バッチ）**＝原文の全文表示／相手の札・自分の札で別々の狙い方／「効果後に正面を上回る」（自分・相手）／「アップ状態を優先」（自分・相手）。**続きの拡張はユーザーの指示待ち**。— 旧：**作戦の「効果の狙い方」を拡張する**＝いまの狙い方は3つ（強いもの／落とせるもの／弱いもの）と条件4つだけ。2026-09-25 に**効果単位（E1/E2/ライフバースト）**で書けるようにしたので、次は狙い方・条件の語彙を増やす。受け皿＝`resolveCpuTargetMode`／`pickCpuTargets`（`cpuDeckPlan.ts`／`cpuInteraction.ts`） | ユーザー（2026-09-25「良い実装なので後で拡張する」） |
🏁**消化済み（`S-1`〜`S-35`）の行は [PLAN_DETAIL.md](./history/PLAN_DETAIL.md)「§5.7 取る順の消化済みの行（退避）」へ移した。**
🔑**`S-6`＋`S-35` で「重みで CPU を強くする」線は尽きた**＝効く重みは `openLane`／`fieldPowerScale`／`artsKept`／`laneWin`／`energy` の5つに特定できたが、
  それらを振っても勝率は動かない（`S-6` 第2段・192組の75%が1勝1敗）。**次に伸ばすなら重みではなく、探索が扱える手の種類か判断の構造**（＝設計判断）。
🔑**新しい重みを足したら、まず `npm run census:weights`**（1戦30秒）＝**argmax を動かせるか**を A/B の8分を払う前に落とせる。
🔴**勝率を書くときは必ず山の名前も書く**＝`S-19`（先攻が勝てない）は engine の偏りに見えて**合成デッキ固有の性質**だった。A/B は本物のデッキで回す（`npm run selfplay:ab -- --deck-a <名> --deck-b <名>`）。
🔴**`S-10`（評価関数）は探索より前**＝**探索は評価関数を増幅する**＝この順序は今後の項目にもそのまま効く。
**登録票は [PLAN_DETAIL.md](./history/PLAN_DETAIL.md) の同じ ID。**

#### 5.7.2 進捗指標

- 🔑**強さは CPU 同士の勝率で測る**（`S-9` の A/B 測定台＝席ごとのポリシー＋席を入れ替えて同じシードをもう1戦＋N戦の勝率と誤差幅）。それまでは golden で「それらしい選択」を固定し、通し対戦で回帰が無いことだけを見る。

---

### 5.8 カード1枚ずつの照合（原文 → JSON → engine → 画面・CPU）

🏁**2026-12-24 に全カードを完了**（ユーザー指示 2026-12-06 開始）。新しく取り込んだカードと、バグ報告で疑いが出たカードは同じ手順で照合する。
🔑**効果を実行して異常を探すだけでは見逃す**＝使う側（支払い画面・CPU・対話のあとの続き）まで読む。

**1枚の手順**（台帳は [CARD_REVIEW.md](./cards/CARD_REVIEW.md)。1枚1行・**メモ欄を空にしない**＝読んだハンドラ・収集関数・経路の名前を書く）
1. **並べる**＝`node scripts/effects/showCard.mjs <カード番号…>`（原文・CSV 列・live JSON）。
2. **原文を1文ずつ JSON に対応づける**＝どの文がどのノードか。原文にあって JSON に無い語（条件・任意・「そうした場合」・対象の絞り込み・回数制限）を探す。
3. **engine のハンドラを読む**＝`executeAction` の分岐・STUB の `execStubPart*`・条件の `evalCondition`。**既定値・フォールバック**（外れたときに何になるか）を必ず見る。
4. **使用経路を全部辿る**（ここが旧方式に無かった）
   - **【出】【自】**＝どの収集関数がいつ拾うか（`triggerCollect` の各収集）→ 人間の経路と **CPU・ヘッドレス**の経路の両方。
   - **【起】**＝提示ゲート（使えるか）→ 支払い画面 → 解決。人間と CPU で別の関数なら両方。
   - **【常】**＝**その収集関数の呼び出し元を grep で全数並べ、1つずつ読む**（支払い・パワー計算・対象選択・アタック・ガード・画面の印・CPU の評価）。収集が正しくても使う側が渡し忘れていれば壊れる（コントラの形）。
   - **守る側の効果**（耐性・保護・「〜できない」）＝**その札が受ける側になる経路**（スタック解決・対話のあとの続き・カットイン・モードの事前判定・バトル）で ctx に材料が入るかを確かめる（ティンベーの形）。
   - **ライフバースト**＝バーストの収集と解決（クラッシュ・効果でのクラッシュの両方）。
5. **条件の両側**を作って確かめる（条件を満たした盤面でも本体まで実行＝`behaviorAudit --force-cond` か使い捨てのハーネス）。ルールの読みは**公式のカード詳細ページの Q&A** を先に読む。
6. **バグを見つけたら**＝同じ形を全数で洗い（[LESSONS.md] の「同じ形を先に探す」）、直す → golden（反転確認）→ 台帳は `BUG` で BUGFIXES に記録。新しい機構が要っても先送りせず作る。ルールの解釈が要るものだけ `保留`＋索引H。
7. **区切りごとに** `npm run gates`（`src/screens/` を触ったら実機）→ 簿記 → commit/push。

🏁**公式FAQの照合（2026-12-26・全番号）**＝取得 `node scripts/cards/fetchCardFaq.mjs`（続きから・公開ページの GET だけ・出力 `scratch/faq/` は git 管理外）→ 一覧 `node scripts/cards/listCardFaq.mjs <番号の頭> --unseen`（読んだ記録のある問いを省く）・1枚は `--card <番号>`。**新しいパックを取り込んだら、その番号の FAQ を読んで食い違いを直す**。「読んだ」の記録は1問ごとに `--mark` で `docs/cards/_faq_read.txt` へ付ける。2026-12-30 に全 7,833問を読み終えた（同じ日に全番号を取り直して増減0）。カードに付かない「[よくあるQ&A](https://www.takaratomy.co.jp/products/wixoss/faq/faq.php)」（67問）と「ルールの変更・追加」のお知らせも読んだ＝こちらは一覧の道具に出ない。

⚠「レガシー」の範囲＝WD・WDA・WX01〜WX22・WXEX・PR・SP（`WXDi`・`WXK`・`WX24` 以降を除く）。枚数は CSV から数え直す。

---

## 6. 恒久指標（最新1ブロックのみ）

> 作業したら ①このブロックを [PLAN_DETAIL.md](./history/PLAN_DETAIL.md) の恒久指標アーカイブへ移す ②今回の値へ書き換える。

- **2027-01-03 時点**（フォルダと文書の整理・v1.132）
  - 📊**進捗3計器**・📦**在庫**＝§1 の表と同じ（変化なし）
  - 🔧**ゲート**＝`npm run gates` 全緑（golden **5641**）｜`npm run play:ui -- --cpu` 4戦とも決着
  - 🧱**`BattleScreen.tsx`**＝**4,811行**

---

## 付録B. 偽陽性パターン（脱落疑いに出るが直さない）— 毎回まず除外

1. **使用条件＋本体**（「このカードは〜の場合にしか使用できない」が前置き）＝条件として正しく表現済み。
2. **CHOOSE/チェインの1文圧縮**＝択肢が全部出ていれば機能的には正しい。
3. **REVEAL_AND_PICK / LOOK_AND_REORDER の文法崩れ**＝主要系統は是正済み。
4. **ルール注記**（「（コストのない【出】能力は発動しないことを選べない）」等）＝効果ではない。
5. **アンコール/ベット注記のみ**訳に出ない＝本体が合っていれば正しい。
6. **BET_MECHANIC STUB**＝機構として扱う。
7. **owner:any の一括変換は禁止**＝POWER_MODIFY/BANISH の `owner:'any'` は大半が正当。原文に明示主語があるものだけ個別是正。
8. **`[STUB:id]` を含むからとスキップしない**＝実装済みハンドラのタグ表示。ハンドラがカード全体を覆うか断片だけかはタグでは区別できない＝個別に検証。
9. **LIFE_BURST 内 `CONDITIONAL{IS_MY_TURN}`** は実害なし（常時 true＋「そうした場合」特別処理）。

---
**関連**：[DESIGN.md](./DESIGN.md)／[PLAN_DETAIL.md](./history/PLAN_DETAIL.md)／[PLAN_PROGRESS.md](./history/PLAN_PROGRESS.md)／[BUGFIXES.md](./BUGFIXES.md)／[LESSONS.md](./LESSONS.md)／[DRIVE_TRAPS.md](./guides/DRIVE_TRAPS.md)／[BEHAVIOR_AUDIT.md](./guides/BEHAVIOR_AUDIT.md)／[SEMANTIC_AUDIT.md](./guides/SEMANTIC_AUDIT.md)／[BATTLE_CONTROLLER.md](./guides/BATTLE_CONTROLLER.md)／[effects-json-guide.md](./guides/effects-json-guide.md)／[STUBS.md](./generated/STUBS.md)
