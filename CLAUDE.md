# WixossReact — Claude Code 引き継ぎメモ

WIXOSS の対戦アプリ（React）。フォルダの説明は `README.md`、文書の案内は `docs/README.md`。

> **このファイルは毎回の会話で全部読み込まれる。守るルールと入口だけを書き、1項目は2行までにする。** 経緯・実測・罠・オプションは、下の「詳しくは」の文書へ書く。

## 最初に読むもの

- 作業の順序：`docs/PLAN.md` の §1 現在地 → §2 作業の流れ → §5 作業キュー。
- 着手を決めたら、実装の前に `docs/LESSONS.md`（教訓）の該当節。
- コマンドを使う前・計器の数字を読む前に `docs/guides/COMMANDS.md` の同じコマンドの項（罠と読み方）。
- カードの追加・CSV・並び順・パック上限を触る前に `docs/guides/CARD_DATA.md`。
- 実機シナリオを書く・直すときだけ `docs/guides/DRIVE_TRAPS.md`。
- 定型作業はスキルの手順に従う：`/census-batch`（文型バッチ）・`/audit-card <番号>`（1枚の監査）・`/baton`（セッション終了時の簿記）。

## 作業のルール（全文は PLAN §2・§3）

- 🔴**先にレーンを決める**。同型が2枚以下＝速いレーン（`manualEffects.ts` に手書き）。同型が3枚以上・新しい型を足す・`src/engine/` か `src/screens/` を触る＝遅いレーン（parser ほか＋`npm run gates`）。
- 🔴**「移設だけ」の手書きは禁止**＝parser の出力を写さず、原文を読み直して正しい JSON を書く。トップレベルの `parseStatus` は `MANUAL`／`PARTIAL` だけ。
- 型を足す前に、受け皿が既に無いか原文の言い回しで `src/` と `scripts/` を grep する。アクションは `STUB` ハンドラで書ける。🔴条件に `STUB` は使えない（無条件で成立する）＝型・`CONDITION_TYPES`・`evalCondition`・`checkActiveCondition`・golden・parser の6か所を揃える。
- **作業中に見つけたバグはその場で直す**。先送りは新しい機構が要るときだけ＝PLAN §5.3 に `O-nn` で登録する（登録票の全文は `docs/history/PLAN_DETAIL.md`＝着手前に読む）。実機で確かめるだけのものは §5.1 に `V-nn`。
- 実機の確認が要るのは、`src/screens/` を触った回と、新しい型・機構を足した回だけ。判定した理由を BUGFIXES に1行書く。
- 監査では LLM を「知らない型」を見つけるためだけに使い、全数は grep／census で取る。連続3バッチで新しい型が0なら止める（PLAN §2.6）。`claude -p` も月額プランの枠を使う。
- 進捗は「あと何割」と言わず、残項目数で報告する。計器の件数は候補の数＝バグの数と読まない。

## いつ何を回すか

| 触ったもの・したいこと | 回すもの |
|---|---|
| 速いレーンの1件ごと | `npm run build:effects` → 逆翻訳を目視 → `npm run golden -- --only "<名前>"` ＋ `npm run smoke`（`gates` は10件ごとに1回） |
| engine・parser・decompiler・画面 | `npm run gates`（全部入り・約1〜2分。1巡を閉じる前に必ず） |
| parser・live の JSON・STUB のラベル | `npm run regen`（逆翻訳の作り直し） |
| `src/screens/` | `npm run play:ui -- --cpu`（画面の通し対戦） |
| 選択画面（`EffectInteractionModal` ほか） | `npm run census:promptui` |
| コスト・使用条件の判定 | `npm run census:useplay`・`npm run census:usecost` |
| バニッシュの守り／効果の耐性 | `npm run census:banish`／`npm run census:immune` |
| 置き換え・身代わり／守り・移動・修正 | `npm run census:overlap`／`npm run census:combos` |
| `thisCardOnly`・個体の探し方 | `npm run census:this` |
| 札の名前をログに書く処理 | `npm run census:reveallog` |
| 盤面に新しい置き場・印を足した | `npm run census:cpublind` |
| CPU 同士で異常を探す／強さを比べる | `npm run selfplay:inv`／`npm run selfplay:ab` |
| 母集団を数える | `npm run census:population -- "<原文の正規表現>"` |
| カード1枚の原文と効果 JSON を見る | `node scripts/effects/showCard.mjs <番号>` |
| 🔴バグ報告に答える | 推論の前に撃ち直す：`node scripts/reports/replayReport.mjs <report.json> --replay`／CPU の判断は `npm run replay:cpu`／観戦の報告は `npm run replay:spectate` |
| ルールの判断・新しいパック | 先に公式FAQを読む：`node scripts/cards/listCardFaq.mjs <番号の頭> --unseen` |
| デッキを見る・取り込む | `node scripts/decks/listDecks.mjs`・`importDecks.mjs` |

