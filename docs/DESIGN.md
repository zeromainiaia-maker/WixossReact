# 設計方針 (DESIGN)

WixossReactClone の設計方針・開発ルールをまとめた恒久ドキュメント。
個別の残作業・今後の計画は [PLAN.md](./PLAN.md)、過去のバグ修正は [BUGFIXES.md](./BUGFIXES.md) を参照。

---

## 1. カード効果 DSL システム

CSV のカードテキストを構造化 JSON（DSL）に変換し、ゲームエンジンで実行する。

### データフロー
```
public/data/CardDatas/*.csv（カードテキスト・パック別。並びは index.json）
  → effectParser.ts（自動解析）＋ manualEffects.ts（手動定義をマージ）
  → public/data/effects_*.json（buildEffectsJson.ts で生成）
  → effectExecutor.ts / effectEngine.ts（実行）
  → BattleScreen.tsx（トリガー発火・インタラクションUI）
```

### 主要ファイル
| ファイル | 役割 |
|---|---|
| `src/types/effects.ts` | DSL 型定義（EffectType, EffectAction union, TargetFilter, EffectCost 等） |
| `src/data/effectParser.ts` | CSV テキスト→DSL 自動変換パーサー |
| `src/data/parsers/parseSentencePart1〜4.ts` | 文単位のパース分割 |
| `src/data/manualEffects.ts` | パーサーで解析できないカード固有の手動定義 |
| `src/data/parserUtils.ts` | パーサー共通ユーティリティ |
| `scripts/effects/buildEffectsJson.ts` | `effects_*.json` 生成（`npm run build:effects`） |
| `src/engine/effectExecutor.ts` | アクション実行・インタラクション（SELECT/SEARCH/CHOOSE）要求と継続 |
| `src/engine/effectEngine.ts` | CONTINUOUS 効果のフィールドパワー計算（calcFieldPowers）等 |
| `src/engine/execStub.ts` / `execStubPart1〜3.ts` | STUB アクションの実装 |
| `src/engine/execUtils.ts` | matchesFilter 等の判定ユーティリティ |
| `src/engine/choiceTextParser.ts` | ①②③ 選択肢テキストの共通解析 |

### 解析率の到達点
- **UNKNOWN: 0 件**（完全ゼロ達成済み）
- **STUB_LOG（ログのみ・ゲーム効果なし）: 0 件達成済み**（v0.284）。以降は STUB の本実装化を継続。
- effects JSON ⇔ CSV のアクション不一致: 0 件達成（v0.254、全シート全カテゴリ）

### effects JSON 編集時の運用注意（重要）
- **全再生成（`npm run build:effects`）は原則禁止。** 既存データに手作業の修正が多数積まれており、再生成すると実測で約90枚が退化する。データは個別に編集すること。
- **ファイルごとに整形形式が異なる:**
  - `effects_WXDi.json` と `effects_WX24_26.json` … 2スペース整形（pretty-print）・**末尾改行なし**。スクリプトで書き換える際はこの2ファイルのみ `JSON.stringify(j, null, 2)`（末尾改行なし）で出力する。`JSON.stringify(j)` でミニファイ化すると約13万行の巨大 diff になりマージ衝突を招く。
  - `effects_misc.json` / `effects_WX.json` / `effects_WXK.json` … ミニファイ。
- **typecheck は素の終了コードを確認する:** `npx tsc --noEmit -p tsconfig.json; echo "exit: $?"`。grep や固定文字列でフィルタするとエラーを見落とす。

---

## 2. バグ修正はパーサー優先

バグを見つけたら **`manualEffects.ts` への個別追加ではなく、根本原因のパーサー（`buildEffectsJson.ts` / `effectParser.ts` / `parseSentencePart*.ts`）を修正する**。

- **理由:** `manualEffects.ts` は無限に肥大化し、同種の誤解析カードがすべて個別対応になる。パーサーを直せば同パターンのカードがまとめて修正される。
- **判断基準:**
  - 系統的バグ（同パターンが複数カードに発生）→ パーサーを修正
  - 独自ロジック（複雑なシーケンス・STUB が必要等）→ `manualEffects.ts` に追加（最終手段）

---

## 3. フィルター命名規約

`TargetFilter`（`src/types/effects.ts`）のクラス指定は以下を厳守する。

