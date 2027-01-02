# 挙動トレース監査（Behavior Audit）— 実行結果 vs 原文の目視照合

> **方針**: 「JSON が原文を正しく表現しているか」を **JSON を読んで判定するのをやめ**、
> engine で**実際に効果を実行した結果（盤面差分＋ログ）**を原文と並べて**人間が目視照合**する。
> LLM を使わない。決定論・無料・回帰資産になる。
> 位置づけ＝**原文照合の主軸**。[SEMANTIC_AUDIT.md](SEMANTIC_AUDIT.md)（LLM意味比較）とは**競合ではなく補完**（behavior＝決定論・無料で盤面移動系バグに強い／semantic＝board-diffで無理なSTUB/MANUALの意味エラーに強い発見器）。**基盤は実装済み**（下記「実装状況」）。

## 実装状況（2026-07-03・zerom）＝段階1「基盤」＋段階2「シナリオ拡充」完成

**`scripts/audit/behaviorAudit.ts` を新設し、本ドキュメントの中核①②③④を実装した**（`npm run audit` / `npm run audit:queue`）。全効果を約5秒でヘッドレス実行・決定論・トークン0。

- **① シナリオビルダー（段階2）**＝ラベル付きトークン（実CardNumをグローバル一意に払い出し）で両プレイヤー盤面を構築。**効果対応の対象配置**＝効果ツリーから対象(SIGNI)/source/ゾーンカード対象を収集し、**engineの `matchesFilter` を流用して対象フィルタ（パワー/レベル/クラス/色）に合う実シグニを対象側ゾーンへ配置**、状態フィルタ（凍結/ダウン/ウィルス/血晶/クロス/チャーム/アクセ）はフラグ設定、`trashActivated`/thisCardOnly source は**source をトラッシュ/手札へ再配置**（着地用に owner zone0 を空ける）、サルベージ/サーチ（TRASH/DECK/HAND 対象）は該当ゾーン先頭へ合致カードを配置。
- **② 盤面差分器**＝両プレイヤー全ゾーンを instanceId で追跡し、**カード移動／パワー修正／状態フラグ（凍結・ダウン・ウィルス等）／付与キーワード／行動制限／コイン**を自然文化。**側跨ぎ（自↔相）を `⚠側跨ぎ` で強調**（bounce 先の owner 誤り等）。owner系バグ（相手デッキ→自分ミル）は**原文↔差分の目視で即座に露見**（例：修正済 WX25-P2-030 は「相デッキ上→相トラッシュ」と正しく出る）。
- **③ トレース出力＋HTML表（段階3）**＝`npm run audit -- --id <CardNum>` / `--set <prefix>` で **原文｜逆翻訳（既存 decompile_sheet 由来）｜盤面差分｜engineログ** を端末に並べる。**`npm run audit:html` で `docs/generated/behavior_audit/` にセット単位のHTMLレビュー表（196セット+index.html）を生成**＝要review行を琥珀色・側跨ぎ行を赤帯・crashを赤で強調、検索ボックス＋「要reviewのみ/側跨ぎのみ」フィルタ付き。ライト/ダーク対応・自己完結（外部依存なし）。**HTMLは11M・engine/JSON変更で再生成される派生物＝gitignore**（各自 `npm run audit:html`。軽量な `docs/generated/_behavior_queue.txt` を索引としてコミット）。索引は index.html（セット別に 効果/要review/側跨ぎ/crash 件数）。
- **④ 要レビュー・キュー**＝`npm run audit:queue`。非CONTINUOUS × OK完走 × 盤面無変化 × 低情報ログ を抽出＝**段階1→2→2c で 811 → 285 → 261 / 9269 効果**（`docs/generated/_behavior_queue.txt`）＝空振りを約68%削減。残261がほぼ真の要レビュー母集団。

**残261の内訳（`node scripts/_bqAnalyze.mjs`・段階4レビュー時の地図）**＝other 109（カウント条件〈トラッシュ25枚以上等〉／デッキ内容フィルタ〈スペルを見る〉／CHOOSE の no-op 分岐＝autopilot 限界）・ENERGY_CARD対象 66（「相手が選ぶ」＋条件絡み・マルチエナ等）・条件ゲート 44（場合/かぎり未成立）・**STUB 23（真の未実装＝これは残すべき正の suspect）**・付与 13（GAME_LONG_GRANT等 STUB格納で差分不可視）・制限/防止 5。**段階2cで colorMatchesLrig 8→1・エナ5色化で条件/色フィルタ空振りを解消**。残りは満たすと非代表的になる条件・autopilot分岐限界・STUB＝**さらなる空振り削減は逓減**。