- 🔴`npm run typecheck` は `scripts/` を見ない＝`scripts/` を直したら `npm run golden` を走らせるまで「直った」と言わない。
- 🔴`gates` の件数の基準（ラチェット）は、増えても減っても止まる。減ったら実測値へ下げる。増やすときは「計器の較正」か「退化」かを1行書く。
- バグは golden に1件足してから直す。`src/screens/` の純関数は golden から import できる＝判定は実機ではなく golden で網羅する。テストは、ほかのテストが書き換えた変数に頼らない。
- parser を直したのに live が変わらないときは `docs/generated/` の `_held_fresh`・`_partial_fresh`・`_idset_fresh` を見る。手書きの修正を既存の id へ届けるのは `npx tsx scripts/effects/syncManualLive.ts <番号>`（あとで `gates`）。
- CI は push／PR で typecheck・lint・golden・smoke・fuzz を回す。ローカルで緑にしてから push する。

## コードのルール

- カードの使用コストは必ず `src/screens/battle/cost/useCost.ts` の `useCostOf` で出す（ルリグの【起】は `lrigActivateCostOf`）。コストを原文の正規表現で決めない＝原文を読むのは `src/data/` だけ。
- ログに札の名前を書くときは、「公開する」＝`logRevealed`、「見る」＝`logLooked`、それ以外＝`logCardLabel`。
- ゲームのルール処理は純関数に出して golden で固定し、`BattleScreen.tsx` に直書きしない（台帳は `docs/RULES.md`）。
- STUB のハンドラには `// 表示: <日本語>` を付ける。ラベルには engine が実際にすることを書く（原文に合わせて嘘を書かない）。
- カードの CSV は必ず `scripts/cards/cardDataFiles.mjs`（Node）／`src/data/cardDataFetch.ts`（ブラウザ）を通して読む。🔴**CSV の順番は変えない。**
- `src/data/packLimits.json`・`deckFolderOrder.json` は直に編集しない（`docs/lists/` の正本から作る）。

## ファイルの置き場所

- 🔴**ルート直下・`scripts/` 直下・`docs/` 直下・`src/screens/battle/` 直下に新しいファイルを足さない**＝`README.md` と `docs/README.md` の分け方に従ってフォルダへ入れる。
- BattleScreen の新しい窓・補助関数は `src/screens/battle/` の下へ（本体に足さない）。
- 使い捨てのスクリプト・出力は `scratch/` の中（git 管理外）。使い終わった道具で記録に残すものは `scripts/archive/`。
- メモ・調査記録は `docs/` の下。修正の記録は `docs/BUGFIXES.md` の先頭（今月分だけ・過去分は `docs/history/bugfixes/<年-月>.md`）。PLAN に経緯は書かない。
- 🔴`docs/lists/` はユーザーが手で書く正本＝機械で上書きしない。レガシー・キーの CPU デッキを組むときは、先に `deck_building_guide.txt` と `lrig_classes.txt` を読む。

## DB と認証情報

- 本番の DB を変える SQL は、`docs/sql/<日付>_<名前>.sql` に書き、ユーザーの了承を取ってから supabase MCP で流す。流したら claude1／claude2 で確かめる。
- 🔴認証情報は `verify-accounts.json`（git 管理外）だけに置く。DB を書き換えるスクリプトは必ず `harnessAccounts()` を使い、ユーザー本人のアカウントへ書かない。
- ImageKit への画像アップロード（`uploadCardImages.mjs`）は外向き＝実行前にユーザーに確認する。