- **`story` は「ディソナ」専用**（`story: "Dissona"`）。
- **シグニのクラス（＜微菌＞・＜天使＞・＜古代兵器＞等）には `cardClass` を使う。**
  - CSV の `CardClass` 列に対して `includes` でマッチする。
  - 例: `filter: { cardType: 'シグニ', cardClass: '微菌' }`
- 理由: Wixoss では「ストーリー」と「クラス」は別概念。`story` でクラスを表すのは命名として不正確。

---

## 4. CPU 戦と対人戦の処理統一

**CPU は対人戦と同じ処理を使う。CPU 独自実装は順次統一していく**（CPU 強化の布石）。

- **抽出パターン:** 本体を `perform*`（owner / attacker 等をパラメータ化）に抽出し、人間用 `handle*`／`execute*` は薄いラッパーにする。
  **提示（「いま使えるか」）は別の pure 関数（`*Gate.ts`）に切り出し、人間のボタン生成と CPU の候補フィルタが
  同じ1本を呼ぶ**＝軸がずれると「人間には見えないのに CPU は使える」型の無言のズレになり、ゲートにも census にも映らない。
- 統一済み: シグニ/ルリグアタック・ガード応答・ライフバースト（CPU も発動）・スペルカットインパス・召喚【出】/ON_PLAY／
  🆕**シグニ【起】（`performSigniActivated`＋`signiActivateGate`）／アーツ（`performArts`＋`artsUseGate`）／
  スペル（`performSpell`＋`spellUseGate`）／ルリグ【起】（`performLrigActivated`＋`lrigActivateGate`）／
  センターグロウ（`performGrow`＋`growLogic.listGrowCandidates`）**（2026-08-18 続き551〜552d・§8 `O-1`）。
  ⇒ **CPU 独自実装は残っていない**（残るのは「何を選ぶか」の CPU 側ロジック＝`cpu*.ts` だけ）。
- 落とし穴1: 共通関数は行動不可時にダウンさせず早期 return するため、CPU 側は無限ループ防止の事前除外か戻り値での分岐が必須。
  実際の作法＝**実行より先に「使った」履歴を commit する**（`cpu_used_card_nums_this_turn` /
  `cpu_activated_effect_ids_this_turn`）＝履歴を実行の成否に委ねると同じ札を選び直して窓から出られなくなる。
- 落とし穴2: **CPU にモーダルは出せない**（出すと人間の画面に相手のモーダルが出る）＝支払い内訳を人間が選ぶコストは
  **CPU 側の allowlist で撃たない側へ倒す**。⚠allowlist に載せてよいのは**その実行経路が実際に払うキーだけ**
  （載せると宣言だけして踏み倒す）。

---

## 5. バージョン管理・リリース手順

コードを変更したら以下をセットで行う。

1. **`package.json` の `version` をインクリメント**（0.001 ずつ、3桁ゼロパディング）。
   - `src/version.ts` の `APP_VERSION` は `vite.config` の `define` で `v${pkg.version}` として自動注入される。**手で編集するのは `package.json` のみ。**
2. **CI チェック（push 前に必ず実行）:**
   - `npx tsc --noEmit` → 型エラー 0 件
   - `npm run lint` → **error 0 件**（warning は許容、error は NG）
3. `git push origin master`
4. `npx vercel --prod` で本番デプロイ

- ドキュメントのみの変更は version bump / デプロイ不要。
- ~~このリポジトリには「auto: Claude による変更」を自動コミットするフックがある~~ **2026-07-17（続き182）に撤去した**。`.claude/settings.local.json` の PostToolUse フック（`Write|Edit` のたびに `git add -A` → `git commit -m 'auto: Claude による変更'`）が、**レビュー前・検証途中の状態まで無差別にコミットしていた**ため（続き182 では差し戻し対象だった LLM 実装や作業途中の状態が自動コミットされ、`git checkout <file>` がベースライン復元にならず検証が混乱した）。**コミットは作業の区切りで明示的に行う**。

---

## 6. その他のルール

- **CSV の順番を必ず維持する**（スクリプト内の `sorted` ロジックで対応済み）。
- **PowerShell のエンコーディング破壊に注意:** `Get-Content` / `Set-Content` は BOM なし UTF-8 の日本語を CP932 で誤読し破壊する。日本語を含むファイルの読み書きは `System.IO.File` を使う。
- **ドキュメント配置:** メモ・ノート・HANDOFF・調査記録の `.md` は必ず `docs/` にまとめる（ルート直下は `CLAUDE.md` / `README.md` / `.github/pull_request_template.md` のみ）。
- WEL 化は廃止済み（`scripts/addWX01.mjs` 等の WEL 化スクリプトは削除済み）。