**段階2cの実装（2026-07-03）**＝エナを5色（白青赤緑黒）で構築（色フィルタ/「赤と緑がある場合」条件の空振り解消）／ENERGY_CARD 対象も zoneNeeds 配置に追加／`colorMatchesLrig` は lrig 色に合うカードを選択／keyword/cardName フィルタも zoneNeeds 対象化／差分器に **GRANT_LRIG_ABILITY(`lrig_granted_auto_effects`)・granted_effects・lrig_abilities_disabled** の変化検出を追加。

**次の段階（残）**＝~~段階3：HTML表レンダラ~~ **✅完成（2026-07-03・`npm run audit:html`）** → **段階4：キューから欠落no-opバグを潰す**（§進め方4・残261を `docs/generated/behavior_audit/` の各セットHTMLで「要reviewのみ」フィルタして目視仕分け＝「真no-opバグ／正当な空振り・条件未成立／STUB未実装」→バグは effects JSON 直接パッチ＋逆翻訳/engineセット＋同型★0＋smoke/golden/fuzz）。**段階4＝着手・初収穫済（2026-07-03）**＝キュー高シグナル選別（`scripts/effects/_bqTriage.mjs`＝動作動詞×STUB露出なし×条件なし×無変化）→**場シグニ「ゲームから除外」誤エンコード12件を発見・是正**（engine `execExile` に場シグニ除外を新設・BUGFIXES上部）。find→fix→verify ループ実証・キュー261→253。継続時は同 triage で高シグナル順に消化。**段階4・第2収穫（2026-07-03）**＝triage 高シグナルから **`VARIABLE_DISCARD_AND_DRAW` の engineハンドラ欠落（真no-op）を発見・実装**（WX09-Re15「手札を好きな枚数捨て捨てた数+1引く」＝型/parser/decompilerにはあるがdispatch未配線。BUGFIXES上部・golden106/106）。併せて**シナリオビルダーを4点拡充して偽陽性を削減**＝①スペル/アーツ等シグニ以外のゾーン対象を全カードプールから配置②SEARCH の `from.location`＋兄弟filter を zoneNeeds化③PLACE_UNDER_SIGNI等の文字列source＋count複数枚配置④`countFilter`/`countOwner`（「場のクラスXシグニ1体につき」DRAW_PER_FIELD_COUNT等）の場配置。併せて⑤`TAKE_FROM_UNDER_SIGNI`（「シグニの下にある〈X〉を手札に加える」）用に自シグニのスタック下へ合致カードを仕込む配置を追加。**段階4・第3収穫（同日）**＝トレース照合で**ON_LEAVE_FIELD トリガーの turnOwner 未判定＋WX19-003-E2 味方離脱の誤スコープ（恒久no-op）を発見・是正**（engine `collectLeaveFieldTriggers` に turnOwner ゲート追加・JSON scope=any_ally化・parser 再パース耐性・BUGFIXES上部）。「対戦相手のシグニが離れたとき」を見る新機構要の3枚は TODO §3 に登録。**要review キュー 169→129・高シグナル 56→30**（真の suspect 母集団がさらに濃縮）。⚠**behavior-audit の盤面差分はトリガー条件を模擬しない（action直接実行）ため、トリガー主語バグ（誰の離脱で発火するか等）は差分では出ず、逆翻訳↔原文の目視照合で拾う**（semantic寄りの発見）。残る高シグナルの多くは「自場/トラッシュのクラス数え上げ（unitSize>1で閾値未達）」「CHOOSE の autopilot 分岐」「HAND対象のlevel等の状態フィルタ未配置（hasFilterKey非対象）」＝逓減領域。****位置づけ整理**＝[SEMANTIC_AUDIT.md](SEMANTIC_AUDIT.md)（LLM）とは競合ではなく**補完**（behaviorは決定論で盤面移動系バグに強い／semanticは board-diff で無理なSTUB/MANUALの意味エラー＝reversed filter・条件欠落に強い）。

## なぜこの方針か（背景と実測）

- **原文比較は本来かんたん**。各カードの挙動さえ見えれば人間が原文と突き合わせて判定できる。難しかったのは「JSON（DSL）を読んで挙動を想像する」工程で、とくに **STUB ノードが逆翻訳では不透明**だったこと。
- そこで「STUB が悪さをしているのでは」と疑ったが、**全10,557効果を実行して実測した結果**：
  - **素の `[STUB:]` フォールバック（本当に何もせず素通りする真の no-op）は 12 効果だけ（0.1%）**。
    固有の未配線が数枚あるのみ（`GRANT_ALL_ZONE_LIFEBURST`／`GRANT_LEAVE_PLACE_PENDING`／`LIMIT_ALL_FIELD_1`／`NEGATE_SPELL_EFFECT` 等）。
  - STUB の大半は実装済みハンドラで、ちゃんと状態を動かす（[[stub-means-implemented]] と一致）。
