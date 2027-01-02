// 語彙センサス（vocab census）＝原文の修飾句パターン × effects JSON の対応語彙の全数突き合わせ lint
//
// 既存の検出網（behavior-audit キュー＝無変化no-op／脱落疑い＝文数比較／smoke＝クラッシュ）は
// すべて「効果が足りない側」を見る網で、対象フィルタ脱落による**過剰効果**
// （例: SP07-010「最も大きいパワーを持つすべて」→無条件 BOUNCE ALL）は盤面が変化するため掛からない。
// 本 lint はその死角＝「原文に修飾句があるのに JSON に対応語彙が無い」カードを機械抽出する。
// 2026-07-04 続き18 で逆方向（JSON にあるのに原文に無い＝幻覚/取り違え）と構造軸
// （能力マーカー/引用付与平坦化/BURST内IS_MY_TURN/BURST↔E1誤配置/アーツタイミング列）を追加＝両方向網。
//
// 実行: npx tsx scripts/census/vocabCensus.ts  （npm run census）
// 出力: サマリ表を stdout、明細を docs/generated/_vocab_census.txt（コミット対象・回帰diff用）
//
// 【判定粒度＝効果単位（effectId）】2026-07-13 続き109 で**カード単位から精密化**（PLAN §4 全カード完成戦略①）。
//   旧: 原文（カード全文）× JSON（カード全効果）＝**同カード別効果に語彙があれば合格**する粗い網。
//       効果Aの原文修飾句を効果BのJSON語彙が救ってしまい、真の欠落が数百件埋もれていた（死角(b)）。
//       逆に効果Aの数値を効果BのJSONに探して外す偽陽性も生み、毎バッチ手作業のトリアージ工程が要っていた。
//   新: 原文ブロック（docs/generated/_effect_srctext.json＝build:effects が出す effectId→由来ブロックの対応表）
//       × その効果のJSONだけ、で突き合わせる。前提として **`npm run build:effects` が先に走っている**こと。
//   STUB/MANUAL 隔離も効果単位（カードに1つでも STUB があれば全効果が隔離される、が無くなった）。
//   ⚠計測仕様の変更なので新旧の数字は比較不能（カード 1447 → 効果 2264）。移行時の抜き取り検証では
//     新規顕在化した5/5がすべて真バグ（例: WX10-036-BURST＝「【アサシン】を得る」が keyword:"チャーム" に化け、
//     WX12-022-E1＝「〜の場合にしか場に出せない」制限が丸ごと消失）。
// ⚠ベースラインから増えたら回帰（PLAN.md §恒久指標）。JSON手パッチで語彙を足したら数字は自然に減る。

import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { cardCsvRelPaths, cardDataIndex } from '../cards/cardDataFiles.mjs';   // 🆕2026-10-01 カード CSV はパック別（public/data/CardDatas/）

// 2026-07-04 続き18: 死角調査第2〜4弾（トリガー種別/コスト/ゾーン/構造マーカー/引用付与平坦化/
// 代わりに/できない/機構/逆方向action・数値 等）を組み込み＝25計測 → 98計測に拡張、実数 2023 で再登録。
// 2026-07-04 続き19: BURST内IS_MY_TURN を較正（TRASH前段32=engine吸収の偽陽性）＋WX05-042/12-020/21-026
// の条件是正（parser 同修正）＝2023→2003。同日続き＝逆数値4は注釈由来の偽陽性（rawAll較正で0）・
// LIFE_CRASH族（自傷owner/条件count化け6効果＋triggerBurst:false慣例の較正）・
// トラッシュ→BANISH族（parser 5規則＋curated 37ノード是正）＝2003→1977。
// 旧ベースライン履歴: 529（続き15初回・14パターン）→522→498（続き16）→1469（続き17・25計測）
// 2026-07-04 続き23: 文型クラスタバッチ①（状態条件節のCONDITIONAL持ち上げ・parser規則＋heldReview一括採用146枚）＝1931→1872。
// 2026-07-04 続き24: 「それが＜C＞のシグニの場合」73枚＝70枚はREVEAL_AND_PICK済みの偽陽性（extraOk較正）＋
// LAST_PROCESSED_MATCHES新設で実バグ13枚是正（採用10＋手パッチ3）＝1872→1800。
// 2026-07-05 続き25: 「次にダメージを受ける場合」46枚＝A11 PND済み偽陽性（キー較正）＋A2 27 damageSource復元（純改善36自動採用）＋
// B7 置換ミルが即時自傷化の実バグ→REPLACE_NEXT_DAMAGE_WITH_MILL新設（採用9＋WXDi-D07-007手パッチ）＝1800→1769。
// 2026-07-05 続き29: 「代わりに」B系統残＝per-target値すり替え・多段閾値のsubject引き継ぎ・CHOOSE平坦化復元
// （parser新規則＋heldReview採用64枚＋WXK02-037手パッチ）＝1751→1720。
// 2026-07-06 続き30: 引用能力付与の平坦化バッチ①68枚採用＝1720→1686。
// 2026-07-06 続き31: held owner是正3枚採用（語彙計器対象外で不変）＝1686→1684（未反映分を実数更新）。
// 2026-07-06 続き33(Sonnet): B層データ欠落補完＝REVEAL_AND_PICK/LOOK_AND_REORDER pick脱落16枚是正＝1684→1670。
// 2026-07-07 続き34(Opus): 引用付与CONTSELF_COND機構新設＝GRANT_FIELD_SIGNI_ABILITY{thisCardOnly}採用4枚＝1670→1667。
// 2026-07-07 続き35(Sonnet): Opusバッチ後の再収穫＝IS_SELF_IN_CENTER_ZONE単一条件で正しく拾えた4枚採用
// （WXDi-P04-057/074・WDK07-Y14・WXK09-059＝ON_ATTACK等トリガー構造が正しく捕捉された分。複合条件脱落
// （WX06-035/WX15-054等）・GRANT_PROTECTION等価変換のcount退化（WXEX1-35）・条件型が別種で未対応
// （WX13-058/WXDi-P13-052/WXK06-023）は原文照合で弾いて held に温存）＝1667→1665。
// 2026-07-07 続き35(Sonnet)第2ラウンド: 同バッチの続き＝WXDi-P06-046/SPDi01-132/WXK02-023 追加採用3枚
// （census高シグナルパターン対象外のため数値不変＝1665のまま）。
// 2026-07-07 続き35(Sonnet)第3ラウンド: B層REVEAL_AND_PICK残タスク＝WXDi-CP01-001/WX24-P4-061/WX24-D1-25の
// LOOK_AND_REORDER+TRANSFER_TO_DECK誤エンコードをREVEAL_AND_PICKへ手パッチ（MANUAL刻印）＝1665→1663。
// 2026-07-07 続き35(Sonnet)第4ラウンド: B層残タスク(c)ピック結果色条件トレイル＝WX25-CP1-025/027/031・
// WX25-P3-047の4枚をLAST_PROCESSED_MATCHES条件で手パッチ（MANUAL刻印）＝1663→1659。
// 2026-07-07 続き35(Sonnet)第5ラウンド: 同4色セット最後の1枚＝WX25-CP1-029（緑）＝ADD_TO_FIELD結果への
// targetsLastProcessedバフ（POWER_MODIFY+GRANT_KEYWORD）で是正（MANUAL刻印）＝1659→1658。
// 2026-07-07 続き35(Sonnet)第6ラウンド: B層残タスク(b)2段/複合ピック＝WXDi-P06-053/WX25-P1-035/
// WX26-CP1-019をLOOK_PICK_CHAINへ手パッチ（MANUAL刻印）＝1658→1655。
// 2026-07-07 続き35(Sonnet)第7ラウンド: B層残タスク(d)CHOOSE内包＝WXDi-P10-004のCHOOSE選択肢1を
// REVEAL_AND_PICK+ADD_TO_FIELDへ手パッチ（MANUAL刻印）＝1655→1654。WX26-CP1-100は
// 「トラッシュ→エナゾーンの対象指定移動」という未実装engineメカニズムが要るため見送り（Opus向け）。
// 2026-07-07 続き41(Opus): GRANT_TO_PLACED_SIGNI 実装＝「この方法で場に出たシグニは【K】を得る/のパワーを＋N」を
// parser で GRANT_KEYWORD/POWER_MODIFY{targetsLastProcessed} へ振り分け、WX25-P1-044/WX25-P2-039/WX24-P3-037 を
// STUB から実アクションへ採用。⚠この3枚は STUB を外したことで census の blanket STUB 免除（js.includes('STUB')）
// を失い、アサシン等キーワードのリマインダ文（「正面のシグニがパワーNN以下の場合…」）＋「Nまで場に出す」pick の
// 語彙が高シグナルに顕在化＝1628→1631（+3）。いずれもキーワード付与/LOOK_PICK_CHAIN/SEND_TO_ENERGY で正しく
// 表現済みの偽陽性（リマインダ文・pick 上限）で、実効果の脱落ではない＝ベースラインを実数更新。
// 2026-07-08 続き48: 「このシグニが覚醒状態の場合」CONDITIONAL 持ち上げ（THIS_CARD_IS_AWAKENED）7枚採用＝1623→1621。
// PR-Di038/039・WXDi-P14-045/047/049・WX25-P2-072/075 のアタックフェイズ開始時効果を覚醒ゲート化（過剰効果是正）。
// dedup -2（CHOOSE 札 WX25-P2-072/075 は別分岐の条件〔①赤スペル使用歴 等〕が残り高シグナル継続）。
// 2026-07-09 続き49: 「あなたの場にあるすべてのシグニが＜C＞/《ディソナアイコン》の場合」CONDITIONAL 持ち上げ
// （新設 ALL_FIELD_SIGNI_MATCH・空盤面 false）20枚採用＝1621→1616（dedup -5・SEQUENCE 下流の そうした場合/nested 条件が
// 残るカードは高シグナル継続）。《ディソナアイコン》は isDisona（Story='Dissona'）でエンコード（カード名ではない）。
// 2026-07-09 続き52: 「制限『できない』」パターンに extraOk 較正＝「しか使用/発動できない」の使用条件（useCondition・
// eff.condition で表現・extractUseCondition が解析済み）41枚の偽陽性をクリア＝1616→1588（dedup -28）。真バグ0を機械確認済み
// （使用制限で condition 無しは0枚）。残17枚は effect-restriction（アタック/場に出せない等＝BLOCK 表現要）で継続。
// ⚠2026-07-13 続き109(Opus): 判定粒度を**カード単位→効果単位**に切替（上のヘッダ参照）。
// ベースラインも「高シグナル欠落カード数 1447」→「高シグナル欠落**効果**数 2264」へ一括切替（併記期間なし）。
// 数字が飛んだのは退化ではなく計測仕様の変更＝旧網が救っていた真の欠落が顕在化したもの（抜き取り5/5が真バグ）。
// ROADMAPバッチ5c第2波（2026-07-23）: 共通色集合制約・場ルリグ共通色条件・参照色filterを
// effectId固定で適用し、条件脱落3効果を是正。1649→1646。
// ROADMAPバッチ11（2026-07-23・Codex）: opponentSelects 43効果＋新入口2種を配線＝1612→1589。
// ROADMAPバッチ6（2026-07-23・Codex）: 数量比例の結果参照/場・ゾーン参照/一斉チャームを実装＝1589→1582。
// 続き268（2026-07-27・codex実装）: 続き267でfreshが変化した32カードを全数before/after diff・原文照合し、
// 旧freshと一致していたAUTO/PARTIAL 23効果のactionだけをcuratedへ外科採用。filter・正しいpickCount/
// pickUpTo・REVEAL_AND_PICK統合を実戦データへ届けた機能是正により1545→1537。
// 2026-07-29 タスク12(xxix)(2): filter付き手札捨てコスト10効果を構造化し 1414→1412（機能実装）。
// 2026-08-02 task12(lxxxiii): 「あなたの他の…シグニ」の owner:self/excludeSelf 復元による過剰実行の機能是正（1313→1300）。
// 現行 1289: 第14波 WXDi-P14-087-E1 のクラッシュ元限定を live 実働化（1290→1289）。直下の定数行は旧推移履歴を保持。
// 2026-08-08 §5d-0(i) 配線ギャップ 第18バッチ: 「Nまで」上限スロットを既存 upToCount へ配線。
// 7効果を原文全項目と照合して採用し、上限に同居した owner/excludeSelf/count/story/level/cardType filter も是正。
// 生パース A/B は対象7効果だけ（outlier 0）。「Nまで」52→45、全体933→927。
// 2026-08-09 §5d-0(ii) `parseStatus:UNKNOWN` 完全 no-op 7効果を解消。群A〜Cの6効果を実働化し、群Dは専用宣言STUBで未実装を可視化。910→909。旧履歴は下記。
// 2026-08-24 O-50: WXK05-050-E1 の欠落を解消（-1）。同時に WXK04-010-E1 を同値の manual 影武者から
// AUTO へ戻したことで、スコープ外の既存欠落（アンコールのコイン）が高シグナルへ顕在化（+1）し、総数は608維持。
// LPC の pickUpTo が「してもよい」を実装済みであることも計器へ較正した（死フラグではなく SEARCH.optional の消費値）。
// 2026-08-27 O-119: costScaling makes proportional cost text observable. Two pre-existing,
// out-of-scope action gaps leave the STUB bucket: WX15-060-E1 (relative-power target) and
// SP26-008-E1 (granted turn-once attack auto). No non-O-119 effect changed high-signal class.
// 2026-08-27 O-120: 「あなたのシグニが【ランサー】によって対戦相手のライフクロスをクラッシュしたとき」の
// 主語（any_ally＋シグニ限定）と原因キーワードが3効果とも丸ごと落ちていたのを解消。528→525。
// 2026-08-28 O-121: 「このターンに（あなたの＜X＞のシグニ／あなたの効果）が対戦相手のシグニをN体
// バニッシュしていた場合」の台帳を新設。2効果とも条件ごと落ちて無条件発火だった。525→523。
// 2026-08-28 O-108: コスト側の「それぞれ名前の異なる」（`handDiscardSigni.selectionConstraint`）を新設。523→522。
// 2026-08-28 §5.3 `O-134`（**計器の較正のみ＝live 実体変化 0**）。529→521。内訳は2件：
//   ① `NAME_BAN` を「制限『できない』」の keys へ追加（engine は完全実装済みなのにキーだけ無かった）
//      ＝`WX10-023-E1`／`WXDi-P13-040-E2`。⚠この較正漏れは直上のコメントが予告していたとおりのもの。
//   ② **帯分解した効果の由来原文を割り当て直した**（`effectParser.ts` の `splitBandSourceText`）。
//      1能力ブロックを「下位帯／上位帯」の2効果へ割る後処理が srctext を更新しておらず、
//      親は上位帯の文まで、子は**カード全文**を背負っていた（7カード14効果）。
//      ⇒ `WX09-019-E4/E5`・`WX20-Re18-E4`・`WXEX1-33-E2`・`WXDi-P05-076-E1`・`WXK10-035-E1`・`WXK10-036-E1` が解消。
//      ⚠残る「代わりに(置換)」＋「数値不一致」は**加算分解の表現そのもの**が原因＝別軸（§5.3 `O-134`）。
const BASELINE_HIGH = 2; // 2026-12-03＝3→2（実測で1件減った＝`npm run census` が「改善」と報告）。
// 旧: BASELINE_HIGH = 3; // 2026-10-03（追加パック WX26-P1）＝1→3。+`WX26-P1-053-E1`（付与する【自】が受け皿待ち＝PARTIAL・PLAN §5.3 に登録）／+`WX26-P1-057-E1`（偽陽性＝「アップ状態のこのシグニがダウン状態になったとき」はダウンする時点で必ずアップ＝落としても意味が同じ）。**新しく語彙が落ちたら即 exit 1** は変わらない。
// 旧: BASELINE_HIGH = 1; // 2026-09-10（未開拓プール第244）＝`WD20-008-E1` 1件。**計器の語彙不足であってバグではない**。
// 原文「各プレイヤーは自分のデッキの上からカードを**３枚まで**エナゾーンに置く」を、
// `ENERGY_CHARGE_FROM_DECK` に `upToCount` が**無い**ため **CHOOSE の 0/1/2/3 の4分岐**で表している（妥当な表現）。
// この計器は「Nまで」を `upToCount` 系のキーで探すので、CHOOSE 分岐で表した上限を**見つけられない**。
// 同じ効果が「制限（できない）」でも1件出るが、そちらは `condition:NO_OTHER_ARTS_USED_THIS_TURN` で表現済み。
// 🔑**`ENERGY_CHARGE_FROM_DECK.upToCount` を実装したら 0 へ戻すこと**（そのときは再発防止ゲートとして 0 が正常値）。
// 旧: const BASELINE_HIGH = 0; // 2026-09-06（§5.3 `O-132` 第2バッチ）＝残1件（`WX25-P1-022-E2`）が偽陽性だったので較正して 1→**0**。🔑`PLAY_FREE` は `execPlayFree` が `SEARCH{maxPick:1}`＋0枚可を出す＝それ自体が「1枚まで」の上限スロット（型注記がこのカードを名指しで正準形と書いている）。⇒ **0 が正常値の再発防止ゲート**になった＝新しく語彙が落ちたら即 exit 1。旧:  🆕 2026-09-04 `O-244`（`WXDi-P10-007-E3`）を明示 defer にして 2→1。
//   ⚠**穴が埋まったのではなく「嘘をやめた」**＝旧 live は「デッキの上10枚を見る」だけで本文が丸ごと
//   落ちており、しかも逆翻訳が**実装済みのように読めた**。残 1 は `WX25-P1-022-E2`（PARTIAL・`O-185`）。
// 旧: const BASELINE_HIGH = 2; // 2026-09-04 `O-243`（`WX21-028-E2`）を明示 defer にして 3→2。
//   ⚠**穴が埋まったのではなく「嘘をやめた」**＝旧 live は相手の3枚が自分の1枚に化け、
//   さらに自分のシグニをデッキの一番下へ送る**自傷**だった。`DEFERRED_*` は census の高シグナルから外れる
//   （STUB 免除）ので、**この 1 は PLAN §5.3 の `O-243` へ移った**という意味。
// 旧: const BASELINE_HIGH = 3; // 2026-09-03 `O-60` 第17〜20バッチ＝**5→3 は較正（下げ忘れの回収）であって前進ではない。**
//   🔴**この巡の実装は高シグナルを1件も動かしていない**（`O-60` は「engine が原文を読む」形を潰す項目で
//     census の網に載らない）。実測すると **HEAD の明細も既に3件**（`WXDi-P10-007-E3` / `WX21-028-E2` /
//     `WX25-P1-022-E2`）で、前巡が `WX14-016-E1` / `WDA-F02-08-E1` の消滅ぶんを下げ忘れていた。
//   ⇒ 明細（`docs/generated/_vocab_census.txt`）の高シグナル節を HEAD と A/B して**同一**であることを確認済み。
// 旧: const BASELINE_HIGH = 5; // 2026-09-02 索引C **第9巡・15件**（O-84/O-114/O-180/O-151/O-164/O-167/O-177/
//   O-186/O-203/O-205/O-206/O-209/O-210/O-213/O-72）で 6→5。🔴**内訳を混ぜない**：
//   ■**実装 -1**＝`WX21-031-CB-E2`（§5.3 `O-167`）＝**`AUTO` のまま**コスト `bounceSelf`
//     （このシグニを場から手札に戻す）が JSON に載ったので高シグナルから外れた＝**真の前進**。
//     旧はこの句がどのコスト規則にも当たらず**エナ《白》だけで撃てた**（踏み倒し）。
//   ■**この巡で MANUAL 免除に入った分は 0**＝新しく `MANUAL` にした効果（`WX15-010-E1` /
//     `WXK09-029-E2` / `WX16-Re20-E1,E2` / `WX25-P2-052-E2` / `PR-K026-E1` / `WXDi-CP02-001-E1`）は
//     もともと高シグナルに載っていない（STUB/MANUAL 格納側だった）ので、**較正での目減りはしていない**。
//   ■🔴**逆に2効果が AUTO へ戻った**（`WX24-P4-050-E2` / `WXDi-CP01-002-E1`＝parser に規則を足して
//     manual 影武者を削除＝`§6.4 O-42 tripwire` の指示どおり）が、どちらも高シグナルには出ていない。
//   ■**据置**＝残5件（`WXDi-P10-007-E3` / `WX14-016-E1` / `WX21-028-E2` / `WX25-P1-022-E2` /
//     `WDA-F02-08-E1`）は前巡までに理由つきで見送り済み（アンコールのコストは `costs.ts` が読む等）。
// 旧: const BASELINE_HIGH = 6; // 2026-09-02 索引C 5件（O-162/O-199/O-200/O-201/O-202）で 12→6。🔴**内訳を混ぜない**：
//   ■**実装 -1**＝`WXDi-CP02-100-E1`（§5.3 `O-201`）＝**`AUTO` のまま**コスト
//     `trashToDeckBottom` を parser が出すようになったので高シグナルから外れた（免除ではない＝真の前進）。
//   ■🔴**較正（MANUAL 免除）-4**＝`WXK02-004-E3` / `WXK03-014-E3`（`O-200`）／`WX24-P3-043-E1` /
//     `WXEX2-28-E1`（`O-202`）は**手書き（MANUAL）にしたので census の免除に入った**分。
//     ⚠**中身は原文から書き直してあり「移設だけ」ではない**（4件とも旧 live は別物のアクションだった）が、
//     **census の -4 は前進ではなく免除**。前進の証拠は golden の両方向 assert 側にある。
//   ■**据置**＝`WDA-F02-08-E1` / `WX14-016-E1`（`O-199`）は**高シグナルのまま残した**＝
//     アンコールのテキスト形コストは `screens/battle/cost/costs.ts` が読むので **effects JSON には載らない**。
//     計器から見れば「原文にコスト句があるのに JSON に無い」ままなのが正しい（嘘をつかせない）。
// 旧: const BASELINE_HIGH = 12; // 2026-08-31 続き749 census -18（30→12）。🔴**内訳を混ぜない**：
//   ■**較正 -3**＝①`ON_GUARD`＋`lrigAttackGuarded`/`lrigAttackNoDamage` は「ルリグ1体がアタックしたとき、
//     そのアタック終了時、」を timing が内包する正表現（`NEGATE_ATTACK` と同じ事前登録型の族）
//     ②公開N枚から k 枚をピックする形の**「残り」側の枚数**（N−k）も「載っている」と数える
//     （⑤の合計と対称。`SPK01-08-E1`「4枚見る。その中から**3枚**を…、残りをトラッシュ」）。
//   ■**実装 -15**＝**据置契約を3つ卒業させた**のが本体：
//     ①`O-104`（N体の中間動作でソフトロック）＝**理由は 2026-08-30 続き732 で既に消えていた**
//       （`fixedSelectionPickLimit` が候補数へクランプ）→ `WX07-039-E2` / `WXEX1-14-E2`
//     ②「同じレベル」のペア付け＝`SelectionConstraint.levelMultiset`（多重集合の1対1割り当て）を新設
//       → `WDA-F02-07-E1` / `WX24-P2-036-E1`。⚠`levelEqLastProcessed`（どれかに一致）だと同レベルを
//       まとめてN体取れる＝契約が守っていたのはそこ
//     ③「次に1回だけ」の耐性＝**新機構は不要**で、既存 `BATTLE_BANISH_PREVENT_LOSE_ABILITY`
//       （防いだら能力を失う＝実質1回）へ載せた（付与形も読むよう collector を1箇所広げた）→ `WX15-010-E1`
//     ほか＝正面参照3件（`FRONT_SIGNI_POWER_GTE` / `frontOfAllyWithSoul` / `attackedNotFront`）／
//     自分のライフクロスのクラッシュ置換（`self_crash_to_trash_and_refill`）2件／
//     `collectGenericDelayedTriggers`（任意 timing の遅延を1本で収集）＋ `duration:'NEXT_TURN'` 3件／
//     `COST_INCREASE.amountFromZone` 1件／ルリグアタック終了時の条件2件。
//   🔑**engine を1行も足していない修正が続いている**＝`TRAP_OPERATION{trapOp:'under_signi'}` は
//     `WXDi-P10-063-E1` そのものの受け皿だった（**受け皿はあったのに JSON が指していない**型・第9弾から連続）。
//   （旧: 2026-08-31 続き748 census -31（61→30）の内訳は直下）
//   ■**較正 -3**（live 不変）＝①**自分自身への引用付与**（「**このシグニは**〈条件〉かぎり、「【自】…」を得る」）は
//     「その条件を持つ【自】能力」へコンパイルするのが正表現（`WXK10-075-E1`）②「対戦相手は〈X〉してもよい。
//     **〈X〉した場合**／**しなかった場合**」の対は `CHOOSE{opponentResponds}` の2分岐が内包する（`PR-Di007-E1`）
//     ③`trashExile` のコスト節の一般形（枚数＋種別。`WXK09-029-E2`）。
//   ■**実装 -28**（live 27カード）＝**ターン履歴の絞り込み付き参照**（`turn_hand_discarded_cards` /
//     `deck_to_trash_cards_this_turn` の実体側を枚数と同じ地点で積む）／**公開領域**（`PUBLIC_ZONE_MATCH`）／
//     **由来ゾーン**（`THIS_CARD_FROM_ZONE_THIS_TURN`）／**トリガー元の属性で分岐**（`TRIGGER_SOURCE_MATCHES`）／
//     比較基準4語彙（`levelEqLastProcessedPlus` / `powerLtAcceHost` / `nameEqTriggerSource` / `colorNotMatchesSource`）／
//     `hasOnPlayAbility`（`triggerStateFilterOk` が `effectsMap` を見る）／`ATTACH_ACCE.fromEnergy`／
//     遅延トリガーの `banisherFilter` `placedByEffect` と **`collectFieldTriggers` での遅延収集**（ON_PLAY/ON_BLOOM の
//     遅延はそれまで**設置しても永久に発火しなかった**）／`ChooseAction.chooseCountFromZone`／
//     `$ref` 2つ（`life_crashed_by_signi_this_turn` / `left_field_under_count`）。
//   🔑**engine を1行も足していない修正が4件**＝`LRIG_RIDE_SIGNI` / `LRIG_TRASH_TO_UNDER_AND_RETURN_ARTS` /
//     `filter.isTriggerSource` は**既に動いていたのに JSON が指していなかった**（どの計器にも映らない死角）。
//   （旧: 2026-08-31 続き747 census -30（91→61）の内訳は直下）
//   ■**較正 -12**（live は1バイトも変わっていない＝どれも「受け皿の綴りを計器が知らない」取りこぼし）
//     ①`cost.fieldExileSelf`（「場にあるこのシグニをゲームから除外する：」＝`trashExile`/`handExileSelf` の兄弟）
//     ②`cost.discardUpTo`（「手札をN枚**まで**捨てる：」＝**大文字 U** で `'upTo'` に当たらない）
//     ③`EXILE.blind`（「対戦相手はあなたの手札をN枚**見ないで選び**」＝型定義に「相手が選ぶ」と明記されている）
//     ④`LOOK_PICK_CHAIN` の stage 合計（「シグニ**２枚**を手札に加え」を2段の chain で表す＝合計値は JSON に出ない）
//     ⑤`colorMatchesLrigIndex`（「場にいるルリグ**1体につき**」を stage 数で内包）
//     ⑥`nameMatchesAnyFieldSigni`（「場にあるシグニと同じカード名の**場合**」を pick の filter で内包）
//     ⑦`REVEAL_BOTH_DECK_TOPS`（「公開し、そのカードを**デッキの一番下に置く**」まで畳んだ型）
//     ⑧デッキ**以外**からの `SEARCH`（トラッシュ/エナの「対象とし」＝「探す」は非公開領域の語彙）
//     ⑨⑩予約型が条件節を内包する族に `BANISH_REDIRECT` / `GROW_COST_REDUCTION` を追加
//       （既に較正済みの `PREVENT_NEXT_DAMAGE` / `RESERVE_DRAW_PHASE_REPLACEMENT` と同型）
//     ⑪`NEGATE_ATTACK` の除外文型で「次に」を任意化（原文に無い個体があった＝`WXDi-P05-003-E1`）
//   ■**実装 -18**（live が変わった＝どれも原文を読み直して手で書いた。移設ではない）
//     新設した受け皿は9つだけ＝`TargetFilter.hasSoul` / `CountFromZone.distinctBy:'name'` /
//     `FIELD_ATTACHED_COUNT.include:'acce'`（§5.3 `O-105`）/ `INSTALL_DELAYED_TRIGGER.trigger.attackerFilter` /
//     `TransferToDeckAction.position:'third'` / `ActiveCondition` 側の `ZONE_SUM_COUNT` /
//     `PowerModifyAction.fixedCardNums`（遅延設置時の対象焼き込み）/ `triggerStateFilterOk`（`triggerFilter` の
//     ゾーン状態評価＝**それまで状態キーは黙って素通り＝無条件成立**だった）。あとは全部既存語彙。
//   （旧: 2026-08-31 census -31（122→91）の内訳は直下）
//   ■**較正 -5**（live は1バイトも変わっていない＝どれも対応表／除外句の**取りこぼし**）
//     ①`ARTS_LIMIT_1`（「対戦相手は**各ターンに一度しか**アーツを使用できない」＝回数制限を actionId が内包する正表現）
//     ②`TRASHED_DISTINCT_LEVELS_GTE`（「それぞれレベルの異なる」の型名。対応表は複数形 `distinctLevels` しか持っていなかった）
//     ③`ON_ENERGY_TO_FIELD`（「エナゾーンから…場に出たとき」＝由来ゾーン限定の専用 timing・`ON_PLAY` を含まない綴り）
//     ④`IS_MY_TURN` の除外句に「**あなたの〈メイン／アタック〉フェイズの間**」を追加（自分のフェイズ＝自分のターン）
//     ⑤🔴**否定形は境界が1つずれる**＝「〈X〉が**N枚以上ない**かぎり」は `operator:'lte', value:N-1` が正表現
//       （`WXK05-047-E1`）。「小さい数」軸が N を探して落としていた。⚠原文に否定形がある数だけを対象にする narrow 較正。
//   ■**実装 -26**（`manualEffects.ts` へ原文から書き直し＋`syncManualLive` で live へ配達・26カード）
//     新設した受け皿は**3つだけ**＝
//       ①`ZONE_SUM_COUNT{zones: CountFromZone[]}`＝**2ゾーン合算**（`WDA-F03-13-E3`「あなたと対戦相手のエナゾーンの合計が7枚以下」／
//         `WXDi-P12-056-E1`「エナゾーンとトラッシュに合計7枚以上」）。🔴`AND` では同値にならない（3+4 でも成立）＝
//         §5.4(ii) に「近似禁止」で登録されていた項目。数え方は既存 `countFromZone` に一本化した。
//       ②`PREVENT_NEXT_DAMAGE.sourcePowerLte` / `.sourceLevelLte`（既存 `damageSource` と同じ**逆翻訳の忠実化用**規約）。
//       ③`execInstallDelayedTrigger` で `freezeStoredTargets` を通す＝「このターン終了時、**それ**を〜」の
//         **対象を設置時に焼き込む**（設置と発火で ExecCtx が別物なので `targetsStored` のままだと黙って空振り）。
//     あとは全部既存語彙＝`COST_TRASHED_MATCHES`／`LAST_PROCESSED_SHARES_COLOR_WITH_LRIG`／`FIELD_ATTACHED_COUNT`／
//     `PLACE_VIRUS`／`nameEqLastProcessed`／`hasIcon`／`countFromZone`／`OPTIONAL_COST{unlessPay,fieldTrash}`／`LRIG_GROW_RESTRICT`。
//     🔴**原文と無関係のカードになっていたもの**が複数あった＝`WX25-CP1-040-E1`（【常】【シュート】が
//     「相手の＜ブルアカ＞を常時トラッシュ＋エナチャージ」に）／`WXK09-001-E2`（3択のアップキープが
//     **毎ターン強制ライフクラッシュ**に）／`WXDi-P05-072-E2`（「対戦相手は〜してもよい」が**自分が必ず**に）。
//   ⚠前後で高シグナル id 集合を機械差分し、**消えた31／増えた0**を確認済み（§4.3 手順4）。
// 旧: const BASELINE_HIGH = 122; // 2026-08-31 census -31（153→122）。🔴**内訳を混ぜない**：
//   ■**較正 -3**（live は1バイトも変わっていない）＝**注記 `（…）` の除去が入れ子に対応していなかった**。
//     旧 `strip` は `/（[^）]*）/g` で、**引数つきキーワードのリマインダー文**
//     （`（【アサシン（パワー10000以下のシグニ）】を持つシグニがアタックすると、正面のシグニが
//       パワー10000以下の場合、バトルをせず…）`）だと**内側の `）` で閉じてしまい**、
//     リマインダー本文が原文として残っていた＝「正面」「〜の場合」が語彙脱落として誤検出されていた
//     （`WX25-P1-044-E1`／`WX25-P2-039-E1`／`WX25-P2-089-E1`）。⇒ `stripAnnotations`（深さ数え）へ置換。
//   ■**実装 -28**（`manualEffects.ts` へ原文から書き直し＋`syncManualLive` で live へ配達・28カード）
//     (a)**「下にあるカード／付いているカード」の条件脱落 7件**＝どれも条件節ごと落ちて**無条件実行**だった。
//       受け皿を2つ新設＝`THIS_CARD_HAS_UNDER.subject:'lrig'`（**ルリグの下**＝`field.lrig` スタック。
//       既定の `'signi'` は `field.signi` しか走査しないのでルリグ札では**常に false**）と
//       `FIELD_ATTACHED_COUNT`（場全体の「付いているカード／下のカード」枚数。`include` で
//       attached / under / both / soul / zone を切り替え）。型＋両評価器（`Condition` 側は execUtils のみ）＋逆翻訳。
//       `WXDi-D05-004-E2`／`WXDi-P02-023-E2`／`WXDi-P03-023-E2`（多段閾値が両方とも無条件）／
//       `WXDi-P04-081-E1`／`WXDi-P06-084-E1`（「代わりに」が SEQUENCE 2連＝**2枚回収**していた）／
//       `WXK09-036-E1`／`WXK11-069-E1`。
//     (b)**引用能力付与の平坦化 9件**＝引用の中身が外側の即時アクションとして漏れ、付与が消えていた。
//       受け皿は既存の `GRANT_EFFECT` / `GRANT_LRIG_ABILITY` / `GRANT_ACCE_HOST_ABILITY` /
//       `GRANT_SIGNI_ABOVE_ABILITY` だけ＝**新しい型は足していない**。
//       `WX24-P2-001-E1`／`WX25-CP1-TK2A-E2`／`WX25-P1-111-E1`（owner も対象も逆だった）／
//       `WXDi-CP02-026-E1`／`WXDi-CP02-048-E1`／`WXDi-CP02-078-E1`／`WXDi-P11-038-E1`／
//       `WXDi-P15-083-E1`／`WXEX2-69-E3`。
//       ⚠`WXEX2-69` は既存の手書きレコード `-E3P` を **`-E3b` へ改名**した＝本ファイルの兄弟畳み込みは
//         **小文字1字サフィックス**だけを親へ畳む規約なので、大文字 `P` のままだと親が「3000 が無い」と誤検出する。
//     (c)**既存の受け皿だけで直る条件節・対象・数量比例 12件**＝
//       `WXDi-D09-H15-E1`（`ENERGY_COUNT eq 0` ＋ `SET_BASE_LEVEL`）／`WXDi-P16-094-E1`（`LRIG_ANY_TEAM_COUNT`）／
//       `WXK05-052-E1`（`SAME_ZONE_HAS_SEED` ＋ `SIGNI_ATTACK_BAN{targetsStored,turns:2}`。旧 live は
//       「自分のシグニに【シード】を永続付与」という**原文と無関係のカード**になっていた）／
//       `WX25-P2-079-E1`／`WXEX2-06-E2`（トリガー主語のクラス限定）／`WXK05-035-E1`／
//       `WXEX2-34-E1`（`countFromZone`）／`WX17-053-E2`（対象が `owner:'self'`＝**自分のシグニを自爆**させていた）／
//       `WXK08-032-E1`／`WXDi-P04-034-E1`／`WXDi-P08-030-E2`（`INSTALL_DELAYED_TRIGGER`＋`ATTACK_ORDINAL_THIS_TURN`。
//       旧 live は**使った瞬間に相手シグニ1体を無条件バニッシュ**）／`WXK03-060-E1`（新設 `CENTER_LRIG_ATTACKED_THIS_TURN`）。
//   ⚠前後で高シグナル id 集合を機械差分し、**消えた31／増えた0**を確認済み（§4.3 手順4）。
// 旧: const BASELINE_HIGH = 153; // 2026-08-31 census -36（189→153）。🔴**内訳を混ぜない**：
//   ■**実装 -32**（`manualEffects.ts` へ原文から書き直し＋`syncManualLive` で live へ配達・31カード）
//     🔴**うち5件は golden の「見送り契約」が赤で差し戻した**（直しかけて捕まった＝契約は生きている）＝
//       `WDA-F02-07-E1`／`WX24-P2-036-E1`（「同じレベル」の**ペア付け機構**が無いまま対象数を増やすと過剰実行）／
//       `WX07-039-E2`／`WXEX1-14-E2`（N体・N枚の**強制**中間動作は `EffectInteractionModal.canConfirm` が
//       「選択数 ≧ count」を要求するため候補不足で**ソフトロック**＝§5.3 `O-104` 待ち）／
//       `WX15-010-E1`（「**次に**バニッシュされる場合」の**1回消費**耐性の語彙が無い）。
//     受け皿は**ほぼ全部が既存語彙**。新設したのは2つだけ＝
//       ①`LOOK_PICK_CHAIN.then:'under'`（＋`PLACE_UNDER_SOURCE_SIGNI.fromLocation:'deck'`）＝
//         「その中から〈X〉をN枚まで**このシグニの下に置き**」の受け皿。3効果（`WXDi-P11-047`／`WXDi-P10-040`／`WXDi-P09-044`）が
//         `LOOK_AND_REORDER` 単独に落ちて**選択段ごと消えていた**。
//       ②`HAS_TRAP_IN_FIELD.minCount`（「【トラップ】がN枚以上ある場合」＝`WX20-040-E2`）。型＋両評価器＋逆翻訳。
//     ⚠**見送り契約を1件だけ解除した**＝`WXK09-029-BURST`（「そのシグニと共通する色を持つスペル」）。
//       契約自身が「表せるようになったら採用する」と書いており、`colorMatchesLastProcessed`
//       （`resolveDynamicFilter` が消費）が後から入って**表せるようになった**ため。
//     🔴**`WXDi-CP02-TK02A` は効果 id が1つずつズレていた**（E1 に E2 の内容・E2 に E3 の内容・E3 は live に存在せず）＝
//       3能力を原文どおりに割り直した（id 集合が `{E1,E2}`→`{E1,E2,E3}` に増えるのが**修正**）。
//   ■**較正 -4**（live は1バイトも変わっていない＝すべて「綴り違いで部分一致しない」）
//     `accedHostMaxLevel`/`accedHostMinLevel`（レベル閾値）／`accedHostStory`（クラス指定・extraOk）／
//     `BEAT_CONDITION.condText` の中のレベル値（「小さい数」軸では既に較正済みだったのに漏れていた）／
//     `CountFromZone.distinctBy`（それぞれ異なる）。
//   ⚠較正の前後で高シグナル id 集合を機械差分し、**新規流入0**を確認済み（§4.3 手順4）。
// 旧: const BASELINE_HIGH = 189; // 2026-08-30 census -56（245→189）。🔴**内訳を混ぜない**：
//   ■**較正 -31**（live は1バイトも変わっていない＝計器の受け皿漏れ／原文 regex の誤爆）
//     ①`機構:アンコール` -16 相当＝**アンコールは JSON に語彙を持たない設計**（`costs.ts` の
//       `parseEncoreCost` が EffectText を直接読む＝ベットと同じ raw text 実装）。`pre` で注記と
//       アイコンのみのコストを落とした。⚠アイコン以外のコスト2件（`WX14-016-E1`／`WDA-F02-08-E1`）は
//       `parseEncoreCost` が null を返す**本物の穴**なのでフラグ維持。
//     ②`コスト:《コイン》` ＝アンコール宣言コインを既存のベット較正と同じ扱いにした（`WXK03-014-E3` は残る）。
//     ③`最上級` -2＝`一番(?![上下])`。「デッキの**一番下**に置く：対戦相手の**レベル**」に誤爆していた。
//     ④`引用能力付与の平坦化` -8＝`SIGNI_ATTACK_BAN`／`FORCE_SIGNI_ATTACK`／`BANISH_REDIRECT` は
//       **引用の中身そのものを表す専用型**＝平坦化ではない（残渣チェック＝引用が1つでも外れたらフラグ維持）。
//     ⑤`次の相手ターン終了時まで` ＝`SigniAttackBanAction.turns:2` が正表現（綴り違いで当たらなかった）。
//     ⑥`代わりに`／`数値不一致`／`幻覚` ＝`applyGradedThresholdBatch` の**帯分解／加算分解の兄弟効果**
//       （`-E1b`）は置換を `activeCondition` の帯で、数値を**差分**で表すのが正しい（`isGradedBandSibling`）。
//   ■**実装 -21**（`manualEffects.ts` へ手書き＝速いレーン。live 21効果を書き換え・`syncManualLive` で配達）
//     `WXK10-062`/`WXK10-060`/`SPDi43-08`/`WXDi-P04-014`/`WXEX1-49`/`WXDi-CP02-035`/`WXDi-P07-064`/
//     `WXDi-P09-068`/`WXDi-P05-009`/`WX25-P1-098`/`WXK05-035`/`WXK07-087`/`WX13-032`/`WXK07-050`/
//     `WXDi-P01-004`/`WXDi-P05-016`/`WXDi-P03-038`/`WXDi-P02-036`/`WXDi-P13-009`/`WXDi-P03-030`/`WXDi-P05-014`。
//   ⚠較正の前後で高シグナル id 集合を毎回機械差分し、**新規流入0**を確認済み（§4.3 の手順4）。
// 旧: const BASELINE_HIGH = 245; // 2026-08-30 同一性フィルタ脱落バッチ＋較正㉑＝254→245（-9）。**内訳を混ぜない**：
//   ■**実装 -8**＝「〜と同じレベル／同じ名前の」を既存の `TargetFilter.levelEqLastProcessed` /
//     `nameEqLastProcessed` へ配線（`WXEX2-29-E3`／`WX25-P1-113-E1`②／`WXEX2-58-E1`／`WXK11-042-E2`）＋
//     `cost.beat_signi` を `{count, excludeSelf}` の構造化コストへ広げて「《X》以外のシグニを【ビート】に」を表現（3効果）＋
//     `WXEX2-39-E3` の `trashSourceStory`（どんな捨て方でも蘇る状態を解消）。
//     🔴**同時に engine のバグを2つ直した**＝①`execPowerModify` が `colorMatchesLrig` 系のときしか
//     `resolveDynamicFilter` を通しておらず、`nameEqLastProcessed` 等が**未解決のまま `matchesFilter` を素通り
//     ＝絞り込みが丸ごと効いていなかった** ②`nameEqLastProcessed` の解決先が `cardName`（部分一致）で、
//     **短い名前を含む別カードまで通っていた**（`cardNames:[完全一致]` へ）。
//   ■**較正 -1**＝㉑`機構:ゲート` の `re:/ゲート/` が《イリスア**ゲート**》のような**カード名の一部**に当たっていた
//     （母数40のうち1件＝`WX20-059-E1`）。⇒ `【ゲート】|《ゲートアイコン》` へ絞った（取りこぼし0）。
// 旧: const BASELINE_HIGH = 254; // 2026-08-30 較正 第6弾＝276→254（-22）。**全部が較正**（live 不変・全件を原文 × live JSON で目視）。
//   ⑮**`RETURN_ASSIST_LRIG_TO_DECK`**（-4）＝キーの `'LRIG_DECK'` は **`LRIG_TO_DECK` と綴りが違う**。
//   ⑯**`LRIG_NAME_CONTAINS`**（-2）＝**大文字 `NAME_CONTAINS`** が `'nameContains'` に当たらなかった。
//   ⑰**「何がトラッシュに置かれたか」で timing が分かれる**（-5）＝`ON_LIFE_CLOTH_MOVED`＋`lifeMovedTo` ／
//     `ON_HAND_DISCARDED` ／ `ON_LEAVE_FIELD`＋`leftToZone` ／ `ON_HAND_OR_ENERGY_LOST_BY_OPP`。
//     どれも `ON_TRASH` にはならない。
//   ⑱**「このターン、次に〜アタックしたとき、そのアタックを無効にする」**（-4）＝`NEGATE_ATTACK` ／
//     `BLOCK_ACTION{NEGATE_NEXT_SIGNI_ATTACK}` が**遅延そのものを内包する正表現**。
//     🔴キー表へは足さない（続き489）＝この1文型だけ落として残渣を見る。
//   ⑲**基準が「自分」以外の比較キー**（-5）＝`levelLtOppLrig` / `levelGtLastProcessed` /
//     `LRIG_LEVEL_CMP_OPP` / `banishedLevelLtWatcher`。
//   ⑳**`NAME_BAN` / `GUARD_LV_LAST_DOWNED`**（-2）＝同一性を**実行時に焼き込む**正表現。
// 旧: const BASELINE_HIGH = 276; // 2026-08-30 対象フィルタ脱落9効果を修正＝285→276（-9）。
// レベル上限5・レベル下限1・無色エナ2・相手手札からの場出し1を、既存 TargetFilter / ADD_TO_FIELD へ配線。
// 旧: const BASELINE_HIGH = 285; // 2026-08-30 census 実バグ3群＋兄弟効果の畳み込み＝294→285（-9）。**内訳を混ぜない**：
//   ■**実装 -5**＝①「ゲームから除外」が `TRASH` へ退化していた2件（`WXDi-P05-014-E3` 相手手札／`WXEX2-08-E4` エナ）
//     ②「能力を失い、それらのパワーを－N／基本パワーをNにする」の**後半脱落**2件（`WXDi-P13-043-E1`／`WXDi-P04-079-E1`）
//     ③ライフバーストの**2択の①が丸ごと消えていた**（`WXDi-P04-079-BURST`）。
//     ＋`WXK06-031-E2` の**自身除外コストの脱落**（`cost.fieldExileSelf` を新設。census には出ない軸）。
//   ■**較正 -4**＝**兄弟効果（`-E1b` / `-E1c`）を親の効果単位へ畳んだ**（`buildUnits`）。
//     🔴あれは「1つの原文ブロックを2つの effect レコードに割った断片」で**自前の原文ブロックを持たない**ため、
//     従来は**親（語彙が半分）と子（カード全文と比較）の両方**が高シグナルになっていた。
//     ⇒ `WX19-021-E1`／`WX19-023-E1`（耐性＝親・パワー修整＝子）／`WX20-038-E1`（【アサシン】＝親・
//     【ダブルクラッシュ】＝子）／`WXK04-072-E1`（パワー＝親・多面アタック STUB＝子）が解消。
//     ⚠**親が居ない子・自前ブロックを持つ子は畳まない**（従来どおり）。
// 旧: const BASELINE_HIGH = 294; // 2026-08-30 census 較正 第4弾＝338→294（-44）。**全部が較正**（live 不変）。
// 高シグナル id 集合を機械差分＝**消えた44件は全数が下の7群・新しく入った id は0件**。全件を原文 × live JSON で目視した。
//   ⑧**コスト側の「ゲームから除外」**（-12）＝`cost.trashExile` / `cost.handExileSelf` は**大文字 E** なので
//     キー `'exile'` に一度も当たらなかった。⚠キー表ではなく `extraOk`＋残渣チェックにした＝
//     `WXDi-P05-014-E3` / `WXEX2-08-E4` の**本文側 EXILE→TRASH 退化は高シグナルのまま残す**ため。
//   ⑨**加算モデル**（-9）＝「－8000する。〈条件〉の場合、代わりに－15000する」を
//     `POWER_MODIFY{-8000}` ＋ `CONDITIONAL{…POWER_MODIFY{-7000, targetsLastProcessed}}` で表すので
//     **合計値 15000 が JSON に literal で現れない**。⚠**base と加算の和が原文の値に一致するときだけ**通す（算術判定）。
//     🔴この形は本ファイル 2026-08-10 のコメントが「既知の良性クラス」と書いたまま較正されずに残っていた。
//   ⑩**「パワーが０以下になったとき」は timing**（-7）＝`ON_SIGNI_POWER_ZERO_OR_LESS` ／
//     `BANISH_REDIRECT.whenPowerZero`。閾値が型名に埋まっていて `powerRange` 系に当たらなかった。
//   ⑪**「次にそれがアタックしたとき、そのアタックを無効にする」**（-7）＝`NEGATE_ATTACK` が
//     **事前登録型としてトリガーを内包する正表現**（`PREVENT_NEXT_DAMAGE` と同型・`timing` に出ない）。
//     🔴**キー表へ足してはいけない**（続き489＝当時それをやると高シグナル11件を丸ごと隠した）＝この1文型だけ落とす。
//   ⑫**`FIELD_LEVEL_SUM` / `LAST_PROCESSED_LEVEL_SUM`**（-6）＝**大文字 `_SUM`** がキー `'Sum'` に当たらなかった。
//   ⑬**`countPerLastProcessed`**（-2）／⑭**`nameMatchesAnyTrashCard`**（-1）＝どちらも綴りが対応表から漏れていた。
// 🔑**この巡で6つ目〜14個目の「綴り違いで当たらない」罠**＝`maxCost` / `Under` / `deltaFromZone` / `*SourceStory` /
//   `_SUM` / `Exile` / `LastProcessed`。**受け皿を新設したら必ずこの対応表にも足す**（CLAUDE.md の運用どおり）。
// 旧: 2026-08-30 census 条件節丸ごと脱落バッチ＋較正 第3弾＝351→338（-13）。**内訳を混ぜない**：
//   ■実装 -8（Codex）＝A「配置元カード種別」4効果（`THIS_CARD_PLACED_BY_CLASS.sourceCardTypes` を追加）＋
//     B「場の【トラップ】有無」4効果（`HAS_TRAP_IN_FIELD` を新設）を `CONDITIONAL` へ復元。
//     8効果とも条件が丸ごと落ちて**無条件実行**していた（過剰効果）。
//   ■較正 -5（live 不変・5件を1件ずつ原文 × live JSON で目視）＝
//     ⑤`LIFE_CRASH_REPLACE` が「〜クラッシュされる場合、代わりに〜」の**発動条件を内包する正表現**
//       （`PREVENT_NEXT_DAMAGE` と同型。`effectExecutor.ts:9020` が消費）＝`WX24-P4-009-E1`／`WXDi-CP01-023-E1`。
//       ⚠**注釈（…）はルール文であって効果本文ではない**ので残渣判定の前に落とす。
//     ⑥`REARRANGE_SIGNI{swapIfSameLevel:true}` が「それらのレベルが同じ場合」を内包＝`WXDi-P14-058-E2`。
//     ⑦**符号つきで載る数**＝「N枚以上多い」は `HAND_DIFF{value:-N}` が正表現で、`[:[,]N[,}]]` が
//       `-N` に当たらなかった＝`SPK01-15-E2`／`WXK03-062-E1`。
// 旧: const BASELINE_HIGH = 338;
// 旧: const BASELINE_HIGH = 351; // 2026-08-30 census 較正 第2弾（3大カテゴリ）＝407→351（-56）。**全部が較正**（live 不変）。
// 高シグナル id 集合を機械差分＝**消えた56件は全数が下の4群・新しく入った id は0件**。全件を原文 × live JSON で目視した。
//   ①**小さい数：2桁の数の下1桁を拾っていた**（-25）＝`([2-5])(枚|体)` が「**１５枚**以上」「**２５枚**以上」
//     「**１３枚**以上」の `5枚`/`3枚` に当たり、JSON が正しく `value:15`/`25`/`minCount:13` を持つのに
//     「5 が無い」と報告していた。⇒ `(?<![0-9])` を付けた。**計器のバグであって実装の穴ではない。**
//   ②**小さい数：`BEAT_CONDITION.condText`**（-7）＝【ビート】の枚数条件は `condText:"５枚以上"` という
//     **全角のままの生文字列**で、`effectEngine.ts:4264` の `checkBeatCondition` が全角のまま parse して
//     実際に評価している。⚠**JSON 全体を zen2han してはいけない**（`rawText` の中の数まで拾って本物の脱落を隠す）
//     ＝`condText` の値だけを取り出して数える。
//   ③**クラス指定：`triggerCondition.*SourceStory`**（-8）＝トリガー元のクラス限定は `banishedSourceStory` /
//     `revealSourceStory` / `trashSourceStory` / `powerDecreaseSourceStory` / `discardCostSourceStory` に載る。
//     対応表の `story` は**小文字**なので大文字 S の綴りに一度も当たらなかった。
//     ⚠キー表ではなく `extraOk`＋残渣チェックにした（対象側の ＜Y＞ 脱落まで隠さないため）。
//   ④**条件節：`REVEAL_AND_PICK.filter` の記述子語彙が4つしか無かった**（-16）＝旧実装は ＜X＞／レベル閾値／
//     「シグニ」／単色 しか知らず、スペル／レベルの偶奇／《ライズアイコン》／《ディソナアイコン》／《X》以外／
//     センタールリグと共通する色／複数色 OR／無色ではない／自身よりパワーが低い が全部「未表現」に見えていた。
//     ⇒ `DESC_RULES` 表へ外出しし、**各規則が JSON のキーを実際に要求する**形にした（残渣チェックは維持）。
// 旧: const BASELINE_HIGH = 407; // 2026-08-30 census 較正＋キーワード付与バッチ＝460→407（-53）。
// 🔴**内訳を混ぜない**＝**-49 は計器の較正（live は1バイトも変えていない）／実装で減ったのは -4**。
//   ■較正 -49（`docs/generated/_vocab_census.txt` の高シグナル id 集合を差分＝**消えた49件は全数が下の2群で、
//     新しく入った id は0件**）。
//   ①「キーワード能力語の不在」の **バニッシュされない 40件**＝JSON の正表現は日本語の語ではなく
//     `GRANT_PROTECTION{from:['BANISH']}`（`sourceOwner`／`bySourceType`／`activeCondition` に
//     「対戦相手の効果によって」「対戦相手のシグニの効果によって」「〜であるかぎり」まで載る）。
//     ⇒ `KW_ALT` を narrow に足した（`from` に `BANISH` が入るときだけ通す）。
//     ⚠**43件を1件ずつ原文 × live JSON で目視**＝真の脱落は `WXEX2-07-E1` の1件だけで、それは実装で直した。
//   ②「ダウン/アップ状態フィルタ」9件＝自分／自分のセンタールリグの状態は `TargetFilter` ではなく
//     `Condition`（`THIS_CARD_IS_UP` / `CENTER_LRIG_IS_UP`）で表す。⇒ `extraOk` に残渣チェック付きで追加。
//     （本ファイル冒頭 続き704 のメモが「計器の認識漏れ」と書いたまま較正されずに残っていた分）。
//   ■実装 -4＝「【A】か【B】を得る」を `CHOOSE`×2 の `GRANT_KEYWORD` へ（`WXDi-P15-048-E2` ほか3効果。
//     従来は前段だけを付与＝**後段を選べない過小実行**）＋ `WXEX2-07-E1` の引用「【常】：バニッシュされない。」
//     を `GRANT_PROTECTION` へ（引用ブロックが丸ごと落ちていた）。**新しいアクション型は0本**。
// 旧: const BASELINE_HIGH = 460; // 2026-08-30 §5.2 カード単位バッチ第3回＝464→460。**真の改善**＝
// 5効果を parser で直しただけで **parseStatus 内訳（AUTO 9942 / MANUAL 752 / PARTIAL 11）も
// STUB 効果数（2224）も1件も動いていない**＝MANUAL/STUB 免除で計器から消えた減り方ではない。
// 旧: const BASELINE_HIGH = 464; // 2026-08-30 §5.2 カード単位バッチ第2回＝465→464。**真の改善**＝
// 「共通する色」高シグナル 8→7 / **格納 13→13（不変）**（MANUAL 免除ではない）。
// 旧: const BASELINE_HIGH = 465; // 2026-08-30 §5.3 `O-161`/`O-95`/`O-102`＝467→465。**真の改善**＝
// 「共通する色」が 高シグナル 10→8 / **格納 13→13**、「エナゾーンに置く」4→3 / **格納 8→8**、
// 「Nまで」18→17 / **格納 77→77**。格納は増えておらず、MANUAL 免除ではなく typed 選択へ実際に配線した減少。
// 旧: const BASELINE_HIGH = 467; // 2026-08-30 §5.3 `O-166`（Claude 引き継ぎ）＝471→467。**真の改善**＝
// 明細の「パワー閾値(NN以上/以下)」が 高シグナル 19→15 / **格納 37→35**、「条件節(〜の場合)」が 96→95 / **格納 208→207**
// ＝**どちらも格納が"減って"いる**（MANUAL 免除で高シグナルから逃がしたのではなく、語彙が実際に入って両リストから抜けた）。
// 旧: const BASELINE_HIGH = 471; // 2026-08-30 §5.3 `O-175`＝「設置してもよい」8効果へ既存 `pickUpTo` を配線し 474→471。
// **真の改善**＝「任意(してもよい)」の高シグナル 7→4、STUB・MANUAL格納は62のまま（MANUAL免除ではない）。
// 旧: const BASELINE_HIGH = 467; // 2026-08-30 §5.3 `O-166`（Claude 引き継ぎ）＝471→467。**真の改善**＝
// 明細の「パワー閾値(NN以上/以下)」が 高シグナル 19→15 / **格納 37→35**、
// 「条件節(〜の場合)」が 95→95 / **格納 208→207**＝**どちらも格納が"減って"いる**
// （MANUAL 免除で高シグナルから逃がしたのではなく、語彙が実際に入って両リストから抜けた）。
// 旧: const BASELINE_HIGH = 471; // 2026-08-30 §5.3 `O-175`＝474→471（「任意(してもよい)」7→4・格納62→62 で真の改善）。
// 旧: const BASELINE_HIGH = 474; // 2026-08-30 §5.2 **カード単位バッチ第1回**＝477→474。🔴**内訳は一様ではない**＝
// **2件は真の改善**（`PR-046-E3`＝色フィルタ 12→11 と コスト:手札を捨てる 1→0／`WDK05-T14-E1`＝条件節 97→96。
//   **どちらも「STUB・MANUAL格納」の件数が増えていない**＝語彙が実際に入って両リストから抜けた）。
// **1件は MANUAL 免除による不可視化**（`SP27-010-E1`＝機構:アンコール 19→18 だが**格納が 13→14 に増えている**
//   ＝`isStub()` が `MANUAL` を含む効果を高シグナルから外しただけ。⚠ただしこの指摘自体が PLAN 付録B-5 の
//   偽陽性パターン〔アンコール注記は逆翻訳に出なくてよい〕なので、**隠した実バグは無い**）。
// 旧: const BASELINE_HIGH = 477; // 2026-08-30 §5.2 Sheet3 バッチ1＝発動条件の脱落を8効果で是正し 481→477。
// 旧: const BASELINE_HIGH = 481; // 2026-08-30 §5.2 Sheet2 バッチ6＝`WX19-063` の逆読み修正ほか3件の手書き＋ON_TRASH の原因限定 regex 拡張で 482→481。
// 旧: const BASELINE_HIGH = 482; // 2026-08-30 §5.3 O-60⑫＝「公開し」の正規表現 `LOOK_AND_REORDER{private:false}` を木の形で計器に配線。489→482（公開動作は実装済みだった偽陽性の払い戻し）。
// 旧: const BASELINE_HIGH = 489; // §5.2 Sheet3 バッチ7（2026-08-29）＝手書きMANUAL化による免除で 492→489。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 492; // §5.2 Sheet3 バッチ6（2026-08-29）＝手書きMANUAL化による免除で 499→492。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 499; // §5.2 Sheet2 バッチ5（2026-08-29）＝手書きMANUAL化による免除で 504→499。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 504; // §5.2 Sheet2 バッチ4（2026-08-29）＝手書きMANUAL化による免除で 512→504。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 512; // §5.2 Sheet2 バッチ3（2026-08-29）＝手書きMANUAL化による免除で 514→512。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 514; // §5.3 manual2（2026-08-29）＝手書きMANUAL化による免除で 517→514。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 517; // §5.3 manual1（2026-08-29）＝手書きMANUAL化による免除で 518→517。前進ではなく不可視化。
// 旧: const BASELINE_HIGH = 518; // §5.2 Sheet2 バッチ2（2026-08-29・速いレーン）＝9効果の手書き修正で 520→518。
// 旧: const BASELINE_HIGH = 520; // §5.3 O-141（2026-08-29）＝**据え置き**。STUB を外した `WXK09-060-E1` の免除が切れて 521 へ上がったが、`deltaFromZone` を「数量比例」の対応語彙へ足す較正（`countFromZone` と同じ `CountFromZone` なのに**綴り違いで部分一致しない**＝`maxCost`／`Under` と同じ罠）で相殺して 520 に戻った。⚠`WX14-048-E1` も偽陽性として落ちたが**別クラスタでも高シグナル**なので重複除外後の総数は動かない。
// 旧: const BASELINE_HIGH = 520; // §5.3 O-80 第2バッチ（2026-08-29）＝STUB免除を外した WX14-048-E1 / WXDi-P06-041-E1 の可視化で 518→520。
// 旧: const BASELINE_HIGH = 518; // §5.2 Sheet2 バッチ1（2026-08-29・速いレーン初回）＝6枚の手書き修正で 520→518。
// 旧: const BASELINE_HIGH = 521; // 2026-08-28 §5.3 `O-92` の仕分け（「そのアタックの間」の期間限定を
//     END_OF_ATTACK へ直したぶん、ガード不可の高シグナルが1件解消した）。
// 旧: const BASELINE_HIGH = 529; // 2026-08-28 §5.3 `O-133` B群 第10バッチ（**可視化**）。
//   `WXK10-069-E1`（本文中の「あなたの【ビート】が２枚の場合」を `BEAT_CONDITION` へ持ち上げて解凍）が
//   MANUAL 免除を外れて高シグナルへ1件移っただけ（id 差分で確認＝流入0）。
// 旧: const BASELINE_HIGH = 513; // 2026-08-28 §5.3 `O-133` B群 第5バッチ（**可視化であって退化ではない**）。
//   「デッキの一番上を公開する。それが〈条件〉の場合、〈帰結〉」族の孤児 MANUAL スタンプ27効果を解凍し、
//   parser の現行表現（`REVEAL_AND_PICK`）へ移した。MANUAL 免除が外れて 513→528（+15）。
//   🔑**増えた15件はすべてその27効果の中**（`docs/generated/_vocab_census.txt` の高シグナル集合を id で差分。流入0）。
//   ⚠内訳は**大半が計器の認識漏れ**＝①「アップ状態の場合」6件は条件が `THIS_CARD_IS_UP`（Condition）で
//   入っているのに計器は `isUp`（TargetFilter 語彙）を探している ②「〜の場合」7件は条件が
//   `REVEAL_AND_PICK.filter` に入っており `CONDITIONAL` を探す検出器に映らない。
//   実際の未実装は1件だけ＝`WXDi-P09-068-E1` の「そうでない場合、そのカードをデッキの一番下に置く」
//   （公開札への照応 else＝`remainder` は枝ごとに変えられないため parser 側で意図的に据置）。
// 旧: const BASELINE_HIGH = 512; // 2026-08-28 §5.3 `O-133` B群 第4バッチ（**可視化であって退化ではない**）。
//   `WX16-037-E1`（ON_RISE の「そのシグニ」束縛を parser で直して解凍）が「キーワード能力語の不在
//   （バニッシュされない）」で **STUB・MANUAL格納（免除）→ 高シグナル** へ移った1件だけ（512→513）。
//   `docs/generated/_vocab_census.txt` の差分は同カテゴリ内の移動のみ＝外部からの流入0。
// 旧: const BASELINE_HIGH = 510; // 2026-08-28 §5.3 `O-133` B群 第3バッチ（**可視化であって退化ではない**）。
//   ON_PLAY watcher 系の孤児 MANUAL スタンプ 14効果を解凍した際、`WX16-026-E1` と `WXEX1-04-E1` の2件が
//   「キーワード能力語の不在（バニッシュされない）」カテゴリで **STUB・MANUAL格納（免除）→ 高シグナル** へ
//   移った（510→512）。🔑**移動した2件は今回解凍した効果そのもの**で、外部からの流入は0
//   （`docs/generated/_vocab_census.txt` の差分が、同カテゴリ内で同じ2 id が片方から抜けて片方へ入るだけ）。
//   欠落の中身（【常】バニッシュされない の語彙）は解凍前から在ったもので、免除が外れて見えただけ。
// 旧・続き703: const BASELINE_HIGH = 491; // 2026-08-28 続き704＝§5.3 `O-133` 第1バッチ（**可視化であって退化ではない**）。
//   `manualEffects.ts` に出所の無い live MANUAL スタンプ **194効果**を解凍（MANUAL→AUTO）した。
//   census は **STUB/MANUAL を含む効果を高シグナルから免除する**ので、免除が外れて 491→510（+19）。
//   🔑**効果の実体は1バイトも変わっていない**（A/B で「parseStatus だけ変化 194／実体変化 0」を実測）
//   ＝**+19 は解凍前から存在した欠落**で、増えた19件が**全部その194効果の中**であることも機械確認済み。
//   同型の較正は続き529（STUB を外して基準が上がった）と同じ。
// 旧・続き701: const BASELINE_HIGH = 516; // 2026-08-28 O-132 第1バッチ＝**計器の較正**（実装は1行も変えていない）。
//   「JSON に語彙が入っているのに対応表がそのキーを知らない」11カテゴリ13キーを追加し 516→491（-25効果）。
//   ⚠**消えた25効果は全数（1件ずつ原文＋live JSON を目視）確認済み**＝新しく高シグナルへ入った効果は0。
//   追加キー＝GUARD_MAX_LV/GUARD_LV（レベル閾値）／compareToSelf（動的比較）／sourceSharedColorWithSelf（共通する色）／
//   countFromZone・perAllSigni（数量比例）／costThreshold（合計制約）／STACK_SPELL（下に置く）／
//   ON_OPP_SIGNI_ATTACK（アタックトリガー・triggerScope）／attackerOwner（triggerScope）／costSubstitute（代わりに）／
//   "once":true（条件節）／"upTo":true・PLAY_FREE_FROM_TRASH ＋ 空枝 CHOOSE の extraOk（任意）。
// 旧・続き700: const BASELINE_HIGH = 522; // 2026-08-28 Sheet1 B27（census 実バグ6件＋ON_HEAVEN 監視スコープ）で 522→516。
//   内訳＝WX07-027-BURST（数量元と対象の取り違え）／WX07-028-BURST（2択の消失）／WX08-005-E2（色の脱落）／
//         WX09-027-E2（条件の脱落）／WX11-026-E2（場出しの消失）／WX08-025-E2/E3。
// 旧・続き695: const BASELINE_HIGH = 523; // O-121（バニッシュ台帳）で 525→523。
// 旧・続き693: const BASELINE_HIGH = 525; // O-120（【ランサー】原因限定）で 528→525。
// 旧・続き692: const BASELINE_HIGH = 528; // O-119 で STUB が隠していた既存欠落2件が可視化（較正・退化ではない）。
//   ①**スペル本文の後ろに来るトップレベル【起】を分割していなかった**＝【起】の本体がスペル本文の
//     SEQUENCE 末尾へ連結され、**唱えた瞬間にコストも払わず無料で走っていた**（実測3枚＝`WX10-096`／
//     `WX17-044`／`WXDi-P06-077`）。分離マーカーが【自】：だけだったのが原因。
//   ②`INSTALL_DELAYED_TRIGGER` の**攻撃側 collector が無かった**（`attackerOwner:'self'` を
//     防御側 collector が明示的に読み飛ばすだけで、拾う側が存在しない）＝`WX10-035`。
//   ③「このターン、あなたがリフレッシュをしたとき、…最初のリフレッシュである場合、」を `once` 付き
//     設置へ畳む規則（`WX09-Re06`）＋ ON_REFRESH の `once` 消費配線。
//   ④「それは**追加で**【X】を得る」の照応（`WX07-072`）／⑤「**そうしない場合**」の else 化（`WX05-023`）／
//   ⑥`collectOppArtsUseTriggers` に usageLimit 判定（`WX05-020-E2`）／⑦「〈ゾーン〉から**このカード**を
//     手札に加える」の thisCardOnly。528→526。
// 旧・続き689: const BASELINE_HIGH = 528; // 2026-08-27 Sheet1 B11＝**Sheet1 段2 の2巡目**（B10 と同じ「受け皿が既にある形をまとめて採る」取り方）。
//   engine の新設は `SelectionConstraint.same:'level'`（型＋**両評価器**）だけで、残りは全部 parser の配線漏れ：
//   `powerLteLastProcessed`／`DURING_ATTACK_PHASE`（主語が前に出ると外れていた）／2群指定の BANISH／
//   【常】表記の「このシグニがアタックしたとき」再分類／「カード名に《X》を含む」の前置修飾／
//   `REARRANGE_SIGNI.optional`（型も engine も在ったのに parser だけ出していなかった）／
//   「それをトラッシュに置き、〜」の連用中止／対象宣言の照応（正面シグニ・SEQUENCE 帰結）。532→528。
// 旧・続き688: const BASELINE_HIGH = 532; // 2026-08-27 Sheet1 B10＝**Sheet1 の段2 残 OPEN を1バッチで21件消化**（規模を上げる運用）。
//   母集団を Sheet1（段2 残 58件 / 47カード）に固定し、**受け皿が既に engine にある形**だけをまとめて採った。
//   live A/B は 21効果 / 20カードで意図した差分以外はゼロ。535→532（census は3件ぶんしか動かない＝
//   直した21件のうち census の語彙表に載っていたのは3件だけ＝**計器ごとに見えるものが違う**§3 の再確認）。
//   engine 側の追加は2つだけ＝`execExile` の `ENERGY_CARD` 分岐（無言 no-op だった）と
//   `execTrash` の `count:'ALL'` 経路が `optional` を honor する枝（旧＝任意なのに強制で自分の場が全滅）。
// 旧・続き687: const BASELINE_HIGH = 535; // 2026-08-27 B8＝**「〈ゾーン〉から場に出たとき」の由来限定が「トラッシュから」しか無かった**。
//   「エナゾーンから」「手札以外（の領域）から」は語彙が無く、**`timing: []` ＝【自】が一度も発火しない恒久 no-op**（3効果）と
//   **由来限定なしの ON_PLAY ＝手札から普通に召喚しても発火する過剰効果**（2効果）に割れていた。
//   `triggerCondition.fromZones` を ON_TRASH と共用の由来ゲートへ一般化し、`detectPlacedFromZone`（boardDiff）で
//   移動元を解決して **ON_PLAY の全収集経路（6＋6箇所）へ配線**した（由来不明は fail-closed）。536→535。
// ⚠**`census:timing` はこの穴を見ていなかった**（ON_PLAY へ**フォールバックした**効果しか数えないので `timing:[]` は映らない）。
//   ⇒ golden にトリップワイヤ（`AUTO` かつ timing 空の集合＝許容リスト一致）を新設した。
// 旧・続き685: const BASELINE_HIGH = 536; // 2026-08-27 Sheet1 B6＝**同一文に対象が2つある**とき、宣言側の `owner`／`count`／
//   フィルタが**中間動作へ誤付着**する系統を是正（`WX07-039-E2` は「あなたの＜原子＞のシグニ**3体**をバニッシュ」が
//   **相手のシグニ1体をバニッシュ**に化けていた＝コスト踏み倒し＋過剰除去の二重バグ・実測6効果）。あわせて
//   `applyDroppedTargetDesignation` の適用範囲を広げ（①中間動作が強制でもよい ②中間位置を同定できないときは先頭へ挿す）、
//   **宣言側のパワー閾値が帰結に届かず「どのシグニでも撃てる」過剰効果**だった6効果を是正して 537→536。
// ⚠**`WX07-039-E2`（3体犠牲）は据置**＝実機 UI の `canConfirm` が非 optional で「選択数 ≧ count」を要求するので、
//   候補が3体未満の盤面で**確定ボタンが押せずソフトロック**する（旧「段2 第24バッチ 見送り契約」の理由が今も生きている）。
//   ⇒ この post-pass は **count===1 の形だけ**に限定し、N体形は §5.3 `O-104` で機構ごと解く。旧履歴は直下。
// 旧・続き683: const BASELINE_HIGH = 537; // 2026-08-27 Sheet1 B5＝「〜の場合、**代わりに**」の昇格置換（§5.3 `O-99`）を
//   後段パス `foldKawariSubstitution` で `CONDITIONAL{cond, then:強化, else:基本}` へ畳んだ（`WX09-045-E1` は
//   8000以下と15000以下を**2体**バニッシュしていた）。あわせて①`parseColorFilter` の**色OR**
//   （「白か黒のシグニ」が**黒しか選べない過小効果**＝実測8効果）②SEARCH の「探して**公開し**」が
//   **手札行き以外で丸ごと落ちる**穴（`revealPicked`・12効果）を是正して 551→**536**。
// ⚠**537 の +1 は退化ではなく可視化**（続き529 と同型）＝色OR が parser で出るようになったので
//   `WXEX1-57-E1` の MANUAL 影武者を撤去した（§6.4 `O-42`）結果、その効果が **MANUAL バケツを出て
//   「条件節(〜の場合)」の高シグナル側へ昇格**した。中身は正しい（「それが〈X〉の場合、それを手札に加える」を
//   `REVEAL_AND_PICK{filter, pickCount:1}` が内包する正表現）。旧履歴は直下。
// 旧・続き682: const BASELINE_HIGH = 551; // 2026-08-27 Sheet1 B4＝**較正（バグ修正ではない）**。「このターン、あなたが
//   **次に**スペル／アーツを使用する場合、コストが減る」は `COST_REDUCTION{targetCardType:'スペル'|'アーツ'}` が
//   **条件（次の1回だけ）を内包する正表現**で、engine は最初からそう実装していた（`next_spell_cost_reduction` /
//   `next_arts_cost_reduction` へ積んで使用時に消費）。`conditionClauseExtraOk` へ `PREVENT_NEXT_DAMAGE` と同型の
//   枠を足して 557→551（消えたのは**その節しか持たない6効果ちょうど**・巻き添え0を実測）。
//   ⚠**前提は「該当効果が CONTINUOUS でないこと」**＝golden `Sheet1 B4` が11効果を全数で見張っている。
// 旧: const BASELINE_HIGH = 557; // 2026-08-27 Sheet1 B3＝「あなたの場に〈色〉のシグニが3体あり、それらが
//   **共通するクラスを持つ**場合」の条件が丸ごと落ちて両枝が無条件に走っていた（`WX09` の5色サイクル）。
//   `Condition.FIELD_SIGNI_SHARE_CLASS` を新設して払い戻し（559→557）。
// 旧: const BASELINE_HIGH = 559; // 2026-08-27 Sheet1 B1＝**対象名詞句の修飾語が対象フィルタへ配線されていない**
//   過剰効果を是正した払い戻し（561→559）。クロス状態／レゾナ／《クロスアイコン》／カード名の4語彙は
//   engine も型も実装済みで、parser の**対象側だけ**配線が無かった（条件節側では正しく出していた）。
// 旧: const BASELINE_HIGH = 561; // 2026-08-27 意味照合 段2 第45バッチ＝「センタールリグ」を主語・基準にした
//   限定（対象／条件／フィルタ）の配線漏れ7穴を塞いだ払い戻し（562→561）。
// 旧: const BASELINE_HIGH = 562; // 2026-08-26 意味照合 段2 第43バッチ＝WXK01-084-E1 の
//   手札枚数＋中央ゾーン条件を既存 HAND_COUNT / THIS_CARD_IN_CENTER_ZONE へ配線（563→562）。
// 旧: const BASELINE_HIGH = 563; // 2026-08-26 §5.3 `O-73`＝「このターン、〜したとき」の遅延設置を
//   `ON_CARD_MILLED_FROM_DECK` へ配線（564→563）。`WX24-P3-030-E2` の素の `POWER_MODIFY`（＝【起】を
//   撃った瞬間に相手を殴る過剰実行）が `INSTALL_DELAYED_TRIGGER` になり、条件節カテゴリから抜けた。
// 旧・O-89: const BASELINE_HIGH = 564; // 2026-08-26 §5.3 `O-89`＝スコープつきキーワード（`【シャドウ:{…}】`）の直後の
//   ブロックが【常】へ飲み込まれる分割穴を是正（567→564＝**−3**）。復活したのは
//   `WXDi-P10-040`（【自】が丸ごと CONTINUOUS 化していた）／`WX24-P4-044`（2つ目の【常】が欠落）に加え、
//   `_idset_fresh` で凍っていた `WXDi-P09-048`／`WX25-P2-118` の実体一致による解凍。
// 旧・O-91: const BASELINE_HIGH = 567; // 2026-08-26 §5.3 `O-91`＝前文の主語が省略された閾値ゲート（「12000以上の場合、」）を
//   直前枝の条件から継承（568→567）。`WXK05-043-E1` の bare BANISH（＝パワーに関係なく常にバニッシュ）が
//   `CONDITIONAL{SELF_POWER_GTE 12000}` になり、条件節カテゴリから抜けた。
// 旧・O-90: const BASELINE_HIGH = 568; // 2026-08-26 §5.3 `O-90`＝**`O-88` が可視化した穴を実際に塞いだ払い戻し**（569→568）＝
//   `WXK07-051-E1` の「あなたのデッキの上からカードを３枚公開する。…**公開したカードをシャッフルして
//   デッキの一番下に置く**」が `LOOK_AND_REORDER{deck/top}` ＋ `count:0` の無言 no-op に割れていたのを、
//   1つの `LOOK_AND_REORDER{deck/bottom + shuffle}` へ畳んだ（同型 計5効果）。
// 旧・O-88: const BASELINE_HIGH = 569; // 2026-08-26 §5.3 `O-88`＝**+1 は退化ではなく可視化**（`O-80` 第1バッチ・続き529 と同型）＝
//   `WXK07-051-E1` の引用能力を `STUB{POWER_MOD_PER_COUNT}` から実 `POWER_MODIFY{frontOfSelf}` へ移したので、
//   この効果が STUB バケツ（`js.includes('STUB')` 免除）を出て「公開し」カテゴリで初めて計上された。
//   ⚠**残っているのは本物の穴**＝同カードの「あなたのデッキの上からカードを３枚公開する。…**公開したカードを
//   シャッフルしてデッキの一番下に置く**」が `LOOK_AND_REORDER{destination:deck/top}` ＋ `count:0` の無言 no-op に
//   割れており、公開札がデッキ**上**に戻る（§5.3 `O-90` に登録）。同バッチで `WXK05-043-E1` はレベル閾値カテゴリを
//   抜けたが、別カテゴリ（数値不一致）に残るため総数は減らない。
// 旧・O-80①: const BASELINE_HIGH = 568; // 2026-08-26 §5.3 `O-80` 第1バッチ＝**+2 は退化ではなく可視化**（続き529 と同型）＝
//   census は **STUB を含む効果を高シグナルから免除する**（`js.includes('STUB')`）ので、21効果を
//   `STUB{POWER_MOD_PER_COUNT}` から実アクションへ移した結果、そのうち3効果が別カテゴリで初めて計上された
//   （`WXDi-P10-040-E1` は原文が【自】アタック時なのに JSON が CONTINUOUS/PERMANENT ＝**先に在ったトリガー脱落**が露出）。
// 旧・O-60⑧: const BASELINE_HIGH = 566; // 2026-08-26 §5.3 `O-60` 第8バッチ＝`CONDITIONAL_ARTS_COST` の catch-all を4文型へ分離し、
//   「ライフクロスの一番上を公開する／デッキに加えてシャッフルする」を typed `LOOK_AND_REORDER` へ寄せた（572→566）。
// 旧・O-45: const BASELINE_HIGH = 572; // 2026-08-25 §5.3 `O-45`＝PLACE_UNDER_SIGNI の名詞句修飾（level/クラス/名前/ガード）を filter へ配線（573→572）。旧履歴は直下。
// 旧・O-67: const BASELINE_HIGH = 573; // コストの「〜をバニッシュする：」に fieldBanish を新設（574→573）。
// 旧・O-65: const BASELINE_HIGH = 574; // 「ライフクロスはクラッシュされない」を DEFERRED 宣言へ（576→574）。
// 旧・段2 第45バッチ: const BASELINE_HIGH = 582; // トラッシュ／エナゾーンの存在・枚数条件を11効果へ配線（583→582）。
// 旧・段2 第44バッチ: const BASELINE_HIGH = 583; // 場の存在・体数条件を19効果へ配線（591→583）。
// 旧・段2 第43バッチ: const BASELINE_HIGH = 591; // ターン内履歴条件（「このターンに〜していた場合」）を11効果へ配線（600→591）。
// 旧・段2 第42バッチ: const BASELINE_HIGH = 600; // ON_CARD_MILLED_FROM_DECK を「トラッシュに置かれたとき」の実装語彙へ較正（601→600）。
// 旧・O-55: const BASELINE_HIGH = 601; // 【トラップ】設置の出所／スタック上への引用付与を配線（604→601）。
// 旧・段2 第36バッチ: const BASELINE_HIGH = 604; // 「ライフクロスに加える」の出所／持ち主を配線（607→604）。
// 旧・段2 第35バッチ: const BASELINE_HIGH = 607; // 手札からデッキ下へ戻す5効果を正準TRANSFER_TO_DECKへ是正（608→607）。
// 旧・段2 第40バッチ: const BASELINE_HIGH = 608; // 持続期間と期間境界を復元し、高シグナル欠落3件を解消（611→608）。
// 旧・段2 第39バッチ: const BASELINE_HIGH = 611; // 静的／参照値／合計レベル条件を復元し、高シグナル欠落6件を解消（617→611）。
// 旧・段2 第38バッチ: const BASELINE_HIGH = 617; // 種別ごとに1枚ずつ取る群割当を復元し、高シグナル欠落4件を解消（621→617）。
// 旧・段2 第36バッチ: const BASELINE_HIGH = 622; // ライフクロスの相対比較／固定枚数ゲート7効果を復元し、高シグナル欠落4件を解消（626→622）。
// 旧・段2 第35バッチ: const BASELINE_HIGH = 626; // 直前処理枚数と領域枚数に比例する動的 action 枚数を既存数量経路へ配線し、高シグナル欠落2件を解消（628→626）。
// 旧・段2 第34バッチ: const BASELINE_HIGH = 628; // 「N枚まで」の任意上限を既存選択経路へ配線し、高シグナル欠落2件を解消（630→628）。
// 旧・段2 第33バッチ: const BASELINE_HIGH = 630; // 対象・移動元・集計対象の色限定／色OR／色否定23効果を既存TargetFilter経路へ復元し、高シグナル欠落10件を解消（640→630）。
// 旧・段2 第32バッチ: const BASELINE_HIGH = 640; // 「レベルの合計がNになるように」のexact選択7節とSEARCH上限1効果を復元（642→640）。
// 旧・段2 第31バッチ: const BASELINE_HIGH = 642; // 「レベルの合計がN以下」の選択上限5効果と、B3の欠落BANISH耐性を復元（647→642）。
// 旧・段2 第30バッチ: const BASELINE_HIGH = 647; // 対象レベル奇偶3効果と盤面のレベル/パワー集約条件10効果を復元し、高シグナル欠落9件を解消（656→647）。
// 旧・段2 第29バッチ: const BASELINE_HIGH = 656; // 引用能力付与に飲まれていた外側の POWER_MODIFY / POWER_SET を12効果へ復元し、うち3効果が高シグナル欠落から解消（659→656）。
// 旧・§6.4 O-42 第1バッチ: const BASELINE_HIGH = 659; // manual 影武者解除で露出した色フィルタ計器の偽陽性を較正。単値 color だけでなく正規表現の color 配列も認識し、正しく複数色を表現済みの13効果を除外（671→659。WX05-004-E3 の MANUAL解除による可視化+1を含む純減12）。
// 旧・段2 第28バッチ: const BASELINE_HIGH = 671; // 【常】の activeCondition と【自】の厳密パワー条件、対象のキーワード／ドライブ限定を復元（681→671）。
// 旧・段2 第27バッチ: const BASELINE_HIGH = 681; // 能動連用中止「パワーを＋Nし、それ（ら）は…を得る」で脱落していた POWER_MODIFY を後段付与と同時復元（693→681）。
// 旧・段2 第26バッチ: const BASELINE_HIGH = 693; // ゾーン／直前処理枚数で動くパワー・レベル上限13効果を復元（701→693）。
// 旧・段2 第25バッチ: const BASELINE_HIGH = 701; // 集合主語のGRANT_KEYWORDとブルアカ全体+5000／スコープを復元（702→701）。
// 旧・段2 第22バッチ: const BASELINE_HIGH = 702; // 場のレベル合計／チーム常／レベル4＜タマ＞／キー枚数の条件16効果を復元（708→702）。
// 旧・段2 第18バッチ: const BASELINE_HIGH = 708; // 「条件の場合、代わりに」の排他分岐6効果を復元（713→708）。
// 旧・段2 第17バッチ: const BASELINE_HIGH = 713; // 印刷済み【チーム自／起／出】31能力へチーム3体ゲートを復元（730→713）。
// 旧・段2 第16バッチ: const BASELINE_HIGH = 730; // 「条件の場合、代わりに強化形」の置換を7効果で復元し、欠落していた条件3件が census から解消（733→730）。
// 旧・続き601後: const BASELINE_HIGH = 742; // 段2 第9バッチ（誘発限定5＋本体条件5）
// 旧・続き601(codex): const BASELINE_HIGH = 742; // 誘発限定5＋本体条件9で −5
// 旧・段2 第8バッチ: const BASELINE_HIGH = 747; // 「場のカード」条件節の脱落26効果で −14。held の同族7効果追加採用を含む。
// 旧・続き600(codex): const BASELINE_HIGH = 749; // 2026-08-22 段2 第8バッチ（「場のカード」条件節の脱落）で **−12**。指定16効果＋一般化で拾った同族3効果を既存 HAS_CARD_IN_FIELD/FIELD_SIGNI_POWER_COUNT/COUNT_THRESHOLD に復元。閾値・名前・色・クラスは原文から読み、値の決め打ちはしない。旧履歴は直下。
// 旧・段2 第7バッチ: const BASELINE_HIGH = 761; // 条件節の欠落＝無条件発火17効果を是正。閾値一般化を含む。
// 旧・続き599(codex): const BASELINE_HIGH = 765; // 2026-08-22 §6.2 段2 第7バッチ（条件節脱落による無条件発火12効果）で **−6**＝【常】activeCondition と【自】【起】condition を既存語彙で復元し、原文の枚数・色・場・HAND_DIFF 閾値が live に載った副産物。旧履歴は直下。
// 旧・続き598: const BASELINE_HIGH = 771; // 2026-08-22 §6.2 段2 第6バッチ（「それ」の identity と全体付与）で **−1**＝「あなたのすべての〈修飾〉シグニは【K】を得る」が `{owner:'any',count:1}` へ潰れていた4効果を `owner:'self'/count:'ALL'`＋修飾語つきへ是正した副産物。旧履歴は直下。
// 旧・続き597: const BASELINE_HIGH = 772; // 2026-08-22 §6.4 O-39（収穫マージの構造ガード）を外した副産物で **−1**＝`WXDi-CP02-072-BURST`「対戦相手の**アップ状態の**シグニ１体を手札に戻す」の `isUp` が parser では直っていたのに **live へ永久に届かなかった**（id 集合がズレたカードを丸ごと温存し、held にも _partial_fresh にも出さない死角）。同時に `WX05-021-E2`「**このシグニの**パワーを＋4000」の `thisCardOnly` も解凍された（census 対象外）。旧履歴は直下。
// 旧・続き596: const BASELINE_HIGH = 773; // 2026-08-22 段2 第4バッチ＝「デッキの上からN枚見る／公開する。**その中から**〈修飾〉のカードをM枚**エナゾーンに置き**」の pick が丸ごと落ちて（＝見て戻すだけの no-op）いた群を是正して **−3**。あわせて `REVEAL_AND_PICK.then` のエナ行きを正準形 `ADD_TO_ENERGY` へ統一（旧 `ENERGY_CHARGE{DECK_CARD}` は engine では**場のシグニ**が候補になる別物）。旧履歴は直下。
// 旧・続き593: const BASELINE_HIGH = 776; // 2026-08-22 段2 第3バッチ＝盤面状態フィルタの配線漏れ10効果を是正した副産物で **−5**（①能力喪失の汎用枝が対象名詞句の修飾語を一切読んでいなかった＝レベル/パワー/感染状態が落ちて相手シグニなら誰でも選べた5効果 ②「〈owner〉の場に凍結状態のシグニがある場合」の条件節が無く無条件発火だった3効果 ③「アクセされている〈owner〉のシグニのパワーを＋N」の hasAcce 脱落2効果）。旧履歴は直下。
// 旧・続き592: const BASELINE_HIGH = 781; // 2026-08-22 段2 第2バッチ＝`filter.hasCharm` の対象配線13効果を是正した副産物で **−2**。旧履歴は直下。
// 旧・続き571: const BASELINE_HIGH = 783; // 2026-08-19 §5d-0 (i) 第21バッチ（対象名詞句フィルタの取りこぼし3効果）で **−3**＝`WD13-003-E2` の色／`WX17-071-E1` のクラス／`WX16-041-E1` のパワーが対象フィルタに載った（どれも原文より広い対象を取れる過剰効果だった）。
// 旧・続き567: const BASELINE_HIGH = 786; // 2026-08-19 続き567＝§3 (cxxxv)（ルリグ本体の相手向け CONTINUOUS `BLOCK_ACTION` が恒久 no-op）を塞いだ副産物で **−1**＝`WXEX2-11-E2`「このルリグがドライブ状態であるかぎり」の条件節が落ちて無条件だったのを新型 `LRIG_IS_DRIVE_STATE` で拾ったぶん（⚠シグニ用の `IS_DRIVE_STATE` はルリグ本体では常に false になるので流用できない）。旧履歴は直下。
// 旧・続き549: const BASELINE_HIGH = 787; // 2026-08-18 続き549＝**「census をもっと減らせないか」への回答＝計器較正ではなく「壊れ方」で機械検出する**。無作為20件の再測定で**真バグ 17/20＝85%**（続き376 の 70% から上昇＝**較正の余地はほぼ無い**）。そこで「原文に条件節があるのに live のどこにも条件が無い＝無条件発火」を機械検出したところ **247効果（796 の31%）**、うち**【常】先頭の「〜あるかぎり、」が activeCondition ごと落ちている 102効果**が最大の塊だった。原因は機構ではなく**先頭条件節テーブルの綴りの穴**6種＝①通常トラッシュのカード種別版が無い（ルリグトラッシュ版はあった）②「が**いる**かぎり」③「このシグニ**は**アクセされているかぎり」④＜クラス＞側だけ「の」を飲まない regex ⑤エナ条件がレベル前置を受けない ⑥チャーム／アップダウン／下カードの綴り無し。37効果を是正して 796→787。旧履歴は直下。
// 旧・続き548: const BASELINE_HIGH = 796; // 2026-08-18 続き548＝§5d-0 (ii)「選択集合の相互制約」と「盤面状態の条件節」。⭐**parser が regex で捕捉した句を黙って捨てていた**型が2つ＝①`cost.energyTrash` の言い回し5つのうち switch が写していたのは2つだけ（残り3つは捕捉されて破棄）＝「エナゾーンからそれぞれレベルの異なるシグニ３枚をトラッシュに置く」が**同じレベル3枚でも払えた**（7効果）②規則名に「それぞれ名前の異なる」と書きながら制約を出していない規則（`WXK11-047-E3`）。しかも**支払いUIは `size >= count` しか見ておらず型の `selectionConstraint` は完全な死フラグ**だったので、3モーダル共有の純関数（`energyTrashCostSatisfied`／`canAddEnergyTrashIndex`）を新設して同時に実消費させた。あわせて**盤面状態（覚醒/傀儡）の条件節が丸ごと落ちて無条件発火**する3効果を是正（「がある場合」形の規則はあったが「あるかぎり」形＝【常】の activeCondition 経路に無かった）。engine の parity 穴（`effectEngine` のルリグ走査除外に `isPuppet` だけ抜けていた）も同時に閉じた。で 799→796。旧履歴は直下。
// 旧・続き542: const BASELINE_HIGH = 799; // 2026-08-17 続き542＝🏁§6.4 **O-29 完了**（「同じ選択肢を複数回選ぶ」ループ）。⭐**本当の穴は UI が `Set<string>` で選択を持っていたこと**＝engine の `resumeChoose` は最初から `['c1','c1']` を順に実行できた。`ChooseAction.allowRepeat` を足して UI を回数マップへ切り替え、①`WX17-003-E1` を**カード全文を実行時に regex で読む受け皿 STUB**（`CHOOSE_SAME_OPTION_TWICE` / `CONDITIONAL_MULTI_CHOOSE_*`＝O-20 の生き残り。しかも「Nつ**まで**」の upTo が落ちて必ずN回選ばされる過剰実行）から `betChoose`＋`allowRepeat` の構造化 CHOOSE へ ②`WX22-016-E1` の②「このアーツの効果を一度繰り返す」を **`STUB{REPEAT_EFFECT}`（engine ではログだけの無言 no-op）から本体と同じ木へ**。あわせて SEARCH に「（それぞれ）レベル／名前の異なる」の`selectionConstraint` を配線し**6効果の過少（同じレベルを2枚探せる）も是正**。で 800→799。旧履歴は直下。
// 旧・続き541: const BASELINE_HIGH = 800; // 2026-08-17 続き541＝§6.4 **O-25 の (c)(d) を消化**（O-25 は残0クローズ）。在庫を実測すると簿記の「39効果」は**36ヒット/35カードで大半は実装済み**、壊れていたのは別の3クラスだった＝①引用付与のゲート条件を1形（正面パワー）から5形へ（`buildGatedKeywordGrant`）＝**6効果が常時【ランサー】【アサシン】【ダブルクラッシュ】【シャドウ】**を持っていた ②「そのアタックがこのターンN度目の場合」が条件節ごと落ちて**7効果が無条件発火**（`WXK06-033/035-E1` は毎アタックで自分をアップ＝実質もう1回アタックできる）③「このシグニに【チャーム】が付いている場合」が落ち、`WXK07-043-E1` は**条件節の語を付与キーワードとして拾って**`GRANT_KEYWORD{チャーム}` という別物に化けていた。あわせて (c)`SPDi43-05-E2` を **DEFERRED_ で穴を宣言**。で 806→800。旧履歴は直下。// 旧・続き538: const BASELINE_HIGH = 806; // 2026-08-17 続き538＝§6.4 **O-25 の (a)(b) を消化**（(c)(d) は残＝O-25 に据置）。(a)条件節の綴り違い「下に《ディソナアイコン》のカードが**置かれている**場合」が未パースで期間アンカーに掛からず、引用付与が受け皿へ落ちて**ディソナが下に無くても能力が付く**過剰実行だった（WXDi-P13-065-E2）。(b)全文再パースの受け皿から構造化済みの GRANT_EFFECT へ（WXDi-P15-055-E3）。🆕実測で1件＝**WXDi-P03-016-E2 は引用のコスト節が本体に化け、撃つと付与が起きず自分のレベル2シグニが1体ダウンするだけ**だった。で 807→806。旧履歴は直下。// 旧・続き537: const BASELINE_HIGH = 807; // 2026-08-17 続き537＝§6.4 **O-31 完了**。⚠簿記の2件はどちらも**実装済み**だった（在庫実測）＝(a)SPDi43-01-E2 は blocked_actions で相手シグニ【自】を止める（**支払い回避が無い近似**＝原文より強い・§6.4 O-38 へ登録）(b)WXDi-P16-062-E1 は MANUAL で完全表現。代わりに実測で**新規の穴2つ**を消化＝①読点なしの「支払わないかぎり〈X〉」（WXDi-P11-044-E2＝条件も回避も落ちて**払っても落ちる**）②「このシグニを場からトラッシュに置く」に **thisCardOnly が無く自分の他のシグニも選べた**（実測10効果）。で 808→807。旧履歴は直下。
// 旧・続き534: const BASELINE_HIGH = 808; // 2026-08-17 続き534＝§6.4 **O-36 完了**（「(あなた|対戦相手)のターンの場合」の条件持ち上げを **25カードの allowlist から解放**）。allowlist 外に **23効果**あり、条件が丸ごと落ちて**ターンを問わず発火**していた。全5971カードの A/B で影響を実測し、16効果は純粋な条件追加・5効果は表現も改善（うち🔴`WXDi-P03-010-E2` は付与先が **opponent→self** の取り違え是正）。MANUAL 刻印で収穫マージが触れない4効果は live を外科パッチ。連言形「手札がN枚で〜のターンの場合」（`WXK01-040-E1`＝**ノーコストの無条件バニッシュ**だった）も語彙化。で 809→808。旧履歴は直下。
// 旧・続き532: const BASELINE_HIGH = 809; // 2026-08-17 続き532＝§6.4 **O-11 続き**（7件 → 4件）。①**選択数が実行時に決まる CHOOSE**の汎用受け皿 `ChooseAction.countChoose`（`PR-328`＝「この方法で捨てたシグニの枚数と同じ数だけ選ぶ」／`PR-471`＝「相手センタールリグのルリグタイプ1つにつき1つまで」）＝どちらも**カードごと受け皿 STUB に落ちて①②③が1つも実行されない**真 no-op だった。②**キーワード単独の能力ブロック**（【アサシン】【ランサー】【シャドウ】）が句点なしで次のマーカーへ直結する形の分割漏れ＝**後続ブロックが丸ごと欠落**（実測8カード・live 5枚が復活）。③`parseColorFilter` に**無色**（`color:'無'`）。④`WXDi-P07-010-E1` のレベル別4分岐を manualEffects で正表現。で 812→809。旧履歴は直下。
// 旧・続き531: const BASELINE_HIGH = 812; // 2026-08-17 続き531＝§6.4 **O-11**（17→13）。①`fusedLookPickSentence` が**読点の無い「N枚公開して」形**を受けず pick と残りの行き先が丸ごと消えていた穴（`WXK05-005-E1`）②「その中から**好きな枚数の**〈色〉のシグニを場に出し」＝**枚数語が名詞句の前に来る**記述子（従来は「すべての＜クラス＞の」だけ）③畳み込み経路に `dest==='field'` の分岐が無く**「場に出す」が黙って「手札に加える」**になっていた④【エナチャージN】ショートハンドの catch-all が**後続節を丸ごと飲む**穴（`WXDi-CP02-058-E1`）⑤束ねた任意コストの受け皿 `OPTIONAL_COST{selfTrash}` 新設（`WX20-069-E1` の手札3枚捨てが踏み倒されていた）⑥汎用の選択数上書き `conditionChoose`（engine がカード全文を再パースする `CONDITIONAL_MULTI_CHOOSE_BY_CENTER` の解体・live 11効果）⑦`NAME_BAN` に `duration:'TURN'`（原文「このターン」がゲーム中の封じに化けていた）⑧結果ゲート内の「それと同じレベル」（`WXK10-009-E1`③＝相手シグニが全員ダウンしていた）で 816→812。⚠**較正もセットで入れた**＝`conditionChoose` は `betChoose` と同じく `CONDITIONAL` では表せないので、「代わりに」節と条件節の extraOk 両方に `stripConditionChooseClause` を足さないと**正しく表現した札が高シグナルへ落ちる**（+6 を実測して塞いだ）。旧履歴は直下。
// 旧・続き530b: const BASELINE_HIGH = 816; // 2026-08-17 続き530b＝§6.4 **O-35 続き**（4→3）。コスト支払い枚数のゲート「この方法でカードをN枚以上トラッシュに置いた場合」を `COST_TRASHED_MATCHES{minCount}` で実装（+ ルリグ【起】経路に `last_cost_trashed_cards` の記録が**無かった**穴を BattleScreen で塞ぐ）。`WX25-CP1-020-E2`（ライフ→エナが一度も起きない無言 no-op）と `WXDi-P16-012-E3`（エナ0枚でもライフが増える過剰実行）を是正して 817→816。旧履歴は直下。
// 旧・続き530: const BASELINE_HIGH = 817; // 2026-08-17 続き530＝§6.4 **O-35 続き**（5→4）。`parseSentencePart1` の「トラッシュに置く（直接除去）」フォールバックが**間に挟まる目的語を無視**して `TRASH{SIGNI opponent}` を返していた穴（live 3効果＝`WXK03-080-E1`／`WXK03-081-E1`／`WXEX1-41-E2`＝【出】でノーコストの相手シグニ除去）を、正準形 `SELECT_TARGET_ONLY→STORE→TRASH{DECK_CARD}`＋帰結の `targetsStored` 束縛へ移して 818→817。旧履歴は直下。
// 旧・続き529: const BASELINE_HIGH = 818; // 2026-08-17 続き529＝§6.4 **O-35 続き**。817→818 の **+1 は退化ではなく可視化**＝`WXK05-005-E1` の受け皿 STUB（1文目の無言 no-op）を解体した結果、**その効果が STUB バケツを出て高シグナル側へ昇格**した（続き522 と同型）。⚠**残っているのは本物の穴**＝同カードの「デッキの上からカードを５枚公開してその中から好きな枚数の緑のシグニを場に出し、残りをトラッシュに置く」が連用形チェーンで丸ごと脱落したまま（`LOOK_AND_REORDER` にすら届かず action に存在しない）。旧履歴は直下。
// 旧・続き527: const BASELINE_HIGH = 817; // 2026-08-17 続き527＝§6.4 **O-35（`CONDITIONAL_POWER_BONUS` の解体）**。「デッキの一番上を公開→そのカードが〈X〉の場合」ビルダーが `cardType:'シグニ'` を**焼き付けて**いた穴を塞ぎ（スペル／＜C＞単独／裸の色／アイコン／レベルパリティ／否定形）、あわせて【常】の「すべてのシグニが〈色〉であるかぎり」を`ALL_FIELD_SIGNI_MATCH` の ActiveCondition として実装した結果 818→817。旧履歴は直下。
// 旧・続き526: const BASELINE_HIGH = 818; // 2026-08-17 続き526＝§6.4 **O-11 BANISH 脱落クラスタ**。`WX21-006-E1` の条件語彙実装と stale live の同期で 819→818。旧履歴は直下。
// 旧・続き525: const BASELINE_HIGH = 819; // 2026-08-17 続き525＝§6.4 **O-11 の「連用形チェーンで先頭節が落ちる」形**。`WXDi-P12-002-E1` の「対戦相手のすべてのシグニをバニッシュし」等が live に載って 820→819。旧履歴は直下。
// 旧・続き522: const BASELINE_HIGH = 820; // 2026-08-17 続き522＝§6.4 **O-11 の可変枚数コスト**。「手札から〈X〉を好きな枚数/N枚まで捨てる」を bare `OPTIONAL_COST`（真 no-op）から正準形 `TRASH{HAND_CARD, count:'ALL'|N, upToCount}` へ移した結果、**その効果が STUB バケツを出て高シグナル側へ昇格**した（+3／うち −1 は「同じレベル」限定を汎用化した分の回収）。⚠**残る +2（`WDA-F02-07-E1`／`WX24-P2-036-E1`）は本物の穴**＝「捨てた札**ごとに**同じレベルの相手シグニを対応づける」ペア付け機構が無く、**過剰にしないため対象数を1に据え置いた**（数量比例が未表現）。機構が入ったら 818 へ下がる見込み。旧履歴は直下。
// 旧・続き520: BASELINE_HIGH = 819 // 2026-08-16 続き520＝§6.4 **O-11 の実装穴を6件消化**。デッキサーチの行き先語彙（【トラップ】設置／【アクセ】付け）を parser へ足し、条件節つき連用形チェーンの脱落を補完した結果、これまで `SHUFFLE_DECK` だけに潰れていた文の語彙（探す／設置する／アクセにする）が live に載って 823→819。旧履歴は直下。
// 旧・続き503: BASELINE_HIGH = 823 // 2026-08-16 続き503＝§6.4 **O-28（キーワード綴りのゴミ 残0）**。全角【Ｓランサー】→半角 `Sランサー` の正準化（26効果）と、引用【常】の文がまるごと keyword に入っていた5効果の是正で live に語彙が載った分 825→823。旧履歴は直下。
// 旧・続き500: BASELINE_HIGH = 825 // 2026-08-16 続き500＝§6.4 **O-34（明示 defer 5件の解体）**。5件の機構実装（付随物剥がし／サーチ札の使用or破棄／デッキ内レベル上書きの読み手／自ルリグ色スケール／宣言アイコン判定）で live に語彙が載ったぶん 826→825。旧履歴は直下。
// 旧・続き499: BASELINE_HIGH = 826 // 2026-08-15 続き499＝§6.4 **O-4（UNKNOWN 残0）**。引用付与の漏出・選択肢の脱落・入れ子引用の切断を是正し、実装で置き換えた効果が STUB バケツから高シグナル側へ移る分を差し引いて 830→826。旧履歴は直下。
// 旧・続き496: BASELINE_HIGH = 830 // 2026-08-15 続き496＝§6.4 O-31。「対戦相手が〈コスト〉を支払わないかぎり、X」の回避クローズを復元した3効果（`WXDi-P05-023-E1/E2`／`WXDi-P07-007-E3`）のうち、支払い語彙が live に載ったぶんで高シグナル欠落が1件減った。831→830。旧履歴は直下。
// 旧・続き485: BASELINE_HIGH = 831 // 2026-08-15 続き485＝§6.4 O-19／O-25。**引用能力の付与が即時実行へ平坦化していた**形を parser 規則1本（`GRANT_EFFECT{thisCardOnly}`）で構造化した結果、引用の中身（「対戦相手のシグニ１体を対象とし…」等）が**外側の効果の語彙として数えられなくなった**＝高シグナル欠落が2件減った（9カード採用）。833→831。旧履歴は直下。
// 旧・続き484: BASELINE_HIGH = 833 // 2026-08-15 続き484＝§6.4 O-22(a)/O-24 の是正で +2。⚠**両方とも既知の良性クラス**＝「代わりに－N」の置換を **加算モデル**（base の POWER_MODIFY ＋ 差分の `POWER_MODIFY{targetsLastProcessed}`）で書くため、原文の**合計値**（`WX07-031-BURST` の 20000／`WX08-032-BURST` の 15000）が JSON に literal で現れず「数値不一致」節が拾う。先行の同型（`WX25-P2-102/107/109`／`WX15-027-E1`／`WX15-040-BURST`）も同じ理由で既にベースラインに入っている＝**実質は 831 据置**。この2効果は STUB 格納（＝別バケット）から高シグナル側へ移っただけで、挙動は**恒久 no-op → 原文どおりの合計値**へ是正されている。831→833。旧履歴は直下。
// 旧・続き458: BASELINE_HIGH = 831 // 2026-08-13 続き458＝§6.4 O-17＝能力喪失の対象軸2件（WXK05-010-E2 のキー対象取り違え／SPDi47-01-E2 の領域跨ぎ count:1 過少）と WX24-P4-013-E3 のレベル等値脱落を是正。832→831。旧履歴は直下。
// 旧・続き452: BASELINE_HIGH = 832 // 2026-08-13 続き452＝§6.4 O-2＝SEARCH の相手応答ルーティングを新設し、「対戦相手は自分のデッキの上からN枚（見て／公開して）その中から…」の3効果（WXEX2-84-E2／WXDi-P01-026-E1／SP38-006-E1-G2）を defer 解除。pending に deckOwner（誰のデッキか）と opponentResponds（誰が選ぶか）を分離して持たせ、BattleScreen の応答者判定を pendingRespondsOpponent 1本へ集約。833→832。旧履歴は直下。
// 旧・続き450: 2026-08-12 §6.4 続き450＝「次のターンの間」の場レベル継続効果予約をキーワード／パワー共通で機構化。filter・ゾーン・動的正面チャーム条件・二重期間を保持し、8効果を採用。835→833。旧履歴は直下。
// 旧・続き449: シグニの「場所を入れ替える」を13効果で機構化。843→835。
// 旧・続き446: 2026-08-12 §6.4 続き446＝「【出】能力は発動しない」が engine 未参照の死アクション `BLOCK_ACTION{ON_PLAY_ABILITY}` のままで10効果が恒久 no-op（＝抑止されず【出】が発動する過剰実行）だったのを機構化。群A5件は `REARRANGE_SIGNI` が場内交換のみで新規配置を作らないと実測して死ブロック除去のみ／群B2件は PlayerState ターンフラグ＋ON_PLAY funnel／群C3件は CONTINUOUS 宣言走査（印字＋付与2ストア）＋レベル限定。845→843。旧履歴は直下。
// 旧・続き445: `STUB{REVEAL_PICK_PLAY}`（枚数/ピック/フィルタ/行き先/所有者が全部ハードコードの実行時原文再parse）を live 11→0。845 据置。
// 旧・続き444: デッキ公開の停止条件・行き先を `REVEAL_UNTIL` へ構造化。845 据置。
// 旧・続き443: §6.4 裸 REVEAL_AND_PICK 族6効果を原文どおり構造化し、万能サーチ化を解消。846→845。
// 旧・続き441: `$ref` が engine の一部経路で黙って0へ潰れていた6効果と、関連するゾーン・filter・2軸取り違えを是正。847→846。
/*
// 続き441 で置き換え。
const BASELINE_HIGH = 847; // 2026-08-11 「この方法で処理した枚数」4効果を実働化。A3/A5 の欠落解消と A2 の SEARCH 検出増を差し引き 848→847。
// 続き388: 【ドリームチーム】3体・合計3色の印刷済み使用条件25効果を忠実化し、904→901。
const BASELINE_HIGH = 848; // 2026-08-11 【マジックボックス】設置欠落3件（WX24-P3-067/070/072-E1）を REVEAL_AND_PICK{pickUpTo:true,then:PLACE_MAGIC_BOX,remainder:deck/bottom} へ是正し、resumeSearch に lastProcessedCards を渡して対話 continuation を保つ専用分岐を追加。851→848。旧: 2026-08-11 §6.4 UNKNOWN 消化 第6バッチ（続き437）＝「デッキを見る/公開する→振り分け→残りをデッキの一番下へ」の記述子変形2件を parser で是正。①WX21-028-E1＝「その中から**すべての**＜天使＞のシグニをエナゾーンに置き」＝**枚数語が名詞より前（すべての）**のため parseRevealPickDescriptor が解けず、**公開するだけで振り分けが丸ごと落ちていた**（＝出しても何も起きない no-op）。②WDK13-022-E1＝**枚数が動的参照**（「この方法でトラッシュに置いたシグニのレベルと同じ枚数」）で同じく脱落。⭐engine は owner／revealCount の ref 解決／pickCount:ALL／generic な then 適用を**既に備えており**、新 action 型・新 timing・新 engine 分岐ゼロの**parser 専業**で着地した（消費側を先に読んで確定＝CODEX_GUIDE §5-2）。UNKNOWN 30→28ノード・29→27カード。852→851。⚠同バッチの WXK07-034-E1②（「N枚めくれるまで」＝停止条件つき公開）／WD23-024-E-E1（SEARCH→shuffle→デッキトップ）／SP38-006-E1（**選ぶのも対戦相手**＝picker が相手へ回らない）は **engine 側が未対応と実測して据置**し、非採用を golden で固定した。旧: 旧: 2026-08-11 §6.4 UNKNOWN 消化（続き434）＝**任意コストが UNKNOWN に落ちて「タダで本体が撃てる」形**を3件是正。①手札の〈種別〉指定（「手札から**スペル**を1枚捨ててもよい」）が規則に無く、`WX24-P1-065-E1`② は**コストなしで相手の手札を落として**いた ②「このシグニの下から＜X＞のカードをN枚トラッシュに置いてもよい」は**枚数語の位置2通り＋クラス限定**で落ち、`WX25-CP1-091-E2` が**タダで毎ターンエナチャージ**していた ③エナ送りが `parseSigniTarget` を通しておらず「ダウン状態の」が UNKNOWN・「同じレベル」も脱落（教訓 (i) の再来）。854→852。旧: 2026-08-10 §6.4「代わりにそれを〜」の**対象プロパティ条件**（第2波）＝条件が「選んだ1体の状態」に依存する形。除去系は正準形 `SELECT_TARGET_ONLY→STORE_LAST_PROCESSED_TARGETS→CONDITIONAL{LAST_PROCESSED_MATCHES,…targetsStored}` へ（`WX09-Re01-E2`＝**自分の凍結シグニをバニッシュ**していた実バグ／`WXDi-P07-036-E1`）。POWER_MODIFY は**加算モデル**（base＋差分・`targetsLastProcessed`）へ＝else 置換にすると `LAST_PROCESSED_MATCHES` が対象選択前に評価され**常に偽＝恒久 no-op** になるため。⚠この加算モデルは原文の合計値（－12000）を JSON に literal で持たないので「数値不一致」検出に **+2件**（`WX15-027-E1`／`WX15-040-BURST`）出る＝**既知の良性クラス**（先行の `WX25-P2-102/107/109` と同じ）。実質は 857→855 相当。旧: 2026-08-10 §6.4「代わりにそれを〜」＝**同一対象への動詞昇格**を parser の畳み込みで系統実装。従来はこの文型が丸ごと別ステップとして残り、主語のない「それを〜する」が `owner:self` へ反転して**自分のシグニをバニッシュ/バウンス**していた（`WX08-028-BURST`／`WXDi-CP01-026-E1`）。併せて条件語彙3本（`THIS_CARD_HAS_UNDER.minCount`／スペルN種類／場の色N種類）と `LIFE_COMPARE_OPP lte` を追加し、脱落していたゲート（`WXK08-030`の下2枚・`WXEX1-38`のスペル3種類・`WXK11-057`の色2種類＝いずれも**無条件バニッシュ**の過剰効果）を復旧。860→857。旧: 2026-08-10 §6.4 続き417＝任意性脱落の残クラスタを機構ごと消化（`OPTIONAL_ACTIVATE` 前置／`OPTIONAL_TRASH_SELF` 挿入／`MILL{optional}` 化／新設 `fieldDown`・`underAnySigniTrash.fromThis`）。`MANDATORY_SUSPICIOUS` 35→2。旧: 2026-08-10 §6.4 続き416＝「〈手札を捨て〉てもよい。そうした場合、…」の**任意性脱落**を parser 規則1本で系統是正（`applyOptionalHandDiscardCost`）。素の `TRASH{HAND_CARD}` を正準形 `STUB{OPTIONAL_COST,handDiscard}` へ＝**支払い枝は等価・スキップ枝が増えるだけ**。107カード採用＋live 直編集9件で 877→868。旧: 2026-08-10 §6.4 UNKNOWN 消化＝「その中から＜X＞のシグニN枚を場に出し、残りを好きな順番でデッキの一番下に置く」を `REVEAL_AND_PICK{then:ADD_TO_FIELD}` へ構造化（SP27-004-E1/E2・WX14-046-E1）。⚠`parseRevealPickDescriptor` は最初から `dest:'field'` を解けていたのに `makeRevealPickStub` が `'hand'` へ落としており、**「場に出す」が黙って「手札に加える」になる潜在バグ**だった。880→877。旧: 2026-08-09 §6.3 E-2 第3波＝多重アクセ機構（`WX20-028`）。死語彙 `BLOCK_ACTION{ACCE_LIMIT_99/_2}`（src に消費実装0件）を既存 `STUB{MULTI_ACCE_LIMIT}` へ寄せ、collector を「上限N／ALL／旧値なし=2」を運べる形に拡張。`signi_acce` を `(string[]|null)[]` へ移行して「3枚以上アクセ」を表現可能にし、`WX20-028-E2` の真no-op STUB を条件つき一括トラッシュへ実装。検証側で同じ死語彙だった `WX16-031`（上限2）・`WXK04-053`（好きな枚数）の held 増分2件も原文照合のうえ採用して882→880。旧: 2026-08-09 §6.3 C 第3波＝効果内捨て／起動コスト discardAll／エナ配置の結果条件を11効果へ復旧し、A7のレベル比例ミル・チーム条件とA1の幻覚色filterも是正して889→882。旧: 2026-08-09 続き395＝「この方法で公開した／手札に加えた」後段条件を11効果へ復旧して890→889。⚠この家族は前段が lastProcessedCards を書く条件が第1波と違う（REVEAL_AND_PICK は recordRevealed オプトイン・LOOK_AND_REORDER は resume 側で記録）ため、条件だけ足すと恒久 no-op になる。旧: 2026-08-09 続き394＝効果内トラッシュ後の結果条件を11効果へ復旧して897→890。旧履歴は直下。
/*
const BASELINE_HIGH = 897; // 2026-08-09 続き392＝WXDi-P09-002-E1 の完全 no-op を FIELD_LRIG_COLOR_COUNT＋相手全シグニのデッキトップ移動へ復旧して898→897。旧: 2026-08-09 続き391＝POWER_MODIFY_PER_FIELD の CONTINUOUS 経路を11効果で実働化し、WX08-035-E1 の hasCrossIcon 脱落を是正して899→898。旧: 2026-08-09 続き390＝引用付与【自】5効果を即時実行から GRANT_LRIG_ABILITY{ON_ATTACK_LRIG} へ修正し、900→899。旧: 2026-08-09 続き389＝【使用条件】【チーム】＜X＞＆全員レベル１以上（母集団9枚）を既存型 AND[LRIG_TEAM_COUNT{gte,3}, LRIG_LEVEL{gte,1}] で条件化し5効果を採用（action が退化する4枚は live 温存）。⚠チーム名は CSV Team 列の実在値へ正規化（WXDi-D01-011 の原文は半角中黒 U+FF65 で、そのまま入れると includes が外れ永久に撃てない）。検証側で WXDi-D04-011-E1 の action を実装済み STUB GRANT_QUOTED_ABILITY へ復元（raw の UNKNOWN 化は退化）＝これで 901→900。旧: 2026-08-09 続き388＝【使用条件】【ドリームチーム】合計３種類以上の色（母集団34枚）を既存型 FIELD_LRIG_COLOR_COUNT{gte,3,minLrigs:3} で条件化し、25効果を採用（action が STUB/UNKNOWN へ退化する7枚は live 温存＝held 据置）。あわせて WXDi-P16-001A-E1 の action:UNKNOWN を宣言 STUB CHECK_ZONE_FLIP_FREE_GROW へ差し替え、live の parseStatus:"UNKNOWN" を再び 0 にした。904→901。旧: 2026-08-09 続き387＝ピースの印刷済み【使用条件】が本文へ直結する15効果を先頭節テーブルで condition へ持ち上げ、条件テキスト由来の色混入／偽キーワード等も除去。909→904。旧: 2026-08-08 §6.3 J-4「フェイズ／アタック終了 timing」＝`ON_ATTACK_PHASE_END`／`ON_ATTACK_END` を新設し、`timing:[]` で停止していた最後の2効果を実働化（**§6.3 J 完了**）。あわせて `SIGNI_LEFT_FIELD_THIS_ATTACK_PHASE` 条件と `signi_left_field_this_attack_phase` 追跡を新設し、`WX24-P2-075-E1` の「そのアタックフェイズの間に＜遊具＞が場を離れていた場合」（丸ごと脱落＝無条件発火）を是正。⚠timing 配線で**実際に発動する**ようになったため、action 側の既存誤 parse 2件も同時に是正（`WXK11-018-E2` の `thisCardOnly`→`levelLtSelf`／`WX24-P2-075-E1` の無関係 STUB `LRIG_UNDER_CARD_OP`→`TRANSFER_TO_DECK{bottom}`）。911→910。旧: 2026-08-08 §6.3 K＝`manualEffects.ts` を直しても live JSON に届かない死角（`build:effects` は live 側 `parseStatus:MANUAL` を不可侵にするが `mergeManualEffects` の出力も MANUAL なので同じ網に掛かる）を計器化（`scripts/census/censusManualDrift.ts`）し、**manual 側が新しいと確認できた 37 効果を live へ同期**。内訳＝`live_UNKNOWN解消` 5件（`WX24-P3-069`／`WX24-P3-036`／`WX15-067`／`WXDi-P05-006`／`WXDi-P13-003A`＝engine 実装済みなのにlive が `UNKNOWN` のまま死んでいた）＋ git 履歴で manual が後と判定した 32 件。あわせて `manualEffects.ts` 側の timing 退化2件（`WX16-023-E1`／`WXK10-008-E1` が CSV の Timing 列より狭い `["ATTACK"]`）を source of truth 側で是正。915→911。旧: 2026-08-08 §6.3 J-5「単発」＝`ON_COIN_GAINED` を新設（既存 `ON_COIN_PAID` の逆方向）。coins の増加を効果解決の中央 diff ＋ グロウ／アシストグロウ／CPU グロウの各獲得サイトで検出し、`SP27-007-E1`「あなたか対戦相手が《コインアイコン》を得たとき」を実働化。あわせて `WXDi-P11-010B-E1`（両面ルリグ反転）に既存 `ON_LRIG_FLIP` を配線し、**stub/collector/golden すべて実装済みなのに live JSON だけが陳腐化して機構全体が死んでいた夢限-Q- を復旧**（A面 `UNKNOWN`→`MUGEN_Q_RESET_AND_FLIP` / B面 `timing:[]`→`ON_LRIG_FLIP`）。916→915。旧: 2026-08-08 §6.3 J-2「付与・離脱イベント」機構＝原文が【自】なのにそのイベントを検出する collector が engine に無く `timing:[]` で安全停止していた4効果を実装（`ON_ACCE_TO_TRASH`／`ON_SOUL_ATTACHED`／`ON_CARD_ATTACHED` の3 timing を新設し、`boardDiff` の set-diff detector＋`triggerCollect` の collector＋`BattleScreen` の中央diff配線を通した）。あわせて `THIS_CARD_HAS_ATTACHED` 条件を新設し、「このシグニにカードが付いている場合」が丸ごと落ちて無条件【ランサー】だった `WXK10-049-E2` を是正。919→916。旧: 2026-08-08 §5d-0(ii) 機構ギャップ＝ブロッカーが関数名まで特定済みだった7効果を実装（続き377n）。(a) `execAttachCharm` の複数ペア対応（`charmSrc.deck.slice(0,1)` と `charmCands[0]×toCands[0]` で**1組しか処理しない**＝「カードN枚まで×シグニN体まで」が常に1組の過小実行）4効果／(b) `execGrantKeyword` の `upToCount` 尊重（`selectOrInteract` 第3引数が `false` ハードコードで**上限を書いても死にフラグ**）2効果／(c) `classMatchesDiscardSigni` を `execRevealAndPick` へ配線（`resolveDiscardLevelFilter` を通していなかった）1効果。あわせて parser 側で `signiClauseTargetSpec`／`signiClausePowerFilter` を新設し、「あなたの〈修飾〉シグニをN体まで対象とし」の**所有者・体数・上限・パワー条件**を対象名詞句そのものから取る（`owner:"any"` は engine で `tgtOwner="opponent"` に解決される＝**あなたのシグニへの付与が相手のシグニに付いていた** 13効果）。932→924。旧: 2026-08-08 Opusタスク12(cxiv) 引用付与の内側の「正面のシグニのパワーがN以下であるかぎり」＝引用文が丸ごと `GRANT_KEYWORD.keyword` に流れ込んでいた2枚を**対象宣言＋引用付与**へ組み替えて −1（`WXDi-P14-065-E1`）。旧: 2026-08-08 Opusタスク12(cxiii) 多段閾値の【常】＝**1文を効果2本に割った分の増分6**（`WXEX1-33-E2b`／`WXK02-038-E1b`／`WXK10-035-E1b`／`WXK10-036-E1b`／`WX09-019-E4`／`WX09-019-E5`）。本計器は効果ごとに**カードの原文ブロック全体**と語彙照合するので、1文を閾値ごとに分割すると**兄弟効果側の語彙を「欠落」と数える**＝既存の `WXDi-P05-076-E1b` / `WX20-038-E1b,E1c` と同じ既知の偽陽性。追加ID6件・削除0件を機械diffで確認済み（既存927件の判定は1件も動いていない）。旧: 2026-08-08 §5d-0(iv) 計器較正 第4バッチ＝「Nまで」52効果／「代わりに」38効果をlive JSONと全数照合。実装変更なしで、置換をaction自体が内包する3語彙を残渣チェック付きで較正：`COST_SUBSTITUTE` 2／`BANISH_SUBSTITUTE{substituteCost.lifeCrash}` 1／`CHOOSE.recollectArts` 1＝置換38→34、全体936→933（recollect 1件は別クラスタにも残るため全体差0）。「Nまで」は上限スロット不足または別残渣のため52据置。型名一括免除なし、原文の色・枚数・向き・owner/filter/activeCondition/optionalを節ごとに照合。旧: 2026-08-08 §5d-0(iv) 計器較正 第3バッチ＝条件節258効果をlive JSONと全数照合し、条件をaction自体が内包する5語彙を残渣チェック付きで較正。`BANISH_REDIRECT` 14／`BANISH_SUBSTITUTE` 2／`CHARM_PROTECTION` 1／`POWER_FLIP` 1／全色コスト付き `FORCE_END_TURN` 1＝条件節258→239（−19）、全体953→936（−17。power0 redirect 2件は別の「パワー閾値」クラスタに残存）。型名の一括免除はせず owner/count/filter/bySource/duration/cost を節ごとに照合し、`WX24-P4-050-E2` の「次に・このシグニの効果によって」欠落、`WXDi-P16-063-E1` の別条件、既知のfilter残渣4件は高シグナル維持。953→936。旧: 2026-08-08 §5d-0(i) 第16バッチ＝**左右のシグニゾーン（`zoneSide` / `IS_SELF_IN_SIDE_ZONE`）機構の新設**。`centerZoneOnly` / `IS_SELF_IN_CENTER_ZONE` はあるのに**左右の兄弟が無く**、左右を指す全効果が限定ごと落ちて過剰発火していた（型＋engine 3箇所＋evalCondition＋parser 4入口＋逆翻訳）。あわせて①**付与側のゾーン限定は中央すら落ちていた**（`GRANT_KEYWORD` に中央/左右の枝が無く既定の `owner:"any"/count:1` へ潰れる＝6効果）②🔴「〔種別〕の効果によって**バニッシュ**されない」を `from:["シグニ"]` と書くと `collectEffectImmuneSigni` の「シグニの効果を何であれ受けない」になり**原文より広い過剰保護**＝正しくは `from:["BANISH"]`＋`bySourceType`（live 10枚は既に正しく parser だけが退化）。957→953。旧: // 2026-08-07 §5d-0(iv) 第15バッチ＝**`_partial_fresh` 行列の parser 側を直す**。行列に居座る効果は「live には正しい形があるのに parser だけが退化している」ので、**parser を直すと live と一致して行列から落ち、以後の改善も自動で届く**（効果単位マージ）。①「（あなた|対戦相手）のエナゾーンにあるカードがN枚（以上|以下）であるかぎり」＝旧規則は「あなたの」「N枚以上」「あるかぎり」の**1形だけ**を見ており、所有者・不等号・語尾の変種が素通り＝条件が無言で落ちて**無条件発火**（4効果。「相手のエナが少ないときだけ強くなる」札が常時強かった）。②🔴「〔X〕以外の効果を受けない」＝素の `t.includes("アーツ")` 判定が `from:["アーツ"]`＝「アーツの効果**だけ**受けない」と読み、**保護範囲が原文とちょうど反対**だった（2効果）。⚠「**自身**以外」は sourceType の語彙が無いので触らない。960→957。旧: 2026-08-07 §5d-0(iv) 第14バッチ＝**収穫マージを「カード単位温存」から「効果単位温存」へ**。`buildEffectsJson.ts` は「カード内に MANUAL/PARTIAL が1つでもあればカード丸ごと温存」だったため、**同じカードの AUTO 効果に対する parser 改善が永久に live へ届かなかった**（実測 584カードがこのバケツ）。①MANUAL/PARTIAL の効果は不可侵 ②残りは `isPureSuperset` を**個別に**通ったものだけ採る、へ変更＝**41カード/43効果を自動収穫**（`PR-457-E1` のコスト脱落・`activeCondition` 脱落・`optional:true` 脱落などが復活）。あわせて「混在カードで superset ではない差分」を `docs/generated/_partial_fresh.json` へ出す**第2のレビュー行列**を新設し、39効果を原文照合して **27件採用／12件は live のほうが正しいので不採用**。972→960。旧: 2026-08-07 §5d-0(iv) 第13バッチ＝**stale live の刈り取り完了**。held 189枚のうち census 高シグナルに当たる **38カード/40効果を全件原文照合**し、36カードを `heldReview --adopt`、1効果（`WXDi-P06-011-E3`）を外科的に採用。**⚠2カードは held のほうが退化していたので採らなかった**＝`WXDi-P06-011-E1`（原文「**対戦相手は**【エナチャージ１】をしてもよい」なのに held が `owner:"self"`）／`WXK06-048-E1`（原文「**それが**バニッシュされる場合」＝同一対象なのに held が `targetsLastProcessed` を落とす）。後者は **`manualEffects.ts` の MANUAL 定義が live より古い**（live 側だけ手で直っていた）逆パターンだったので**ソース側に `targetsLastProcessed` を追記**して held を解消した。**これで census 高シグナルに当たる held は 0**。1000→972。旧: 2026-08-07 §5d-0(i) 第12バッチ＝**live 焼き付き（stale live）の一括解消**。`build:effects` は**非破壊の収穫マージ**なので、parser が後から正しくなっても live JSON の古い値は上書きされない＝**parser は直っているのに census には過剰効果として残り続ける**在庫が溜まる。census 高シグナル 1030件を fresh と全件突き合わせ、①fresh のほうが語彙キーを多く持つ 30効果を**外科的に**採用（MANUAL の live は触らない）②held から census 高シグナルに当たる8カードを原文照合のうえ採用。典型は `GRANT_KEYWORD{keyword:"使用条件"}`＝【使用条件】の前置きをキーワード付与と誤解した古い形が**本文の効果を丸ごと食っていた**もの（CHOOSE／GROW_COST_REDUCTION／LRIG_COLOR 条件などが復活）。⚠**簡易 fresh ダンプ（parseCardEffects を直接呼ぶ自作スクリプト）は post-pass 依存の効果を取りこぼす**＝`applyLrigColorBatch5` 等が `_sourceTextLog` を参照するため、`WXDi-P15-089-E1` の `colorNotMatchesLrig` が落ちて golden のトリップワイヤが鳴った（`npm run build:effects` を通せば復活）。**採用の正は build:effects。**1030→1000。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第11バッチ＝被覆マトリクス `cardClass × (filter無)`（miss 33／has 83★★）を全数分類。**真の穴は「ON_ATTACK_SIGNI の味方側トリガー主語」**で、修飾語の抽出が「クラスのみ」「パワーのみ」「色のみ」の**3本の別 regex に分かれており、修飾が2つ以上（パワー＋クラス等）だとどれにも当たらず既定 `self` へ潰れて**いた＝①watcher 自身のアタックでしか発火しない過小実行、かつ②その自身に対して主語の限定（パワー10000以上等）が一切効かない、という二重のズレ（8効果）。`parseAllyAttackSubject` へ統合し修飾を順不同で取る＋**未知の修飾語が1文字でも残れば null＝配線しない**という安全弁を構造化（【ソウル】が付いている＝盤面状態で語彙が無い1件は据置）。あわせて engine 側の**同居バグ**＝BattleScreen のアタッカー自身経路が triggerFilter を素の `matchesFilter` へ丸ごと渡しており、`matchesFilter` は `excludeSelf` を見ないため「あなたの**他の**〜シグニがアタックしたとき」が自身のアタックでも発火していた（3効果）＝pure ヘルパー `attackerSelfTriggerFilterOk` に集約。同時に計器較正＝`triggerCondition` の `*Story` 系（`banishedSourceStory`／`accedHostStory` 等＝原因カード/host のクラス限定）を `cardClass` の配線済みキーに追加（誤検出3件）。1032→1030。旧: 2026-08-07 第10バッチ＝被覆マトリクス `cardClass × POWER_MODIFY{SIGNI}`（miss 16／has 159★★）。**「すべての」は修飾語の前にも来る**（「あなたの**すべての**＜地獣＞のシグニのパワーを＋3000」）のに `(?:すべての)?` が修飾語群の**後ろ**にしか無く、この語順だと分岐条件ごと外れて既定の `{SIGNI, owner:"any", count:1}` へ潰れていた＝**味方全体バフが「どちらかのシグニ1体」**に化け、しかも owner:any なので**相手のシグニにも撃てた**（9効果）。⚠同型15効果が動いたが**6件は live が MANUAL で既に正しかった**＝**A/B の件数と実際に直った件数は違う**（MANUAL 側は据置）。あわせて続き376d 第4バッチで「held に別系統の改善が同居」として据置していた3枚（`WX24-P4-079`／`WXK09-080`／`WXDi-CP02-063`）を原文照合のうえ採用＝「**このシグニは**【X】を得る」の `thisCardOnly` 脱落（＝別のシグニに付与できる過剰対象化）も同時に解消。同時に計器較正＝`cardClass` の原文正規表現が条件節・コスト軽減用法（「＜X＞のシグニが**ある場合**／**あるかぎり**」「＜X＞のシグニ**１体につき**《赤×1》減る」）を拾っており miss 116→98。1041→1032。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第9バッチ＝被覆マトリクス `levelRange × SIGNI[filter]`（miss 22／has 138★★）。「対戦相手の**レベルN以下の**シグニ１体を対象とし、それをデッキの一番上／一番下に置く」でレベル限定が丸ごと落ち、**どのレベルのシグニでもデッキへ送れる**過剰効果だった（8効果）。⚠miss 22 のうち**本物は8件**で残り14件は**ルリグのレベル条件・使用条件・【ビート】コスト**のクロス計上＝`signiClauseLevelFilter`（対象名詞句に隣接するレベルだけ）を新設して分離した。同時に計器較正＝`censusWiring.ts` の `levelRange` 原文正規表現が名詞に係らない形（「センタールリグが**レベル４以上**であるかぎり／の場合」「【チーム】全員レベルN以上」）まで拾っており、miss 79 のうち 38件がこれだった（`levelRange × GRANT_KEYWORD{SIGNI}` の miss 9 は**9件すべて**）＝名詞（シグニ/カード/スペル/ルリグ/レゾナ）に係る形に限定。1048→1041。⚠**第8バッチ（続き377c・アイコン系17効果）は census が1も動かなかった**ので BASELINE は据置だった＝**census の増減で成果を測らない**。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第7バッチ＝被覆マトリクス `noGuard × TRASH_CARD[filter]`（miss 7／has 61★★）。《ガードアイコン》限定を落としていた入口が3つ（トラッシュ→デッキ+シャッフル／トラッシュ→デッキの一番上／相手手札の開示ハンデス）＋逆方向の `hasGuard` 1件＝12効果。さらに**同じビルダーの構造バグ**を発見＝「トラッシュから…デッキの一番下に置く」の source が `SIGNI`（場のシグニ）のままで、owner も全文の「対戦相手」で決めていたため `WX06-001-E2`「対戦相手のシグニ１体を対象とし、**あなたの**トラッシュから＜天使＞のシグニ７枚を…」が**相手の場のシグニを1体デッキへ送る**別物になっていた（実測19効果。正準形は同文型の13効果が既に持つ TRASH_CARD 形＝名指し表 DISTINCT_SOURCE_FIX_BATCH5C でやっていたことのビルダー一般化）。枚数も「N体」しか見ておらず「N枚（まで）」が全部 count:1 へ潰れる過小実行だった（8効果）。engine 側も `TRANSFER_TO_DECK{TRASH_CARD}` が `upToCount` を無視して強制 N 枚だったのでセットで配線。1053→1048。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第6バッチ＝`hasOtherSelfSigniNoun`（「他の」）ゲートの棚卸し。「すべてのシグニをバニッシュ」ビルダーが owner も filter も**文全体**から取っており（全文スキャン禁止違反）、①レベル/レベル奇偶/《ライズアイコン》の限定が丸ごと落ちて**相手シグニ全体を消す過剰効果**（WX11-050-E2「レベル１以下の」／WXDi-CP02-042-E1「レベル３以上の」／WXK03-028-BURST「レベルが奇数の」／WXEX1-08-E3「《ライズアイコン》を持たない」）②文中の別の位置の「対戦相手」を owner に取り違え（WXDi-P07-073-E1＝「**対戦相手のターン終了時**、あなたのすべてのシグニをバニッシュする」が**相手の全滅**になっていた）③「あなたの」を伴わない「他の」で excludeSelf が落ちる（WXEX2-51-E2／WX17-046-E3）。同じ穴が UP ビルダーにもあり（「他の」があるときだけ parseSigniTarget を通す）、「あなたの＜X＞のシグニ１体を対象とし、それをアップする」でクラス／カード名が落ちて**自分のどのシグニでもアップできる**過剰効果だった（WX14-051-E1／WXDi-P00-044-E1／WXK09-078-E1／WXEX1-60-E1）。⚠engine 側も `execBanish` だけ excludeSelf 未配線＝JSON に載っていても効果元自身が消えていた（POWER_MODIFY/GRANT_KEYWORD は実装済み）＝セットで配線。1061→1054。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第4バッチ＝「**あなたの**〈filter〉シグニN体を対象とし、（…まで、）それのパワーを±N」18効果。applyLeadingOpponentDesignation は「対戦相手の」専用で**自分側の兄弟が無く**、parseSentencePart1 の POWER_MODIFY ビルダーには末尾の「それのパワーを±N」だけが渡って既定 {SIGNI, owner:any, count:1} へ落ちていた＝**owner ごと落ちて相手のシグニにも撃てる**うえ、＜クラス＞／色の限定も丸ごと消えていた（WXK05-072-E1「あなたの＜水獣＞のシグニ1体」等）。applyLeadingSelfDesignationToPowerModify を新設（narrow＝対象宣言は読点を含まない1名詞句／文中の「を対象とし」が1つだけ／末尾が POWER_MODIFY で owner:any のときだけ／「代わりに」は据置）。⚠採用経路が3種＝held 16枚（採用前に「差分が POWER_MODIFY target のみ」を機械確認し、無関係な held 差分が同居する3枚〔WX24-P4-079／WXDi-CP02-063／WXK09-080〕は**分離して据置**）／カード単位 PRESERVE 2枚（WXK04-070-E2・WXK05-072-E1＝MANUAL 効果を含むカード）は外科パッチ／WXDi-P10-036・WXK07-046 は**対象宣言ではない**ので除外（後者は所有者指定の無い「シグニ1体を対象とし」＝owner:any が正しい＝golden にトリップワイヤ）。⚠WXDi-P13-077-E1 は owner だけ是正され《ディソナアイコン》の限定は未載（parseSigniTarget が当該位置のアイコンを取らない）＝別途。1072→1061。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第3バッチ＝「トラッシュから〈…＜X＞の〉シグニN枚を…デッキの一番下に置く」の source フィルタに ＜クラス＞ が載っていなかった17効果（SPDi44-12/16・WX25-P1-014/030・WX25-P2-063-E2 ほか）。selectionConstraint{distinct:level} は載るのにクラスだけ落ち、**トラッシュのどのシグニでも戻せる過剰効果**だった。⚠**2段のガードが要る**＝(a)「トラッシュから」がある文にだけ適用（無いと WXDi-P16-069-E2 の**付与対象**＜解放派＞を置かれる相手シグニ側へ付ける）(b)span 内に別々の ＜クラス＞ が2つ以上あるときは**付けない**（PR-322-E1「＜天使＞1枚と＜古代兵器＞1枚」＝別ピック／WX08-036-E1「＜鉱石＞か＜宝石＞合計5枚」＝OR。片方だけ載せると**原文と逆の過小実行**になるので、既存の過剰効果を残すほうを選ぶ）。3件とも A/B で実際に誤配線して差し戻し、golden に両方向のトリップワイヤ。1085→1072。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第2バッチ＝BOUNCE{SIGNI} の対象フィルタに ＜クラス＞ が載っていなかった3効果（WDK05-T07-E1 遊具／WX24-P3-026-E1 美巧／WXDi-P02-047-E1 天使）。parserUtils の parseSigniTarget は元から parseStoryFilter を合成しているのに、BOUNCE ビルダーだけ filter をインラインで組んでいてクラスだけ落ち、自分の全シグニが候補になる過剰効果だった。⚠**素の parseStoryFilter(文全体) を使ってはいけない**＝A/B で7効果中4効果が誤配線になった（WX14-016-E1 はアンコールコスト側／WX22-011-E1 は条件節／WXEX2-55-E1 は個数参照／WXEX2-57-E1 は別の対象のクラスを相手シグニの対象フィルタに付け、相手のそのクラスしか戻せない過小実行になる）。signiClauseStoryFilter を新設し**対象名詞句に隣接（間に別の「シグニ」を挟まない）するときだけ**拾う形にした＝続き372 の「部分filter禁止ガードが全文を見ていた」と同型の規律。golden に両方向のトリップワイヤ。1088→1085。旧: 2026-08-07 §5d-0(iv) 計器較正 第3バッチ＝条件節クラスタの extraOk を拡張（−1）。「それが〈desc〉の場合、それを〜」を ADD_TO_FIELD{source:{DECK_CARD,fromTop,filter}} で表す形（WX15-001-E2）が続き24/365 の較正から漏れていた＋色を識別子に追加。⚠**条件節279件は269テンプレ＝ほぼ全部が単発で、較正クラスタではない**と実測で判明（該当形32件も中身が混在）。残渣チェックは設計どおり機能し、同じ形でも filter に載っていない条件（WX15-057-E1 アクセアイコン／WX13-032-BURST ライフバースト／WX09-Re06-E1 最初のリフレッシュ／WX16-003-E1 最初のアーツ）は**4件とも高シグナルに残った**＝masking なしを機械確認。1089→1088。旧: 2026-08-07 §5d-0(iv) 計器較正 第2バッチ＝**`trash_key`**（−31）。「このキーを場からルリグトラッシュに置く：」（【起】コスト）は型（`effects.ts:355`）にも engine（`BattleScreen.tsx:6314` で実際に支払い、コスト表示にも出る）にも実装済みなのに対応表から漏れており、**「コスト:場からトラッシュ」クラスタの高シグナル34件が全部これ1つ**だった。⚠34件すべて原文が「この(キー|カード)を場から〜トラッシュに置く：」形であることを機械確認し、消えた31件（3件は他クラスタでも高シグナルのため残存）を**全件目視**、**新規に高シグナルへ出た効果 0 件**を確認済み。1120→1089。旧: 2026-08-07 §5d-0(iv) 計器較正 第1バッチ＝**実装ゼロで減らした回**（バグ修正ではない）。§5d-0 ② の無作為20件で「サンプルの30%が計器側の誤検出」と実測したので、その根因3つを直した。①**`LOOK_PICK_CHAIN` の「Nまで」**（−25）＝`stage.pickCount` は `execLookPickChain` が`needsInteraction({type:"SEARCH", maxPick})` へ渡しており**上限として正しく効いている**。⚠**型名を key に足す一括免除はしない**（過去の判断どおり＝LPC を含むだけで効果全体が免除され、同じ効果の**別アクション**にある「N体まで」の脱落まで隠れる）。`extraOk` で**残渣チェック**＝原文の「Nまで／好きな枚数」の出現数以上の上限スロットが JSON にあるときだけ免除する。実測＝高シグナル93件中 LPC 28件が**全数 slots ≥ need**。⚠**LPC が「ちょうどN枚」を表現できないギャップ（実測23効果）は別に残る**＝PLAN §5d-0 (ii) へ登録済み。②**`FORCE_PLACE_FRONT`**（−4）＝「対戦相手がシグニを配置する**場合**」は条件節ではなく行動の言い回し。parser／`effectEngine.ts`／`SigniSummonZoneModal`／`BattleScreen` までフル実装済み。残渣チェック付きで免除。③**`COUNTER_SPELL.maxCost`**（−2）＝「コストの合計がN以下のスペル」の正表現。対応表に `costMax`（TargetFilter 側の名前）しか無く**大文字小文字が違うだけで部分一致しない**という、続き368 の `minPower`／`Under` と同じ罠だった。⚠較正で消えた6件（FORCE_PLACE_FRONT 4／maxCost 2）を全件目視し、**新たに高シグナルへ出た効果 0 件**を機械確認済み。1151→1120。旧: 2026-08-07 §5d-0(i) 配線ギャップ 第1バッチ＝**被覆マトリクス（`npm run census:wiring`）のセル単位**で取った初回（セル `triggerSubjectClass × TRIGGER{ON_ATTACK_SIGNI}`）。ON_ATTACK_SIGNI の主語「あなたの[＜X＞の]シグニN体が」をany_ally＋triggerFilter へ抽出する処理が `src/data/effectParser.ts` で**「他の」があるときだけ**動いており、「他の」無しは triggerScope が既定 self に落ちて **watcher 自身がアタックしたときしか発火しない過小実行**だった（16効果＝クラス有9／クラス無7）。engine（`collectFieldTriggers` の any_ally path）は元から triggerFilter/excludeSelf に対応済みで、**落ちていたのは parser の1行だけ**。⚠抽出を先頭限定（^）にして「【ソウル】が付いているあなたの…」（`WXDi-P04-016-E1`）「レベルが奇数のあなたの＜トリック＞の…」（`WXK10-084-E1/E2`）の**前置き修飾つき3効果は意図的に除外**＝前置きごと無視して広げると**過小実行を過剰発火へ付け替えるだけ**になる（golden にトリップワイヤを設置）。⚠`WXEX2-18` は held に正しい形が滞留していたので採用（同時に E2 の「それをエナゾーンに置く」＝対象の相手シグニ、E3 の「＜遊具＞のシグニ5枚まで」フィルタも是正）・`WX25-CP1-091` は**カード単位 PRESERVE で held に載らない**ため外科パッチ（続き371 の `WX09-CB02` と同型）。被覆マトリクスは該当セル miss 8→0（has 37→45）・全体 541→525。1162→1151。旧: 2026-08-07 §5d パターンA 第7バッチ: 続き374 で**ブロッカーとして登録した2件を実装**。①**エナゾーン対象宣言のゾーンごと取り違え**（`WXDi-D09-H20-E1`／`WXDi-P04-054-E1`／`WXDi-P11-060-E2`）＝「相手エナから〈色制限〉カード1枚を対象とし、〈任意コスト〉てもよい。そうした場合、それをトラッシュに置く」で帰結が `TRASH{SIGNI, owner:"any"}`＝**場のシグニを落とす別物**になっていた。`applyDroppedEnergyDesignation` を新設して `TRASH{ENERGY_CARD, opponent, filter}`（同族30効果と同じ正準形）へ是正。⚠`SELECT_TARGET_ONLY` 方式は**使わない**＝あれはコスト量が対象に依存する形の機構で、ここは依存しない。②**`WD15-018-E1`**＝「相手エナに〈相手ルリグと共通色でない〉カードがある場合」の条件節が落ちて**無条件バニッシュ**。`ENERGY_COUNT_FILTER` 節を新設し、あわせて **evalCondition 側でルリグ色参照を解決**（`matchesFilter` はこのキーを知らず、未解決だと黙って無視され「エナに何かあるか」だけの過剰条件になる）。この系統は **OK 33→37／未配線 5→1**（残1は LB 封じ STUB＝別機構）。1164→1162。旧: 2026-08-07 §5d パターンA 第6バッチ: 「対戦相手のセンタールリグと共通する色を持たない」相手エナ除去の残りを既存の段階ロールアウト表（`LRIG_COLOR_BATCH5_ENERGY`）へ原文照合のうえ3件追加（`WXDi-P14-054-E1`／`WXDi-P15-089-E1`／`WXDi-P12-002-E1`）＝**相手エナのどのカードでも落とせる過剰効果**の是正。`WXDi-P15-089-E1` は PARTIAL でカード単位 PRESERVE のため外科パッチ、`WXDi-P12-002` は held から採用（同時に「ディソナ3体ある場合」ゲートも復活＝従来は**無条件発動**）。⚠残り3件（`WXDi-D09-H20-E1`／`WXDi-P04-054-E1`／`WXDi-P11-060-E2`）は**対象ゾーンごと取り違え**（`TRASH{SIGNI,any}`）で色フィルタ以前の問題＝`bindToStoredTarget` の SIGNI 専用制限がブロッカー。1166→1164。旧: 2026-08-07 §5d パターンA 第5バッチ: **動的な同一性参照**を配線＝①`levelEqTrigger`「そのシグニと同じレベル」をトラッシュ→**手札** へ（トラッシュ→**場** では配線済みだった＝`WXEX2-06-E2`／`WXEX2-78-E1` が**どのレベルのシグニでも回収できる過剰効果**だった）②`nameEqLastProcessed`／`levelEqualsVar` をデッキサーチへ（`WXK05-044-E1`／`WXK09-032-E2` が**万能サーチ**だった）③`WXK05-044-E1` は前段の REVEAL が語順「シグニ**N枚を**公開する」未対応で bare REVEAL に潰れ**参照先ごと消えていた**ので source:HAND_CARD＋クラス/レベルを復元 ④`WX24-P3-063-E1` は正しい MANUAL 定義が held に滞留していただけ（採用漏れ）。⚠**続き370 からの据置 `WXEX2-06-E2` を解除**＝2系統とも表現できるようになったので部分filter禁止の前提が消えた。1170→1166。旧: 2026-08-07 §5d パターンA 第4バッチ: `nonColorless` の**残りビルダー**を配線（第2バッチは SEARCH と トラッシュ→手札 だけだった）＝トラッシュ→デッキ／デッキの一番下／トラッシュ→エナ／エナ→手札／相手手札を見て選び捨てさせる／POWER_MODIFY_PER_TRASH_COUNT の countFilter（11効果）。併せて①**ガードのスコープ是正**＝「そのシグニと同じレベル/共通する色」の部分filter禁止ガードが**全文**を見ており、後続文の語が前文の filter を巻き添えで消していた（対象名詞句だけを見るよう修正）②「(あなた|対戦相手)の場に〈色〉ではないシグニがある場合」の条件節（`WX16-Re06-E1` が**無条件で基本パワー5000**だった）を `HAS_CARD_IN_FIELD{colorExclude}` へ ③**effectEngine 版 matchesFilter の execUtils とのパリティ欠落**（colorExclude/excludeResona/noAbilities が無く CONTINUOUS・activeCondition・HAS_CARD_IN_FIELD で黙って無視されていた）を補填。⚠`WXK09-029-BURST` は前セッションの明示的な据置ガード（同じ効果木に動的共通色がある）を尊重して据置。1181→1170。旧: 2026-08-07 §5d パターンA 第3バッチ: 「《カード名》以外の」を `excludeCardName`（型・matchesFilter・decompiler は実装済みだった）へ配線。実害は2種＝①**反転**（除外名が cardName の部分一致に入り「そのカードしか選べない」原文と真逆・SEARCH 系13効果）②**脱落**（除外が消えて自分自身も回収できる過剰効果・トラッシュ/エナ/デッキ操作系23効果）。⚠【ビート】コストの3効果（WDK14-014／WXK08-043／WXK10-041）は cost.beat_signi が count しか持たないが **engine が EffectText から除外名を読む**（analyzeBeatSigniCost）ため据置で正しい。1184→1181。旧: 2026-08-07 §5d パターンA 第2バッチ: 「無色ではない〜」の `nonColorless`（型・matchesFilter は実装済みだったが SEARCH と トラッシュ→手札 のフィルタ合成から漏れていた）を9効果へ配線（**無色シグニまで拾える過剰効果**の是正）。⚠「そのシグニと同じレベル／共通する色」併記型は2系統を同時に表せないため据置（部分 filter だけ採用しない既存方針）。1189→1184。旧: 2026-08-07 §5d パターンA 第1バッチ: 「能力を持たない〜シグニN体」を `TargetFilter.noAbilities` で表現（11効果）。従来は語彙が無く**能力を持つシグニも対象にできる過剰効果**だった（`WX14-023-E3`「能力を持たない対戦相手のシグニ1体を手札に戻す」等）。⚠同語でも「〜を能力を持たないシグニ**として**場に出す」（付与形）・「それが能力を持たない**場合**」（条件節）・リマインダー文は filter にしない（誤爆すると原文と逆の過小実行）。1199→1189。旧: 2026-08-07 §5c 消化（テンプレ2効果以上）第3波: ①**機能是正**＝「このターンに対戦相手のカードがあなたの効果によってN枚以上デッキに移動していた場合」を parseSingleSentence の局所 CLAUSES から共通表（STATE_CONDITION_CLAUSES_V2）へ移し、【自】トリガー文の条件節 hoist でも効かせた（`WDK09-014`×2／`WXK06-068`／`WXK06-070` が無条件発火だった＝4効果）。②**計器較正**＝`minPower`（FIELD_SIGNI_POWER_COUNT の閾値）をパワー閾値の対応語彙へ、`LRIG_LEVEL`（センタールリグのレベル閾値）をレベル閾値の対応語彙へ追加（28効果）＋`Under`（camelCase の `handToUnderSelf` に小文字 `under` が部分一致しなかった＝5効果）。いずれも JSON は忠実で対応表から漏れていただけ＝spot-check 12件で masking なしを確認。1233→1199。旧: 2026-08-07 タスク12(cxvi): 「このターンにあなたが《コイン》を合計N枚以上支払っていた場合」を機構ごと実装（PlayerState `coins_paid_this_turn`＋Condition `COINS_PAID_THIS_TURN`）。従来は条件節が丸ごと落ちて**無条件発火**（アタックのたびに必ずバニッシュ/エナチャージ/パワー−）だった10効果を是正して 1241→1233（機能是正）。旧: 2026-08-07 §5c 消化（テンプレ2効果以上）第2波: ①**機能是正**＝「あなたのエナゾーンにレベルA～Bの＜X＞のシグニがそれぞれN枚以上ある場合」を `ENERGY_EACH_LEVEL_FILTER_GTE` へ持ち上げ（WXK09 電機系4効果採用。`WXK09-051` は then/else 両方を実行する二重発動だった）。②**計器較正**＝「〈それ|そのカード〉が〈desc〉(ではない)場合、」は `REVEAL_AND_PICK{filter}`／`elseAction` が正表現。続き24 の story 形だけの較正を level/レベル以上＋クラス/裸のシグニ/主語「そのカード」へ一般化（35効果）。⚠**残渣チェック付き**＝desc からモデル化できた識別子を除いて何か残るなら covered にしない（「センタールリグと共通する色を持つ」「《X》以外の」「このシグニよりパワーの低い」＝filter に載っていない実バグを masking しないため）。1274→1241。旧: 2026-08-07 §5c 文型バッチ「このシグニはパワーがN以上であるかぎり、〜」: 主語先行形の自己パワー閾値を genericKagiri が無言消費し**無条件付与の過剰効果**（常時ランサー/ダブルクラッシュ/バニッシュされない等）になっていた11効果を activeCondition:SELF_POWER_THRESHOLD へ持ち上げて 1283→1274（機能是正）。旧: 2026-08-06 task12(lxxxviii): ベット分岐の計器較正＝`betChoose`（小文字）が /BET/ に掛からず、ベットを**正しく表現している**札（WX18-003／WDK05-T10）まで「コスト:《コイン》」「代わりに」「条件節」で高シグナルに落ちていた偽陽性2件を解消して 1285→1283（instrument 側の較正）。旧: 2026-08-06 task12(cix): 「この方法でダウンしたルリグ」参照（レベル一致／共通色）をコスト経路でも届く PlayerState 記録へ寄せ、REMOVE_ABILITIES の動的フィルタ未解決と「アップ状態のルリグN体をダウン」のシグニ化を是正して 1286→1285（機能是正）。旧: 2026-08-06 task12(c): ON_TARGETED/ON_SIGNI_BATTLE の「その（対戦相手の）シグニ」をトリガー元限定（isTriggerSource）にし、WXDi-P13-089-E2 の TRASH{TRASH_CARD}（完全no-op）を EXILE{SIGNI} へ是正して 1287→1286（機能是正）。旧: 2026-08-06 task12(lxvi): 「あなたか対戦相手のデッキの上からカードをN枚トラッシュ」の CHOOSE 規則と「【X】を持つカード＝保有条件」ガードを parser へ入れ、据置2枚（WX24-P3-057／WX26-CP1-101）＋巻き込み2枚（WX08-061／WXEX2-13）を live 実働化して 1288→1287（機能是正）。旧: 2026-08-03 task12(lxxxi) 残テール: 「コスト:《コイン》」に《コイン×0》較正を追加し 1289→1288（`WXK03-002-E3` の no-op STUB を実アクション化したら STUB 由来の「格納」が外れて偽陽性が表に出た＝**instrument 側の較正**。×0＝支払う枚数ゼロで JSON に載せるコストが存在しない。ベット―プレフィックス側の /BET/ 要求は維持）。旧: 2026-08-02 task12(lxxxiii) 第9波: WX25-CP1-044-E2／087-E1 の対象保持・引用付与・選択数比例を live 実働化し 1293→1291。旧:  2026-08-02 task12(lxxxiii) 第7波: WXDi-D02-25-E1 の leave-field trigger 主語を live 忠実化した機能改善（1294→1293）。旧: 2026-08-02 task12(lxxxiii) 第4波: 対象引き継ぎ4効果の live 忠実化による機能改善（1297→1294。減少3は計器の重複除外後の実数）。旧: 2026-08-02 task12(lxxxiii) 第3波: 「あなたの他の…シグニ」の action 対象3効果（WD14-011-E2／WX25-CP1-074-E1／WXDi-CP01-038-E1）へ excludeSelf を届け 1298→1297（機能是正。うち2件は held/manual に正しい値が既にあり live だけが古かった外科パッチ）。第2波の暫定補正 `BASELINE_HIGH - 2` はこの更新で解消。旧: 2026-08-02 Batch E': held 38枚＋追加タイプで判明した6枚の引用内裸アクションを live から除去した安全側 STUB 退避による 1335→1313 であって、付与機構の実働化ではない。旧: 2026-08-02 Batch E: 引用付与の内側が裸で漏出していた効果を安全側 STUB へ退避したことによる減少であって、付与機構の実働化ではない（付与としての忠実化は honest defer）。旧:  2026-08-01 タスク12(lxx) Batch B: 「このターンに手札以外から場に出ていた場合」の履歴条件と2択を復元して 1342→1341（機能是正）。旧: 2026-08-01 タスク12(lxx) Batch C: 遅延設置2効果を復元して 1344→1342（機能是正）。旧: 2026-08-01 タスク12(lxx) Batch A: 「シグニが持つクラスが合計N種類以上」条件（場/エナ/トラッシュの3ゾーン）を distinctClasses で実装し、条件が丸ごと落ちて無条件発火していた5効果を是正して 1347→1344（機能是正。WXK10-006-E1 は2択も復元）。旧: 2026-08-01 タスク12(lxx)第2波: 前置き条件/アタックフェイズ限定つき draw-or-choice 2効果を既存 CHOOSE へ復元して 1349→1347（機能是正）。旧: 2026-08-01 タスク12(lxxi): 「このターン、次に…バトルによって…バニッシュしたとき」の2効果を1回消費の遅延設置へ是正して 1351→1349（機能是正）。旧: 2026-08-01 タスク12(lxxiv): 「以下のNつを行う」を8枚で全項目SEQUENCE化し、欠落項目・任意コスト・対象情報を復元して 1352→1351（機能是正）。旧: 2026-08-01 タスク12(lxxvii): 連用中止の先頭/中間動作が脱落していた6効果を SEQUENCE 化し 1353→1352（機能是正）。旧: 2026-08-01 タスク12(lxxv): 主語形「対戦相手は（自分の）デッキの上からカードをN枚トラッシュに置く」を相手ミルとして読めるようにし 1354→1353（従来は所有格「対戦相手**の**デッキ」しか見ておらず**7効果すべてが owner:self ＝自分のデッキを削る自傷**＝符号が逆の機能是正）。旧: 2026-08-01 タスク12(lxi) 第11波: `WXK06-067-E1` の回避クローズ（「対象としたエナゾーンのカードと手札を合計２枚デッキの一番上に置かないかぎり」＝**手札とエナを跨ぐ単一プール**）を `HAND_OR_ENERGY_CARD` で実働化し 1355→1354（従来は回避が丸ごと落ちて**無条件で相手シグニ1体をデッキトップへ**＝過剰実行）。旧: 2026-07-31 タスク12(lxi) 第8波: `WXK05-009-E2` の遅延設置（「このターン、対戦相手のシグニがアタックしたとき、」＝防御側が設置）＋アタック回数比例の可変《無》を実働化し 1356→1355（従来は起動した瞬間に相手シグニを無条件で1体トラッシュ＝過剰実行）。旧: 2026-07-31 タスク12(lxi) 第7波: `WX24-P4-011-E3` の遅延トリガー設置（「このターン、あなたのシグニがバトルによってシグニ1体をバニッシュしたとき、」）を engine の収集経路ごと配線し 1357→1356（従来は設置が落ちて**その場で無条件にダメージ**＝過剰実行）。旧: 2026-07-31 タスク16 [B維持] 残3件（`WXDi-P06-038-E1` エナ→任意宛先／`WX05-020-E1` 主体別ターン累計クラッシュ／`WXDi-P13-051-E3` 相手効果による手札・エナ喪失の OR）を消化し 1358→1357（`WXDi-P13-051-E3` は本体の「引くか【エナチャージ】」CHOOSE も復元＝エナチャージ単体に潰れていた）。旧: 2026-07-31 タスク16: 「このカードの上にあるシグニ」（aboveSelf）＋ON_PLACED_UNDER_SIGNI を新設し、対象が owner:any/count:1 の任意選択へ潰れていた5効果をホスト宛へ是正して 1361→1358（機能是正＝CONTINUOUS 側は自分自身に当たる過剰バフだった）。旧: 2026-07-31 タスク12(lxix): 「あなたのパワーN以上のシグニ1体がアタックしたとき」の主語＋実効パワー閾値が丸ごと落ちて両方向に誤っていた2効果（WXDi-P02-079-E2／WXK07-030-E2）を any_ally＋triggerFilter.powerRange で是正し 1363→1361（機能是正）。旧: 2026-07-31 タスク16第3波: movedSelf ON_ENERGY_CHARGE 3効果を条件込みで実働化して 1364→1363。旧: 2026-07-31 タスク16第2波: ON_TARGETED の origin 種別軸を実装し、停止中2効果を安全に実働化＋既存2効果の過剰発火を限定して 1365→1364。旧: 2026-07-31 J-3: WXDi-P07-052-E1 の「クラッシュされるか／トラッシュに置かれたとき」を既存2 timing の OR として実装し、停止中だった主用途を実働化した機能改善で 1366→1365。旧: 2026-07-31 タスク12(lxi) 第3波: 「対戦相手が〜しないかぎり」＝支払い回避クローズの残在庫のうち、**クローズが本文先頭にある形**を「分割再パース」から「基準読みを供給源に使う」へ切り替えて 1369→1367（7効果採用）。第1波で据え置いた ①複文「以下の2つから1つを選ぶ」②純加算チェック不一致（owner 反転）③「そのシグニ」照応 はいずれも**分割そのものが原因**だった。あわせて回避手段語彙に `opponentSigniTrash`（自分のシグニN体を場からトラッシュ）を追加し、`TrashAction.targetsTriggerSource` を新設。旧: 2026-07-31 タスク12(lxv): parser ガードD（OPTIONAL_COST系 STUB を CONDITIONAL に包まない）を退役し、条件つき任意コストの**条件節だけが黙って消える**過剰実行 51効果を是正して 1370→1369。engine はタスク12(xi) で包み形の解体を既に持っており、ガードは stale だった。あわせて「あなたのエナゾーンに＜X＞の〈シグニ|カード〉がN枚以上ある場合」を ＜美巧＞５枚 固定から一般化（個別ハードコード2枚を退役）。旧: 2026-07-31 タスク12(lxiv)①: 「〈対象宣言〉を対象とし、〈任意コスト〉てもよい。そうした場合、それを〈除去〉」で対象宣言のフィルタ／体数／owner が帰結に届かず「どのシグニでも撃てる」過剰実行になっていた52枚を、(liii) と同じ正準形（SELECT_TARGET_ONLY→STORE_LAST_PROCESSED_TARGETS→〈コスト〉→gate{targetsStored}）へ組み替えて 1373→1370（61枚採用）。②「対戦相手は手札がN枚になるようにカードを捨てる」を TrashAction.untilHandCount で実行時差分化（WX18-032-E2）。旧: 2026-07-30 タスク12(lxi) 第2波: 「対戦相手は」＝主語分配形の回避クローズ 8カード9効果を配線し 1375→1373。engine の OPPONENT_PAY_OPTIONAL へ回避手段 opponentEnergyTrash / opponentHandDiscardFilter / ALL を水平展開（既存 opponentHandDiscard と同形）。旧: 2026-07-30 タスク12(lxi) 本消化: 「対戦相手が〜しないかぎり」＝支払い回避クローズの**文中形**（対象節つき）と手札捨て型を parser 規則1本で一般化し、26カード27効果の過剰実行（回避クローズが無言消費され X が無条件実行）を停止して 1384→1375。engine（STUB{OPPONENT_PAY_OPTIONAL}＋直後 CONDITIONAL の look-ahead ペア）は既存＝新語彙0。旧: 2026-07-30 エクシード本体6件（PLAN §4 次の一手①）: 差分ドロー untilHandCount 4効果・相手支払い回避 OPPONENT_PAY_OPTIONAL 1効果・任意ライフクラッシュ+動的対象数1効果・次回ルリグアタック付与1効果・トラッシュ2群回収 transferGroups 1効果を配線し 1386→1384。⚠計器側に untilHandCount / transferGroups の認識を追加した較正を含む（新語彙を数えないと偽陽性になるため）。旧: 2026-07-30 タスク12(l): キーの「あなたの（レベルN以上の）センタールリグは以下の能力を得る。」＋後続ブロックを GRANT_LRIG_ABILITY.abilities へ入れ子化（36枚・47効果）し 1394→1392。内訳＝解消7件／新規6件の正味 −1。新規6件のうち5件は入れ子化で統合された親の effectId（旧 -E2/-E3 → -E1）で、実質は同じ指摘の付け替え。真の解消は `WXK09-005-E3`（親 -E2 に統合され親は非該当）。残る1件 `WXK01-028-E4` は curated の legacy 採番（-E2b/-E3）を parser 採番（-E3/-E4）へ揃えた結果、**それまで原文ブロックと対応が取れずカード全文 fallback に落ちて隠れていた指摘が正しく計上された**もの。⚠同時に構造マーカー判定（【常】→CONTINUOUS無 等・【起】個数>ACTIVATED個数）を **付与 abilities も数える再帰**へ較正した。従来は《レイヤーアイコン》を原文から削る個別ハックだけで、入れ子側に在る能力を「欠落」と誤検出していた。**この較正単体のベースライン上の影響は0**（HEAD の live JSON で 1394 のまま＝新しく入れ子化した36枚にだけ効く）。旧: 2026-07-30 タスク12(xxix)(1) 第14波: 「あなたのシグニの下」4効果をA群から分離し、ON_PLAY 2効果をengine・BattleScreen両経路へ配線して 1395→1394。減少1／engineで新たに実働2（WXK08-051-E1・WXK08-082-E1）。旧: 2026-07-30 タスク12(xxix)(1) 第12波: 「この方法で」支払い札レベル参照2効果を記録→動的filterへ配線し 1397→1395。減少2／engineで新たに実働2（WXDi-P16-080-E1・WXK09-032-E1）。旧: 2026-07-30 タスク12(xxix)(1) 第11波: 相互制約つきコスト4効果を構造化し 1399→1397。⚠**減少2に対し engine で新たに実働するのは3効果**（`WXDi-D01-017-E1`／`WXDi-P00-022-E2`／`WX25-P1-090-E2`）＝残る `WXK09-032-E1` はコストのみ構造化し、本体の「この方法でトラッシュに置いたシグニのレベルの合計」が未解決なので `OPTIONAL_ON_PLAY_COST_REF_DEFERRED` で収集保留（包むと過剰実行）。旧: 2026-07-29 タスク12(xxix)(1) 第10波: `WX25-P1-107-E1` の対象を原文どおり自分の＜天使＞へ限定し 1400→1399（機能修正）。旧: 2026-07-29 タスク12(xxix)(2) 第2波: 可変捨て7効果を action 徴収へ復元し 1408→1402（機能実装）。旧: 2026-07-29 タスク12(lviii): PLACE_TRAP_FROM_REVEALED 9効果を LOOK_PICK_CHAIN{then:'trap'} へ移行。+5は STUB格納（判定保留）から高シグナル側へ移った計器上の露出で、原文照合・golden直叩きでは順序/総数/複製0を確認済み。旧: 2026-07-29 タスク12(l): 引用付与3効果を rawText no-op から nest 済み実効果へ復元し 1410→1409（機能実装）。旧: 2026-07-29 タスク12(xlvi) 第14波: 【歌のカケラ】原文を通常能力ブロックから分離し（歌本文が直前の【自】等へ連結され E1 に UNKNOWN/STUB が漏れていた）計器の混線を解消して 1412→**1410**（機能実装）。旧: 2026-07-29 タスク12(xlvi) 第12波: `WXDi-P03-061-E2` の pick と「加えた枚数ぶん捨てる」を既存 `last_processed_count` で一体化し 1413→**1412**（機能実装。前半だけなら手札純増の過剰実行）。旧: 2026-07-29 タスク12(xlvi) 第11波: 複合・条件つき look-pick 3効果を既存機構（REVEAL_AND_PICK／pickUpTo／handOrEnergy／handOrField）へ着地し 1414→**1413**（機能実装）。`WX12-Re10-E1`／`WX24-P4-037-E1` は pick が丸ごと no-op、🔴`WXK02-001-E2` は「それがシグニの場合」の filter を失った裸 `ADD_TO_FIELD` が**公開したスペルを場に出す**ルール違反の過剰実行だった（変更前の live JSON を engine に通して再現確認済み）。旧: 2026-07-29 タスク12(lix):pick＋振り分け（`remainder.position:'split_top_bottom'`）2効果を忠実化し 1415→**1414**（機能実装）。`WXDi-P16-086-E1`／`WX24-P3-031-E1` は pick が丸ごと no-op のうえ見た全部がデッキ下へ送られていた。旧: 2026-07-29 タスク12(lvii)【計器較正・機能変更なし】: 「Nまで」上限選択のキー表に `pickUpTo` が無く（`upTo` は小文字uで `pickUpTo` に部分一致しない）、REVEAL_AND_PICK が原文どおり「N枚まで」を表現していても「語彙欠落」に数えていた偽陽性42件を解消し 1453→**1415**。⚠**これは機能実装ではなく計器の較正**＝engine/parser/JSON は一切変更していない（同 commit の diff は vocabCensus.ts のキー表とこのコメントだけ）。42件は全数で「JSON に `pickUpTo` あり」かつ「原文に `N枚まで`／`好きな枚数` あり」を機械確認済み＝取りこぼしを隠していない。**較正を機能修正の波と混ぜないため単独 commit にした**（混ぜると「何効果直したか」が読めなくなる）。残 106 のうち 27 は LOOK_PICK_CHAIN だが、**型名を key に足すのは意図的に見送り**＝LPC は stage の枚数を常に上限として扱い「ちょうどN枚」を表現できないので、一括免除するとその機構ギャップごと隠れる。旧: 2026-07-29 タスク12(xlvi)(c) 第7波「宣言参照 pick」6効果: 「数字/カード名/クラス1つを宣言する→デッキ上N枚公開→その中から宣言した〜をピック」の系統で、①PR-434-E1/BURST・WX11-037-E1・WX24-P1-035-E1 は pick が丸ごと UNKNOWN＝no-op、②PR-431-E2 は filter だけ落ちて**どの公開札でも拾える過剰実行**、③WX13-054-E1 は「宣言したカードだけエナへ」が **ENERGY_CHARGE_FROM_DECK 4 ＝デッキ上4枚を全部エナへ送る過剰実行**だった。新 filter 語彙 nameEqDeclaredName / classEqDeclaredClass ＋ 新 STUB DECLARE_NUMBER_PLAIN（ガード制限を伴わない数字宣言）＋ DECLARE_CLASS の候補列挙（declareOptions）で忠実化。⚠**総数は 1452→1453（+1）だが内訳は「高シグナル集合への新規追加は WXK05-021-E2 の1件だけ」**＝同カードが STUB 格納（判定保留）から高シグナル側へ**移動**した分。REVEAL_AND_PICK 化で STUB の一括免除を失い、`pickUpTo` が本カテゴリ（「Nまで」上限選択）のキー表 ['"upToCount":true','maxCount','upTo'] に**無い**ため欠落扱いになる計器上の移動で、挙動の退化ではない（第5波の WX12-024-BURST と同型の再発）。⚠**キー表に `pickUpTo` が無い件は 119効果に効く計器の盲点**＝較正は本波と混ぜず別作業（PLAN §3 タスク16 隣に登録）。旧: 2026-07-29 タスク12(xxix)(2): 「任意・コストなし【出】65効果」は実は3種の混在だった。🔴**英知＝N の全角「＝」を parser が取りこぼしており24効果が activeCondition を丸ごと失っていた**（うち15効果は live で**条件なしに発動する過剰実行**＝【常】パワー+3000/【常】アサシン等）。英知は使用条件なので【出】14効果は mandatory へ戻し（v0.263 の決定に復帰）、真の「〜してもよい」8効果は新 OPTIONAL_ACTIVATE 包みで発動可否を問う。1454→1452。旧: 2026-07-29 タスク12(xlvi)(d)(a): hand-or-energy 1効果（`pk` 規則が「手札に加えるかエナゾーンに置く」を弾いて pick が no-op だった `WX24-P1-039-E2`）＋動的filter 5効果（ルリグ色参照3種／照応クラス2種）を復元し 1457→1454。⚠ 同時に **`execLookPickChain` が stage.filter を `resolveDynamicFilter` に通しておらず動的語彙を黙って無視していた**engine バグを是正（「センタールリグと共通する色を持つシグニ」が単なる「シグニ」に化けていた）。旧: 2026-07-29 タスク12(xlvi)(h): 融合規則 LOOK_AND_REORDER+STUB(REVEAL_PICK_HAND_SHUFFLE_BOTTOM) が filter を一切運ばず「どのカードでも拾える」過剰実行になっていた17効果＋同系統5効果を是正し 1463→1457（機能実装＝pick 記述子から filter/「N枚まで」/「手札に加えるかエナゾーンに置く」を復元。複数 pick 群は LOOK_PICK_CHAIN へ展開。WX20-072/WX21-028 は PRESERVE カードの外科採用）。⚠内訳は −7＋1＝−6：WX12-024-BURST が STUB格納（判定保留）から高シグナル側へ移った分の +1 を含む＝LOOK_PICK_CHAIN に「まで」の明示マーカーが無いための計器上の移動で、engine は stages の枚数を元から上限として扱う（挙動の退化ではない）。旧: 2026-07-29 タスク12(xlvi)(h): 融合規則 LOOK_AND_REORDER+STUB(REVEAL_PICK_HAND_SHUFFLE_BOTTOM) が filter を一切運ばず「どのカードでも拾える」過剰実行になっていた17効果を是正し 1463→1456（機能実装＝pick 記述子から filter/「N枚まで」/「手札に加えるかエナゾーンに置く」を復元。複数 pick 群5効果は LOOK_PICK_CHAIN へ展開。WX20-072/WX21-028 は PRESERVE カードの外科採用）。旧: 2026-07-29 タスク12(xlvi)(e)(f): 表記ゆれ「N枚を見る」・ディソナ複合の後続文・OR記述子（「スペルか＜X＞のシグニ」「＜A＞か＜B＞のシグニ」「白か黒のシグニ」）を look-pick で忠実化し 1468→1463（機能実装＝8カードで pick-to-hand とフィルタが live に復活。WX24-P2-049-E2 は PRESERVE カードの外科採用）。旧: 2026-07-29 タスク12(xlvi) 第3波: // 2026-07-29 タスク12(xlvi) 第3波: pick と remainder の間に「1枚をデッキの一番上へ戻す」段が挟まる3段形4効果を LOOK_PICK_CHAIN[hand,deck_top] へ忠実化し1469→1468（機能実装＝手札加えもトップ戻しも従来は丸ごと no-op だった）。旧: 2026-07-29 タスク12(xlvi) 第2波: 多段/複数グループpick 12効果をLOOK_PICK_CHAINへ忠実化し1471→1469。旧: 2026-07-29 タスク12(xlvi) 第1波: LOOK_AND_REORDER に消えていた単一pick-to-hand 5効果のfilter語彙を復元し1476→1471。旧: 2026-07-29 タスク12(xliv)(b3): WXDi-P14-053-E1 の引用【常】を GRANT_EFFECT{UNTIL_OPP_TURN_END} で実働化し1477→1476（機能修正）。旧: 2026-07-29 タスク12(xliv) Opus検証: WX09-022 と同文型の WX12-033-E2（PRESERVE カードで held ドリフト＝【ランサー】が無条件付与だった）に activeCondition を外科パッチし1478→1477（機能修正＝条件不成立時の過剰付与を停止）。旧: 2026-07-28 タスク12(xliv)(a3): WX09-022 の欠落 activeCondition（トラッシュに《エナジェ》）を parser から復元し1479→1478（機能実装の発火条件を忠実化）。旧: 2026-07-28 mandatory【出】先頭ゲート: 既存Condition語彙で表現可能な25効果を activeCondition/CONDITIONAL へ配線し1498→1479。旧: 2026-07-28 タスク12 watcher34: 「他のシグニが場に出たとき」30効果を any_ally/any_opp＋既存filter/conditionへ配線し、表現不能4効果を timing:[] で安全停止して1507→1498。旧: 2026-07-28 タスク16(検証時の追加是正): PR-461 の curated JSON が effectId 対応を1つ取り違えており【常】ダブルクラッシュを丸ごと欠落・【自】を timing なしで格納していたのを外科パッチで是正し1509→1507（機能実装＝ダブルクラッシュ復元＋ルリグアタック契機の配線）。カード単位 PRESERVE（E2 が PARTIAL）で build も heldReview も触れない位置にあった。旧: タスク16: WX20-046-E2 のエナ→手札契機を ON_HAND_ADDED として認識し1510→1509。旧: G154族 REMOVE_ABILITIES の count 是正で1511→1510。
*/
// const BASELINE_HIGH = 1511; // §3タスク12(xxxix) バッチ4: 機構待ち4効果を忠実化し1513→1511（機能実装）。
// const BASELINE_HIGH = 1513; // §3タスク12(xxxix) バッチ3: 公開集合snapshot/条件付きpick/did-it/否定枝を既存語彙へ忠実配線した4効果で1515→1513（機能実装）。旧: §3タスク12(xxxix) バッチ2: 対象/所有者/フィルタ脱落4効果＋WX24-P3-069段階1の忠実化で1517→1515（機能実装）。旧: 続き296 §3タスク12(xxii)完全クローズ: 群B3効果を過剰実行なしで着地（WX15-067 本体2択の復元／WXDi-P11-010A の EFFECTIVE_LRIG_LIMIT_GTE／WXDi-P13-003A の誤 GRANT_KEYWORD 撤去）: 1518→1517。旧: 続き295 §3タスク12(xxii)最終群A: WXK06-031-E1 の4枚SEARCH＋後置条件を忠実化し高シグナル1件解消: 1519→1518。旧: §3タスク12(liii)「それのレベル１につき」族15効果を消化（2026-07-27・Opus）: 対象シグニのレベルが倍率になる文型を SELECT_TARGET_ONLY→STORE_LAST_PROCESSED_TARGETS→OPTIONAL_COST(レベル倍率)→PAID_ADDITIONAL_COST{targetsStored} の正準形へ組み替え、枚数形は $ref:last_processed_level で解決: 1523→1521。⚠**減少2に対し実装は12効果**＝センサスは語彙欠落の計器で、族の大半は「コスト1固定」という値の誤りだったため計上されていなかった。旧: 続き285 §6.3 [B]ミル/トラッシュ軸7効果を実移動記録へ忠実配線: 1525→1523。旧: 続き284 §6.3 [B]26 公開snapshot軸9効果をlastProcessedCardsへ忠実配線: 1527→1525。旧: 続き281 §6.3 正面(d)(e)＝引用能力の一時付与3枚（WXDi-P13-082／WXK02-084／WXDi-P08-060）を既存 GRANT_EFFECT→granted_effects 経路へ載せ、WXDi-P06-042 の FORCE_SIGNI_ATTACK{self}（自軍を強制する誤変換）を FORCE_FRONT_SIGNI_ATTACK へ是正: 1531→1527。**これは機能実装**＝4枚とも原文と異なる挙動をしていた（生文字列付与で no-op／自軍強制）。旧: 続き280 §6.3 A群＝WX24-P4-006 の動的レベル比較＋シグニ源限定をengine予約へ配線し過剰軽減を解消: 1532→1531。旧: 続き272 §3タスク16 timing センサス上位クラスタ＝「コストか効果によってシグニの下からトラッシュに置かれたとき」3効果（WX18-062-E1／WX22-027-E1／WXK03-033-E1）を ON_PLAY 誤フォールバックから ON_TRASH+fromZones:['under_signi'] へ是正: 1535→1532。**これは機能実装**＝3効果とも従来「場に出すたび誤発火」しており、実データ10効果ある TAKE_FROM_UNDER_SIGNI(destination:'trash') の効果経路で正しく発火することを engine 実測＋golden で確認済み。旧: 続き269 §3タスク5 置換else A残8＋B固定参照1件を忠実化（追加エクシード排他・BET・相手スペル・CHOOSE閾値）: 1537→1535。旧: §3タスク12(liv) CONTINUOUS能力喪失の誤 facing 8効果（2026-07-27・codex実装/Opus確認）: `collectContinuousAbilitiesRemovedSigni` の count:1 facing 分岐へ落ちていた8効果を全数分類し、正面ではない誤 parse を全廃。WXEX1-02-E1（凍結ALL＋abilityTypes[常,自]）と WX18-038-E1（チャームALL）を忠実化、前者のため相手センタールリグ由来 CONTINUOUS REMOVE_ABILITIES の走査を新設（count:'ALL' のみ＝facing 規約は不変）。トラッシュ1/置換3/引用付与1/WX09-Re01 は有害な対面ロックを除去して明示 STUB defer: 1549→1545。⚠**減少4は MANUAL/STUB 分類移動を含む計器上の改善であって4件の機能実装ではない**＝実際に engine で新たに動くようになったのは WXEX1-02-E1 の1効果のみ（残りは「誤動作の停止」）。旧: §3タスク8 出現条件レゾナ 段階1＝【出現条件】の構造化（2026-07-26・codex実装/Opus確認）: parser が正規表現で捨てていた55枚の【出現条件】を、実効果ではなくカード単位メタデータ appearanceCondition（rawText＋timings＋cost／未対応分は paymentShape:'REQUIRES_NEW_FLOW'＋deferReason）として保存。新 filter excludeResona で「レゾナではない○○」を表現: 1551→1549。⚠**召喚フロー（ルリグデッキからレゾナを出す経路）自体は未実装**＝これは語彙の計器改善であって機能実装ではない（段階2待ち）。旧: §3タスク8 §6.3「正面」サブ機構(b)(d)(e)（2026-07-25・Opus）: WX05-019-E1「正面のシグニは能力を失う」が owner:self（自分のシグニを消す自傷）／WXK11-029-E1「正面の【出】は発動しない」が BLOCK_ACTION{PLAYER self}（自分の【出】を全封じ）だった2件を frontOfSelf＋abilityTypes へ・WX10-036-E2 の条件節脱落（無条件アサシン付与）を新 FRONT_SIGNI 条件へ・collectContinuousAbilitiesRemovedSigni の facing を engine 共通規約 2-zi へ統一: 1552→1551。旧: §3タスク6 E＝リコレクト2（2026-07-25・Opus）: recollectArts は parser→engine 実装済で **逆翻訳が「《リコレクトアイコン》［N枚以上］代わりにKつまで選ぶ」を丸ごと落として原文照合できず**高シグナルに残っていた計器バグ＝decompiler へ追加。併せて「それは能力を失い、それのパワーを－Nする」複文でパワー修正が丸ごと脱落していた実バグ4効果を SEQUENCE[REMOVE_ABILITIES, POWER_MODIFY{targetsLastProcessed}] へ是正（WX25-CP1-084/WX25-CP1-093/WX26-CP1-009/SPDi43-09）: 1554→1552。旧: §3タスク6 C＝コスト代替4効果（2026-07-25・Opus）: WX24-P1-060-E1/WX25-P3-076-E1 の「このコストで<X>を捨てた/トラッシュした場合、代わりに」を新 COST_TRASHED_MATCHES へ・WXEX2-48-E3 を既存 ACTIVATED_DISCARD_COUNT_GTE へ配線（いずれも SEQUENCE 両実行＝二重バニッシュ/二重配置の過剰効果を置換 CONDITIONAL へ）・WX07-027-E2 の能力スコープ任意コスト代替を強制 TRASH ステップから cost.costSubstitute 宣言へ: 1557→1554。旧: §3タスク6 D＝バニッシュ置換ルール5効果（2026-07-25・Opus）: WX25-P1-056-E1 の「非バニッシュ場離れ→バニッシュ置換」を所有者反転した CONTINUOUS BANISH 幻覚から acknowledged STUB EFFECT_LEAVE_REPLACE_BANISH へ（真の§6.3＝非バニッシュ場離れ経路の横取りフック待ち）: 1558→1557。旧: WX13-031-E1/WX16-001-E1/WXK04-068-E2 の「バニッシュされず＋この能力を失う」を REMOVE_ABILITIES 幻覚から BATTLE_BANISH_PREVENT_LOSE_ABILITY へ・WX14-026-E1 の「代わりにライフクロス1枚をクラッシュしてもよい」を CONTINUOUS LIFE_CRASH 幻覚から BANISH_SUBSTITUTE{lifeCrash} へ（併せて WX10-033-E1 の trigger.thisCardOnly 脱落＝自シグニ全体を守る過大表現を是正）: 1562→1558。旧: §3タスク6「代わりに」B1残 WXK06-071（2026-07-25・Opus）: 多段閾値（対戦相手のカードが効果でデッキにN枚移動）をネスト CONDITIONAL（OPP_CARDS_MOVED_TO_DECK_THIS_TURN・中央 countMovedToDeck 差分 accumulate）へ。owner:any 二重POWER_MODIFY過剰効果を撤去: 1563→1562。旧: §3タスク6「代わりに」B1残 per-target 値すり替え4効果（2026-07-25・Opus）: WXDi-P11-067/WX14-070/WDK17-014/WX25-P2-101 の別対象二重POWER_MODIFY過剰効果を条件置換へ（TURN_HAND_DISCARD_GTE/THIS_CARD_UPPED_FROM_DOWN_THIS_TURN/COST_TRASHED_PUPPET/COST_DISCARDED_SIGNI_LEVEL）: 1567→1563。旧: §6.3 CONT frontOfSelf POWER_MODIFY 4効果（2026-07-24・codex実装）: 1571→1567。旧: // §6.3 frontOfSelf target filter 5効果（2026-07-24・codex実装/Claude確認）: 1577→1571。⚠Claude是正＝WXK04-072 は既存 MANUAL(E1b) を持つ PRESERVE カードのため manualEffects への E2 追加だけでは build:effects が curated を温存し built JSON に焼かれず app 不発（golden は runtime mergeManualEffects で緑・app は built JSON 直読み＝ガードレール10）。effects_WXK.json を直パッチして真に解決＝1572→1571。旧: // §6.3 BANISH_REDIRECT 正面限定3効果（2026-07-24・codex実装）: frontOnly の parser/engine 配線で「正面」欠落3件を解消。効果単位dedupは他カテゴリ重複により1580→1578。旧・§6.3「続き20テール」残4（2026-07-24・codex実装/Claude確認）: WX20-028-E2 の誤形（相手アクセ持ち1体トラッシュ）を明示 STUB deferMultiAcceMassTrash へ分類移動＝多重アクセ state 未対応のサイレントギャップを acknowledged STUB 化で1581→1580（WX14-028 E1 colorExclude:緑/BURST sharedColor:none・WXK04-015-E1b trash_key・WXDi-P16-092 既実装lock-in は census 不変）。旧・（Claude是正＋1: WXDi-P10-008-E3 の lastOfType ENERGYガード不発を専用 case で比例化＝1582→1581）計器較正（2026-07-23・Opus 再クラスタリング実測の前段）: バッチ5系新語彙（nameEq*/colorMatches系/SHARE_COLOR/selectionConstraint/distinctLevels/fetchCardName）をカテゴリ keys へ登録＝消化済み効果が「対応語彙なし」に残る偽陽性32件を回復＝1644→1612。旧・ROADMAPバッチ5c第2波（2026-07-23・codex実装/Claude確認）: 共通色集合（sharedColor:all 初適用4）・場ルリグ条件（FIELD_LRIGS_SHARE_COLOR 新設＝無条件バニッシュ/付与3効果の条件化）・コスト参照色（colorMatchesCostTrashed＋last_cost_trashed_cards）・下カード参照（colorMatchesUnderCards）の17効果＋held採用漏れ2件（WXK11-020-BURST/WX14-047-E1＝Claude採用）＝1649→1644（⚠codex が並行定数 BASELINE_HIGH を新設した再発事故は Claude が撤去し本定数へ一本化）。旧・ROADMAPバッチ5b（2026-07-23・codex実装/Claude確認）: 同一性参照フィルタ脱落31効果を消化＝既存 levelEqualsVar(field_trash_level/charm_trash_count)/levelEqDiscardLevelSum の parser 発行＋新語彙 levelEqLastProcessed/nameEqLastProcessed/levelEqLastProcessedCount/levelEqLastProcessedLevelSum/levelEqLrig（resolveDynamicFilter 共通解決・参照不能は noMatch センチネル＝空ヒット）＋固定枚数手札捨て/trash_self コストのレベル記録追加。WXK10-001-E1 の GRANT_KEYWORD 脱落退化は Claude 検証で復元（golden 658）。1674→1649。旧・ROADMAPバッチ5第1波（2026-07-23・codex実装）: 「（対戦相手の）センタールリグと共通する色を持たない」対象filter脱落21効果を colorNotMatchesLrig で是正＝1695→1674。旧・ §6.3 G072続編＝被バニッシュ側ゲート第2波（2026-07-23・codex実装/Claude確認）: 正面3枚（banishedFrontOfSelf parser化＋notWhileAttacking）・チャーム2枚（any_ally/any 変種）・相対レベル2枚（banishedLevelLtWatcher＋levelEqTrigger）・中央ゾーン（banishedFromCenterZone）・アップ状態（banishedWasUp＝self経路初のゲート）の9効果消化＝1698→1695。旧・§6.3 G072残6枚（2026-07-23・codex実装/Claude確認）: 条件前置き付き「対戦相手のシグニがバニッシュされたとき」6効果を消化＝メインフェイズ前置き（duringMainPhase を collectBanishTriggers section2/3 へ配線・WX05-040/WX11-027）・チャーム付帯（banishedHadCharm＝prevOwnerState.signi_charms・WXDi-P11-TK05）・効果起因（banishedByOwnEffect/banishedSourceStory＝cause 引数・WXK11-055/WX13-051）・傀儡奪取（WXEX2-23-E2 を STEAL_OPP_TRASH_PUPPET levelLteTrigger で MANUAL 化＋watcher entry へ triggeringCardNum 追加＝副作用で WXK11-020-E2 の powerLtTrigger 無制限バニッシュ潜在バグも解消）。1702→1698。旧・§6.3 アップ/ダウン状態ファミリ（2026-07-23・codex実装/Claude確認）: 追加ダウンコストを既存 fieldDown の regex 拡張（＜A＞か＜B＞/色）で表現（codex の並行語彙 signiDown は Claude 検証で撤去・WX14-055/WXK11-056）・動的filter・watcher是正の12効果で欠落解消＝1711→1702。旧・ブースト機構（2026-07-22・§6.3 5番目bullet・codex実装/Claude確認）: 「あなたがブーストしていた場合」のボーナス4枚（WX25-P1-002/006/008/010）を CONDITIONAL{IS_BOOSTING}＋任意追加エナコストUIで parse し欠落解消＝1713→1711。旧・続き254（Opus・ROADMAPバッチ2第2波＝POWER_MODIFY対象句の class/色 脱落）: 投入前実測で POWER_MODIFY 対象句ルート（当初 class36+color15 と推定）はほぼ枯渇と判明＝census の class/色 high-signal は大半がコスト/条件/トリガー節にあり対象filter脱落ではない（続き250「候補≠作業量」の極端版）。全 removal/buff family を精査し真バグ4件のみを是正＝WX10-013-E1/WX11-046-E1（「あなたの＜X＞のシグニN体を対象とし…パワー±N」が接頭辞で owner:any+filter脱落に潰れていたのを parseSentencePart1 の分岐に class/色/level 接頭辞を追加して owner:self+story 復元）・WX05-023-E3（「《X》以外の＜種族＞のシグニN枚を下に置く」の PLACE_UNDER_SIGNI が cardName 誤合成＝count1・include名になっていたのを excludeCardName+story+count3 へ）・WX09-020-BURST（PRESERVE直パッチ＝MANUAL兄弟E1のため build不可視・白か黒の colorOR を TTH_FILTER_BATCH2 セット追加で parser 化しつつ curated 直パッチ）。1715→1713。旧・続き253（Codex・ROADMAPバッチ2第1波＝トラッシュ→手札の対象filter脱落30効果）: class/color OR/無色/cardName/excludeCardName/nonColorless と複合対象SEQUENCEを既存語彙で復元。見送り3件は部分採用せず、1742→1715。旧・続き252: 続き252（Codex 実装＋Claude 是正・ROADMAPバッチ1第4波＝センタールリグ条件＋ターン内履歴/出自条件）: 条件丸ごと脱落22効果を消化（LRIG_LEVEL/COLOR/STORY・SPELL_USED_THIS_TURN・THIS_CARD_FROM_TRASH・IS_BETTING 流用＋OR 複合条件/THIS_CARD_PLACED_BY_CLASS cardClass省略/THIS_CARD_FROM_DECK+signi_played_from_deck の3拡張）。⚠Codex が parser 未修正の JSON 直パッチのみで納品（ガードレール9違反・held 73→86 汚染＝fresh が条件を失う危険な向き）＋誤合成の除去し忘れ3件（WX05-052 サーチLv4+白限定化・WX05-073 全体+5000のLv4+緑限定化・WX16-036 無色欠落）→Claude が STATE_COND_BATCH4_ACTIONS（curated 完全一致リテラル）を parser に固定し held 73 復帰・3件修正。1761→1742。旧・続き251（Opus+Codex・ROADMAPバッチ1第3波＝盤面/ゾーン状態条件）: 「場/トラッシュ/エナに〜がある場合」系の条件丸ごと脱落33効果を消化（HAS_CARD_IN_FIELD distinctColors 追加・HAS_KEY_IN_FIELD 新設・hasCharm ゾーン状態評価・TRASH_HAS_CARD/ENERGY_COUNT_FILTER/ALL_FIELD_SIGNI_MATCH 流用）。Claude 検証で codex の恒久 force-adopt（held計器バイパス）を撤去し、巻き添え退化4件（WDK11-001-E1 条件脱落／WX20-026-E3 trigger条件脱落／WXDi-CP02-056-E1 別STUB化／WX08-031-E2 MANUAL剥がし）を復元、WXK09-066 の死フラグ targetsLastProcessed を実選択形へ修正。1792→1761。旧・続き250（Opus+Codex・ROADMAPバッチ1第2波＝参照カード属性条件）: 「それ/そのカードが〈属性〉の場合」系の真バグ13枚を消化（REVEAL_AND_PICK elseAction 新設＝else枝脱落2／AWAKEN_SIGNI targetsLastProcessed＝アーツ自身覚醒の誤実装+名前条件4／レゾナ per-target 置換の二重適用3／isDisona filter 取り違え1／公開Lv4条件の主語取り違え2／トラッシュ落ち名条件ゲート1＝Claude検証で codex 見送りを差し戻し採用）。同クラスタ41件中21件は REVEAL_AND_PICK filter で表現済みの census 偽陽性と実測分類。1799→1792。旧・続き249（Opus+Codex・第1波）: ターン所有者条件17＋ライフクロス枚数8＝TURN_OWNER 新設（ExecCtx.isOwnerTurn 実行時評価）＋LIFE_COUNT opponent版/AND複合で25枚。1817→1799。旧・続き248（Opus・§3 タスク12(xl49)）: 「【常】：このシグニ/カード/キーは〜（新たに）場に出すことができない」の自身出撃制限11枚が「場に出す」を含むため bare ADD_TO_FIELD へ誤 parse され CONTINUOUS のまま inert no-op（＝制限が完全に失われていた）系統を消化。新設 SELF_PLAY_RESTRICT アクション（never＝効果でのみ配置可／condition＝許可条件）＋parser 全文先取り（parseSelfPlayRestrict＝parseActiveCondition が条件節を剥がす前に検出）＋engine canSelfPlay を handleSummonSigni のチョークポイントへ配線（never／FIELD_SIGNI_POWER_COUNT／FIELD_CLASS_COUNT／LRIG条件 を評価・未対応語彙は permissive で退化なし）。evalConditionForContinuous に FIELD_SIGNI_POWER_COUNT/FIELD_CLASS_COUNT/LRIG_NAME_CONTAINS を追加。11枚全件を SELF_PLAY_RESTRICT へ採用。golden 573→579。1825→1817。旧・続き241（Opus・§3 タスク12(xxii) 後置条件節のラップ recorder 検出）: 「センタールリグが黒の場合、N枚トラッシュ。その後、この方法でN枚トラッシュに置かれた場合…」等で recorder（deck-mill/hand-discard 等）が先頭ガード CONDITIONAL や連文 SEQUENCE にラップされていると parser の prevRecords 検出が外れ、後置条件が IS_MY_TURN（常時真）へ化けていた系統を消化。unwrapWrappedRecorder（CONDITIONAL(elseなし).then／SEQUENCE 末尾を貫通）を新設し prevSetsProcessed/prevIsProcessRecorder/prevIsProcessRecorder2/prevIsEnergyPlace の検出へ配線。engine 側は execConditional が then 経路で lastProcessedCards を残しガード偽なら空のまま＝過剰実行しないため既存機構で解決。3枚採用（WX09-Re19＝LRIG_COLOR ガード欠落＋転送1→5枚の退化是正／WXDi-CP01-045＝THIS_CARD_IS_UP ガード＋TRASHED_STORY_COUNT_GTE／WXDi-P16-087＝LEVEL_SUM lte3）。残の後置条件 IS_MY_TURN 約41件は前段が STUB（非記録アクション）か新規状態追跡機構（beat数/リミット/ターン累計エナ/did-search/アタック幾何 等）が要る真の§6.3級。golden 554→556。1826→1825。旧・続き239（Opus・§3 タスク9 完了＝§6.2 系統② GRANT_PROTECTION 効果耐性の subjectFilter/新機構）: 「あなたの[属性/状態]シグニは対戦相手の…効果を受けない」が parser の target:{count:'ALL'} で collectEffectImmuneSigni に honor されず効果元1体のみ保護（＝広域耐性が死ぬ偽陰性）だった系統を subjectFilter へ是正。engine に isDrive 状態フィルタ・sourceCostMin（コスト合計N以上のアーツ/スペル限定＝WX15-031 LAYER）・subjectFilter.excludeSelf（「あなたの他のレゾナ」WX13-005A）を新設。9カード是正＝WX05-024-E2(power15000)/WX09-016-E1(ダウン状態)/WX09-CB02-E1(《クロス》美巧のバニッシュ保護＝from を全効果耐性→BANISH に是正した過剰保護解消)/WX13-005A-E1(他のレゾナ)/WX18-034-E1(アクセ時・このシグニ)/WX19-048-E1(名前《盾》・相手ターン)/WXEX1-37-E1(ドライブ状態)/WX08-017(SEQUENCE内 count1→ALL・power30000)/WX15-031-LAYER(コスト合計5以上)。1831→1826。旧・続き238（Opus・§3 タスク3 DRAW/中間アクション脱落を完全解決）: (1)「〈対象〉を対象とし、デッキ上をエナゾーンに置き、それをバニッシュ」の中間エナチャージ脱落＝split ガードの「対象とし」除外で拾えなかった文型を専用ハンドラで SEQUENCE[ENERGY_CHARGE_FROM_DECK, BANISH] に復元（WX05-024/WX13-034）。(2)「〈対象〉を対象とし、それを〈移動連用〉、〈B〉」の前半移動脱落を専用ハンドラで復元（WXDi-P13-001 の bounce）。(3)WX20-071「対戦相手のターンの間、このシグニが場を離れたとき、このシグニがアクセされていた場合、エナ置き＋ドロー＋場出し」の3項脱落＋条件脱落を、離脱直前 state の leftStateFilter{hasAcce}（THIS_CARD_IS_ACCED は現在場を見るため離脱後 no-op になる）へ寄せ＋engine collectLeaveFieldTriggers の self スコープ経路に leftStateFilter/turnOwner ゲートを追加（従来 self 経路は両条件を未評価で無条件発火・7効果に影響）。(4)ドリームチーム系ピース WXDi-P08-003 の REVEAL_AND_PICK 早期 return が後続「その後、(色)ルリグの場合、X」セグメント＋先頭色条件を捨てていたのを、reveal を CONDITIONAL ラップの seed ステップにしてメインループへ回すよう修正（白/赤/黒3分岐を復元）。1836→1831。旧・続き235b（Opus・§3 タスク6 B1残の tractable 分＋WX16-021 無害化）: 「代わりに」per-target 値すり替えの残テールのうち条件語彙が既存機構に乗る4枚を消化。(1)target-property 条件「それに【チャーム】が付いている場合、代わりに－M」＝選択済み対象自身のプロパティ条件を LAST_PROCESSED_MATCHES{filter:hasCharm} + targetsLastProcessed の加算モデル（WXDi-P07-079 と同型）で表現。engine の LAST_PROCESSED_MATCHES を zone 状態フィルタ（hasCharm 等）対応に拡張（matchesStateFilter + findFieldZoneState）。従来は「それ」の先行詞が失われ owner:any の別対象へ二重適用する過剰効果だった（WX25-P2-102/107/109）。(2)「あなたの場に傀儡状態のシグニがある場合」＝HAS_CARD_IN_FIELD{isPuppet}（engine 既存）を STATE_CONDITION_CLAUSES に追加（WXK09-057-E2。E1 の「あなたか対戦相手のデッキ」CHOOSE は fresh 退化のため元 CHOOSE を MANUAL 復元）。残の B1残5枚（ターン中イベント counter＝WXDi-P11-067/WX14-070/WXK06-071・コスト参照＝WDK17-014/WX25-P2-101）は単発カード専用の turn-counter/cost-tracking 機構が要る真の§6.3で「過剰語彙を作らない」方針で据置。併せて WX16-021（驚天動地・アーツ）が「英知シグニが空の相手シグニゾーンにアタック時、正面にあるかのようにダメージ」というアタック幾何機構（§6.3）を 0コスト無条件 LIFE_CRASH に幻覚化していた有害過剰効果を STUB no-op（ARTS_ATTACK_EMPTY_ZONE_AS_FRONT）へ無害化（MANUAL）。1838→1836。旧・タスク16[B]（Sonnet 続き236試行）: WX17-032「あなたのシグニがバトルによって正面以外のシグニをバニッシュしたとき、そのアタックしているシグニをアップする」が ON_PLAY へ誤フォールバックしていた（タイミング語彙皆無）のを、trigger regex に「正面以外の」を追加し ON_SIGNI_BANISH_OPPONENT（any_ally scope）＋新設 triggerCondition.banishedNotFront（engine battleBanishEntries でアタッカーの正面ゾーンと被バニッシュゾーンの不一致を判定）で是正。UP先「そのアタックしているシグニ」は能力ホスト（any_ally scope で被バニッシュ判定と別カードになりうる）と実アタッカーが一致しない場合があるため thisCardOnly ではなく新設 targetsBattleAttacker（StackEntry.battleAttackerCardNum 経由）で解決。'除外(〜以外の)' カテゴリの keys にも banishedNotFront 相当語（'NotFront'）を追加し偽陽性化を予防。golden+2（構造固定＋実行検証）。census:timing 41→40 効果。1839→1838。旧・§6.3 機構待ち解消（Opus）: ON_LEAVE_FIELD 跨サイド any_opp watcher の byEffect / leftStateFilter{isFrozen} ゲートを engine（collectLeaveFieldTriggers に離脱直前 state スナップショット＝leftBeforeState/leftZoneIdx を配線）＋parser（「対戦相手の[凍結状態の]シグニが[効果によって]場を離れたとき」→any_opp+byEffect/leftStateFilter 抽出）に実装。WXK11-017-E1（効果離脱でエナチャージ・自ターン限定）／WXEX1-30-E2・WXDi-P03-040-E1（凍結相手シグニ離脱）を self 誤発火から any_opp 正発火へ是正（build:effects 純改善自動採用）。併せて REVEAL_AND_PICK remainder に shuffle 語彙（「残りをシャッフルしてデッキの一番下に置く」PR-370-E2）を配線。1841→1839。旧・続き229（Opus・§3 census クラスタ「Nまで上限選択」）: REVEAL_AND_PICK のフィルタ付き pick ハンドラ（effectParser.ts:3005）の noun 群が (シグニ|カード) のみで「スペル」を欠き、「その中から（色の）スペル1枚を公開し手札に加え、残りをデッキ下/トラッシュ」が汎用 LOOK_AND_REORDER に飲まれて pick（手札加え＝カードアドバンテージ）が丸ごと脱落していた系統を、noun 群に「スペル」を追加（cardType:'スペル'＋pickNoun:'スペル'＝engine matchesFilter・MANUAL 正解 WXDi-D04-012/WXDi-P09-048-E3 と同形）して是正。SPDi43-17-E1（heldReview 採用）＋WXK05-023-E3（MANUAL 凍結カードのため手術的パッチ・赤のスペル）の2効果を被覆（他4枚 WXDi-D04-012/WXDi-P09-048/WXDi-P13-050/WX25-P2-118 は既に MANUAL 正解で不変）。1843→1841。旧・続き228（Opus・§3 タスク3 DRAW脱落の一部）:「デッキの一番上のカードをエナゾーンに置き、X」の連用中止が先頭エナチャージだけ残して後続（ドロー/場出し）を丸ごと飲み込んで脱落していた系統を、連用中止 splitter（effectParser.ts の CONJ_FIN＋conjM 分割）に「デッキの一番上のカードをエナゾーンに置き」を追加して是正（「対象とし」「場合」ガードで WX05-024/WX20-071/PR-378 は除外＝別テール）。WX15-098（アクセ時 エナ置き＋ドロー）／WX19-030-E2（【ウィルス】除去コスト：エナ置き＋ドロー＋その後バニッシュ）の2効果で energy-charge を回復。1845→1843。旧・続き226（Opus・§3 タスク12(xxix)(b) 完了＝照応先ロスト系統）:「対戦相手のシグニ1体を対象とし、[任意コスト]。そうした場合、（ターン終了時まで、／カードを1枚引き、）それの/それは…」で「それ」の指し先が任意コスト文を挟んで失われ POWER_MODIFY/GRANT が owner:self+targetsTriggerSource（＝トリガー元＝自分シグニ）へ、TRANSFER_TO_HAND が source:DECK_CARD（自デッキ）へ化けていた系統を parser 後処理で復元。applyLeadingOpponentDesignation の照応検出を「それを」限定から「それ[をのは]＋介在節（読点まで）＋それら」へ拡張＝owner:self/any→opponent＋tts撤去＋欠落フィルタ補完（Pattern A）。「あなたのトラッシュから…シグニN枚を対象とし…そうした場合、それを手札に加える」の DECK_CARD→TRASH_CARD 復元ハンドラ applyLeadingTrashHandAnaphora を新設（Pattern B）。「代わりに」置換（二重power-modifyへ平坦化）だけ findTail 部分補正を避けて据置。TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST コスト付き（engine fixOwnerTOSOC が実行時補正）も JSON を opponent へ直す＝旧 accusative 補正と同じく退化なし（fixOwner は冪等）。ライブ84枚（87 leaf）＋MANUAL の WXDi-CP02-072-E1 を是正。census は owner 変更が「欠落語彙」計器をほぼ動かさず（挙動是正であり golden/smoke/fuzz で担保）1846→1845。旧・続き225（Opus・§3 タスク12(vii)系 完了）: 「〜てもよい」（任意アクション）が parser で optional:true を落とし engine が強制実行していた系統退化を消化。DOWN（parseSentencePart1「ダウンしてもよい」）／手札捨て（同「手札をN枚捨ててもよい」＝先頭非アンカーで「…を対象とし、手札を…捨ててもよい」も拾う）／エナ→トラッシュ（parseSentencePart3「対戦相手のエナゾーンから…トラッシュに置いてもよい」）／場出し（同 part1 の 手札から/トラッシュから「場に出してもよい」＝旧・続き207 が down 変種限定していた据置を plain へ拡張）の各ハンドラに「てもよい」→optional を配線。ライブ実害＝90枚が optional 欠落で強制実行だったのを build:effects の純粋上位集合（無損失）自動採用で一括是正（全件 source に「てもよい」在を機械確認・偽陽性0）。さらに optional 復元で過去 held の改善（219b CHOOSE 条件・STUB→REVEAL 等）が pure-superset として解禁され自動採用＝census が押し下げ。加えて WXDi-P00-033／WX24-P2-087／PR-305 を heldReview で採用（optional＋束ねた既存改善）・SPDi43-30 は choice② の HAND_COUNT ドリフト退化を避け choice① の optional のみ手術的パッチ＋MANUAL 化。1865→1846。旧・続き224（Opus・§3 タスク1(d) 完了）: WX25-P3-085 の単文型 grant mis-parse＝「＜微菌＞のシグニ1体を対象とし、ターン終了時まで、それは「【自】…ライフクロスをクラッシュしたとき、カードを1枚引く」を得る」が内側能力を漏れ出させ ON_OPP_LIFE_CRASHED/DRAW にトップ潰れしていたのは既に fresh 側で解消済（GRANT_EFFECT{ON_DISCARDED_AS_COST, discardCostSourceStory:微菌}）で再収穫のみ。同カード BURST「対戦相手のルリグ1体を対象とし、それをダウンする」が DOWN 対象を SIGNI に取り違えていたのを parseSentencePart1 の DOWN 規則に FREEZE と同型の bare-LRIG 検出（センター無しの「ルリグ1体を対象」→ target:'LRIG'）を追加して是正。semantic audit クラスタ「対戦相手のルリグ1体」の DOWN 系統11効果を一括是正（うち WX24-P1-069/WX24-P3-077 は E1 の optional 据置ドリフトを避け BURST のみ手動採用）。1866→1865。旧・続き222（Opus・§3 タスク12(xxix) 残(a) 完了）: WX06-014-E2「対戦相手のシグニ1体を対象とし、あなたのトラッシュから《古代兵器》のシグニ5枚を…デッキの一番下に置く。そうした場合、それをバニッシュする」＝step1 が「相手シグニをデッキ下」に化けていた（原文と別物）。自分トラッシュから古代兵器5枚をデッキ下へ移す TRANSFER_TO_DECK（TRASH_CARD/story:古代兵器/count5/bottom）へ是正し MANUAL 化。既存の did-it ゲート（TRANSFER_TO_DECK が空振り＝古代兵器不足なら banish 不発）で「そうした場合」を表現。exceed コストは既存・「それ」は相手シグニ1体で盤面不変ゆえ末尾の再選択が照応と同値。1867→1866。旧・続き221（Opus・§3 タスク12(viii) 完了）: WXDi-P10-034「デッキ上4枚を見て1枚を裏向きでシグニゾーンに置き、次の自メインフェイズ開始時に表向きにしてもよい（＋5000）／しなければ手札」を実装。従来 LOOK_AND_REORDER（4枚見て全部デッキ下）へ潰れ裏向き設置・ターン跨ぎ遅延・表向き分岐が全脱落していた。専用 STUB LOOK_PLACE_FACEDOWN_DELAYED＋facedown_signi ゾーン＋pending_facedown_flip（ターン境界クリア対象外の永続フィールド）＋field_power_mods（場にあるかぎり+N）を新設し、collectTurnTriggers の ON_MAIN_PHASE_START に遅延分岐（RESOLVE_FACEDOWN_FLIP）を注入。1868→1867。旧・続き220（Opus・§3 タスク12(vii) 完了）: WX25-P2-112「アップ状態のルリグをダウンしてもよい。その後、この方法でダウンしたルリグと共通する色を持つ相手エナ1枚をトラッシュ」を実装。parser は DOWN を SIGNI に取り違え・TRASH を無条件＆色フィルタ無しにしていた。engine の execDown(LRIG) がダウンしたルリグ instance を lastProcessedCards に記録＋アップ状態チェック＋optional 二択を追加し、`colorMatchesLastProcessed` フィルタ（owner非依存・参照不能なら空ヒット＝did-it ゲート）を新設して MANUAL 化。1869→1868。旧・続き219c（Opus・§3 タスク12(xxii)）: 「あなたの手札から＜C＞のシグニをN枚(まで)/好きな枚数 公開する」が bare REVEAL に潰れ source/filter/count が脱落し、engine が lastProcessedCards を記録せず「この方法でシグニをN枚以上公開した場合」の結果カウント条件が IS_MY_TURN 化していた系統を是正。parseSentencePart2 の手札公開規則を「公開してもよい」限定から「公開する（必須）／N枚・N枚まで・好きな枚数」へ一般化。REVEAL{source:HAND_CARD} 復元で6枚を純改善自動採用（filter/optional 復元）＋WX21-023 の公開2枚ゲート復活。1874→1869。旧・続き219b（Opus・§3 タスク12(xxxix)）: CHOOSE ヘッダ（「以下の…から…を選ぶ」）直前の状態条件を効果全体のゲートへ持ち上げる汎用処理を追加（従来は「場にレベルN,M,K」専用のみ＝CHOOSE 分解がヘッダ以前を捨てて条件が脱落し毎アタックフェイズ無条件発火だった）。`matchLeadingStateCondition` で拾える条件のうち直後が CHOOSE ヘッダのものだけ持ち上げ。10枚是正（WX24-P2-048「場に《満月の使徒 小湊るう子》がいる場合」・ディソナ2体・レゾナ 等）。1878→1874。旧・続き219（Opus・§3 タスク12(xxxix)）: 条件外不一致の個別修正5枚。(1)「各ターン終了時、」がトリガー句 strip リストに無く（`^ターン終了時、`は「各」始まりに非マッチ）先頭状態条件の CONDITIONAL 持ち上げが不発＝WXK04-027-E2 の「エナ色2種類以上」ゲート脱落。strip リストに追加。(2)「あなたの手札が対戦相手より少ない/多い場合」＝HAND_DIFF{lt/gt,0} を STATE_CONDITION_CLAUSES_V2・Condition 型・execUtils.evalCondition・decompiler に配線（従来は ActiveCondition のみ＝CONDITIONAL 未評価）。WX20-005（無条件3ドロー）／WX24-P1-045／WX24-P2-022（多い→バニッシュ／少ない→ハンデスの二分岐が両方無条件）／WXK10-045（毎アタックフェイズ無条件バニッシュ）を是正。1880→1878。旧・続き218g（Opus・§3 タスク12）: parser は正しく REVEAL_AND_PICK を出すのに curated が古い LOOK_AND_REORDER のまま held ドリフトし「その中から…手札に加え」（カードアドバンテージ）が丸ごと死んでいた9効果を採用（build:effects の harvest は型スワップを held に上げず curated 温存＝heldReview 不可視のため fresh を外科的採用。過剰簡約の WXK10-022-E3 等は除外）。1886→1880。旧・続き218f（Opus・§3 タスク12）: 「[あなたの/対戦相手の]アタックフェイズの間、」限定の CONTINUOUS 常在効果が activeCondition 脱落で PERMANENT に潰れ相手ターン中も過剰適用だった系統を是正＝ActiveCondition に DURING_ATTACK_PHASE を新設し parser（parseActiveCondition パターン1b）／engine（checkActiveCondition＋calcFieldPowers に turnPhase 貫通・13呼び出し元へ bs.turn_phase）／decompiler を配線。13効果12カード是正（POWER 9＋シャドウ付与2＋BANISH_REDIRECT 2。1888→1886）。旧・続き218e（Opus・§3 タスク5）: 「（トラッシュから…対象とし、）それをデッキの一番上に置く」がトラッシュ回収→山札トップ（TRASH_CARD）ではなく場のシグニ移動（SIGNI）へ幻覚化していた系統を是正＝part1 の緩い field-SIGNI 規則にトラッシュ回収 guard＋position:top、part2 のトラッシュ→トップ規則を「N枚まで」＋level/color/story フィルタへ拡張。8枚是正（1891→1888）。旧・続き218d（Opus・§3 (xliii)）: BANISH_REDIRECT 族の census 偽陽性を解消＝「（対戦相手の）シグニがバニッシュされる場合、エナゾーンに置かれる代わりにトラッシュに置く」の destination 句は BANISH_REDIRECT で表現済み。「ゾーン:エナゾーンに置く」に extraOk 較正（idiom 句を除いた残りに「エナゾーンに置」が残るときだけフラグ維持＝lrigDown と同じ安全弁）。全22効果で残存0を機械確認（うち4件がこのカテゴリ専属＝dedup 総数 1895→1891）。旧・続き218（Opus）: ①「場に＜C＞/(色)のシグニがN種類以上ある場合」＝HAS_CARD_IN_FIELD の distinctNames を parser 語彙＋engine evalCondition に実装（1919→1916）／②lrigDown コストの限定（centerOnly/level）を parser・支払い経路に実装し、表現済みの場合だけ「ダウン/アップ状態フィルタ」の偽陽性を解消（1916→1899）。旧: 続き215 絆マーカー（【絆常/自/起/出】）を効果ブロック境界として認識＝134カード137能力の飲み込みを解消（1928→1919）。旧: 続き214 タスク6在庫消化（1929→1928）


// 2218 // 続き136(Opus) タスク17: 【自】の timing 判定を「効果ブロック先頭のトリガー句」に限定（従来は actionText 全体を
//        見ており、トリガー句より後ろの本文/引用付与の内側にある「…したとき」を先に拾って timing が化けていた）。
//        「アタックフェイズ開始時」の誤 timing 23効果を ON_ATTACK_PHASE_START へ是正（2218→2215）。
// 2229 // 続き110(Fable) 第2バッチ: SPELL_USED_THIS_TURN 機構新設（Condition型＋evalCondition＝actions_done
//   'USE_SPELL' 参照＋parser hoist/V2表＋decompiler）＝「このターンにあなたがスペルを使用していた場合」の
//   条件丸ごと脱落11効果（hoist 8・「代わりに」置換1・CHOOSE選択肢別2）を是正。あわせて V2 に
//   「あなたの場に(色)の＜C＞のシグニがある場合」「あなたの場に＜C＞のシグニがある場合」を追加し8枚収穫。
//   lifting にガードD（OPTIONAL_COST系は SEQUENCE 直下ステップ必須＝CONDITIONAL包みで支払フロー崩壊）・
//   ガードE（COUNTER_SPELL は findCounterSpellMaxCost 非再帰＋UI無条件打ち消し）を新設＝既存 curated の
//   包み形27枚が held に浮上（既存潜在バグ・PLAN §3 タスク12 へ登録）。2243→2229。
// 2243 // 続き110(Fable):「対戦相手のアップ状態のシグニN体を対象とし、ターン終了時まで、パワー－N」BURST 21効果
//   ＝parseSentencePart1 のパワー修整対象分岐が「アップ状態の」等の状態接頭辞を許容せず default {owner:'any',filter無し}
//   に落ちていた（owner脱落＋isUp脱落の過剰効果）。状態接頭辞を parseSigniTarget 委譲分岐へ追加（アップ/ダウン/凍結状態）。
//   fresh採用17枚＋手修正温存4枚（WXDi-D06-021/P09-083/P11-083/P15-075）は effectId 外科パッチ。2264→2243。
// 以下は旧・カード単位ベースライン（1447）の履歴。効果単位への切替前の消化記録として残す。
// 旧BASELINE 1447 // 続き107(Opus): WX25-P3-116＝「黒アーツ使用時 代わりに-5000」の色別ARTS_USED_THIS_TURN置換を STATE_CONDITION_CLAUSES に追加＋line3210 hoist を「代わりに」時スキップ＝効果全体が条件付き化＋SEQUENCE両実行(-3000&-5000)だった過剰効果を CONDITIONAL{ARTS_USED{黒},then:-5000,else:-3000} へ是正。1448→1447。以下同続き107: ベット「代わりに」置換機構＝(1)STATE_CONDITION_CLAUSESに IS_BETTING を追加し「あなたがベットしていた場合、代わりに<X>」を CONDITIONAL{IS_BETTING,then:強化,else:基本} 化（WD19-006/007 の値すり替え2枚採用）。(2)ベット選択数変更型「以下のN個からMつ選ぶ。ベットしていた場合、代わりにKつ選ぶ」に betChoose 機構新設（type/engine effectExecutor/parser/decompiler。engine は is_betting で choose_count 上書き＝recollectArts と同型）。(3)census「コスト:《コイン》」に extraOk 較正＝「ベット―《コイン》」プレフィックスの《コイン》はベット宣言コスト（機構:ベットで別途計測）で二重計測しない＝betting 表現の JSON なら covered。1454→1448（WD19-006/007 の脱STUBで+2した分と、bet-prefix《コイン》を二重計上していた既存betting札の是正で計-6）。以下続き106(Opus): 「代わりに」置換の五面4枚（WX06-003/004/005/006）＝STATE_CONDITION_CLAUSESに「センタールリグが(色)でライフN枚以下」複合条件（AND[LRIG_COLOR,LIFE_COUNT]）を追加しparserがCONDITIONAL{then:強化,else:基本}を生成→heldReview採用で1458→1454。以下同続き106: 色別ARTS_USED_THIS_TURN機構（turn_arts_used_colors state＋Condition.color＋parser規則）新設でWX24-D1〜D4-11の色別アーツ条件脱落4枚を是正して1461→1458。以下続き105(Sonnet): CHOOSE選択肢②「あなたの場に(色)の＜C＞のシグニがある場合」の条件節が丸ごと脱落（+一部は誤ってtarget.filterへ混入）していた6枚を ChoiceOption.condition（既存の選択可否ゲート語彙・engine/parser不変）で是正して1477→1471。続けて「対象のパワーN以下のシグニ…捨ててもよい。そうした場合、バニッシュ」型（LIFE_BURST中心）9枚のTRASH.optional欠落＋パワー閾値フィルタ脱落を既存idiom（optional:true+CONDITIONAL(IS_MY_TURN)+powerRange。WXDi-D08-013等の既存実装済みパターンを踏襲）で是正して1471→1467。続けて「あなたの場に(色)と(色)のシグニがある場合」CLAUSES新設＋「このルリグがアタックしたとき」プレフィックス未対応（既存CLAUSES複数が阻害されていた構造欠陥）を修正し10枚是正で1467→1461
// 続き77(Sonnet・§5c再収穫): held 85枚採用（GRANT_LRIG/FIELD_SIGNI_ABILITY・CHOOSE復元・IS_SELF_IN_CENTER_ZONE等）で 1514→1494
// 続き76(タスク10 パターンF-2): 相手効果による手札/エナ喪失の条件語彙を新設（2枚）で 1516→1514
// 続き76(タスク10 パターンF-4): 「次のあなたのアタックフェイズ開始時」の遅延トリガー化（9枚）で 1519→1516
// 続き76(タスク10 パターンF-3): スペルの【自】ブロック分離（5枚）で 1520→1519
// 続き76(タスク10 パターンF-1): 連用中止形「Aし、Bする」の先頭動作脱落を是正（47枚）で 1522→1520
// 続き76(タスク10 パターンF一部): 「ルリグかシグニ」DOWN の CENTER_LRIG_OR_SIGNI 是正で 1523→1522
// 続き76(タスク10 パターンD): 「ライフクロスがちょうどN枚の場合」の条件ゲート脱落を是正で 1525→1523
// 続き76(タスク10 パターンC): 効果ドロー禁止 BLOCK_ACTION・「選んだ能力を得る」STUB委譲で 1526→1525
// 続き76(タスク10 パターンB): センタールリグ対象の FREEZE/NEGATE_ATTACK を LRIG へ是正（+CHOOSE復元）で 1528→1526
// 続き76(第3弾): timing 語彙追加（ON_OPP_VIRUS_PLACED/ON_ENERGY_CHARGE「【エナチャージ】をしたとき」/ON_CARD_MOVED_TO_DECK/ON_TARGETED「シグニの能力で対象化」）で 1529→1528。§3 Opusタスク16
// 続き76(第2弾): timing 語彙追加（ON_CARD_MILLED_FROM_DECK/ON_SELF_REVEAL_FROM_HAND/placedFront/leftToZone:hand/ON_HAND_DISCARDED の triggerFilter）で 1532→1529。§3 Opusタスク16
// 続き76(第1弾): timing 語彙追加（ON_ACCE/ON_ACCE_ATTACH/ON_REFRESH/ON_ENERGY_TO_TRASH/ON_SIGNI_FROZEN/ON_OPP_POWER_DECREASED/ON_DISCARDED_AS_COST/ON_GUARD/ON_OPP_ARTS_USE）で 1537→1532
// 続き75: timing 語彙追加（ON_SIGNI_BANISH_OPPONENT/ON_MAIN_PHASE_START/ON_SPELL_USE/ON_EXCEED_COST/ON_RISE/ON_SIGNI_BECOMES_DRIVE/ON_ARTS_USE/ON_TRASH「手札から」）で 1557→1537

const DATA_DIR = path.join(process.cwd(), 'public', 'data');
const OUT_PATH = path.join(process.cwd(), 'docs', 'generated', '_vocab_census.txt');
// --clusters: 高シグナルのマッチ節を文型テンプレートに正規化してクラスタ表を出力（消化バッチの入口）
// 実行: npm run census:clusters ＝ 1900枚のID羅列でなく「枚数順テンプレ一覧」から系統バッチを選べる
const CLUSTERS_MODE = process.argv.includes('--clusters');
const CLUSTERS_OUT = path.join(process.cwd(), 'docs', 'generated', '_census_clusters.txt');

interface Pattern {
  name: string;
  re: RegExp;
  /** カードJSON文字列にいずれか1つでも含まれれば「表現あり」とみなす語彙キー */
  keys: string[];
  /** 判定前に原文へ適用する前処理（例: 「そうした場合」＝then連鎖の帰結句を条件節から除外） */
  pre?: (t: string) => string;
  /** keys で表せない語彙判定（true＝表現あり＝合格）。keys との OR */
  extraOk?: (js: string, t: string) => boolean;
  /** 照合する原文: 'all'（効果+LB・既定）| 'eff'（効果テキストのみ。トリガー句/コスト節等LBに現れない系） */
  src?: 'all' | 'eff';
}

type JsonRecord = Record<string, unknown>;

const parseJsonRecord = (js: string): JsonRecord | null => {
  try {
    const parsed = JSON.parse(js) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as JsonRecord : null;
  } catch { return null; }
};

const actionsOfType = (root: unknown, type: string): JsonRecord[] => {
  const found: JsonRecord[] = [];
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    const record = value as JsonRecord;
    if (record.type === type) found.push(record);
    Object.values(record).forEach(walk);
  };
  walk(root);
  return found;
};

const targetOf = (action: JsonRecord): JsonRecord =>
  action.target && typeof action.target === 'object' && !Array.isArray(action.target)
    ? action.target as JsonRecord : {};
const filterOf = (action: JsonRecord): JsonRecord => {
  const target = targetOf(action);
  return target.filter && typeof target.filter === 'object' && !Array.isArray(target.filter)
    ? target.filter as JsonRecord : {};
};
const hasOnlyFilterKeys = (filter: JsonRecord, allowed: string[]): boolean =>
  Object.keys(filter).every(k => allowed.includes(k));

/**
 * 「〜がバニッシュされる場合、エナの代わりにトラッシュ」の条件は BANISH_REDIRECT 自体が
 * 内包する。型名だけでは効果全体を免除せず、原文の限定と action の owner/count/filter/cause/
 * duration が一致した節だけを除く。未知の修飾や別の条件節は必ず残す。
 */
const removeModeledBanishRedirectClauses = (js: string, text: string): string => {
  const effect = parseJsonRecord(js);
  if (!effect) return text;
  const redirects = actionsOfType(effect.action, 'BANISH_REDIRECT');
  const matches = (p: (a: JsonRecord, target: JsonRecord, filter: JsonRecord) => boolean): boolean =>
    redirects.some(a => p(a, targetOf(a), filterOf(a)));
  const replaceIf = (input: string, re: RegExp,
    p: (a: JsonRecord, target: JsonRecord, filter: JsonRecord) => boolean): string =>
    input.replace(re, whole => matches(p) ? '' : whole);
  const baseOppAll = (a: JsonRecord, target: JsonRecord, filter: JsonRecord): boolean =>
    target.owner === 'opponent' && target.count === 'ALL' && filter.cardType === 'シグニ';
  const plainFilter = (filter: JsonRecord): boolean => hasOnlyFilterKeys(filter, ['cardType']);
  let out = text;
  out = replaceIf(out,
    /このターン[、,]対戦相手のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && plainFilter(filter) && a.until === 'END_OF_TURN'
      && a.bySource === undefined && a.whenPowerZero === undefined && a.frontOnly === undefined);
  out = replaceIf(out,
    /対戦相手のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && plainFilter(filter) && a.until === 'PERMANENT'
      && a.bySource === undefined && a.whenPowerZero === undefined && a.frontOnly === undefined);
  out = replaceIf(out,
    /【チャーム】が付いている対戦相手のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && filter.hasCharm === true
      && hasOnlyFilterKeys(filter, ['cardType', 'hasCharm']) && a.until === 'PERMANENT');
  out = replaceIf(out,
    /このシグニの正面の感染状態のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && filter.infected === true
      && hasOnlyFilterKeys(filter, ['cardType', 'infected']) && a.frontOnly === true && a.until === 'PERMANENT');
  out = replaceIf(out,
    /対戦相手の感染状態のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && filter.infected === true
      && hasOnlyFilterKeys(filter, ['cardType', 'infected']) && a.frontOnly === undefined && a.until === 'PERMANENT');
  out = replaceIf(out,
    /対戦相手の凍結状態のシグニがこのシグニとのバトルによってバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && filter.isFrozen === true
      && hasOnlyFilterKeys(filter, ['cardType', 'isFrozen']) && a.bySource === 'battle_with_this' && a.until === 'PERMANENT');
  out = replaceIf(out,
    /対戦相手のシグニがこのシグニとのバトルによってバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && plainFilter(filter)
      && a.bySource === 'battle_with_this' && (a.until === 'PERMANENT' || a.until === 'END_OF_TURN'));
  out = replaceIf(out,
    /対戦相手のシグニがこのシグニによってバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && plainFilter(filter)
      && a.bySource === 'by_this' && a.until === 'PERMANENT');
  out = replaceIf(out,
    /このターン[、,]パワーが[０0]以下の対戦相手のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => baseOppAll(a, target, filter) && plainFilter(filter)
      && a.whenPowerZero === true && a.until === 'END_OF_TURN');
  out = replaceIf(out,
    /対戦相手のレベル[１1]以下のシグニがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    (a, target, filter) => {
      const level = filter.level && typeof filter.level === 'object' && !Array.isArray(filter.level)
        ? filter.level as JsonRecord : {};
      return baseOppAll(a, target, filter) && level.max === 1
        && hasOnlyFilterKeys(filter, ['cardType', 'level']) && a.until === 'PERMANENT';
    });
  out = out.replace(/このターン[、,]それがバニッシュされる場合[、,]エナゾーンに置かれる代わりにトラッシュに置かれる[。]?/g,
    whole => {
      const rootAction = effect.action as JsonRecord | undefined;
      const ok = redirects.some(a => {
        const target = targetOf(a), filter = filterOf(a);
        const bindingOk = rootAction?.type === 'BANISH_REDIRECT' || a.targetsLastProcessed === true;
        return target.owner === 'opponent' && target.count === 1 && filter.cardType === 'シグニ'
          && plainFilter(filter) && bindingOk && a.until === 'END_OF_TURN';
      });
      return ok ? '' : whole;
    });
  return out;
};

/** 条件節と「代わりに」の両クラスタで使う、型ごとの厳密な置換句除去。 */
const removeModeledReplacementClauses = (js: string, text: string): string => {
  const effect = parseJsonRecord(js);
  if (!effect) return text;
  let out = text;
  const substitutes = actionsOfType(effect.action, 'BANISH_SUBSTITUTE');
  out = out.replace(/このシグニがバニッシュされる場合[、,]代わりに手札からスペルを[１1]枚捨ててもよい[。]?/g,
    whole => substitutes.some(a => {
      const trigger = a.trigger && typeof a.trigger === 'object' ? a.trigger as JsonRecord : {};
      const filter = trigger.filter && typeof trigger.filter === 'object' ? trigger.filter as JsonRecord : {};
      const cost = a.substituteCost && typeof a.substituteCost === 'object' ? a.substituteCost as JsonRecord : {};
      return trigger.owner === 'self' && trigger.count === 1 && filter.thisCardOnly === true
        && cost.discardSpell === 1 && a.optional === true;
    }) ? '' : whole);
  out = out.replace(/あなたのシグニ[１1]体がバニッシュされる場合[、,]代わりにこのシグニの下からスペル[２2]枚をトラッシュに置いてもよい[。]?/g,
    whole => substitutes.some(a => {
      const trigger = a.trigger && typeof a.trigger === 'object' ? a.trigger as JsonRecord : {};
      const cost = a.substituteCost && typeof a.substituteCost === 'object' ? a.substituteCost as JsonRecord : {};
      return trigger.owner === 'self' && trigger.count === 1 && cost.trashStackSpell === 2 && a.optional === true;
    }) ? '' : whole);
  out = out.replace(/対戦相手のターンの間[、,]このシグニがバニッシュされる場合[、,]代わりにあなたのライフクロス[１1]枚をクラッシュしてもよい[。]?/g,
    whole => substitutes.some(a => {
      const activeCondition = effect.activeCondition && typeof effect.activeCondition === 'object'
        ? effect.activeCondition as JsonRecord : {};
      const trigger = a.trigger && typeof a.trigger === 'object' ? a.trigger as JsonRecord : {};
      const filter = trigger.filter && typeof trigger.filter === 'object' ? trigger.filter as JsonRecord : {};
      const cost = a.substituteCost && typeof a.substituteCost === 'object' ? a.substituteCost as JsonRecord : {};
      return activeCondition.type === 'TURN_OWNER' && activeCondition.owner === 'opponent'
        && hasOnlyFilterKeys(activeCondition, ['type', 'owner'])
        && trigger.type === 'SIGNI' && trigger.owner === 'self' && trigger.count === 1
        && filter.thisCardOnly === true && hasOnlyFilterKeys(filter, ['thisCardOnly'])
        && cost.lifeCrash === 1 && hasOnlyFilterKeys(cost, ['lifeCrash']) && a.optional === true;
    }) ? '' : whole);
  const charms = actionsOfType(effect.action, 'CHARM_PROTECTION');
  out = out.replace(/あなたの＜([^＞]+)＞のシグニ[１1]体がバニッシュされる場合[、,]代わりにそのシグニに付いている【チャーム】[１1]枚をトラッシュに置いてもよい[。]?/g,
    (whole, story: string) => charms.some(a => {
      const filter = a.signiFilter && typeof a.signiFilter === 'object' ? a.signiFilter as JsonRecord : {};
      return filter.cardType === 'シグニ' && filter.story === story && hasOnlyFilterKeys(filter, ['cardType', 'story'])
        && a.optional === true;
    }) ? '' : whole);
  const flips = actionsOfType(effect.action, 'POWER_FLIP');
  out = out.replace(/対戦相手のシグニのパワーが対戦相手の効果によって＋される場合[、,]代わりに－される[。]?/g,
    whole => flips.some(a => {
      const target = targetOf(a);
      return target.owner === 'opponent' && target.count === 'ALL' && a.sourceOwner === 'opponent';
    }) ? '' : whole);
  const costSubstitutes = actionsOfType(effect.action, 'COST_SUBSTITUTE');
  out = out.replace(/(?:このシグニがエナゾーンにあるかぎり[、,])?あなた(?:が|は)《([白赤青緑黒無])》を支払う際[、,]代わりにあなたのエナゾーンからこのシグニをトラッシュに置いてもよい[。]?/g,
    (whole, color: string) => costSubstitutes.some(a => {
      const originalCost = Array.isArray(a.originalCost) ? a.originalCost as JsonRecord[] : [];
      const substituteCost = a.substituteCost && typeof a.substituteCost === 'object'
        ? a.substituteCost as JsonRecord : {};
      return originalCost.length === 1 && originalCost[0].color === color && originalCost[0].count === 1
        && hasOnlyFilterKeys(originalCost[0], ['color', 'count'])
        && substituteCost.banish_self === true && hasOnlyFilterKeys(substituteCost, ['banish_self'])
        && a.optional === true;
    }) ? '' : whole);
  const choices = actionsOfType(effect.action, 'CHOOSE');
  out = out.replace(/以下の([０-９\d]+)つから([０-９\d]+)つを選ぶ[。]《リコレクトアイコン》［([０-９\d]+)枚以上］代わりに([０-９\d]+)つまで選ぶ[。]?/g,
    (whole, fromRaw: string, chooseRaw: string, minArtsRaw: string, thenChooseRaw: string) => {
      const numberOf = (raw: string): number => Number(raw.replace(/[０-９]/g,
        c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)));
      return choices.some(a => {
        const recollect = a.recollectArts && typeof a.recollectArts === 'object'
          ? a.recollectArts as JsonRecord : {};
        return a.from_count === numberOf(fromRaw) && a.choose_count === numberOf(chooseRaw)
          && recollect.minArts === numberOf(minArtsRaw)
          && recollect.thenChooseCount === numberOf(thenChooseRaw) && recollect.thenUpTo === true
          && hasOnlyFilterKeys(recollect, ['minArts', 'thenChooseCount', 'thenUpTo']);
      }) ? '' : whole;
    });
  return out;
};

// 🔴**2026-08-28 §5.3 `O-117` で較正しなおした。**
//   旧実装は「`cost.energy` に5色が1枚ずつ載っている」ことを**条件の表現とみなして**いたが、
//   それは `manualEffects.ts` の古い手書きが作っていた**バグの指紋**そのものだった
//   （アーツの請求額は CSV `Cost` 由来で `effect.cost.energy` は読まれない＝5色コストは飾りで、
//    action は無条件 `FORCE_END_TURN`＝過剰実行）。⇒ **計器が旧バグを「表現済み」と追認していた**（§5-17）。
//   いまの正表現は `CONDITIONAL{ PAID_COLORS_INCLUDE_ALL{colors} }`。
const removeModeledForceEndTurnClause = (js: string, text: string): string => {
  const effect = parseJsonRecord(js);
  if (!effect || actionsOfType(effect.action, 'FORCE_END_TURN').length !== 1) return text;
  return text.replace(
    /この(?:アーツ|スペル|カード)の使用コストで((?:《[白赤青緑黒]》)+)すべてが支払われている場合[、,]このターンを終了する[。]?/g,
    (whole, colorsRaw: string) => {
      const need = colorsRaw.match(/[白赤青緑黒]/g) ?? [];
      // JSON 側に「その色をすべて要求する `PAID_COLORS_INCLUDE_ALL`」が在るときだけ表現済みとみなす。
      const conds = actionsOfType(effect.action, 'CONDITIONAL')
        .map(a => (a.condition && typeof a.condition === 'object' ? a.condition as JsonRecord : {}));
      const ok = conds.some(c => c.type === 'PAID_COLORS_INCLUDE_ALL'
        && Array.isArray(c.colors) && need.every(col => (c.colors as string[]).includes(col)));
      return ok ? '' : whole;
    });
};

const stripResultClauses = (text: string): string =>
  text.replace(/そう(しなかった|した|でない|である)場合/g, '');

export const conditionClauseExtraOk = (js: string, t: string): boolean => {
  const actionModeled = removeModeledForceEndTurnClause(js,
    removeModeledReplacementClauses(js, removeModeledBanishRedirectClauses(js, t)));
  if (actionModeled !== t && !/場合[、,]/.test(stripResultClauses(actionModeled))) return true;

  // 「あなたがベット(していた|する)場合、」＝ベット宣言の分岐節。JSON 側は `betChoose` /
  // `IS_BETTING` / `BET_CONDITION` が正表現（`condition` フィールドでは表せない）。
  if (/betChoose|IS_BETTING|BET_CONDITION/.test(js)) {
    const tb = stripResultClauses(t.replace(/あなたがベット(?:していた|する)場合[、,]/g, ''));
    if (!/場合[、,]/.test(tb)) return true;
  }
  // 「〈盤面条件〉の場合、代わりにNつ(まで)選ぶ」＝`conditionChoose` が正表現（§6.4 O-11）。
  // ⚠`betChoose` と同じ理由でここにも要る＝`condition` フィールドでは表せない選択数の置換。
  {
    const tc = stripResultClauses(stripConditionChooseClause(js, t));
    if (tc !== t && !/場合[、,]/.test(tc)) return true;
  }
  // 🆕「（このターン、）〈誰か〉が**次に**〈スペル|アーツ〉を使用する場合、それの使用コストは〜減る」＝
  //   `COST_REDUCTION{targetCardType:'スペル'|'アーツ'}` が**条件（次の1回だけ）を内包する正表現**
  //   （2026-08-27 続き682 に実測して較正・live 11効果）。
  //   🔑**「次に1回」は状態スロット側が持っている**＝executor（`effectExecutor.ts` の `COST_REDUCTION`）が
  //     `next_spell_cost_reduction` / `next_arts_cost_reduction` へ積み、`spellUseGate` / `ArtsModal` が読み、
  //     `BattleScreen` が使用時にクリアする。**`condition` フィールドでは表せない**（`PREVENT_NEXT_DAMAGE` と同型）。
  //   ⚠**該当11効果はすべて `ACTIVATED`／`AUTO`**＝場の CONTINUOUS を走査する常設修飾の経路
  //     （`effectEngine.ts` の `scanOwner`）は通らない。だから「ターン中ずっと安くなる」過剰実行は起きていない。
  //     ⚠**もし将来 `CONTINUOUS` の `COST_REDUCTION{スペル}` が現れたら話が変わる**＝そちらは本当に常設なので
  //     この較正が偽陰性になる。golden `Sheet1 B4` が executor 側の意味を固定している。
  //   ⚠較正キーは narrow に＝**当該節を除いて他に `場合、` が残らないときだけ**合格させる（残渣チェック）。
  //   🆕**色限定も同じ形**（2026-09-05・§5.3 `O-259` 第1バッチ・`WXK01-060-E1`
  //     「次に**緑の**アーツを使用する場合」）＝色は `CostReductionAction.color` に載り、
  //     engine が `next_arts_cost_reduction[].targetColor` へ持ち越して使用時に絞る。
  //     ⚠**色を許すのは `COST_REDUCTION` に `color` が載っているときだけ**にはしていない＝
  //       色を落とした payload なら他の計器（golden `O-259 第1`）が落ちるので二重に見張る必要はない。
  if (js.includes('"type":"COST_REDUCTION"') && /"targetCardType":"(?:スペル|アーツ)"/.test(js)) {
    const tn = stripResultClauses(
      t.replace(/(?:このターン[、,])?(?:あなたが)?次に(?:あなたが)?(?:[白赤青緑黒]の)?(?:スペル|アーツ)を使用する場合[、,]/g, ''));
    if (tn !== t && !/場合[、,]/.test(tn)) return true;
  }
  // 🆕2026-08-30 較正＝「（このターン、）〈ライフクロス〉が〜クラッシュされる場合、代わりに〜してもよい」は
  //   `LIFE_CRASH_REPLACE` が**置換の発動条件を内包する正表現**（`effectExecutor.ts:9020` が消費）。
  //   `PREVENT_NEXT_DAMAGE` と同型で `condition` フィールドでは表せない。
  //   ⚠**注釈（…）はルール文であって効果本文ではない**ので、残渣判定の前に落とす
  //     （`WX24-P4-009-E1` の「（デッキが９枚以下の場合は置き換えられない）」で残渣が残っていた）。
  //   ⚠narrow に取る＝当該節を除いた残りに `場合、` が残るならフラグを維持する。
  if (js.includes('"type":"LIFE_CRASH_REPLACE"')) {
    const tl = stripResultClauses(t
      .replace(/（[^）]*）/g, '')
      .replace(/(?:このターン[、,])?あなたのライフクロス(?:[０-９\d]+枚)?が[^。]{0,30}?クラッシュされる場合[、,]/g, ''));
    if (tl !== t && !/場合[、,]/.test(tl)) return true;
  }
  // 🆕2026-08-30 較正＝「〈2体を対象とし〉それらのレベルが同じ場合、それらの場所を入れ替える」は
  //   `REARRANGE_SIGNI{swapIfSameLevel:true}` が条件を内包する正表現（`effectExecutor.ts:10251` が消費）。
  if (js.includes('"swapIfSameLevel":true')) {
    const ts = stripResultClauses(t.replace(/それらのレベルが同じ場合[、,]/g, ''));
    if (ts !== t && !/場合[、,]/.test(ts)) return true;
  }
  // 「配置する場合」は条件節ではなく FORCE_PLACE_FRONT の行動表現。
  if (js.includes('FORCE_PLACE_FRONT')) {
    const tf = stripResultClauses(t.replace(/(?:対戦相手|あなた)が[^。]{0,12}?を?配置する場合[、,]/g, ''));
    if (!/場合[、,]/.test(tf)) return true;
  }
  // 「公開して、それが <desc> の場合」を filter で等価表現する形。識別子と残渣を全件照合する。
  if (!js.includes('REVEAL_AND_PICK') && !(js.includes('ADD_TO_FIELD') && js.includes('"fromTop":true'))) return false;
  let allCovered = true;
  const zh = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  // 🆕2026-08-30 較正＝**記述子の語彙表を外出しにした**。
  //   🔴旧実装は ＜X＞／レベル閾値／「シグニ」／単色 の**4つしか知らず**、`REVEAL_AND_PICK.filter` に
  //     正しく載っている 15効果（スペル／レベルの偶奇／《ライズアイコン》／《ディソナアイコン》／
  //     《X》以外／センタールリグと共通する色／複数色 OR／無色ではない／自身よりパワーが低い）が
  //     まとめて高シグナルへ落ちていた。
  //   ⚠**残渣チェックは旧実装のまま維持する**＝語彙を1つ足すたびに「その語を desc から取り除き、
  //     残りが空でなければ不合格」を通す。**知らない修飾が1つでも残ればフラグは立ったまま。**
  //   ⚠**各規則は JSON 側のキーを実際に要求する**（語を消すだけの規則を作らない）。
  //     OR は「同じ意味を別綴りで持つ」場合だけ（`hasRiseIcon` と `"hasIcon":"ライズ"`）。
  const DESC_RULES: Array<{ re: RegExp; need: (m: RegExpMatchArray) => string[][] }> = [
    { re: /《ライズアイコン》を持たない/, need: () => [['noRiseIcon']] },
    { re: /《ライズアイコン》を持つ/, need: () => [['hasRiseIcon', '"hasIcon":"ライズ"']] },
    { re: /《ディソナアイコン》/, need: () => [['"isDisona":true']] },
    { re: /《([^》]+)》以外/, need: m => [[`"excludeCardName":"${m[1]}"`]] },
    { re: /(?:あなたの)?センタールリグと共通する色を持つ/, need: () => [['colorMatchesLrig']] },
    { re: /レベルが偶数/, need: () => [['"levelParity":"even"']] },
    { re: /レベルが奇数/, need: () => [['"levelParity":"odd"']] },
    { re: /無色ではない/, need: () => [['nonColorless']] },
    { re: /この(?:シグニ|カード)よりパワーの低い/, need: () => [['powerLtSelf']] },
    { re: /スペル/, need: () => [['"cardType":"スペル"']] },
  ];
  const t2 = t.replace(/(?:それ|そのカード|この方法で公開したカード)が([^。]*?)(ではない)?場合[、,][^。]*。?/g,
    (whole, desc: string, neg: string | undefined) => {
      const need: string[][] = [];
      let rest = desc;
      for (const rule of DESC_RULES) {
        const m = rest.match(rule.re);
        if (!m) continue;
        need.push(...rule.need(m));
        rest = rest.replace(rule.re, '');
      }
      for (const m of rest.matchAll(/＜([^＞]+)＞/g)) need.push([`"${m[1]}"`]);
      const lvMin = rest.match(/レベル([０-９\d]+)以上/);
      const lvMax = rest.match(/レベル([０-９\d]+)以下/);
      const lvEq = rest.match(/レベル([０-９\d]+)(?!以)/);
      if (lvMin) need.push([`"min":${zh(lvMin[1])}`]);
      else if (lvMax) need.push([`"max":${zh(lvMax[1])}`]);
      else if (lvEq) need.push([`"level":${zh(lvEq[1])}`]);
      if (/シグニ/.test(rest)) need.push(['"cardType":"シグニ"']);
      // 🆕色は**列挙を全部**要求する（「白か黒の」＝`"color":["白","黒"]`）。旧実装は先頭1色しか見ず、
      //   配列形にも当たらなかった。
      const colors = [...new Set([...rest.matchAll(/([白赤青緑黒])[のか]/g)].map(m => m[1]))];
      for (const c of colors) need.push([`"color":"${c}"`, `"${c}"`]);
      if (neg) need.push(['elseAction']);
      const residue = rest
        .replace(/＜[^＞]+＞/g, '').replace(/レベル[０-９\d]+(?:以上|以下)?/g, '')
        .replace(/[白赤青緑黒][のか]/g, '').replace(/シグニ|カード/g, '')
        .replace(/[のかそれ、\s]/g, '').trim();
      if (residue !== '' || need.length === 0
        || !need.every(group => group.some(k => js.includes(k)))) { allCovered = false; return whole; }
      return '';
    });
  return allCovered && t2 !== t && !/場合[、,]/.test(stripResultClauses(t2));
};

/**
 * 「〈盤面条件〉の場合、代わりにNつ(まで)選ぶ」＝**選択数の置換**を落とす。
 * JSON 側の正表現は `conditionChoose`（§6.4 O-11・続き531）で、`betChoose` と同じく
 * `CONDITIONAL` では表せない＝キー表に載らないため、較正しないと
 * **正しく表現した札が「代わりに」だけを理由に高シグナルへ落ちる**。
 * ⚠無条件マスクにはしない（この節を除いた残りに「代わりに」があればフラグ維持）。
 * 🆕**`additionalCostChoose` も同じ**（§5.3 `O-60` 第60バッチ・2026-09-03）＝
 * 「**追加で〈コスト〉を支払っていた／捨てていた場合**、代わりにKつ選ぶ」の正表現。
 * 🔑**較正の理由は続き531 と同じ**＝キー表に載らないキーで正しく表現した札が高シグナルへ落ちる。
 * ⚠**この形は engine 受け皿 STUB を撤去した副作用で初めて census に見えるようになった**
 * （`vocabCensus` は STUB を含む効果を高シグナルから免除するため）＝**退化ではなく可視化**。
 */
const stripConditionChooseClause = (js: string, text: string): string =>
  /"conditionChoose"|"additionalCostChoose"/.test(js)
    ? text.replace(/[^。]*?場合[、,]代わりに[０-９\d一二三四五六七八九]+つ(?:まで)?を?選ぶ[。]?/g, '')
    : text;

/**
 * 🆕2026-08-30 較正＝多段閾値【常】「N以上であるかぎり X。M以上であるかぎり、**代わりに** Y。」を
 * `effectParser.ts` の `applyGradedThresholdBatch` が**帯分解**（`AND[gte lo, lt hi]`）または
 * **加算分解**（上位帯には差分だけを足す）して切り出した**兄弟効果**（`-E1b` / `-E2b`）。
 * この形では ①置換は `activeCondition` の帯そのもの ②数値は**差分だけ**を持つのが正しい表現なので、
 * 「代わりに(置換)」「数値不一致」「逆:JSON数値が原文に無い(幻覚)」の3軸がまとめて誤爆する
 * （実測5効果＝`WXDi-P05-076-E1b`／`WXEX1-33-E2b`／`WXK02-038-E1b`／`WXK10-035-E1b`／`WXK10-036-E1b`）。
 * 🔴**narrow**＝`splitBandSourceText` が切り出した**置換文1文だけ**の原文ブロックで、かつ
 * `activeCondition` を持つものに限る（本体側の効果や、他の文が続く効果は素通しする）。
 */
export const isGradedBandSibling = (js: string, t: string): boolean =>
  /^[^。]*かぎり[、,]代わりに[^。]*。?$/.test(t.trim()) && /"activeCondition":\{/.test(js);

export const replacementClauseExtraOk = (js: string, t: string): boolean => {
  const modeled = removeModeledReplacementClauses(js, t);
  if (modeled !== t && !/代わりに/.test(modeled)) return true;
  const ccStripped = stripConditionChooseClause(js, t);
  if (ccStripped !== t && !/代わりに/.test(ccStripped)) return true;
  return /betChoose|IS_BETTING|BET_CONDITION/.test(js)
    && !/代わりに/.test(t.replace(/あなたがベット(?:していた|する)場合[、,]代わりに[^。]*。?/g, ''));
};

// キー表は 2026-07-04 に抜き取り検査で較正済み（SELF_POWER_GTE / levelFilter:"same" / $ref 等の
// 条件系・動的解決系の表現を偽陽性として除外できることを確認）。新語彙を DSL に足したらここにも足す。
// 続き17追加分の較正メモ: クラス＝JSON語彙は `story`／色＝コスト側（energy/handDiscardSigni）の色値は
// 正当なので extraOk で色値単位判定／「持続(ターン終了時まで)」は不採用＝engine が INSTANT の
// POWER_MODIFY/GRANT_KEYWORD を temp バケツ（ターン終了時リセット）で吸収するため偽陽性が支配的。
// 続き18追加分の較正メモ: 基本パワー＝`POWER_SET`／コイン＝`GAIN_COIN`（大文字）+cost `coin`／
// LB有無は effectType 判定（STUB id への部分一致誤爆回避）／マーカー系は引用『「…」』と
// 「【出】能力/効果」参照文を除去してから判定／「対戦相手→opponent不在」は HAND_DIFF 等の
// 条件型で正当表現されるため不採用（未較正）。
const PATTERNS: Pattern[] = [
  {
    name: '最上級(最も×パワー/レベル)',
    // 🆕2026-08-30 較正＝`一番` の直後が `上/下` のときは**デッキの位置**（「デッキの一番下に置く」）であって
    //   最上級ではない。`一番下に置く：対戦相手の` のような10字以内に「レベル」が続くと誤爆していた
    //   （`WXK10-043-E2`／`WXK10-057-E2`＝どちらも `level.max` を正しく持っている）。
    re: /(最も|一番(?![上下]))[^。]{0,10}(パワー|レベル)|(パワー|レベル)[^。]{0,6}(最も|一番(?![上下]))(高|低|大き|小さ)/,
    keys: ['superlative', 'HIGHEST', 'LOWEST'],
  },
  {
    name: '動的比較(〜より高い/低い)',
    re: /より[^。]{0,6}(高い|低い|大きい|小さい)/,
    keys: ['powerLtSelf', 'powerLteSelf', 'powerGtSelf', 'levelLtSelf', 'levelGtSelf',
      'powerLtTrigger', 'powerLteTrigger', 'levelLtTrigger', 'levelGtTrigger', 'powerLtAnyAlly', 'powerLtPrinted', 'powerGtPrinted',
      'powerBelowLeftCard', 'levelBelowLeftCard',
      'powerLteLastProcessed', 'powerLtLastProcessed', 'powerLtCostTrashed', 'levelLteLastProcessed', 'levelLtLastProcessed', 'levelLteDiscardSigni',
      // 🆕2026-08-31 続き748＝比較の基準が「直前に処理した札＋N」「アクセのホスト」の綴り。
      'levelEqLastProcessedPlus', 'powerLtAcceHost',
      'levelBelow', 'powerBelow', 'LowerLevel', 'LOWER', 'HIGHER',
      // 🆕2026-08-30 較正＝**基準が「自分」以外の比較キー**が対応表から漏れていた（実測5効果を全数目視）。
      //   `levelLtOppLrig`（対戦相手のセンタールリグより低いレベル）／`levelGtLastProcessed`（それよりレベルの高い）／
      //   `LRIG_LEVEL_CMP_OPP`（自センターと相手センターのレベル比較・Condition 型）／
      //   `banishedLevelLtWatcher`（このシグニより低いレベルのシグニがバニッシュされたとき・triggerCondition）。
      'levelLtOppLrig', 'levelGtLastProcessed', 'LRIG_LEVEL_CMP_OPP', 'banishedLevelLtWatcher',
      // 🆕`compareToSelf`＝`ActiveCondition.FRONT_SIGNI{compareToSelf:{key,operator}}`
      //   （「このシグニより**レベルの高い**シグニがこの正面にあるかぎり」`WX10-036-E2`）。
      //   関係で表す正表現なのに対応表から漏れていた。
      'compareToSelf'],
  },
  {
    name: 'パワー閾値(NN以上/以下)',
    re: /パワー(が)?[０-９\d]+以[上下]/,
    // `minPower` = FIELD_SIGNI_POWER_COUNT（「あなたの場にパワーN以上のシグニがある場合」）の閾値フィールド。
    // `powerLtSelf`/`powerGtSelf` = 「このシグニより低い/高いパワー」の動的比較（値ではなく関係で表す正表現）。§5c で較正。
    keys: ['powerRange', 'SELF_POWER', 'FRONT_SIGNI_POWER', 'POWER_GTE', 'POWER_LTE', 'powerGte', 'powerLte', 'powerMin', 'powerMax', 'minPower',
      // 🆕2026-08-30 較正＝**「パワーが０以下になったとき」は timing で表す**（`ON_SIGNI_POWER_ZERO_OR_LESS`）。
      //   閾値そのものが型名に埋まっているので `powerRange` 系のどれにも当たらなかった（実測5効果）。
      //   `whenPowerZero`＝`BANISH_REDIRECT` の「パワーが０以下の対戦相手のシグニが」限定（実測2効果）。
      'ON_SIGNI_POWER_ZERO_OR_LESS', 'whenPowerZero'],
  },
  {
    name: 'レベル閾値(N以上/以下)',
    re: /レベル[０-９\d]以[上下]/,
    // `LRIG_LEVEL` = 「あなたの/対戦相手のセンタールリグがレベルN以上」条件（値は value）。
    // `LRIG_LEVEL_CMP_OPP` = 両者のレベル比較。いずれもレベル閾値の正表現なのに対応表から漏れていた（§5c で較正）。
    // 🆕`GUARD_MAX_LV<n>`／`GUARD_LV<n>[_<m>…]`＝**レベルが `BLOCK_ACTION.actionId` の文字列に埋まっている**形
    //   （§6.4 `O-41`。`effectExecutor.ts:3890` が消費）。「対戦相手はレベルN以下のシグニで【ガード】ができない」は
    //   これが正表現で、`level` フィールドは持たない＝キー漏れによる偽陽性だった（`WX01-004-E3`／`WX18-040-E1`）。
    //   ⚠`GUARD_LV_DECLARED`／`GUARD_LV_LAST_DOWNED` は**動的**（宣言値・直前にダウンしたレベル）で
    //     literal 閾値ではないが、そもそも原文に「レベルN以上/以下」が出ないので本 re に掛からない。
    //   🆕2026-08-31 較正＝`accedHostMaxLevel` / `accedHostMinLevel`（`triggerCondition`＝「【アクセ】として
    //     **レベルN以下/以上の**シグニに付いたとき」）は **大文字 L** なので `"level"` にも `levelMax` にも
    //     部分一致しなかった（`WX17-076-E2/E3` が実装済みのまま高シグナル）。
    keys: ['"level"', 'levelRange', 'levelFilter', 'LEVEL_GTE', 'LEVEL_LTE', 'levelMax', 'levelMin', 'requiredLevel', 'LRIG_LEVEL',
      'GUARD_MAX_LV', 'GUARD_LV', 'accedHostMaxLevel', 'accedHostMinLevel'],
    // 🆕2026-08-31 較正＝【ビート】の枚数/レベル条件は `{"type":"BEAT_CONDITION","condText":"レベル３以上が４枚以上"}`
    //   という**全角のままの生文字列**で保持され、`effectEngine.ts` の `checkBeatCondition` が全角のまま
    //   parse して**実際に評価している**（＝表現済み）。「小さい数」軸では既に較正済みだったのに
    //   こちらが漏れていた（`WXK08-041-E2`）。⚠**JSON 全体を zen2han しない**＝`condText` の値だけを見る。
    extraOk: (js, t) => {
      const z2h = (x: string) => x.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
      const lv = [...z2h(t).matchAll(/レベル(\d)以[上下]/g)].map(m => m[1]);
      if (lv.length === 0) return false;
      const beatNums = new Set(
        [...js.matchAll(/"condText":"([^"]*)"/g)]
          .flatMap(m => [...z2h(m[1]).matchAll(/\d+/g)].map(x => x[0])),
      );
      return lv.every(n => beatNums.has(n));
    },
  },
  {
    name: '同一性(〜と同じ色/レベル/名前)',
    re: /と同じ(色|レベル|カード名|名前|クラス)/,
    keys: ['levelEq', 'colorMatchesLrig', 'sameAs', '"same"', 'sameLevel', 'sameName', 'sameColor',
      'levelEqualsVar', 'SAME_', 'nameEq', 'nameMatchesAnyFieldSigni', 'fetchCardName',
      // namesFromTargets＝§6.4 O-3 の `SIGNI_DEPLOY_BAN`（「それと同じ名前のシグニを新たに場に出せない」）。
      // 対象のカード名を**実行時に焼き込む**指定で、同一性をこの型で正しく表現している（続き487 で追加）。
      // levelFromLastProcessed＝§6.4 O-3 の `SIGNI_ATTACK_BAN`（「そのカードと同じレベルのシグニでアタックできない」）。
      // 公開したカードのレベルを**実行時に焼き込む**指定（続き489 で追加）。`levelEq*` とは別綴り。
      'levelFromLastProcessed',
      // 🆕2026-08-30 較正＝`nameMatchesAnyTrashCard`（「対戦相手のトラッシュにあるいずれかのカードと同じ名前の」）は
      //   2026-08-30 に新設した受け皿なのに対応表へ足し忘れていた（実測1効果）。
      'nameMatchesAnyTrashCard',
      // 🆕2026-08-30 較正＝`NAME_BAN`（「それと同じ名前のカードを使用できない」）と
      //   `GUARD_LV_LAST_DOWNED`（「この方法でダウンしたシグニと同じレベルのシグニで【ガード】ができない」）は
      //   **同一性を実行時に焼き込む正表現**（`levelFromLastProcessed` / `namesFromTargets` の兄弟）。
      'NAME_BAN', 'GUARD_LV_LAST_DOWNED',
      'namesFromTargets', 'nameEqCostTrashed'], // nameEq*=バッチ5b（nameEqLastProcessed）・field name集合=第14波・fetchCardName=PR-470A 名指しフェッチ
  },
  {
    name: '共通する色',
    re: /共通する色/,
    // colorMatches=バッチ5系列（Lrig/LastProcessed/UnderCards/CostTrashed）・SHARE_COLOR=FIELD_LRIGS_SHARE_COLOR/LAST_PROCESSED_SHARE_COLOR
    // 🆕`sourceSharedColorWithSelf`＝「このシグニは**自身と共通する色を持つ**対戦相手のシグニの効果を受けない」
    //   （`WX11-032-E2`）。`GRANT_PROTECTION` 側の保護元限定なので `colorMatches*` 系のどれにも当たらなかった。
    keys: ['MatchesLrig', 'eachDistinctColor', 'commonColor', 'sharedColor', 'SAME_COLOR', 'COMMON_COLOR', 'colorMatches', 'SHARE_COLOR', 'NO_COMMON_COLOR',
      'sourceSharedColorWithSelf'],
  },
  {
    name: '凍結状態フィルタ',
    re: /凍結状態の/,
    keys: ['isFrozen'],
  },
  {
    name: 'ダウン/アップ状態フィルタ',
    re: /(ダウン状態の|アップ状態の)/,
    keys: ['isDown', 'isUp'],
    // 「アップ状態の［レベルNの］［センター］ルリグN体をダウンする」はコスト `cost.lrigDown` が
    // 限定（count / level / centerOnly）ごと表現済み＝この語形だけを理由に高シグナルへ落ちるのは偽陽性
    // （続き218 で lrigDown を持つ全21効果を個別確認。うち6件は限定が実際に落ちていた真バグで、
    //  parser/支払い経路を直してからここを緩めている）。
    // ⚠ 無条件マスクにはしない＝コスト句を除いた残りに状態語が残るならフラグを維持する
    //   （lrigDown コストと「アップ状態のシグニ」フィルタを併せ持つ将来のカードを隠さないため）。
    // 🆕2026-08-30 較正＝**自分自身／自分のセンタールリグの「アップ状態か」は `Condition` 型で表す**
    //   （`THIS_CARD_IS_UP` / `THIS_CARD_IS_DOWN` / `CENTER_LRIG_IS_UP`＝`src/types/effects.ts:401-403`）。
    //   計器は `TargetFilter` 語彙の `isUp`/`isDown` だけを探していたので、**正しく条件化されている
    //   「このシグニがアップ状態の場合」族が丸ごと高シグナルへ落ちていた**（`vocabCensus.ts` 冒頭の
    //   続き704 メモが「計器の認識漏れ」と書いたまま較正されずに残っていた分）。
    //   ⚠ 無条件マスクにはしない＝**その節を除いた残りに状態語が残るならフラグを維持する**
    //     （条件は自分、フィルタは相手、という併用カードを隠さないため）。
    extraOk: (js, t) => {
      let s = t;
      if (js.includes('THIS_CARD_IS_UP')) {
        s = s.replace(/(?:この(?:シグニ|カード|レゾナ)が)?アップ状態(?:の場合|である(?:かぎり|限り))/g, '');
      }
      if (js.includes('THIS_CARD_IS_DOWN')) {
        s = s.replace(/(?:この(?:シグニ|カード|レゾナ)が)?ダウン状態(?:の場合|である(?:かぎり|限り))/g, '');
      }
      if (js.includes('CENTER_LRIG_IS_UP')) {
        s = s.replace(/あなたのセンタールリグがアップ状態(?:の場合|である(?:かぎり|限り))/g, '');
      }
      if (s !== t && !/(ダウン状態の|アップ状態の)/.test(s)) return true;
      return (js.includes('lrigDown') || js.includes('lrigDownVariable'))
        && !/(ダウン状態の|アップ状態の)/.test(
          t.replace(/アップ状態の(?:レベル[０-９\d]+の)?(?:センター)?ルリグ(?:[０-９\d]+体を|を好きな数)ダウンする/g, ''),
        );
    },
  },
  {
    name: '名前包含(カード名に《X》を含む)',
    re: /カード名に《[^》]+》を含む/,
    // 🆕2026-08-30 較正＝`LRIG_NAME_CONTAINS`（「場にカード名に《X》を含むセンタールリグがいる」条件）は
    //   **大文字の `NAME_CONTAINS`** なので `'nameContains'`（キャメル）に当たらなかった（実測2効果）。
    keys: ['cardName', 'cardNames', 'nameContains', 'NAME_CONTAINS'],
  },
  {
    name: '否定フィルタ(〜ではない○○)',
    re: /では?ない(シグニ|カード|スペル|ルリグ)/,
    // 🆕2026-09-06 較正（§5.3 `O-259` 第9バッチ）＝`targetNonColorlessLrig`
    //   （「**無色ではない**ルリグにグロウするためのエナコストは《赤×0》になる」＝`WXK11-014-E1`）。
    //   🔑これは**退化ではなく可視化**＝痕跡 STUB から実アクションへ昇格した瞬間に
    //   STUB 免除が外れて高シグナルへ立った（実体は原文どおり実装済み）。
    keys: ['Exclude', 'exclude', 'nonColorless', 'noGuard', 'notResona', 'isResona', 'targetNonColorlessLrig'],
  },
  {
    name: '数量比例(1枚/1体につき)',
    re: /(１|1)(枚|体|つ)につき/,
    // 🆕`countFromZone`＝**ゾーンの枚数（÷unitSize）×per** をそのまま数える正表現（`CountFromZone`。
    //   `resolveCountRef`／`countFromZone()` が消費）。「あなたの場にある＜X＞のシグニ1体につき」等。
    // 🆕`perAllSigni`＝`ATTACH_CHARM` の「相手のシグニ**1体につき**1枚ずつ」（`to.count:'ALL'` と対で使う）。
    //   どちらも「1枚/1体につき」の語彙そのものなのに対応表から漏れていた（実測10効果が偽陽性）。
    // 🆕`deltaFromZone`＝`POWER_MODIFY` 側の同義キー（§5.3 `O-141`・2026-08-29）。中身は同じ
    //   `CountFromZone` なのに**綴りが違うだけで部分一致しない**＝`countFromZone` だけを表に載せていた
    //   ため `WX14-048-E1`／`WXK09-060-E1` が偽陽性で高シグナルに立っていた（`maxCost`／`Under` と同じ罠）。
    keys: ['deltaPer', 'PER_', 'perCount', 'countFilter', 'PerCard', 'PerLevel', 'PerCharm',
      '$ref', 'last_processed', 'lastProcessed', 'addLast', 'costScaling',
      'countFromZone', 'deltaFromZone', 'perAllSigni',
      // 🆕2026-08-30 較正＝`countPerLastProcessed`（「この方法で〜したカード1枚につき」）は
      //   `'lastProcessed'`（小文字 l）にも `'PerCard'` にも当たらない綴りだった（実測2効果）。
      'countPerLastProcessed',
      // 🆕2026-08-31 較正＝`colorMatchesLrigIndex`（`LOOK_PICK_CHAIN` の stage を**場のルリグ1体につき1段**
      //   展開する正表現。`WXDi-P15-005-E1`「あなたの場にいるルリグ**１体につき**そのルリグと共通する色を
      //   持つカードをそれぞれ１枚まで公開し」）＝比例そのものを stage 数で内包するので `$ref` にも
      //   `countFromZone` にも当たらない。
      'colorMatchesLrigIndex'],
  },
  {
    name: '合計制約(合計がN以上/以下)',
    re: /(パワー|レベル|コスト)の合計が[０-９\d]+以[上下]?/,
    // ⚠`maxCost` は続き376c 追加＝`COUNTER_SPELL{maxCost:N}` が「コストの合計がN以下のスペル」の正表現。
    //   対応表には `costMax`（TargetFilter 側の名前）しか無く、**大文字小文字が違うだけで部分一致しない**
    //   ため偽陽性になっていた（`WX13-015-E1`。§5d-0 ② の無作為20件で発見）。
    //   ⚠これは続き368 の `minPower`／`Under` と**同じ罠**＝「対応語彙は部分一致なので大文字小文字で穴が空く」。
    // 🆕`costThreshold`＝`PLAY_FREE`／`PLAY_FREE_FROM_TRASH` の「**コストの合計がN以下**のスペル/アーツ」。
    //   `costMax`（TargetFilter 側）とは綴りが違うだけの同義で、`maxCost` を足したとき（続き376c）と同じ罠。
    keys: ['costMax', 'costMin', 'maxCost', 'Sum', 'sum', 'totalPower', 'totalLevel',
      // 🆕2026-08-30 較正＝`FIELD_LEVEL_SUM` / `LAST_PROCESSED_LEVEL_SUM` は**大文字の `_SUM`** なので
      //   `'Sum'`（キャメル）に当たらなかった（`*SourceStory` と同じ綴り違いの罠。実測6効果を全数目視）。
      '_SUM',
      'costThreshold'],
  },
  {
    name: 'それぞれ異なる',
    re: /それぞれ(色|レベル|カード名|名前)?の?異なる/,
    // 🆕2026-08-31 較正＝`CountFromZone.distinctBy:'level'`（「トラッシュにある**それぞれレベルの異なる**
    //   ＜X＞のシグニ1枚につき－N」＝`WX14-048-E1`）が対応表から漏れていた。`distinctName`／`distinctLevels`
    //   とは綴りが違うだけで意味は同じ軸（`maxCost`／`Under` と同じ「綴り違いで部分一致しない」罠）。
    // 🆕2026-08-31 較正＝`TRASHED_DISTINCT_LEVELS_GTE`（「この方法で**それぞれレベルの異なる**シグニ４枚が
    //   トラッシュに置かれた場合」＝`WXK03-025-E1`）。型名がそのまま軸を表しているのに、対応表が
    //   `distinctLevels`（複数形・`HAS_CARD_IN_FIELD` 側の綴り）しか持っていなかった。
    keys: ['eachDistinct', 'distinctName', 'selectionConstraint', 'distinctLevels', 'distinctBy', 'TRASHED_DISTINCT_LEVELS_GTE'], // selectionConstraint=バッチ5c の集合制約・distinctLevels=HAS_CARD_IN_FIELD 条件
  },
  {
    name: '奇数/偶数',
    re: /(奇数|偶数)/,
    keys: ['levelParity', 'odd', 'even'],
  },
  // ---- 2026-07-04 続き17 追加分（死角調査＝抜き取り較正済み。確定バグ例は PLAN.md §4 続き17）----
  {
    // 「そうした/そうしなかった場合」は直前の任意行動の帰結（then連鎖で表現）なので状態条件から除外
    name: '条件節(〜の場合)',
    re: /場合[、,]/,
    pre: t => t
      .replace(/そう(しなかった|した|でない|である)場合/g, '')
      // 🆕2026-08-31 較正＝「対戦相手は〈X〉してもよい。**〈X〉した場合**、…**〈X〉しなかった場合**、…」は
      //   `CHOOSE{opponentResponds}` の2分岐そのものが条件を内包する正表現（`PR-Di007-E1`）。
      //   ⚠**対で現れるときだけ**落とす（片方だけの「〜した場合」は従来どおり条件節として数える）。
      .replace(/([^、。]{1,8})をした場合(?=[^。]*。[^。]*\1をしなかった場合)/g, '')
      .replace(/([^、。]{1,8})をしなかった場合/g, ''),
    keys: ['condition', 'Condition', 'CONDITIONAL', 'HAS_CARD_IN_FIELD', 'COUNT_THRESHOLD',
      'DECK_TOP', 'TRASH_HAS', 'ENERGY_HAS', 'HAND_COUNT', 'untilHandCount', 'LIFE_COUNT', 'TRASH_COUNT',
      'FIELD_COUNT', 'ENERGY_COUNT', 'LRIG_LEVEL', 'LRIG_STORY', 'LRIG_TEAM', 'LRIG_NAME',
      'ARTS_USED', 'LIFE_CRASHED', 'FIELD_HAS', 'FIELD_SIGNI', 'FIELD_CLASS',
      // 「このターン、次にあなたが（シグニ/ルリグによって）ダメージを受ける場合、代わりに〜」は
      // 置換シールド予約アクションが条件を内包する正表現（続き25・46枚較正）
      'PREVENT_NEXT_DAMAGE', 'REPLACE_NEXT_DAMAGE',
      // 「あなたが次のあなたのドローフェイズにカードをN枚引く場合、代わりにM枚引く」は
      // `RESERVE_DRAW_PHASE_REPLACEMENT{fromCount:N}` が**条件（N枚引く場合）を内包する正表現**
      // （§6.4 O-3 続き492・live 1件）。⚠較正キーは narrow に取る＝`DRAW` を鍵にすると
      //   ドロー系の高シグナルを丸ごと隠す。
      'RESERVE_DRAW_PHASE_REPLACEMENT',
      // 🆕§5.3 `O-251`＝「**選んだ数が3つ以上の場合**、使用コストは選んだ数から2を引いた数だけ増える」
      //   （`WX13-003-E1`）。条件は `costScaling[].minCount` に載っており **`CONDITIONAL` にはならない**
      //   （コストは支払い時に解決するので action の木に条件節が現れない）。
      //   ⚠narrow に取る＝この綴りは live 4効果しか無い（`declaredChooseCount` を持つ札だけ）。
      'declaredChooseCount',
      // 🆕`"once":true`＝`INSTALL_DELAYED_TRIGGER` の「それがこのターンであなたの**最初の**
      //   リフレッシュ**である場合**」（`WX09-Re06-E1`）。**回数条件を設置側のフラグで内包する正表現**で、
      //   `CONDITIONAL` にはならない。⚠narrow に取る＝`usageLimit:"once_per_turn"` は
      //   `"once_per_turn"` なのでこのキー（閉じ引用符つき）には当たらない。
      '"once":true',
      // 🆕2026-08-31 較正＝`nameMatchesAnyFieldSigni`（「それらのシグニがそれぞれあなたの場にある
      //   シグニと**同じカード名の場合**」を pick の filter で内包する正表現。`WX26-CP1-061-SONG`）。
      'nameMatchesAnyFieldSigni',
      // 🆕2026-08-31 較正＝**置換/予約アクションは「〜する場合」の条件節を型そのものに内包する**
      //   （既に較正済みの `PREVENT_NEXT_DAMAGE` / `RESERVE_DRAW_PHASE_REPLACEMENT` と同じ族）。
      //   `BANISH_REDIRECT`＝「〈X〉がバニッシュされる**場合**、〜代わりに〜」（`WX24-P4-050-E2`）／
      //   `GROW_COST_REDUCTION`＝「次にアシストルリグにグロウする**場合**、コストは減る」（`WX24-P2-043-E1`）。
      'BANISH_REDIRECT', 'GROW_COST_REDUCTION'],
    // 「（公開して）それが＜X＞のシグニの場合、それを手札/エナ/場へ」は REVEAL_AND_PICK{filter:story}
    // の pick 表現で条件が JSON に載る（続き24・70枚較正＝WX02-030/WXK01-050 系サイクル）。
    // 各節の＜X＞が JSON の story 値に居ることを個別確認し、他に条件節が残らないときだけ合格。
    extraOk: conditionClauseExtraOk,
  },
  {
    name: 'クラス指定(＜X＞のシグニ)',
    re: /＜[^＞]+＞の(シグニ|カード)/,
    keys: ['story', 'cardClass', 'sharedClass', 'CLASS'],
    // 🆕2026-08-30 較正＝**トリガー元のクラス限定は `triggerCondition` の `*SourceStory` に載る**
    //   （`banishedSourceStory` / `revealSourceStory` / `trashSourceStory` /
    //    `powerDecreaseSourceStory` / `discardCostSourceStory`）。
    //   🔴対応表の `story` は**小文字**なので、**大文字 S の綴りには一度も当たらなかった**
    //   （`maxCost` / `Under` / `deltaFromZone` と同じ「綴り違いで部分一致しない」罠。実測8効果）。
    //   ⚠**キー表に足すのではなく `extraOk` にする**＝「＜X＞の効果によって発火」と
    //     「＜Y＞のシグニを対象とする」を併せ持つ札で、**対象側の脱落まで隠さない**ため。
    //     その節を除いた残りに ＜…＞の(シグニ|カード) が残るならフラグを維持する。
    extraOk: (js, t) => {
      let stripped = t.replace(/＜([^＞]+)＞の(?:シグニ|カード)(?=の)/g,
        (whole, story: string) => new RegExp(`"[A-Za-z]*SourceStory":"${story}"`).test(js) ? '' : whole);
      // 🆕2026-08-31＝`accedHostStory`（「このカードが【アクセ】として＜X＞のシグニ**に付いたとき**」）。
      //   装着先ホストのクラス限定で、綴りが `story`／`*SourceStory` のどちらとも違うため当たらなかった
      //   （`WX17-076-E2/E3`）。⚠助詞が「の」ではなく「に」なので上の strip では落ちない。
      stripped = stripped.replace(/＜([^＞]+)＞の(?:シグニ|カード)に付いたとき/g,
        (whole, story: string) => new RegExp(`"accedHostStory":"${story}"`).test(js) ? '' : whole);
      return stripped !== t && !/＜[^＞]+＞の(シグニ|カード)/.test(stripped);
    },
  },
  {
    // 色値はコスト側（energy/handDiscardSigni）にも正当に現れるため、
    // 原文で言及された色がどこにも color 値として現れない場合のみ欠落（保守的下限）
    name: '色フィルタ(白/赤/青/緑/黒/無色の○○)',
    re: /[白赤青緑黒]の(シグニ|カード|スペル|ルリグ)|無色の(シグニ|カード)/,
    keys: [],
    extraOk: (js, t) => {
      const colors = [...t.matchAll(/([白赤青緑黒])の(?:シグニ|カード|スペル|ルリグ)/g)].map(m => m[1]);
      if (/無色の(シグニ|カード)/.test(t)) colors.push('無');
      // `color` は単値だけでなく複数色フィルタの配列も正規表現。WX05-004-E3 の
      // 「白、赤、青、緑、黒のカード」は後者なので、MANUAL 解除で偽陽性へ移さない。
      return colors.every(c => new RegExp(`"color":(?:"${c}"|\\[[^\\]]*"${c}"[^\\]]*\\])`).test(js) || js.includes('"colors"')
        || js.includes('colorMatchesLrig') || js.includes('nonColorless'));
    },
  },
  {
    name: '正面(正面のシグニ等)',
    re: /正面/,
    keys: ['front', 'Front', 'FRONT', 'facing', 'opposite'],
  },
  {
    name: 'ライフクロス枚数条件',
    re: /ライフクロスが[０-９\d]枚/,
    keys: ['LIFE_COUNT', 'lifeCount', 'LIFE_CLOTH', 'condition', 'Condition'],
  },
  {
    name: '任意(してもよい)',
    re: /(してもよい|することができる)/,
    // 🆕「してもよい」の表現は `mandatory:false` 系だけではない：
    //   ①`CHOOSE.upTo:true`＝**0個選べる**2択（`SPDi43-32-E1`「引くか【エナチャージ1】をしてもよい」）
    //   ②`CHOOSE` の片枝が**空の SEQUENCE**（＝「何もしない」。`WX01-057-E1`「場に出してもよい」）
    //     ＝`extraOk` で判定する（キーの部分一致では枝の中身まで見られない）
    //   ③`PLAY_FREE_FROM_TRASH`＝`execPlayFreeFromTrash` が **SEARCH（0枚選択可）** で解決する
    //     ＝型そのものが「使用してもよい」（辞退）を内包する（`WX09-012-E2`）。
    //   ④`"upToCount":true`＝**対象選択そのものを0体にできる**（「シグニ１体を対象とし、…してもよい」＝`WXK07-032-E2`）。
    //     🔑**既出の `upToTarget` / `pickUpTo` と同じ概念の綴り違い**で、
    //     engine は `selectOrInteract(..., optional=upToCount ...)` で実際に辞退を許している
    //     （`deltaFromZone` を「数量比例」へ足したのと同じ**較正**）。
    keys: ['"mandatory":false', '"optional":true', '"upToTarget":true', '"pickUpTo":true', 'mayChoose',
      '"upTo":true', '"upToCount":true', 'PLAY_FREE_FROM_TRASH'],
    extraOk: js => js.includes('"CHOOSE"') && js.includes('"steps":[]'),
  },
  {
    name: '能力を持たない/失っている',
    re: /能力を(持たない|失って)/,
    keys: ['keyword', 'Abilit', 'abilit', 'vanilla'],
  },
  {
    name: '除外(〜以外の)',
    re: /以外の(シグニ|カード|スペル|ルリグ)/,
    keys: ['xclude', 'nonColorless', 'noGuard', 'thisCardOnly', 'exceptSource', 'NotFront'],
  },
  {
    name: 'ターン1回制限',
    re: /《ターン(１|1)回》|ターンに(一度|１回|1回|一回)/,
    // 🆕2026-08-31 較正＝`ARTS_LIMIT_1`（「対戦相手は**各ターンに一度しか**アーツを使用できない」＝`WX13-007-E1`）は
    //   **回数制限を actionId が内包する正表現**で、`usageLimit`（能力側の使用回数）には載らない軸。
    //   ⚠narrow に取る＝`BLOCK_ACTION` そのものを鍵にすると回数制限の脱落を丸ごと隠す。
    keys: ['usageLimit', 'ARTS_LIMIT_1'],
  },
  {
    name: 'ゲーム1回制限',
    re: /《ゲーム(１|1)回》|ゲーム(中に)?(一度|１回|1回|一回)/,
    keys: ['usageLimit', '"GAME"'],
  },
  // ---- 2026-07-04 続き18 追加分・第2弾（トリガー種別/コスト/ゾーン/基本パワー。PLAN.md §4 続き18）----
  // ⚠`escapeDiscard` は「〜がアタックしたとき、〈相手が手札N枚を捨てないかぎり〉そのアタックを無効にする」の
  //   **事前登録型**（`NEGATE_ATTACK`＝アタック宣言時に消費される）＝この構文の正表現。
  //   ⚠`NEGATE_ATTACK` そのものを鍵にすると既存の高シグナル11件を丸ごと隠すので**narrow なキーにする**（続き489）。
  // 🆕`ON_OPP_SIGNI_ATTACK`＝「この能力は**対戦相手のシグニ１体がアタックしたとき**にしか使用できない」
  //   （`WX05-013-E2`）。⚠**`ON_ATTACK` を部分文字列に含まない**綴りなので既存キーで拾えなかった。
  {
    name: 'トリガー:アタックしたとき',
    re: /がアタックしたとき/,
    keys: ['ON_ATTACK', 'ON_OPP_SIGNI_ATTACK', 'ATTACK_ARTS', 'escapeDiscard'],
    src: 'eff',
    // 🆕2026-08-30 較正＝「このターン、**次にそれがアタックしたとき**、そのアタックを無効にする」は
    //   `NEGATE_ATTACK`（**事前登録型**＝アタック宣言時に消費される）が**トリガーを内包する正表現**で、
    //   `timing` には出ない（`PREVENT_NEXT_DAMAGE` と同型）。実測7効果・全数を原文 × live JSON で目視。
    //   🔴**`NEGATE_ATTACK` をキー表へ足してはいけない**（続き489 の判断＝当時それをやると高シグナル11件を
    //   丸ごと隠した）。**この1文型だけを落として残渣を見る**形にすること。
    extraOk: (js, t) => {
      // 🆕2026-08-31 続き749 較正＝`ON_GUARD` ＋ `lrigAttackGuarded` / `lrigAttackNoDamage` は
      //   **「ルリグ1体がアタックしたとき、そのアタック終了時、…」を timing そのものが内包する正表現**
      //   （ガードはルリグアタックの中でしか起きない）。`NEGATE_ATTACK` と同じ「事前登録型」の族。
      //   ⚠narrow に取る＝その主語句だけを落として残渣を見る。
      if (/"lrigAttack(Guarded|NoDamage)":true/.test(js)) {
        //   🆕2026-08-31 続き758＝**主語が「このルリグ」の綴りも同じ族**（`WXDi-D04-004-sub-E1`＝
        //     「**この**ルリグがアタックしたとき、そのアタック終了時、そのアタックによって対戦相手に
        //     ダメージが与えられていなかった場合」）。旧 regex は「（センター）ルリグN体」しか剥がせず、
        //     同じ受け皿へ配線した瞬間に高シグナルへ昇格していた（＝計器の較正漏れ）。
        const sG = t.replace(/(?:(?:センター)?ルリグ[０-９\d]体|この(?:センター)?ルリグ)がアタックしたとき[、,]そのアタック終了時[、,]/g, '');
        if (sG !== t && !/がアタックしたとき/.test(sG)) return true;
      }
      if (!js.includes('"NEGATE_ATTACK"')) return false;
      // 🆕2026-08-31 較正＝「次に」は原文にあるとは限らない（`WXDi-P05-003-E1`＝「このターン、それが
      //   アタックしたとき、そのアタックを無効にする」）。同じ文型なので任意化する（下の「遅延トリガー」側の
      //   同型 extraOk は最初から「次に」を任意にしており、こちらだけ必須のままだった）。
      const s = t.replace(/このターン[、,](?:次に)?(?:それ|そのシグニ|そのルリグ)がアタックしたとき[、,]そのアタックを無効にする/g, '');
      return s !== t && !/がアタックしたとき/.test(s);
    },
  },
  // 🆕2026-08-31 較正＝`ON_ENERGY_TO_FIELD`（「あなたの**エナゾーンから**シグニ１枚が手札に加わるか
  //   **場に出たとき**」＝`WXDi-P11-007-E1`）。由来ゾーン限定の専用 timing で、`ON_PLAY` を含まない綴り。
  { name: 'トリガー:場に出たとき', re: /場に出たとき/, keys: ['ON_PLAY', 'ON_ZONE_MOVED', 'ADD_TO_FIELD', 'ON_ENERGY_TO_FIELD'], src: 'eff' },
  { name: 'トリガー:バニッシュされたとき', re: /バニッシュされたとき/, keys: ['ON_BANISH'], src: 'eff' },
  // ⚠`ADD_EXTRA_ATTACK_PHASE`＝「この方法で加えたアタックフェイズ**開始時**、〜」（§6.4 O-3）。
  //   本文は `onStart` に載る＝timing キーは付かないので、これを対応語彙に入れないと
  //   STUB を実装で置き換えた瞬間に高シグナルへ昇格する（計器の較正漏れ）。
  //   `DELAY_TO_NEXT_OPP_ATTACK_PHASE`＝「**次の対戦相手の**アタックフェイズ開始時、〜」（§6.4 O-3 続き489）。
  //   本文は `action` に載る＝timing キーは付かないので、これも対応語彙に入れる。
  { name: 'トリガー:アタックフェイズ開始時', re: /アタックフェイズ開始時/, keys: ['ON_ATTACK_PHASE_START', 'ADD_EXTRA_ATTACK_PHASE', 'DELAY_TO_NEXT_OPP_ATTACK_PHASE'], src: 'eff' },
  { name: 'トリガー:ターン終了時に', re: /ターン終了時[、に]/, keys: ['ON_TURN_END', 'TURN_END', 'turn_end'], src: 'eff' },
  { name: 'トリガー:トラッシュに置かれたとき', re: /トラッシュに置かれたとき/,
    // 🆕2026-08-30 較正＝**「何がトラッシュに置かれたか」で timing が分かれる**（実測5効果を全数目視）。
    //   `ON_LIFE_CLOTH_MOVED`＋`triggerCondition.lifeMovedTo:['trash']`（ライフクロス）／`ON_HAND_DISCARDED`（手札）／
    //   `ON_LEAVE_FIELD`＋`leftToZone:['hand','trash']`（場のシグニ）／`ON_HAND_OR_ENERGY_LOST_BY_OPP`。
    //   どれも `ON_TRASH` にはならないので対応表から漏れていた。
    keys: ['ON_TRASH', 'ON_CARD_MILLED_FROM_DECK', 'ON_CHARM_TO_TRASH', 'ON_ENERGY_TO_TRASH', 'ON_EXCEED_COST',
      'ON_LIFE_CLOTH_MOVED', 'lifeMovedTo', 'ON_HAND_DISCARDED', 'leftToZone', 'ON_HAND_OR_ENERGY_LOST_BY_OPP'], src: 'eff' },
  { name: 'トリガー:場を離れたとき', re: /場を離れ(たとき|るとき)/, keys: ['ON_LEAVE_FIELD'], src: 'eff' },
  { name: 'トリガー:スペルを使用したとき', re: /スペルを使用した(とき|場合)/, keys: ['ON_SPELL_USE', 'SPELL'], src: 'eff' },
  { name: 'トリガー:アーツを使用したとき', re: /アーツを使用した(とき|場合)/, keys: ['ARTS_USE', 'ARTS_USED'], src: 'eff' },
  { name: 'トリガー:クラッシュされたとき', re: /クラッシュされたとき/, keys: ['LIFE_CRASHED', 'ON_LIFE_CRASH'], src: 'eff' },
  { name: 'トリガー:手札から捨てられたとき', re: /手札から捨てられたとき/, keys: ['ON_HAND_DISCARDED', 'ON_DISCARDED'], src: 'eff' },
  { name: 'トリガー:凍結されたとき', re: /凍結されたとき/, keys: ['ON_SIGNI_FROZEN'], src: 'eff' },
  { name: 'トリガー:グロウしたとき', re: /グロウした(とき|場合)/, keys: ['ON_LRIG_GROW', 'GROW'], src: 'eff' },
  { name: 'トリガー:エナチャージしたとき', re: /【?エナチャージ】?を?した?とき/, keys: ['ON_ENERGY_CHARGE'], src: 'eff' },
  { name: 'コスト:《ダウン》', re: /《ダウン》/, keys: ['down_self', 'lrigDown', 'fieldDown', '"down"', 'ダウン》'], src: 'eff' },
  { name: 'コスト:エクシードN', re: /《?エクシード[０-９\d]/, keys: ['exceed', 'エクシード'], src: 'eff' },
  { name: 'コスト:《コイン》', re: /《コイン/, keys: ['coin', 'COIN', 'コイン'], src: 'eff',
    // 「ベット―《コイン》…」プレフィックスの《コイン》はベット宣言コスト（機構:ベットで別途計測・
    // is_betting_this_effect は BattleScreen が raw text から立てる＝JSON cost には載らない設計）。
    // これを「コスト:《コイン》」で二重計測しない＝原文の《コイン》がベット―プレフィックスのみに現れ、
    // かつ JSON がベット（IS_BETTING/BET_*）を表現していれば covered とみなす（§3 Opusタスク6・betChoose 機構）。
    // ②《コイン×0》＝**支払う枚数がゼロ**＝JSON に載せるコストが存在しない（`WXK03-001`「ピーピング
    //    アナライズ」／`WXK03-002`「ジョーカー」のキーワード【起】）。原文に残る《コイン》が全部 ×0 なら covered。
    //    ⚠この較正は 2026-08-03（タスク12(lxxxi) 残テール）に追加＝`WXK03-002-E3` の no-op STUB を実アクションへ
    //      置き換えたら、STUB が与えていた「格納」の言い訳が消えて偽陽性が表に出たため（instrument 側の問題）。
    extraOk: (js, t) => {
      // ①ベット宣言コストの《コイン》は JSON がベットを表現していなければ covered にしない（既存較正の維持）
      const betPrefixes = t.match(/ベット[―─](?:《[^》]+》)*/g) ?? [];
      // ⚠ `betChoose`（ベット選択数変更の正表現）は**小文字**なので `/BET/` に掛からず、
      //   ベットを正しく表現している札まで高シグナルに落ちていた（`WX18-003`／`WDK05-T10` で実測）。
      //   ベット表現の判定は大文字小文字を問わない（タスク12(lxxxviii) の較正）。
      if (betPrefixes.some(p => p.includes('《コイン')) && !/BET/i.test(js)) return false;
      // 🆕③**アンコール宣言コストの《コイン》**も JSON に載らない設計＝`costs.ts` の `parseEncoreCost` が
      //   EffectText を直接読む（ベット①と同じ「raw text 実装」）。8効果が実装済みのまま高シグナルだった。
      //   ⚠ベット①と違って「JSON がアンコールを表現しているか」の判定は置けない（**表現する語彙が無い**のが設計）。
      //   🔴残渣チェック＝アンコール以外の《コイン》（`WXK03-014-E3`「コストは《コイン×1》減る」）は残る。
      // ②ベット/アンコール分を除いた残りの《コイン》がすべて ×0 なら covered
      return !/《コイン(?![×x][０0]》)/.test(
        t.replace(/ベット[―─](?:《[^》]+》)*/g, '').replace(/アンコール[－\-―─](?:《[^》]+》)+/g, ''));
    } },
  {
    name: 'コスト:手札を捨てる', re: /手札[かをら][^。：]{0,12}捨て(る|て)：/, keys: ['discard', 'handDiscard', 'Discard'], src: 'eff',
    // §5.3 `O-60` 第13バッチ（2026-08-30）＝「手札をN枚まで捨てる：この方法で捨てた〜」は
    // **コストを `EffectCost` へ出すと後段と別 ExecCtx になり `lastProcessedCards` が失われる**ため、
    // action 先頭の `TRASH{asCost:true, HAND_CARD, upToCount:true}` で徴収する形へ移した。
    // ⚠`asCost` と `HAND_CARD` の両方を必須にする（ただの手札トラッシュ効果まで免除しないため）。
    extraOk: js => {
      const hasCostDiscard = (node: unknown): boolean => {
        if (!node || typeof node !== 'object') return false;
        if (Array.isArray(node)) return node.some(hasCostDiscard);
        const obj = node as Record<string, unknown>;
        const tgt = obj.target as Record<string, unknown> | undefined;
        return (obj.type === 'TRASH' && obj.asCost === true && tgt?.type === 'HAND_CARD')
          || Object.values(obj).some(hasCostDiscard);
      };
      try { return hasCostDiscard(JSON.parse(js)); } catch { return false; }
    },
  },
  { name: 'コスト:エナからトラッシュ', re: /エナゾーンから[^。：]{0,18}(トラッシュに置く|支払う)：?/, keys: ['energyTrash', 'ENERGY'], src: 'eff' },
  // ⚠`trash_key` は続き376c 追加＝「このキーを場からルリグトラッシュに置く：」（【起】コスト）の正表現。
  //   型（`effects.ts:355`）にも engine（`BattleScreen.tsx:6314` で実際に支払い、コスト表示にも出る）にも
  //   実装済みなのに対応表から漏れており、**このクラスタの高シグナル34件が全部これ1つ**だった
  //   （34件すべて原文が「この(キー|カード)を場から〜トラッシュに置く：」形であることを機械確認済み）。
  { name: 'コスト:場からトラッシュ', re: /場から[^。：]{0,18}トラッシュに置く：/, keys: ['fieldTrash', 'trash_self', 'beat', 'fieldTo', 'trash_key'], src: 'eff' },
  {
    name: 'ゾーン:エナゾーンに置く', re: /エナゾーンに置/, keys: ['ENERGY', 'nerg'],
    // 「（対戦相手の）シグニがバニッシュされる場合、エナゾーンに置かれる代わりにトラッシュに置く」は
    // 置換先ゾーンの語彙が `BANISH_REDIRECT` で正しく表現済み＝この destination 句だけを理由に高シグナルへ
    // 落ちるのは偽陽性（続き217／218b で族全数36効果を棚卸し済み。§3 (xliii)）。
    // ⚠ 無条件マスクにはしない＝redirect イディオム句を除いた残りに「エナゾーンに置」が残るならフラグ維持
    //   （本物の SEND_TO_ENERGY が別に併存するカードを隠さないため。lrigDown 較正と同じ安全弁）。
    //   subject 側のフィルタ脱落（正面/レベル/凍結など・(xliv) §6.3）はこの destination カテゴリの関心外で、
    //   各々の専用カテゴリ（正面／レベル閾値／凍結状態フィルタ）が引き続き露出する。
    //   BANISH_REDIRECT を持つ全22効果で除去後の残存0を機械確認済み。
    extraOk: (js, t) => js.includes('BANISH_REDIRECT')
      && !/エナゾーンに置/.test(t.replace(/エナゾーンに置かれる代わりに[^。]*?トラッシュに置[くか]/g, '')),
  },
  // 🆕2026-08-31 較正＝`REVEAL_BOTH_DECK_TOPS` は「公開し、そのカードを**デッキの一番下に置く**」まで
  //   1アクションに畳んだ型（`effectExecutor.ts:8838` が両者の deck を実際に rotate する）＝
  //   移動先キーが JSON に出ない。`WXDi-P09-036-E1`。
  { name: 'ゾーン:デッキの一番下', re: /デッキの一番下/, keys: ['BOTTOM', 'bottom', 'Bottom', 'REVEAL_BOTH_DECK_TOPS'] },
  { name: 'ゾーン:ルリグデッキに戻す', re: /ルリグデッキに戻/,
    // 🆕2026-08-30 較正＝正表現は `RETURN_ASSIST_LRIG_TO_DECK`（`effectExecutor.ts:8343` が消費）。
    //   キーの `'LRIG_DECK'` は **`LRIG_TO_DECK` と綴りが違う**ので一度も当たらなかった（実測4効果）。
    keys: ['LRIG_DECK', 'LRIG_TO_DECK', 'lrigDeck', 'RETURN_TO_LRIG'] },
  { name: '基本パワー変更', re: /基本パワーは/, keys: ['POWER_SET', 'basePower', 'SET_POWER'], src: 'eff' },
  // ---- 続き18 追加分・第3弾（構造/様相。マーカー構造・逆方向は下部の専用セクション）----
  // ⚠`upTo`（小文字u）は `pickUpTo`（大文字U）に**部分一致しない**＝REVEAL_AND_PICK が「N枚まで」を
  //   忠実表現するキーが対応表から漏れていた（タスク12(lvii)・2026-07-29 に較正）。この漏れのせいで
  //   look-pick を STUB から実アクションへ直すたびに、STUB の一括免除を失った効果が「語彙欠落」側へ
  //   移動して census が +1 される事故が2度起きている（第5波 WX12-024-BURST／第7波 WXK05-021-E2）。
  //   `pickUpTo` を追加して42効果の偽陽性を解消（全数で「JSON に pickUpTo あり」かつ「原文に N枚まで/
  //   好きな枚数あり」を機械確認済み＝取りこぼしを隠していない）。
  //   ⚠残 106 のうち 27 は LOOK_PICK_CHAIN。**あちらは型名を key に足さない**＝LPC は stage の枚数を
  //   常に上限として扱うため「ちょうどN枚」を表現できず、一括免除すると**その機構ギャップごと隠れる**。
  //   ⚠**2026-08-07 続き376c で LOOK_PICK_CHAIN を較正した（ただし一括免除ではない）。** 上の
  //   「型名を key に足さない」判断は**一括免除に対しては今も正しい**（LPC を含むだけで効果全体が免除され、
  //   同じ効果の**別のアクション**にある「N体まで」の脱落まで隠れる＝続き376b で実測したクロス計上と同じ罠）。
  //   そこで key ではなく **extraOk で残渣チェック**する＝「原文の『Nまで／好きな枚数』の出現数」以上の
  //   **上限スロット**（upToCount:true／pickUpTo／maxCount／transferGroups／LPC の stage 数）が JSON にあるときだけ免除する。
  //   実測＝高シグナル93件中 LPC は28件で、**28件すべてが slots ≥ need**（残渣ゼロ）＝全数が偽陽性だった。
  //   ⚠**LPC が「ちょうどN枚」を表現できないギャップは別に残る**＝`stage.pickCount` は `maxPick`（上限）として
  //   渡るため、原文が強制の「その中からシグニ１枚を場に出し」でも **0枚を選べてしまう**（実測 **23効果**・
  //   「〜してもよい」形9件は上限扱いで正しいので除く）。この計器は「Nまで」しか見ないので元々検出できない。
  //   **PLAN §5d-0 (ii) に「LPC の exact-N 表現ギャップ 23効果」として登録済み**＝較正で見えなくしたわけではない。
  {
    name: '「Nまで」上限選択', re: /[０-９\d](枚|体)まで/,
    // 🆕`maxUnits`＝「この効果はN枚までしか適用されない」（§5.3 `O-60` 第52バッチ・2026-09-03）。
    //   ⚠**キー表に足さないと「STUB を解体した効果が高シグナルへ昇格する」**＝退化ではなく可視化なので、
    //   受け皿キーを足して較正する（`maxCount` とは別キー＝部分文字列にもならない）。
    keys: ['"upToCount":true', 'maxCount', 'maxUnits', 'upTo', 'pickUpTo', 'transferGroups'],
    extraOk: (js, t) => {
      // 🆕2026-08-31 較正＝コスト側の「手札をN枚**まで**捨てる：」の正表現は `cost.discardUpTo`
      //   （**大文字 U** なのでキー表の `'upTo'` に一度も当たらない＝`maxCost` / `Under` と同じ罠）。
      //   ⚠narrow に取る＝そのコスト節を落として、残りに「N枚まで」が残るならフラグを維持する。
      if (js.includes('"discardUpTo"')) {
        const s2 = t.replace(/手札を[０-９\d]+枚まで捨てる/g, '');
        if (s2 !== t && !/[０-９\d](枚|体)まで/.test(s2)) return true;
      }
      // 🆕2026-09-06 較正（§5.3 `O-132` 第2バッチ）＝**`PLAY_FREE` はそれ自体が「1枚まで」の上限スロット**。
      //   `execPlayFree`（`effectExecutor.ts:8060`）は最後に **`SEARCH{maxPick:1}`** を出し、
      //   そのコメントが「SEARCH は0枚選択で確定でき、**「使用してもよい」（辞退）に対応する**」と明記している
      //   ＝**0 か 1**＝原文「１枚まで」そのもの。`upToCount` 等の上限キーは**構造上いらない**。
      //   🔑`PlayFreeAction` の型注記は `WX25-P1-022-E2`「あなたと対戦相手のトラッシュからスペルを
      //     **それぞれ１枚まで**」を**名指しで**正準形として書いている（`src/types/effects.ts:3281`）。
      //   ⚠**キー表（`keys`）には足さない**＝`PLAY_FREE` を免罪符にすると「同じ効果の別アクションにある
      //     『N体まで』の脱落」まで隠れる（この `extraOk` が LPC で避けているのと同じ罠）。
      //     **残渣チェック（need ≤ slots）の slot として1つ数えるだけ**にする。
      //   ⚠`STUB{id:'PLAY_FREE'}` は `r.type === 'STUB'` なので slot に数えない（下の walk で型を見ている）。
      if (!js.includes('LOOK_PICK_CHAIN') && !js.includes('"type":"PLAY_FREE"')) return false;
      const text = t.replace(/（[^（）]*）/g, ''); // リマインダー文は数えない
      const need = (text.match(/[０-９\d](枚|体)まで/g) ?? []).length + (text.match(/好きな枚数/g) ?? []).length;
      let slots = 0;
      const walk = (o: unknown): void => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) { o.forEach(walk); return; }
        const r = o as Record<string, unknown>;
        if (r.upToCount === true) slots++;
        if (r.pickUpTo === true) slots++;
        if (r.maxCount !== undefined) slots++;
        if (r.transferGroups !== undefined) slots++;
        if (r.type === 'LOOK_PICK_CHAIN' && Array.isArray(r.stages)) slots += r.stages.length;
        if (r.type === 'PLAY_FREE') slots++;   // 🆕`SEARCH{maxPick:1}`＋0枚可＝「1枚まで」1スロット
        for (const v of Object.values(r)) walk(v);
      };
      try { walk(JSON.parse(js)); } catch { return false; }
      return need > 0 && slots >= need;
    },
  },
  {
    name: '公開し', re: /公開し/, keys: ['REVEAL', 'reveal'],
    // `LOOK_AND_REORDER{private:false}` も「デッキの上からN枚公開」の正規表現。
    // ⚠型名だけで免除すると private:true（「見る」）まで通るため、木の公開フラグを必須にする。
    extraOk: js => {
      const hasPublicLook = (node: unknown): boolean => {
        if (!node || typeof node !== 'object') return false;
        if (Array.isArray(node)) return node.some(hasPublicLook);
        const obj = node as Record<string, unknown>;
        return (obj.type === 'LOOK_AND_REORDER' && obj.private === false)
          || Object.values(obj).some(hasPublicLook);
      };
      try { return hasPublicLook(JSON.parse(js)); } catch { return false; }
    },
  },
  // 🆕2026-08-30 較正＝`SigniAttackBanAction.turns`／`SigniDeployBan` の **`"turns":2`** が
  //   「次の対戦相手のターン終了時まで」の正表現（`effects.ts:2716` に「2＝次の対戦相手のターン」と明記・
  //   `clearTurnEndScopedState` の1点だけがカウントダウンする）。綴りが `UNTIL_OPP_TURN_END` と違うだけで
  //   3効果が高シグナルに落ちていた（§4.3「綴り違いで当たらない」の再発）。
  { name: '次の相手ターン終了時まで', re: /次の(対戦相手の)?ターン(の)?終了時まで/, keys: ['UNTIL_OPP_TURN_END', 'NEXT_OPP_TURN', 'NEXT_TURN', '"turns":2'] },
  // ⚠`opponentResponds` は「対戦相手が選択する」の**既存フィールド**（`effects.ts:1767` の `CHOOSE` ほか）。
  //   対応表から漏れており、§5.3 `O-60` 第14バッチで `STUB{OPP_CHOOSE_EFFECT}` を
  //   `CHOOSE{opponentResponds}` へ移した2効果が高シグナルへ回った（＝計器側の穴・前進ではない）。
  {
    name: '相手が選ぶ', re: /対戦相手[はが](自分の)?[^。]{0,25}選[びぶ]/,
    keys: ['opponentSelects', 'actingPlayerSelects', 'OPPONENT_SELECT', 'opponentResponds'],
    // 🆕2026-08-31 較正＝「対戦相手はあなたの手札をN枚**見ないで選び**」の正表現は `EXILE.blind` /
    //   `TRASH.blind`（型定義に「見ないで選び＝相手が選ぶ。WX14-011①」と明記）。
    //   ⚠**キー表に足さず extraOk ＋ 残渣チェック**にする＝同じ効果に別の「対戦相手は…選ぶ」節が
    //     あるときは、その脱落まで隠さないため。
    extraOk: (js, t) => {
      if (!/"blind":true/.test(js)) return false;
      const s2 = t.replace(/対戦相手[はが](?:あなたの)?[^。]{0,25}見ないで選[びぶ]/g, '');
      return s2 !== t && !/対戦相手[はが](自分の)?[^。]{0,25}選[びぶ]/.test(s2);
    },
  },
  { name: '出現条件(レゾナ/クラフト)', re: /【出現条件】/, keys: ['forResonaCondition', 'playCondition', 'appearCondition', '出現条件'] },
  { name: 'ダメージを受けない', re: /ダメージを受けない/, keys: ['PREVENT', 'DAMAGE', 'damage'] },
  { name: '付着(チャーム/トラップ/アクセとして)', re: /(チャーム|トラップ|アクセ)として/, keys: ['CHARM', 'TRAP', 'ACCE', 'charm', 'trap', 'acce'] },
  { name: 'X変数コスト/効果', re: /[《【]無×Ｘ[》】]|Ｘ[はにをと]|Ｘ枚|Ｘ体|Ｘ000/, keys: ['ariable', '"X"', 'xCost', 'XCOST', '$ref'], src: 'eff' },
  // 🆕主語は `triggerScope` 以外の形でも表せる＝①`timing` そのものが主語を含む型
  //   （`ON_OPP_SIGNI_ATTACK`＝「対戦相手のシグニ1体がアタックしたとき」`WX05-013-E2`）
  //   ②`INSTALL_DELAYED_TRIGGER.trigger.attackerOwner`（「このターン、**あなたの**シグニ1体がアタックしたとき」
  //   `WX10-035-E1`＝遅延トリガーなので効果本体に `triggerScope` は付かない）。
  { name: 'triggerScope(他シグニ起点トリガー)', re: /(あなたの|対戦相手の)(他の)?シグニ[０-９\d]体が(場に出た|バニッシュされた|アタックした)とき/, keys: ['triggerScope', 'ON_OPP_SIGNI_ATTACK', 'attackerOwner'], src: 'eff' },
  // ---- 続き18 追加分・第4弾（引用付与平坦化/置換/制限/機構）----
  // 🆕2026-08-30 較正＝**引用能力を専用アクション型へコンパイルした形は「平坦化」ではない**。
  //   `SIGNI_ATTACK_BAN`（「対戦相手は…シグニでアタックできない」を得る＝§6.4 O-3 の受け皿）／
  //   `FORCE_SIGNI_ATTACK`（「可能ならばアタックしなければならない」を得る）／
  //   `BANISH_REDIRECT`（「…バニッシュされる場合、エナゾーンに置かれる代わりにトラッシュに置かれる」を得る）
  //   の3型は**引用の中身そのもの**を表しており、`GRANT_*` で包む必要がない（「代わりに(置換)」軸では
  //   `BANISH_REDIRECT` を同じ理由で既に較正済み）。8効果が実装済みのまま高シグナルだった。
  //   🔴**残渣チェック**＝引用が**1つでも**この3型に当たらなければフラグ維持（`WXEX2-69-E3` の
  //   `BLOCK_ACTION` 平坦化のような本物の穴を隠さない）。
  { name: '引用能力付与の平坦化', re: /「[^」]*【(自|起|常|出)】[^」]*」を(得る|与え)/, keys: ['GRANT', 'grant', 'rawText', 'keyword'],
    extraOk: (js, t) => {
      const quoted = t.match(/「[^」]*【(?:自|起|常|出)】[^」]*」を(?:得る|与え)/g) ?? [];
      if (quoted.length === 0) return false;
      // 🆕2026-08-31 較正＝**自分自身への付与**（「**このシグニは**〈条件〉かぎり、「【自】…」を得る」）は
      //   「その条件を持つ【自】能力」へコンパイルするのが正表現＝**付与の器を挟む必要がない**
      //   （`WXK10-075-E1`＝`AUTO[ON_ATTACK_SIGNI]` ＋ `condition:{THIS_CARD_IS_ACCED}`）。
      //   ⚠narrow に取る＝**引用の直前が「このシグニは」**で、かつ JSON が条件を持つ場合だけ。
      //   他者への付与（「あなたの＜X＞のシグニは…を得る」）はここに落ちない＝従来どおり検出する。
      const selfGrantCompiled = (q: string): boolean => {
        const at = t.indexOf(q);
        if (at < 0) return false;
        const before = t.slice(Math.max(0, at - 40), at);
        return /このシグニは[^。]*$/.test(before) && /"(activeCondition|condition)":/.test(js);
      };
      return quoted.every(q =>
        (/アタックできない/.test(q) && /SIGNI_ATTACK_BAN/.test(js)) ||
        (/アタックしなければならない/.test(q) && /FORCE_SIGNI_ATTACK/.test(js)) ||
        (/バニッシュされる場合[^」]*代わりに/.test(q) && /BANISH_REDIRECT/.test(js)) ||
        selfGrantCompiled(q));
    } },
  // PREVENT_NEXT_DAMAGE は「代わりにダメージを受けない」の正当な置換表現（続き25較正）
  // BANISH_REDIRECT は「エナゾーンに置かれる代わりにトラッシュに置かれる」の正当な置換表現（続き28較正・
  // 16枚中15枚が BANISH_REDIRECT で正エンコード済みの偽陽性だった＝キー漏れ）
  // 🆕`costSubstitute`＝「この能力の使用コストに含まれる《青》を支払う際、**代わりに**手札から
  //   ＜原子＞のシグニを１枚捨ててもよい」（`WX07-027-E2`）＝**コスト側の置換**の正表現。
  { name: '代わりに(置換)', re: /代わりに/, keys: ['CONDITIONAL', 'REPLACE', 'instead', 'IS_MY_TURN', 'PAID_ADDITIONAL', 'PREVENT_NEXT_DAMAGE', 'BANISH_REDIRECT', 'costSubstitute'],
    // 「あなたがベットしていた場合、代わりにMつ(まで)選ぶ」＝**選択数の置換**は `betChoose` が正表現
    // （engine が is_betting で choose_count/upTo を上書き）。CONDITIONAL では表せないので keys に載らず、
    // ベットを正しく表現した札が「代わりに」だけを理由に高シグナルへ落ちていた（タスク12(lxxxviii) の較正）。
    // ⚠無条件マスクにはしない＝ベット節を除いた残りに「代わりに」が残るならフラグ維持（別の置換を隠さない）。
    extraOk: (js, t) => isGradedBandSibling(js, t) || replacementClauseExtraOk(js, t) },
  {
    name: '制限「できない」', re: /(場に出すことができない|使用できない|アタックできない|ガードできない|支払うことができない|選べない|引けない|出せない)/,
    // `ATTACK_BAN`＝§6.4 O-3 の `SIGNI_ATTACK_BAN`（「このターン、対戦相手は〈条件〉のシグニで
    // アタックできない」）。**この型で正しく表現した札が「アタックできない」だけを理由に高シグナルへ
    // 落ちていた**（続き486 で追加）。
    // `CARD_NAME_LOCK`＝§6.4 O-3 続き498 の `DECLARE_CARD_NAME_LOCK`（「宣言されたカード名のスペルを
    // 使用できない」／「宣言したカード名以外のアーツを使用できない」）。受け皿 STUB を実装で置き換えると
    // その効果が STUB バケツから出るので、**同時にここへキーを足さないと較正漏れで +N する**。
    // `NAME_BAN`＝「このゲームの間、対戦相手はそれと同じ名前のカードを使用できない」。engine は
    // `effectExecutor.ts` の `NAME_BAN` → `blocked_card_names_game` → `artsUseGate` / `cardNameUseBlock` /
    // `deployLimit` まで完全に実装済みなのに、**ここへキーを足し忘れていた**（2026-08-28・`O-133` の解凍で
    // MANUAL 免除が外れて露出した＝上のコメントが予告していた較正漏れそのもの）。
    // `SELF_PLAY_RESTRICT`＝「このシグニは〜（新たに）場に出すことができない／〜の効果によってしか
    // 新たに場に出せない」（§5.3 `O-74`/`O-79`・2026-09-02）。engine は `deployLimit.ts` の
    // `deployLimitBlockReason` funnel まで実装済み。**`WXDi-P11-050-E1` は `STUB{DEPLOY_RESTRICT}` から
    // この型へ移った瞬間に STUB 免除が外れて高シグナルへ出た**＝上のコメントが予告していた較正漏れ
    // （実装は前進・計器は較正で追随する）。
    keys: ['BLOCK', 'できない', 'PREVENT', 'NEGATE', 'COST_INCREASE', 'Block', 'ATTACK_BAN', 'DEPLOY_BAN', 'CARD_NAME_LOCK', 'NAME_BAN', 'SELF_PLAY_RESTRICT'],
    // 「この能力は〔条件〕の場合にしか使用/発動できない」＝使用条件（useCondition・eff.condition で表現）は
    // BLOCK/PREVENT ではなく condition で正しく表現される（extractUseCondition→parseUseCondition が LRIG_STORY／
    // SELF_POWER_GTE／HAS_CARD_IN_FIELD 等へ解析済み）。使用制限のみ（アタック/ガード/場に出せない等の効果制限を
    // 含まない）で JSON に condition があれば covered とみなす＝2026-07-09 続き52 較正（41枚の偽陽性・真バグ0を
    // 機械確認済み）。effect-restriction（アタックできない等）14枚は BLOCK 表現が要る別課題として高シグナル継続。
    extraOk: (js, t) => {
      const useRestrict = /しか(?:使用|発動)できない|しか(?:使用|発動)しない/.test(t);
      const otherBlock = /(場に出すことができない|アタックできない|ガードできない|支払うことができない|選べない|引けない|出せない)/.test(t);
      return useRestrict && !otherBlock && /"condition":\{/.test(js);
    },
  },
  { name: '見ないで(blind)', re: /見ないで/, keys: ['"blind"', 'blind'] },
  { name: '無作為に(blind)', re: /無作為に/, keys: ['"blind"', 'random', 'RANDOM'] },
  // ⚠`'under'`（小文字）は camelCase の `handToUnderSelf` / `lrigUnder…` に**部分一致しない**＝
  //   「手札から＜X＞のシグニN枚をこのシグニの下に置く：」を cost で忠実表現している札が欠落判定されていた（§5c で較正）。
  // 🆕`STACK_SPELL`＝「あなたのトラッシュからスペルをN枚まで対象とし、それらを**このカードの下に置く**」
  //   （`WX11-029-E1`。executor は `PLACE_UNDER_SIGNI` へ委譲する）。型名に under が入らないだけの綴り漏れ。
  //   ⚠他の8効果は `LOOK_AND_REORDER` 単独＝**「下に置く」が本当に落ちている真の欠落**なので残す。
  { name: 'シグニの下に置く', re: /の下に置/, keys: ['UNDER', 'under', 'Under', 'STACK_SPELL'] },
  {
    name: 'ゲームから除外',
    re: /ゲームから除外/,
    keys: ['EXILE', 'exile'],
    // 🆕2026-08-30 較正＝**コスト側の「ゲームから除外」は `cost.trashExile` / `cost.handExileSelf`**
    //   （どちらも**大文字 E**なので `'exile'` に一度も当たらなかった＝`*SourceStory` と同じ綴り違いの罠。実測12効果）。
    //   ⚠**キー表に足さず `extraOk`＋残渣チェック**にする＝「コストで除外し、さらに本文でも除外する」札で
    //     **本文側の脱落まで隠さない**ため。実際 `WXDi-P05-014-E3`／`WXEX2-08-E4` は本文の除外が
    //     `TRASH` へ退化しており（EXILE→TRASH＝据置禁止の退化型）、この較正でも**高シグナルのまま残る**。
    extraOk: (js, t) => {
      let s = t;
      if (js.includes('"trashExile"')) {
        s = s.replace(/(?:あなたの)?トラッシュにある(?:このカード|《[^》]+》[０-９\d]*枚)をゲームから除外する/g, '');
        // 🆕2026-08-31 続き748 較正＝**枚数＋種別**を書く一般形（`WXK09-029-E2`「トラッシュにあるそれぞれ
        //   名前の異なるスペル３枚をゲームから除外する」）。コスト節を1つ落として残渣を見る形は同じ。
        s = s.replace(/(?:あなたの)?トラッシュにある[^、。：]{0,30}をゲームから除外する/g, '');
      }
      if (js.includes('"handExileSelf"')) {
        s = s.replace(/手札にあるこのカードをゲームから除外する/g, '');
      }
      // 🆕2026-08-31 較正＝**場からの自己除外コストは `cost.fieldExileSelf`**（`trashExile` / `handExileSelf` と
      //   同じ綴り違いの罠＝大文字 E で `'exile'` に当たらない）。`WXK06-031-E2`
      //   「【起】《黒》**場にあるこのシグニをゲームから除外する**：…」。
      if (js.includes('"fieldExileSelf"')) {
        s = s.replace(/場にあるこのシグニをゲームから除外する/g, '');
      }
      return s !== t && !/ゲームから除外/.test(s);
    },
  },
  // `escapeDiscard`＝上と同じ事前登録型（「このターン、それがアタックしたとき、…無効にする」）。
  {
    name: '遅延トリガー(このターン〜したとき)',
    re: /このターン、[^。]{0,40}したとき/,
    keys: ['DELAYED', 'delayed', 'this_turn', 'turn_end', 'ON_', 'escapeDiscard'],
    // 🆕2026-08-30 較正＝「このターン、次に〈それ〉がアタックしたとき、そのアタックを無効にする」は
    //   `NEGATE_ATTACK`（**事前登録型**＝アタック宣言時に消費）／`BLOCK_ACTION{NEGATE_NEXT_SIGNI_ATTACK}` が
    //   **遅延そのものを内包する正表現**で、`timing` には出ない（`PREVENT_NEXT_DAMAGE` と同型）。
    //   🔴`NEGATE_ATTACK` をキー表へ足さない（続き489 の判断）＝**この1文型だけを落として残渣を見る**。
    extraOk: (js, t) => {
      if (!/"NEGATE_ATTACK"|NEGATE_NEXT_SIGNI_ATTACK/.test(js)) return false;
      const s2 = t
        .replace(/このターン[、,](?:次に)?(?:それら?|そのシグニ|そのルリグ|(?:対戦相手の)?シグニ)が(?:それぞれ)?(?:次に)?アタックしたとき[、,]そのアタックを無効にする/g, '');
      return s2 !== t && !/このターン、[^。]{0,40}したとき/.test(s2);
    },
  },
  { name: '機構:ライズ', re: /【ライズ】/, keys: ['RISE', 'ise'] },
  { name: '機構:クロス', re: /【クロス/, keys: ['cross', 'CROSS', 'crossOnly'] },
  { name: '機構:ハーモニー', re: /【ハーモニー/, keys: ['HARMONY', 'harmony'] },
  { name: '機構:ベット', re: /ベット―|【ベット/, keys: ['BET', 'bet', 'Betting'] },
  { name: '機構:チーム', re: /【チーム/, keys: ['TEAM', 'team', 'Team'] },
  { name: '機構:ゲート',
    // 🆕2026-08-30 較正＝**素の `/ゲート/` は《イリスア**ゲート**》のような
    //   カード名の一部にも当たる**（実測＝母数40のうち1件が純粋な誤検出＝`WX20-059-E1`）。
    //   ⚠絞っても取りこぼしは無い（【ゲート】か《ゲートアイコン》を持つ39件は全部残る）。
    re: /【ゲート】|《ゲートアイコン》/, keys: ['GATE', 'Gate', 'gate'] },
  { name: '機構:ウィルス', re: /ウィルス/, keys: ['VIRUS', 'irus'] },
  { name: '機構:シード', re: /【シード|シードを/, keys: ['SEED', 'eed'] },
  { name: '機構:エクシード持ち', re: /エクシード/, keys: ['exceed', 'EXCEED'] },
  // 🆕2026-08-30 較正＝**アンコールは JSON に語彙を持たない設計**（`src/screens/battle/cost/costs.ts`
  //   `parseEncoreCost` が **EffectText の「アンコール－《…》」プレフィックスを直接読む**＝ベットの
  //   `is_betting_this_effect` と同じ「raw text 実装」）。18効果中16件が**実装済みなのに高シグナル**だった。
  //   ⇒ `pre` で ①注記の丸括弧 ②**アイコンのみで書かれたアンコールコスト**を落とす。
  //   🔴**残渣チェック**＝アイコン以外のアンコールコスト（`WX14-016-E1`「手札から＜美巧＞のシグニを１枚捨てる」／
  //   `WDA-F02-08-E1`「センタールリグの下からカード３枚をルリグトラッシュに置く」）は `parseEncoreCost` が
  //   **null を返して使用不能**＝本物の穴なので、プレフィックスが残りフラグは維持される。
  { name: '機構:アンコール', re: /アンコール/, keys: ['ENCORE', 'encore', 'coin'],
    pre: t => t
      .replace(/（アンコールコストを追加で支払って使用してもよい。[^）]*）/g, '')
      .replace(/^アンコール[－\-―─](?:《[^》]+》)+/, '') },
  { name: '機構:ソウル', re: /【ソウル/, keys: ['SOUL', 'soul'] },
  { name: '機構:ドライブ', re: /【ドライブ|ドライブ状態/, keys: ['DRIVE', 'rive'] },
];

interface Corpus {
  /** 効果テキスト＋LBテキスト連結（従来の texts） */
  all: Map<string, string>;
  /** 効果テキストのみ（トリガー句・コスト節などLBに現れない照合用） */
  eff: Map<string, string>;
  /** LBテキストのみ */
  burst: Map<string, string>;
  /** （…）注釈を除去しない生テキスト＝逆方向（JSON→原文）照合用。
   *  例:【シャドウ（パワー5000以下のシグニ）】の 5000 は注釈由来の正当な値（続き19で4枚の偽陽性を較正） */
  rawAll: Map<string, string>;
  /** カード種別（アーツ/シグニ/…・col4） */
  ctype: Map<string, string>;
  /** アーツ使用タイミング列（col14） */
  ctiming: Map<string, string>;
}

/**
 * 注釈・キーワード説明の（…）を除去する。
 * 🔴**入れ子に対応する**（2026-08-31 較正）＝旧実装は `/（[^）]*）/g` で、
 *   `【アサシン（パワー10000以下のシグニ）】を持つシグニがアタックすると、正面のシグニが
 *    パワー10000以下の場合、…` のような**引数つきキーワードのリマインダー文**では
 *   内側の `）` で閉じてしまい、**リマインダー本文が原文として残っていた**
 *   （＝「正面」「〜の場合」「パワー閾値」が語彙脱落として誤検出される）。実測4効果。
 */
export function stripAnnotations(s: string): string {
  let out = '', depth = 0;
  for (const ch of s) {
    if (ch === '（') { depth++; continue; }
    if (ch === '）') { if (depth > 0) { depth--; continue; } }
    if (depth === 0) out += ch;
  }
  return out;
}

function loadTexts(): Corpus {
  // 効果テキスト列（0-idx 18）・LBテキスト列（19以降）を保持し、注釈・キーワード説明の（…）を除去
  const all = new Map<string, string>(), eff = new Map<string, string>(), burst = new Map<string, string>();
  const rawAll = new Map<string, string>();
  const ctype = new Map<string, string>(), ctiming = new Map<string, string>();
  const files = [...cardCsvRelPaths(), `CardDatas/${cardDataIndex().variants}`];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(DATA_DIR, f), 'utf8').split('\n')) {
      const cols = line.split(',');
      const id = cols[0];
      if (!id || !/^[A-Z]/.test(id) || id === 'CardNum') continue;
      const strip = stripAnnotations;
      const e = strip(cols[18] ?? '');
      const b = strip(cols.slice(19).join(','));
      eff.set(id, (eff.get(id) ?? '') + e);
      burst.set(id, (burst.get(id) ?? '') + b);
      // 旧実装（cols.slice(18).join(',')）と同一の連結を維持＝列境界のカンマを保存
      all.set(id, (all.get(id) ?? '') + e + ',' + b);
      rawAll.set(id, (rawAll.get(id) ?? '') + cols.slice(18).join(','));
      if (!ctype.has(id)) ctype.set(id, cols[3] ?? '');
      if (!ctiming.has(id)) ctiming.set(id, cols[13] ?? '');
    }
  }
  return { all, eff, burst, rawAll, ctype, ctiming };
}

function loadJson(): { str: Map<string, string>; obj: Map<string, unknown[]> } {
  const str = new Map<string, string>();
  const obj = new Map<string, unknown[]>();
  const files = fs.readdirSync(DATA_DIR).filter(f => f.startsWith('effects_') && f.endsWith('.json')).sort();
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')) as Record<string, unknown[]>;
    for (const [id, effs] of Object.entries(j)) { str.set(id, JSON.stringify(effs)); obj.set(id, effs); }
  }
  return { str, obj };
}

// ---- 効果単位コーパス（2026-07-13 続き109・PLAN §4 全カード完成戦略①）----
// 従来はカード単位判定＝「同カード別効果に語彙があれば合格」＝効果Aの原文修飾句を効果BのJSON語彙で
// 救ってしまう粗い網だった（死角(b)。過去バッチで偽陽性トリアージ工程が毎回必要になっていた真因）。
// build:effects が出力する docs/generated/_effect_srctext.json（effectId → 由来の原文ブロック）を使い、
// 「その効果の原文ブロック × その効果のJSON」だけで突き合わせる＝効果単位の厳密判定にする。
interface Unit {
  effectId: string;
  cardNum: string;
  /** この効果の由来ブロック原文（注釈（…）除去済み）。srctext に無い効果はカード全文へ fallback */
  text: string;
  /** この効果1件だけの JSON 文字列 */
  js: string;
  obj: Record<string, unknown>;
  isBurst: boolean;
  /** srctext 対応が取れず、カード全文で判定した効果（MANUAL 追加効果など＝従来と同じ粗い判定） */
  fallback: boolean;
}

function buildUnits(corpus: Corpus, jsonObj: Map<string, unknown[]>): Unit[] {
  const SRC_PATH = path.join(process.cwd(), 'docs', 'generated', '_effect_srctext.json');
  if (!fs.existsSync(SRC_PATH)) {
    console.error('⚠ docs/generated/_effect_srctext.json が無い。`npm run build:effects` を先に実行する（効果単位判定の対応表）。');
    process.exit(1);
  }
  const src = JSON.parse(fs.readFileSync(SRC_PATH, 'utf8')) as Record<string, string>;
  const strip = stripAnnotations;
  const units: Unit[] = [];
  for (const [cardNum, effs] of jsonObj) {
    if (!Array.isArray(effs)) continue;
    // 🆕2026-08-30 較正＝**兄弟効果（`-E1b` / `-E1c` …）は親の効果単位へ畳む**。
    //   🔴あれは「1つの原文ブロックを2つの effect レコードに割った断片」で、**自前の原文ブロックを持たない**
    //   （`_effect_srctext.json` に無い）。従来はその1件だけを**カード全文**と突き合わせていたので、
    //   **親と子の両方が高シグナルになる**（親＝半分の語彙しか持たない／子＝カード全文と比べられる）。
    //   実例＝`WX20-038`（【アサシン】は E1・【ダブルクラッシュ】は E1b）、
    //   `WX19-021`／`WX19-023`（耐性は E1・パワー修整は E1b）。
    //   ⇒ **親の原文ブロック × 親＋子の JSON** で1件として判定する（これが本来の「効果単位」）。
    //   ⚠**親が存在しないときは畳まない**（従来どおりカード全文 fallback）。
    //   ⚠**別の原文ブロックを持つ子は畳まない**（`_effect_srctext.json` に自前のブロックがあるもの）。
    const arr = effs as Array<Record<string, unknown>>;
    const byId = new Map<string, Record<string, unknown>>();
    for (const e of arr) byId.set((e?.effectId as string) ?? '', e);
    const mergedInto = new Map<string, Record<string, unknown>[]>();
    for (const e of arr) {
      const effectId = (e?.effectId as string) ?? '';
      const m = effectId.match(/^(.*-(?:E\d+|BURST|LAYER|TRAP))[a-z]$/);
      if (!m || src[effectId] !== undefined || !byId.has(m[1]) || src[m[1]] === undefined) continue;
      mergedInto.set(m[1], [...(mergedInto.get(m[1]) ?? []), e]);
    }
    const folded = new Set([...mergedInto.values()].flat().map(e => e?.effectId as string));
    for (const e of arr) {
      const effectId = (e?.effectId as string) ?? `${cardNum}-?`;
      if (folded.has(effectId)) continue;
      const raw = src[effectId];
      const siblings = mergedInto.get(effectId) ?? [];
      units.push({
        effectId,
        cardNum,
        text: strip(raw ?? corpus.all.get(cardNum) ?? ''),
        js: siblings.length ? JSON.stringify([e, ...siblings]) : JSON.stringify(e),
        obj: e,
        isBurst: e?.effectType === 'LIFE_BURST' || /-BURST$/.test(effectId),
        fallback: raw === undefined,
      });
    }
  }
  return units;
}

const isStub = (js: string) => js.includes('STUB') || js.includes('MANUAL');

function main(): void {
  const corpus = loadTexts();
  const { str: jsonStr, obj: jsonObj } = loadJson();
  const units = buildUnits(corpus, jsonObj);
  const highAll = new Set<string>();
  const detail: string[] = [
    '# 語彙センサス明細（原文修飾句 × effects JSON 対応語彙・両方向）',
    '# 生成: npx tsx scripts/census/vocabCensus.ts（npm run census）',
    '# 判定は【効果単位】（effectId 粒度・2026-07-13 続き109）＝原文ブロック × その効果のJSON。',
    '# 高シグナル＝STUB/MANUALを含まない効果で対応語彙ゼロ＝フィルタ/条件/構造脱落（過剰効果）候補',
    '',
  ];
  const summary: string[] = [];

  const pushSection = (name: string, hits: number, missHigh: string[], missStub: string[]): void => {
    missHigh.sort();
    missStub.sort();
    summary.push(`${name} | ${hits} | ${missHigh.length} | ${missStub.length}`);
    detail.push(`## ${name} ［原文該当 ${hits}／高シグナル ${missHigh.length}／STUB・MANUAL格納 ${missStub.length}］`);
    detail.push('### 高シグナル（対応語彙なし）');
    detail.push(missHigh.join(' ') || '（なし）');
    detail.push('### STUB/MANUAL格納（要個別確認）');
    detail.push(missStub.join(' ') || '（なし）');
    detail.push('');
  };

  const missByPattern: Array<{ name: string; re: RegExp; pre?: (t: string) => string; src?: 'all' | 'eff'; ids: string[] }> = [];
  for (const { name, re, keys, pre, extraOk, src } of PATTERNS) {
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const u of units) {
      // src:'eff'＝トリガー句/コスト節など LB 原文には現れない系＝ライフバースト効果は対象外
      if (src === 'eff' && u.isBurst) continue;
      const t = pre ? pre(u.text) : u.text;
      if (!re.test(t)) continue;
      hits++;
      if (keys.some(k => u.js.includes(k)) || (extraOk && extraOk(u.js, u.text))) continue;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(u.effectId); highAll.add(u.effectId); }
    }
    missByPattern.push({ name, re, pre, src, ids: missHigh.slice() });
    pushSection(name, hits, missHigh, missStub);
  }

  const zen2han = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));

  // ---- 数値不一致（語彙有無では見えない別軸・2026-07-04 続き17）----
  // 原文のパワー系数値（4〜5桁）がカードJSONのどこにも現れない＝値の脱落/誤記の候補。
  // 《…》内のカード名由来の数字（例: タンポポ2434）は除外。抜き取り4/4が確定バグ
    // 🆕2026-08-30 較正＝**加算モデル**（本ファイル 2026-08-10 のコメントが「既知の良性クラス」と
    //   書いたまま較正されずに残っていた分）。「〜のパワーを－8000する。〈条件〉の場合、**代わりに**－15000する」は
    //   engine 側で**差分を足す**形（`POWER_MODIFY{delta:-8000}` ＋
    //   `CONDITIONAL{…, then: POWER_MODIFY{delta:-7000, targetsLastProcessed:true}}`）で表すため、
    //   **原文の合計値 15000 は JSON に literal で現れない**。
    //   🔴この形を else 置換にすると `LAST_PROCESSED_MATCHES` が対象選択前に評価されて**恒久 no-op** になるので、
    //   加算モデルは**意図した正表現**（2026-08-10 のバッチ記録）。
    //   ⚠narrow に取る＝**base と加算の和がちょうど原文の値に一致するときだけ**通す（算術で確かめる）。
    //     ＋`targetsLastProcessed` / `targetsTriggerSource` が JSON に在ることも要求する（加算モデルの目印）。
    const powerDeltas = (js: string): number[] => {
      const root = parseJsonRecord(js);
      const out: number[] = [];
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (!node || typeof node !== 'object') return;
        const r = node as JsonRecord;
        if (r.type === 'POWER_MODIFY' && typeof r.delta === 'number') out.push(r.delta);
        Object.values(r).forEach(walk);
      };
      walk(root);
      return out;
    };
    const additiveCovers = (js: string, n: string): boolean => {
      if (!/"targetsLastProcessed":true|"targetsTriggerSource":true/.test(js)) return false;
      const ds = powerDeltas(js);
      const want = Number(n);
      for (let a = 0; a < ds.length; a++) {
        for (let b = a + 1; b < ds.length; b++) {
          if (Math.abs(ds[a] + ds[b]) === want) return true;
        }
      }
      return false;
    };

  // （WX06-028 第2対象丸ごと・WX13-030 パワー合計上限・WX09-017 基本パワー/×3000・WX11-053 基本パワー）。
  {
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const u of units) {
      const nums = [...zen2han(u.text.replace(/《[^》]*》/g, '')).matchAll(/\d{4,5}/g)].map(m => m[0]);
      if (nums.length === 0) continue;
      hits++;
      const missing = [...new Set(nums.filter(n => !u.js.includes(n) && !additiveCovers(u.js, n)))];
      if (missing.length === 0 || isGradedBandSibling(u.js, u.text)) continue;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(`${u.effectId}(${missing.join('/')})`); highAll.add(u.effectId); }
    }
    pushSection('数値不一致(4-5桁がJSONに不在)', hits, missHigh, missStub);
  }

  // ---- 小さい数（2〜5枚/体が JSON に独立数値として無い・続き18第2弾。粗い網＝脱落節の検出器）----
  // 🆕2026-08-30 に**2つ較正した**（どちらも計器のバグ。実装は1行も変えていない）。
  //   ①🔴**2桁の数の下1桁を拾っていた**＝`([2-5])(枚|体)` は「**１５枚**以上」「**２５枚**以上」「**１３枚**以上」の
  //     `5枚`／`3枚` に当たり、JSON 側は正しく `value:15` / `25` / `minCount:13` を持っているのに
  //     「5 が無い」と報告していた（実測 28効果＝このカテゴリの高シグナルの約4割）。⇒ `(?<![0-9])` を付けた。
  //   ②🔴**`BEAT_CONDITION.condText` の中の数を見ていなかった**＝【ビート】の枚数条件は
  //     `{"type":"BEAT_CONDITION","condText":"５枚以上"}` という**全角のままの生文字列**で保持され、
  //     `effectEngine.ts:4264` の `checkBeatCondition` が全角のまま parse して**実際に評価している**（＝表現済み）。
  //     ⚠**JSON 全体を zen2han して照合してはいけない**＝`rawText` の中の数まで拾って**本物の脱落を隠す**。
  //     **`condText` の値だけ**を取り出して半角化した数を「載っている」と数える（実測 11効果）。
  {
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const u of units) {
      const t = zen2han(u.text);
      // ⚠`(?<![0-9])`＝「15枚」の 5 を拾わない。付けないと2桁の閾値条件が全部この網に落ちる。
      const nums = [...new Set([...t.matchAll(/(?<![0-9])([2-5])(枚|体)/g)].map(m => m[1]))];
      if (!nums.length) continue;
      hits++;
      // `condText` は engine が全角のまま読む構造フィールド＝ここの数は「JSON に載っている」。
      const beatNums = new Set(
        [...u.js.matchAll(/"condText":"([^"]*)"/g)]
          .flatMap(m => [...zen2han(m[1]).matchAll(/\d+/g)].map(x => x[0])),
      );
      // 🆕③**符号つきで載る数も「載っている」**＝「対戦相手の手札があなたより**N枚以上多い**」は
      //   `HAND_DIFF{operator:'lte', value:-N}` が正表現（差の符号で向きを表す）。`[:[,]N[,}]]` は
      //   `-N` の前に `-` が挟まるので当たらなかった（実測2効果＝`SPK01-15-E2`／`WXK03-062-E1`）。
      // 🆕④**否定形は境界が1つずれる**＝「〈X〉が**N枚以上ない**かぎり」は `operator:'lte', value:N-1` が正表現
      //   （`WXK05-047-E1`「あなたの場にキーが２枚以上ないかぎり」＝`HAS_KEY_IN_FIELD{lte,1}`）。
      //   原文に `N(枚|体)以上(ない|無い)` があり JSON に `N-1` が載っているなら「表現済み」と数える。
      //   ⚠narrow に取る＝否定形が原文にある数だけを対象にする（肯定側の脱落は従来どおり検出する）。
      const negBoundary = new Set(
        [...t.matchAll(/(?<![0-9])([2-5])(?:枚|体)以上(?:ない|無い)/g)]
          .map(m => m[1])
          .filter(n => new RegExp('[:\\[,]' + (Number(n) - 1) + '[,}\\]]').test(u.js)),
      );
      // 🆕⑤**`LOOK_PICK_CHAIN` は「シグニN枚を手札に加え」を stage N段（各 pickCount:1）で表す**＝
      //   合計の N は JSON のどこにも独立数値として現れない（`WXK08-025-E3`「その中から共通するクラスを持つ
      //   シグニ**２枚**を手札に加え」＝2段の chain が正表現）。stage の pickCount 合計を「載っている」と数える。
      //   ⚠`LOOK_PICK_CHAIN` を持つ効果に限る narrow 較正（他型の脱落は従来どおり検出する）。
      const chainSums = new Set<string>();
      if (u.js.includes('"LOOK_PICK_CHAIN"')) {
        const counts = [...u.js.matchAll(/"pickCount":(\d+)/g)].map(x => Number(x[1]));
        for (let k = 2; k <= counts.length; k++) {
          chainSums.add(String(counts.slice(0, k).reduce((a, b) => a + b, 0)));
        }
      }
      // 🆕⑥**「残り」側の枚数も載っている**（2026-08-31 続き749）＝公開N枚から k 枚をピックする形は
      //   「その中から**N−k枚**を〈行き先〉に置き、残りを〜」とも書ける（`SPK01-08-E1`「4枚見る。その中から
      //   **3枚**をデッキの一番下に置き、残りをトラッシュに置く」＝`revealCount:4` ＋ `pickCount:1`（トラッシュ側）が
      //   意味的に同値）。⑤の合計と対称なので、**公開枚数 − ピック合計**も「載っている」と数える。
      //   ⚠`revealCount` を持つ型（`LOOK_PICK_CHAIN` / `REVEAL_AND_PICK`）に限る narrow 較正。
      for (const m of u.js.matchAll(/"revealCount":(\d+)/g)) {
        const total = Number(m[1]);
        const picks = [...u.js.matchAll(/"pickCount":(\d+)/g)].map(x => Number(x[1]));
        for (let k = 1; k <= picks.length; k++) {
          const rest = total - picks.slice(0, k).reduce((a, b) => a + b, 0);
          if (rest > 0) chainSums.add(String(rest));
        }
      }
      const missing = nums.filter(n => !new RegExp('[:\\[,]-?' + n + '[,}\\]]').test(u.js)
        && !beatNums.has(n) && !negBoundary.has(n) && !chainSums.has(n));
      if (!missing.length) continue;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(`${u.effectId}(${missing.join('/')})`); highAll.add(u.effectId); }
    }
    pushSection('小さい数(2-5枚/体)不在', hits, missHigh, missStub);
  }

  // ---- 逆方向数値（JSONの4-5桁が原文に無い＝幻覚パラメータ・続き18第4弾・続き19較正）----
  // 照合は（…）注釈込みの rawAll＝【シャドウ（パワー5000以下のシグニ）】等の注釈由来の値は正当（4枚の偽陽性を較正）。
  // ⚠照合先は「カード全体の生原文」のまま（効果ブロックへ絞らない）＝幻覚検出は保守的側に倒す。
  // srctext のブロックは注釈（…）が除去済みのものがあり、注釈由来の正当な数値（【シャドウ（パワー5000以下）】等）を
  // 誤検出してしまうため。帰属だけを effectId 単位にする。
  {
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const u of units) {
      const nums = [...new Set([...u.js.matchAll(/(?<![\dA-Za-z-])(\d{4,5})(?!\d)/g)].map(m => m[1]))];
      if (!nums.length) continue;
      hits++;
      const t = zen2han(corpus.rawAll.get(u.cardNum) ?? '');
      const missing = nums.filter(n => !t.includes(n));
      if (!missing.length || isGradedBandSibling(u.js, u.text)) continue;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(`${u.effectId}(${missing.join('/')})`); highAll.add(u.effectId); }
    }
    pushSection('逆:JSON数値が原文に無い(幻覚)', hits, missHigh, missStub);
  }

  // ---- キーワード能力語の不在（原文のキーワードがJSONに文字列として無い・続き18第2弾）----
  {
    const KWS = ['アサシン', 'ダブルクラッシュ', 'トリプルクラッシュ', 'ランサー', 'シャドウ', 'マルチエナ',
      'シュート', 'チアガール', 'バニッシュされない', 'ガードできない'];
    // 🆕2026-08-30 較正＝**「バニッシュされない」だけは日本語のキーワード語では表さない**。
    //   正表現は `GRANT_PROTECTION{from:[…'BANISH'…]}`（`effectExecutor` / `calcContinuousSigniMutations`
    //   が消費する保護テーブル）で、`sourceOwner` / `bySourceType` / `activeCondition` に
    //   「対戦相手の効果によって」「対戦相手のシグニの効果によって」「〜であるかぎり」まで載る。
    //   ⇒ 語の有無だけを見る本センサスでは**正しく実装された42効果が丸ごと高シグナルへ落ちていた**
    //   （2026-08-30 に43件を1件ずつ原文 × live JSON で目視確認。真の脱落は `WXEX2-07-E1` の1件だけ）。
    //   ⚠ narrow に取る＝`GRANT_PROTECTION` が在るだけでは通さず、**`from` に `BANISH` が入っている**
    //     ことまで要求する（`from:['DOWN']` 等の別保護で「バニッシュされない」を隠さないため）。
    //     `fromAll:true`（＝「効果を受けない」）は意図的に含めない＝別語彙なので保守側に倒す。
    const KW_ALT: Record<string, (js: string) => boolean> = {
      'バニッシュされない': js => js.includes('"type":"GRANT_PROTECTION"')
        && /"from":\[[^\]]*"BANISH"[^\]]*\]/.test(js),
    };
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const u of units) {
      const found = KWS.filter(k => u.text.includes(k));
      if (!found.length) continue;
      hits++;
      const missing = found.filter(k => !u.js.includes(k) && !(KW_ALT[k]?.(u.js) ?? false));
      if (!missing.length) continue;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(`${u.effectId}(${missing.join('/')})`); highAll.add(u.effectId); }
    }
    pushSection('キーワード能力語の不在', hits, missHigh, missStub);
  }

  // ---- 逆方向 action センサス（JSONのaction型に対応する動詞が原文に無い＝幻覚/取り違え・続き18第4弾・続き19較正）----
  // STUB/MANUAL/rawText 含みの効果はスキップ（近似表現のため）。照合は（…）注釈込みの rawAll。
  // LIFE_CRASH は「ダメージを与える」の正当表現でもあるため ダメージ も許容。
  // 抜き取り確定バグ: WX16-021（置換ルールが即時LIFE_CRASH化）・PR-322（トラッシュ送りがBANISH化）。
  {
    const VERB: Array<[string, RegExp]> = [
      ['BANISH', /バニッシュ/],
      // FREEZE は「アップフェイズにアップしない」（WX19-077）の正当エンコードでもある
      // （CONTINUOUS FREEZE＝BattleScreen useEffect の calcContinuousSigniMutations が常時再凍結）
      ['FREEZE', /凍結|アップしない/],
      ['EXILE', /除外/],
      ['GAIN_COIN', /コイン/],
      ['LIFE_CRASH', /クラッシュ|ダメージ/],
      ['DRAW', /引/],
      // 「探して」だけでなく終止形「探す」も SearchAction の原文語彙。
      ['SEARCH', /探[しす]/],
    ];
    for (const [act, re] of VERB) {
      let hits = 0;
      const missHigh: string[] = [];
      for (const u of units) {
        const s = u.js;
        if (!s.includes('"' + act + '"') || isStub(s) || s.includes('rawText')) continue;
        // 🆕2026-08-31 較正＝`SEARCH` は**デッキ以外**（トラッシュ／エナ）からの「〜を対象とし、それらを〜」の
        //   受け皿でもある（`WXEX2-07-E3`「あなたのトラッシュから…対象とし、それらを手札に加える」）。
        //   「探す」は**非公開領域＝デッキ**の語彙なので、from にデッキが1つも無ければ幻覚ではない。
        if (act === 'SEARCH' && !/"from":\{"location":"deck"/.test(s)) continue;
        const crashAllNoBurst = !/"type":"LIFE_CRASH"(?![^}]*"triggerBurst":false)/.test(s);
        hits++;
        const raw = corpus.rawAll.get(u.cardNum) ?? '';
        if (re.test(raw)) continue;
        // LIFE_CRASH triggerBurst:false は「ライフクロスをトラッシュに置く」の確立済み正表現（WX01-030 慣例・続き19較正）
        if (act === 'LIFE_CRASH' && crashAllNoBurst && /ライフクロス[^。]{0,25}(トラッシュに置|を捨て)/.test(raw)) continue;
        missHigh.push(u.effectId); highAll.add(u.effectId);
      }
      pushSection(`逆:JSONに${act}→原文に語なし`, hits, missHigh, []);
    }
  }

  // ---- 能力マーカー構造census（引用『「…」』と「【出】能力/効果」参照を除いた原文マーカー vs effectType・続き18第3弾）----
  // ⚠この節と次節（【起】個数）だけは**カード単位のまま**＝「原文マーカーの集合 vs カードの effectType 集合」という
  // 構造そのものがカード横断の問題（どのブロックが欠落したかは特定できない）。高シグナルは cardNum で計上する
  // （現状いずれも 0件＝計上単位の混在は起きていない。検出が出たら effectId 帰属を設計し直す）。
  {
    const stripQuote = (t: string) => t
      .replace(/『[^』]*』/g, '').replace(/「[^」]*」/g, '')
      // 「【起】能力のコストとして」「【出】【起】能力」等のマーカー参照（実能力ではない）を除去（続き20較正）
      .replace(/(?:【[出起自常]】)+(能力|効果)/g, '')
      // G150: 【常】表記の「（相手ターンの間、）このシグニがバニッシュされたとき」は parser が AUTO[ON_BANISH] に
      // 系統再分類する（WX11-063/064）＝CONTINUOUS 不在は正しい → 【常】マーカーとして数えない
      .replace(/【常】：(?=（?(対戦相手のターンの間、)?このシグニがバニッシュされたとき)/g, '');
    interface Eff { effectType?: string; timing?: string[]; action?: { abilities?: Eff[] } }
    // 付与能力（`GRANT_LRIG_ABILITY` / `GRANT_FIELD_SIGNI_ABILITY` / `GRANT_ACCE_HOST_ABILITY` 等の
    // `action.abilities`）は**トップレベル effectType に現れない入れ子**として表現される。この構造チェックは
    // 「原文のマーカーに対応する能力が JSON に在るか」を見るものなので、入れ子側も数えないと
    // 「表現済みなのに欠落」と誤検出する（2026-07-30 タスク12(l)＝キー36枚の【起】47本が入れ子へ移った）。
    // 従来は《レイヤーアイコン》のマーカーを原文から削る個別ハックで凌いでいた（下の replace）。
    const flattenEffs = (effs: readonly Eff[]): Eff[] =>
      effs.flatMap(e => [e, ...flattenEffs(e?.action?.abilities ?? [])]);
    const MARKERS: Array<[string, RegExp, (e: Eff) => boolean]> = [
      ['構造:【常】→CONTINUOUS無', /【常】/, e => e.effectType === 'CONTINUOUS'],
      ['構造:【起】→ACTIVATED無', /【起】/, e => e.effectType === 'ACTIVATED'],
      ['構造:【自】→AUTO無', /【自】/, e => e.effectType === 'AUTO' && !(e.timing ?? []).includes('ON_LIFE_BURST')],
      ['構造:【出】→ON_PLAY無', /【出】/, e => (e.timing ?? []).includes('ON_PLAY')],
    ];
    for (const [name, re, pred] of MARKERS) {
      let hits = 0;
      const missHigh: string[] = [];
      const missStub: string[] = [];
      for (const [id, t0] of corpus.eff) {
        let t1 = stripQuote(t0);
        const js = jsonStr.get(id) ?? '';
        // 【レイヤー】付与内のマーカー（《レイヤーアイコン》【自】等）は GRANT_FIELD_SIGNI_ABILITY に
        // 内包されトップレベル effectType に現れない（WX16-024/WX17-035/051/052）＝付与実装済みなら数えない
        if (js.includes('GRANT_FIELD_SIGNI_ABILITY')) t1 = t1.replace(/《レイヤーアイコン》【[^】]+】/g, '');
        if (!re.test(t1)) continue;
        hits++;
        const effs = jsonObj.get(id) as Eff[] | undefined;
        if (!Array.isArray(effs)) continue;
        if (flattenEffs(effs).some(pred)) continue;
        if (js.includes('STUB') || js.includes('MANUAL')) missStub.push(id);
        else { missHigh.push(id); highAll.add(id); }
      }
      pushSection(name, hits, missHigh, missStub);
    }
    // 【起】マーカー個数 > ACTIVATED効果数（能力丸ごと欠落）
    {
      let hits = 0;
      const missHigh: string[] = [];
      const missStub: string[] = [];
      for (const [id, t0] of corpus.eff) {
        let t1 = stripQuote(t0);
        const js = jsonStr.get(id) ?? '';
        if (js.includes('GRANT_FIELD_SIGNI_ABILITY')) t1 = t1.replace(/《レイヤーアイコン》【[^】]+】/g, '');
        const n = (t1.match(/【起】/g) ?? []).length;
        if (!n) continue;
        hits++;
        const effs = jsonObj.get(id) as Eff[] | undefined;
        if (!Array.isArray(effs)) continue;
        const m = flattenEffs(effs).filter(e => e.effectType === 'ACTIVATED').length;
        if (m >= n) continue;
        if (js.includes('STUB') || js.includes('MANUAL')) missStub.push(id);
        else { missHigh.push(`${id}(${n}vs${m})`); highAll.add(id); }
      }
      pushSection('構造:【起】個数>ACTIVATED個数', hits, missHigh, missStub);
    }
  }

  // ---- BURST内 IS_MY_TURN（続き19較正）----
  // engine 実挙動: IS_MY_TURN は実行時プレースホルダで常に真（execUtils evalCondition）＋
  // 「TRASH対象なし→残りSEQUENCEスキップ」ガードがあるため、**TRASH直前段の「そうした場合」は正動作**
  // （golden『そうした場合ガード』で固定）。フラグするのは前段が TRASH 以外（＝条件内容が
  // IS_MY_TURN に化けて常時真＝過剰、または then 内容の取り違え）のみ。WX05-042/WX12-020/WX21-026 是正済み。
  {
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    interface Step { type?: string; condition?: { type?: string }; steps?: Step[] }
    const hasBadImt = (o: unknown): boolean => {
      if (Array.isArray(o)) return o.some(hasBadImt);
      if (!o || typeof o !== 'object') return false;
      const node = o as Step & Record<string, unknown>;
      if (Array.isArray(node.steps)) {
        for (let i = 0; i < node.steps.length; i++) {
          const st = node.steps[i];
          if (st?.type === 'CONDITIONAL' && st.condition?.type === 'IS_MY_TURN'
            && node.steps[i - 1]?.type !== 'TRASH') return true;
        }
      }
      return Object.values(node).some(hasBadImt);
    };
    for (const u of units) {
      if (!u.isBurst || !u.js.includes('IS_MY_TURN')) continue;
      if (!hasBadImt((u.obj as { action?: unknown }).action)) continue;
      hits++;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(u.effectId); highAll.add(u.effectId); }
    }
    pushSection('BURST内IS_MY_TURN(TRASH前段以外=条件化け)', hits, missHigh, missStub);
  }

  // ---- IS_MY_TURN 誤変換疑い（原文に「そうした場合」等の該当句が無いのに IS_MY_TURN が居る・続き18第2弾）----
  // parser のフォールバック（effectParser.ts の「該当しない場合は IS_MY_TURN」）で実条件が消えた候補。
  // WX05-013 で確認（「8種類以上公開された場合」→無条件全バウンス）。
  {
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const u of units) {
      if (!u.js.includes('IS_MY_TURN')) continue;
      hits++;
      // 🆕2026-08-31 較正＝「**あなたの〈メイン／アタック／グロウ〉フェイズの間**」も `IS_MY_TURN` の正当な由来
      //   （自分のフェイズ＝自分のターン。`WX24-P1-015-E1` は `AND[DURING_PHASE MAIN, IS_MY_TURN]` が正表現）。
      //   ⚠「あなたのターンの間」だけを許していたので、フェイズ表記の同義句が誤検出されていた。
      if (/そう(した|しなかった)場合|支払わなかった場合|捨てなかった場合|しなければ|代わりに|あなたのターンの間|あなたの(メイン|アタック|グロウ|エナ)フェイズの間|しない場合/.test(u.text)) continue;
      if (isStub(u.js)) missStub.push(u.effectId);
      else { missHigh.push(u.effectId); highAll.add(u.effectId); }
    }
    pushSection('IS_MY_TURN誤変換疑い(該当句なし)', hits, missHigh, missStub);
  }

  // ---- BURST↔E1 誤配置（LB原文の動詞がBURST効果に無く非BURST効果にだけある・続き18第4弾。WD21-011で確認）----
  {
    const VB: Array<[RegExp, string]> = [[/引/, 'DRAW'], [/バニッシュ/, 'BANISH'], [/エナ/, 'ENERGY'], [/凍結/, 'FREEZE'], [/クラッシュ/, 'LIFE_CRASH']];
    let hits = 0;
    const missHigh: string[] = [];
    const missStub: string[] = [];
    for (const [id, bt] of corpus.burst) {
      if (!/：/.test(bt)) continue;
      const effs = jsonObj.get(id) as Array<{ effectType?: string }> | undefined;
      if (!Array.isArray(effs)) continue;
      const burstEffs = effs.filter(e => e.effectType === 'LIFE_BURST');
      const otherEffs = effs.filter(e => e.effectType !== 'LIFE_BURST');
      if (!burstEffs.length) continue;
      hits++;
      const bs = JSON.stringify(burstEffs), os = JSON.stringify(otherEffs);
      if (bs.includes('STUB') || bs.includes('MANUAL')) { missStub.push(id); continue; }
      for (const [re, act] of VB) {
        if (re.test(bt) && !bs.includes(act) && os.includes(act)) { missHigh.push(`${id}(${act})`); highAll.add(`${id}-BURST`); break; }
      }
    }
    pushSection('BURST動詞がBURST効果に無くE側にある', hits, missHigh, missStub);
  }

  // ---- アーツ使用タイミング列 vs timing 配列（両方向・続き18第4弾。682枚中5枚のみ＝ほぼ健全の維持ガード）----
  {
    const MAPPING: Array<[string, string[]]> = [
      ['メインフェイズ', ['MAIN']],
      ['アタックフェイズ', ['ATTACK', 'ATTACK_ARTS']],
      ['スペルカットイン', ['SPELL_CUTIN']],
    ];
    let hits = 0;
    const under: string[] = [];
    const over: string[] = [];
    const missStub: string[] = [];
    for (const [id, ty] of corpus.ctype) {
      if (ty !== 'アーツ') continue;
      const effs = jsonObj.get(id) as Array<{ timing?: string[] }> | undefined;
      if (!Array.isArray(effs)) continue;
      hits++;
      const js = jsonStr.get(id) ?? '';
      const stub = js.includes('STUB') || js.includes('MANUAL');
      const col = corpus.ctiming.get(id) ?? '';
      const timings = new Set<string>();
      for (const e of effs) for (const tm of (e.timing ?? [])) timings.add(tm);
      for (const [jp, ens] of MAPPING) {
        const colHas = col.includes(jp);
        const jsonHas = ens.some(e => timings.has(e));
        if (colHas && !jsonHas) { if (stub) missStub.push(`${id}(-${jp})`); else { under.push(`${id}(-${jp})`); highAll.add(`${id}-E1`); } }
        if (!colHas && jsonHas) { if (stub) missStub.push(`${id}(+${jp})`); else { over.push(`${id}(+${jp})`); highAll.add(`${id}-E1`); } }
      }
    }
    pushSection('アーツ:列タイミング→JSON欠(使えない側)', hits, under, missStub);
    pushSection('アーツ:JSON過剰タイミング(使えすぎ側)', hits, over, []);
  }

  // 2026-08-03 task12(lxxxi) 残テール: 《コイン×0》較正で 1289→1288。
  // ⚠ここにあった暫定オフセット（`BASELINE_HIGH - 2`）は解消済み＝**ゲート値は BASELINE_HIGH そのもの**。
  //   （オフセットを残すと「行内履歴の数字」と「実際のゲート値」が2ずれたまま次の人が読む）。
  const currentBaselineHigh = BASELINE_HIGH;
  detail.push(`# 高シグナル欠落 効果総数（重複除外・effectId単位）: ${highAll.size}（ベースライン ${currentBaselineHigh}）`);
  fs.writeFileSync(OUT_PATH, detail.join('\n') + '\n', 'utf8');

  if (CLUSTERS_MODE) writeClusters(units, missByPattern);

  const fbCount = units.filter(u => u.fallback).length;
  console.log('パターン | 原文該当 | 高シグナル欠落 | STUB・MANUAL格納(要確認)');
  for (const row of summary) console.log(row);
  console.log(`\n効果単位判定: ${units.length}効果（うち原文ブロック対応なし＝カード全文fallback ${fbCount}件）`);
  console.log(`高シグナル欠落 効果総数(重複除外): ${highAll.size} ／ ベースライン: ${currentBaselineHigh}`);
  console.log(`明細: docs/generated/_vocab_census.txt`);

  if (highAll.size > currentBaselineHigh) {
    console.error(`\n⚠回帰: 高シグナルがベースライン ${currentBaselineHigh} を超過（${highAll.size}）。`
      + ' JSON手パッチ時はフィルタ語彙もセットで入れる（or 本ファイルのキー表・ベースラインを実数更新）。');
    process.exit(1);
  }
  if (highAll.size < currentBaselineHigh) {
    console.log(`\n改善: ${currentBaselineHigh} → ${highAll.size}。本ファイルの BASELINE_HIGH と PLAN.md §恒久指標を実数更新してよい。`);
  }
}

// ---- --clusters: 高シグナルの文型テンプレート・クラスタ表（2026-07-04 続き23）----
// 消化の作業単位を「カード」から「文型」へ圧縮する入口。パターンごとに高シグナルIDの
// マッチ節（条件節は「〜場合、」節・他は文単位）を抽出し、数値→N・《名前》→《X》・
// ＜クラス＞→＜C＞・「引用」→「Q」・色→色 に正規化して同型テンプレートに束ねる。
// 実測（続き23・条件節773枚）: 443テンプレ・上位30で304枚（40%）・上位80で459枚（60%）。
// カスタム節（数値不一致/小さい数/逆方向/構造）は節アンカーが無い粗い網のため対象外。
// ⚠2026-07-13 続き109: ids は effectId（`WX01-001-E1` 等）＝節抽出も効果ブロック原文から行う。
// 採用（heldReview）はカード単位なので、バッチを組むときは effectId から末尾の -E\d+/-BURST 等を落として CardNum にする。
function writeClusters(
  units: Unit[],
  missByPattern: Array<{ name: string; re: RegExp; pre?: (t: string) => string; src?: 'all' | 'eff'; ids: string[] }>,
): void {
  const textOf = new Map(units.map(u => [u.effectId, u.text]));
  const norm = (s: string) => s
    .replace(/《[^》]*》/g, '《X》')
    .replace(/＜[^＞]*＞/g, '＜C＞')
    .replace(/「[^」]*」/g, '「Q」')
    .replace(/[０-９\d]+/g, 'N')
    .replace(/[白赤青緑黒]/g, '色');
  interface Row { pattern: string; tpl: string; ids: Set<string> }
  const allRows: Row[] = [];
  const out: string[] = [
    '# 語彙センサス文型クラスタ表（高シグナルのマッチ節をテンプレート正規化・件数順）',
    '# 生成: npx tsx scripts/census/vocabCensus.ts --clusters（npm run census:clusters）',
    '# 行形式: 効果数<TAB>テンプレート<TAB>effectId…（テンプレ単位でparser規則→build:effects収穫のバッチを組む）',
    '# ⚠ID は effectId（2026-07-13 続き109で効果単位化）。heldReview の採用はカード単位なので、末尾の',
    '#   -E1/-BURST/-LAYER 等を落として CardNum に変換してからバッチを組む。',
    '',
  ];
  for (const { name, re, pre, ids } of missByPattern) {
    if (!ids.length) continue;
    const clusters = new Map<string, Set<string>>();
    const add = (tpl: string, id: string): void => {
      if (!clusters.has(tpl)) clusters.set(tpl, new Set());
      clusters.get(tpl)!.add(id);
    };
    for (const id of ids) {
      let t = textOf.get(id) ?? '';
      if (pre) t = pre(t);
      const clauses: string[] = [];
      if (name.startsWith('条件節')) {
        // 条件節は「〜場合、」の前置節だけを切り出す（読点で刈って前文の残りを落とす）
        for (const m of t.matchAll(/([^。「」『』]{0,60}?場合)[、,]/g)) {
          clauses.push(m[1].split(/[、,]/).pop() ?? m[1]);
        }
      } else {
        const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
        for (const m of t.matchAll(g)) {
          // マッチ位置を含む文（。区切り・前後50字まで）を節として採用
          const idx = m.index ?? 0;
          const start = Math.max(t.lastIndexOf('。', idx) + 1, idx - 50);
          let end = t.indexOf('。', idx + m[0].length);
          if (end < 0) end = t.length;
          end = Math.min(end, idx + m[0].length + 50);
          clauses.push(t.slice(start, end));
        }
      }
      if (!clauses.length) { add('（節抽出不可）', id); continue; }
      for (const c of clauses) add(norm(c), id);
    }
    const sorted = [...clusters.entries()].sort((a, b) => b[1].size - a[1].size);
    out.push(`## ${name}（高シグナル ${ids.length}枚 → テンプレ ${clusters.size}）`);
    for (const [tpl, set] of sorted) {
      out.push(`${set.size}\t${tpl}\t${[...set].sort().join(' ')}`);
      allRows.push({ pattern: name, tpl, ids: set });
    }
    out.push('');
  }
  fs.writeFileSync(CLUSTERS_OUT, out.join('\n') + '\n', 'utf8');
  allRows.sort((a, b) => b.ids.size - a.ids.size);
  console.log('\n=== 文型クラスタ 上位30（全パターン横断・枚数順） ===');
  for (const r of allRows.slice(0, 30)) console.log(String(r.ids.size).padStart(4), `[${r.pattern}]`, r.tpl);
  console.log(`\nクラスタ明細: docs/generated/_census_clusters.txt（テンプレ総数 ${allRows.length}）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main();