---

## 7. 検証スクリプト

| コマンド | 内容 |
|---|---|
| `npm run build:effects` | `effects_*.json` を再生成（※原則禁止。上記運用注意参照） |
| `npm run verify` | effects JSON ⇔ CSV の照合（`scripts/effects/verifyEffects.ts`） |
| `npm run census` | 語彙センサス＝原文修飾句×JSON対応語彙の突き合わせで**過剰効果（フィルタ脱落）**を検出（高シグナル529枚ベースライン・超過で exit 1・明細 `docs/generated/_vocab_census.txt`） |
| `node scripts/effects/genStubsMd.mjs` | `docs/generated/STUBS.md`（全 STUB 一覧）を再生成 |
| `npx tsc --noEmit` | 型チェック |
| `npm run lint` | ESLint |

- STUB 実装状況: [STUBS.md](./generated/STUBS.md)（`genStubsMd.mjs` で自動生成）
- トークン↔呼び出し元: [TokenCallers.md](./cards/TokenCallers.md)
- effects JSON 表現語彙: [effects-json-guide.md](./guides/effects-json-guide.md)

---

## 8. フェイズ処理順（ゲームルール・再発注意）

公式ルールの処理順を実装でも厳守する。特に **エンドフェイズ** は順序を間違えやすい。

**エンドフェイズの処理順：**
1. **「ターン終了時に」と書かれた効果を発動する**
2. ターンプレイヤーの手札が7枚以上なら6枚になるよう手札を捨てる。「ターン終了時まで」「このターン」の効果がなくなる
3. ターン終了を宣言し、対戦相手のターンへ移行する

→ **「ターン終了時に」効果（①）は、必ず手札上限調整（②）より前に解決する。** 終了時ドロー（例: WXK01-054/089 ドレイク/レヴィアタン、STUB `DRAW_AT_TURN_END` ／ 状態 `turn_end_draw_count`）を上限チェック後に引くと、引いた分が6枚調整の対象外になりルール違反になる。

**「ターン終了時に」効果の2経路（どちらも②より前で解決）:**
1. **標準 `timing: ON_TURN_END`**（約300効果）: `doPhaseAdvance` の END 分岐**先頭**で `collectTurnTriggers('ON_TURN_END')` がスタックに積んで解決。これはビートゾーン処理・手札上限チェックより前。✅ 正しい。
2. **予約型の状態フラグ**（場を離れても発動する遅延効果）: `turn_end_draw_count`（DRAW_AT_TURN_END）/ `coin_condition_signi_instances` / `turn_end_field_trash_targets` / `game_turn_end_trash_to_hand` / `flip_attack_signi_zones`。これらは `doPhaseAdvance` の **ENDフェーズ①ブロックで手札上限チェックより前に一括解決**する。

**実装メモ:**
- `doPhaseAdvance`（`phase==='END'`）：①の予約型効果をすべて適用して `myHandEND`/`myDeckPreLimit`/`myTrashAfterCoinCheck`/`myFieldAfterCoinCheck` を確定 → **その後**で手札上限チェック（`myHandEND.length > handLimitEND`）。
- 手札上限超過で捨て札選択へ抜ける場合（`confirmEndDiscard` 経路）は、**①の解決結果を先に永続化**し、一時マーカー `end_turn_effects_resolved: true` を立ててから `setPendingEndDiscard`。`confirmEndDiscard` 側は各ターン終了時効果ブロックを `!my.end_turn_effects_resolved` でガードして二重適用を防ぐ。
  - 特に `game_turn_end_trash_to_hand` は「このゲーム」持続でフラグを消せないため、フラグクリアではなく**マーカーで抑止**する必要がある。
- マーカーは `confirmEndDiscard` の最終クリーンアップで `undefined` に戻す。
- ⚠️ **CPU の END 分岐（`cpuTurnAction`）は予約型のうち `turn_end_draw_count` のみ対応**。coin/field_trash/trash_to_hand は未対応（[§4](#4-cpu-戦と対人戦の処理統一) の統一が未了。🆕2026-09-17 §5.6 `C-4` で **CPU にも手札上限が入った**＝①`turn_end_draw_count` を手札へ入れた**後**に ②`collectHandLimits` で上限を超えた分を捨てる、の順（人間経路と同じ）。coin/field_trash/trash_to_hand は依然未対応）。