- **結論：STUB は犯人ではない。不透明だったのは *逆翻訳（JSON を読む）側* だけで、*実行* は普通に動く。**
  → だから「JSON を読む」のをやめ、**engine の実行結果を観る**。読むべきは JSON ではなく挙動。

## 何を作るか

`smokeTest.ts` の実行系（全効果をヘッドレスにオートパイロット実行する仕組み）を流用し、
カードごとに次を並べた**静的レビュー表（HTML）**を生成する。

| 原文テキスト | 逆翻訳（既存 `decompileEffects.ts`） | 実行前→後の盤面差分 | engine ログ（`ctx.logs`） |
|---|---|---|---|

- **ラベル付きトークンで盤面を組む**（相手シグニ甲/乙/丙・自分手札1〜5・エナ・デッキ…）。
  差分が「相手シグニ甲をバニッシュ／自分エナ+1／手札に2枚加わった／デッキを上から3枚トラッシュ」と**自然文で読める**ようにする。これが肝。
- STUB カードでも**実挙動を観測**するので、逆翻訳の不透明さが消える。
- 人間（3人バトン）は原文↔差分↔ログを見て **OK/NG** を付けるだけ。判定は機械に投げない（＝トークン0）。

## 副産物：バグの当たりが自動で付く（要レビュー・キュー）

実測で **48.3%（5,097効果）が「OK 完走したのに状態が一切変化しない」**。
多くは正当（CONTINUOUS 常時効果はモディファイア登録で盤面カード列を動かさない／条件未成立／トイ盤面に有効な対象が居ない）だが、
**先に見つかった `GRANT_PROTECTION count:'ALL'` の無言 no-op** のような**欠落バグはまさにここに潜む**。

- **非 CONTINUOUS なのに無変化かつ意味のあるログも無い効果**を要レビュー・キューに自動抽出。
- 人間は「全カード目視」ではなく「怪しい数百件から目視」に絞れる。

## 実装の中核（作り込みポイント）

1. **シナリオビルダー（最重要）**：トイ盤面だと対象不在で空振り no-op する効果が出る。
   効果の要求に応じて**有効な対象を盤に置く**（バニッシュ系→相手シグニを置く、手札操作→手札を満たす、デッキ操作→デッキを積む 等）。
   これで「空振り no-op」と「真 no-op（バグ）」を区別できる。
2. **盤面差分器**：実行前後の全ゾーン（両プレイヤー）をラベル付きで比較し、移動/増減を自然文に落とす。
3. **HTML レンダラ**：セット単位（WX01…）で原文｜逆翻訳｜差分｜ログの表を吐く。ページ送りでレビュー。
4. **要レビュー・キュー抽出**：無変化＆低情報ログの効果を CONTINUOUS 除外でリスト化。

## 進め方（段階）

1. **試作**：STUB を含む1〜2枚で挙動トレース（原文↔差分↔ログ）を出し、並びと可読性を確認。
2. **シナリオビルダー**をアクション種別ごとに拡充（バニッシュ/バウンス/トラッシュ/ドロー/エナ/デッキ操作/付与…）。
3. **HTML表**をセット単位で生成、3人バトンのレビュー資産にする。
4. **要レビュー・キュー**から欠落 no-op バグを潰す。修正は従来ルール（effects JSON 直接パッチ＋逆翻訳とエンジンのセット修正＋同型★0＋smoke/golden/fuzz、[[decompile-engine-parity]]）。
5. バグ型が見つかったら**正規表現＋JSON走査の lint**に落として全域展開（`_auditSystematicScan.mjs` の実績どおり）。回帰ゲート化。

## LLM 方式（SEMANTIC_AUDIT.md）との関係

- LLM 方式は「発見器」としては有効だったが、**固定プロンプト（ガイド約9KB）の全バッチ再送**などで完成まで高コスト。主軸から外す。
- 本方式は**トークン0・決定論・engineバグと JSON バグを同時に炙り出す**。原文照合の主軸をこちらに移す。
- LLM 方式で既に得た真バグ型（owner 取り違え76枚・GRANT_PROTECTION 48件 等）は lint 化して引き継ぐ。
