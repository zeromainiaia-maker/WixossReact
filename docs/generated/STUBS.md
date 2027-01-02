# STUB 一覧

effects JSON 内の `{ type: 'STUB', id: '...' }` ノードの全一覧と実装状況。
**このファイルは `node scripts/effects/genStubsMd.mjs` で再生成する**（手で編集しても次回再生成で消える）。

> **STUB とは:** カードテキストを DSL に落とし込む際、汎用アクションでは表現しきれない固有ロジックを
> 名前付きハンドラ（`src/engine/execStub.ts` → `execStubPart1〜3.ts`）に逃がす仕組み。
> `execStub` は Part1→2→3 の順に `stub.id` を照合し、どれにも一致しなければ `[STUB: id]` をログ出力する（フォールバック）。

## サマリー（最終生成: 2027-01-02）

| 区分 | 値 |
|---|---:|
| JSON で使用中の STUB id 種類 | 602 |
| 　└ ハンドラ実装あり | 553 |
| 　└ フォールバック（execStub 未処理） | 49 |
| 総 STUB ノード件数 | 4083 |
| JSON 0 件・ハンドラのみ（内部/動的生成 STUB） | 424 |

- 「説明」列は `execStubPart*.ts` の各 `stub.id ===` 直前コメントから自動抽出（空欄＝コメント無し、要補完）。説明を充実させたい場合は該当ハンドラの直前にコメントを書いて再生成する。
- **STUB_LOG（ゲーム効果なしのログのみ）は 0 件達成済み**（v0.284）。現在残る STUB は何らかの実処理を持つ。

---

## ⚠ フォールバック（execStub で未処理）

execStub の if 分岐に無い id。ただし下記の一部は **CONTINUOUS 宣言型**で `effectEngine` 側が処理するため実害はない
（例: `TREAT_AS_LEVEL1_IN_DECK_TRASH`）。新規 STUB を足したのにここに出る場合は実装漏れの可能性。

| STUB ID | 件数 | カード数 | 代表カード | 説明 |
|---|---:|---:|---|---|
| `OPTIONAL_ACTIVATE` | 34 | 32 | WD06-018, WD10-001, WDK13-017 |  |
| `OPTIONAL_TRASH_SELF` | 19 | 19 | PR-319, WX06-CB01, WX06-CB03 |  |
| `OPTIONAL_LRIG_UNDER_COST` | 7 | 7 | WXDi-P04-009, WXDi-P05-009, WXDi-P06-009 |  |
| `PREVENT_POWER_MODIFY_BY_OPP` | 7 | 7 | WX05-024, WX12-033, WX20-023 |  |
| `GRANT_ALL_ZONE_LIFEBURST` | 5 | 5 | WD14-001, WX02-002, WX17-036 |  |
| `BATTLE_BANISH_PREVENT_LOSE_ABILITY` | 4 | 4 | WX13-031, WX15-010, WX16-001 |  |
| `DAMAGE_REPLACE_BY_COST` | 4 | 4 | SPDi44-12, WX24-P3-005, WX24-P4-021 |  |
| `EFFECT_LEAVE_PAY_TO_LOSE_SELF_ABILITY` | 4 | 4 | WX25-P2-059, WX25-CP1-039, WX26-CP1-047 |  |
| `TREAT_AS_LEVEL1_IN_DECK_TRASH` | 4 | 4 | WX26-P2-084, WXDi-P01-039, WXDi-P05-004 |  |
| `CONVERT_ENERGY_COLOR` | 3 | 3 | WXEX1-54, WXEX1-56, WXEX2-56 |  |
| `EFFECT_LEAVE_PREVENT_LOSE_SELF_ABILITY` | 3 | 3 | WX25-P2-071, WX25-P3-055, WX25-P2-TK04 |  |
| `GUARD_LOSS_UNLESS_LRIG` | 3 | 3 | WX12-025, WX12-034, WX12-036 |  |
| `STRIP_OPP_ENA_MULTI_ENA` | 3 | 3 | WX19-002, WXK03-002, WXK11-020 |  |
| `EFFECT_LEAVE_PREVENT_LOSE_LRIG_ABILITY` | 2 | 2 | SPDi44-08, WX25-P1-018 |  |
| `ENERGY_COLOR_SUBSTITUTE_赤_OR_青_TO_白` | 2 | 2 | WDK16-01T, WXK10-015 |  |
| `EXTRA_USE_TIMING` | 2 | 2 | SP38-005, WX16-Re20 |  |
| `OPTIONAL_DISCARD_HAND_CLASS` | 2 | 2 | WX24-P3-068, WXDi-P14-083 |  |
| `TREAT_AS_CLASS_ALL_ZONES` | 2 | 2 | WX25-CP1-094, WX26-CP1-100 |  |
| `ATTACK_WHILE_DOWN` | 1 | 1 | WX22-022 |  |
| `CANNOT_DEAL_DAMAGE_TO_OPPONENT` | 1 | 1 | WX25-CP1-074 |  |
| `CLASS_EFFECT_LEVEL_AS` | 1 | 1 | WX26-P2-019 |  |
| `DAMAGE_NOT_REPLACEABLE` | 1 | 1 | WX26-P2-058 |  |
| `DAMAGE_REPLACE_TRASH_SELF_KEY` | 1 | 1 | PR-K085 |  |
| `DECK_SEARCH_REVEAL_TO_HAND` | 1 | 1 | WXK06-029 |  |
| `EFFECT_LEAVE_REPLACE_BANISH` | 1 | 1 | WX25-P1-056 |  |
| `EFFECT_LEAVE_REPLACE_WITH_DOWN_SELF` | 1 | 1 | WXEX2-28 |  |
| `ENERGY_COST_SUBSTITUTE_WHOLE` | 1 | 1 | WX09-032 |  |
| `FLIP_SELF_ON_TARGETED` | 1 | 1 | WX25-CP1-060 |  |
| `GRANT_ALL_ZONE_TRAP_ICON` | 1 | 1 | WXEX2-66 |  |
| `GRANT_QUOTED_ATTACK_FLIP` | 1 | 1 | WXDi-P05-069 |  |
| `GUARD_ALT_HAND_REPLACE` | 1 | 1 | WX24-P4-026 |  |
| `HOLOGRAPH_REVEAL_REPLACE` | 1 | 1 | WX16-004 |  |
| `INFECTED_NO_UP` | 1 | 1 | WX19-077 |  |
| `KEY_GAINS_ATTACK_PHASE_ICON` | 1 | 1 | WXK08-005 |  |
| `LIMIT_ALL_FIELD_1` | 1 | 1 | WX04-005 |  |
| `LRIG_DECK_ARTS_LIMIT` | 1 | 1 | WXK03-003A |  |
| `MAYU_ENCOUNTER_FLIP_AND_GROW` | 1 | 1 | WXDi-P13-003A |  |
| `NO_BATTLE_DEFENDER` | 1 | 1 | WX25-P1-TK6 |  |
| `OPP_ENERGY_COLOR_CONDITION_TRASH` | 1 | 1 | WXK09-037 |  |
| `OPP_TURN_ARTS_COST_REDUCTION_ONCE` | 1 | 1 | WXK03-071 |  |
| `POWER_CAP` | 1 | 1 | WX22-022 |  |
| `PREVENT_ATTACK_NEGATION_BY_OPP` | 1 | 1 | WX25-P3-057 |  |
| `REFRESH_LIFE_MOVE_REPLACE_LOSE_ABILITY` | 1 | 1 | WX24-P3-009 |  |
| `RESONATOR_COPY_ABILITIES` | 1 | 1 | PR-K065B |  |
| `RESONATOR_COPY_LEVEL_POWER` | 1 | 1 | PR-K065B |  |
| `RIDE_USABLE_IN_ATTACK_PHASE` | 1 | 1 | WXK03-059 |  |
| `SELF_LEAVE_FACEDOWN_SECOND_MAIN` | 1 | 1 | WXDi-P00-038 |  |
| `TRASH_ABILITY_LOSS_AND_IMMUNITY` | 1 | 1 | WX12-023 |  |
| `UNDER_CARD_AS_ENERGY_COST` | 1 | 1 | WXDi-P10-041 |  |

---

## 実装済み STUB（ハンドラ別）

### execStubPart1.ts（119 種）

| STUB ID | 件数 | カード数 | 代表カード | 説明 |
|---|---:|---:|---|---|
| `STORE_LAST_PROCESSED_TARGETS` | 817 | 766 | WD12-009, WD12-013, WD12-015 |  |
| `SELECT_TARGET_ONLY` | 802 | 753 | WD12-009, WD12-013, WD12-015 | SELECT_TARGET_ONLY（タスク12(liii)）: 「〈シグニ〉１体を対象とし、」だけを行い盤面は一切変えない対象宣言。 「それのレベル１につき〈コスト〉を支払ってもよい」族は、コスト量が対象のレベルで決まるため **対象を… |
| `OPTIONAL_COST` | 700 | 646 | WD12-009, PR-204, PR-305 | 任意コスト（effectExecutorのSEQUENCEインターセプト対象外のエッジケース） |
| `TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST` | 109 | 107 | WD06-001, PR-K076, WD15-001 | 他の任意コスト系（SEQUENCEパターン外のフォールバック） |
| `OPPONENT_PAY_OPTIONAL` | 85 | 76 | WDK10-001, SPDi43-01, SPDi43-02 | 対戦相手任意コスト（相手にCHOOSEを提示し、支払うとフラグを立てる） |
| `ARTS_COST_REDUCTION_BY_EFFECT` | 61 | 60 | WD12-006, PR-460, WD10-006 | アーツコスト軽減／置換マーカー（コストはBattleScreen使用時に算出済み）。 「減る/増える」は `computeArtsEffectiveCost` の軽減規則、「《X》に**なる**」＝条件つき置換は 同ファイルの `comp… |
| `OPTIONAL_TRASH_ENERGY_CLASS` | 35 | 35 | WX24-P2-091, WX24-P3-062, WX24-P3-076 | 他の任意コスト系（SEQUENCEパターン外のフォールバック） |
| `DECLARE_NUMBER` | 28 | 27 | WD06-008, PR-372, PR-K022 |  |
| `SOUL_OP` | 22 | 22 | PR-477, WD21-006, WD22-016-UG | ソウル/ルリグデッキ操作 🆕🔴**§5.3 `O-60` 第57バッチ（2026-09-03）＝`O-228`。原文 regex を全部撤去して payload で分岐する。**   旧実装は `sourceAbilityText(c… |
| `GAIN_SUBSCRIBER_COUNT` | 21 | 20 | WDK16-01T, WDK16-02T, WDK16-03T | 登録者数を N 万人得る |
| `DECLARE_CARD_NAME` | 20 | 20 | PR-257, WX10-068, WX11-037 | カード名宣言（手札のカード名から選択） |
| `RULE_REMINDER_TEXT` | 19 | 19 | PR-469, SP26-003, SPDi47-05 | ゲームプレイに影響しない説明テキストは無音でスキップ。 ⚠`UNLIMITED_KEYS` は説明テキストではなく**【常】の実効果**だが、読み手は `BattleScreen` の   キーセット可否ゲートと配置先（`hasUnlim… |
| `COPY_LRIG_NAME_ABILITY` | 16 | 16 | WX24-P4-011, WX24-P4-012, WX24-P4-013 | ルリグトラッシュのルリグ名を現在のルリグに追加する（能力コピーは |
| `GAIN_ABILITY_THIS_GAME` | 15 | 15 | WX08-015, WX10-011, WX25-P2-001 | このゲームの間、グロウ不可・キーワード付与・特定カード名の使用禁止などの常在効果を得る |
| `LOOK_OPP_LIFE_TOP` | 14 | 13 | WD06-006, WD06-008, WD06-018 | 指定されたゾーンの上から N 枚を見る（公開する）。 |
| `ARTS_COST_REDUCTION_BY_CENTER_LRIG` | 13 | 13 | WX11-015, WXK05-002, WXK05-004 | アーツコスト軽減／置換マーカー（コストはBattleScreen使用時に算出済み）。 「減る/増える」は `computeArtsEffectiveCost` の軽減規則、「《X》に**なる**」＝条件つき置換は 同ファイルの `comp… |
| `STEAL_OPP_TRASH_PUPPET` | 13 | 11 | WDK17-001, WDK17-007, WDK17-012 | 対戦相手のトラッシュからシグニを傀儡状態であなたの場に出す（WDK17-007）。 |
| `SONG_FRAGMENT` | 11 | 11 | SPDi47-01, SPDi47-02, SPDi47-03 | エナゾーンから【歌のカケラ】持ちカードをトラッシュに置き、その効果を発動 |
| `LIMIT_CHANGE_UNTIL_ENERGY_PHASE_END` | 10 | 10 | WX24-P3-001, WX24-P3-003, WX24-P3-005 | ルリグリミット修正（エナフェイズ終了まで） 🆕🔴**§5.3 `O-60` 第58バッチ（2026-09-03）＝原文 regex を全部撤去して payload で決める。**   旧実装は `sourceAbilityText(c… |
| `REMOVE_VIRUS` | 10 | 10 | WD19-001, WX15-028, WX15-040 | 【ウィルス】を取り除く |
| `GRANT_GUARD_ICON_HAND_SIGNI` | 9 | 9 | WXDi-P04-049, WXDi-P10-049, WXDi-P13-044 | 手札のシグニにガードアイコンを付与（このターン） |
| `TRASH_SIGNI_UNDER_FIELD_SIGNI` | 9 | 9 | WDK15-001, WDK15-007, WX22-035 | トラッシュからシグニをフィールドシグニの下に置く（ライズ補充） 🆕🔴**§5.3 `O-60` 第58バッチ（2026-09-03）＝原文 regex を全部撤去して payload で決める。**   旧実装は `sourceAbi… |
| `CONDITIONAL_ARTS_COST` | 8 | 8 | WX18-009, WX18-012, WX18-015 | 条件つきアーツ使用コスト（§5.3 `O-60` 第8バッチ・2026-08-26）。 |
| `DOUBLE_POWER_MINUS` | 8 | 8 | SPDi43-04, WX13-058, WX22-023 |  |
| `DECLARE_NUMBER_PLAIN` | 7 | 6 | PR-434, WX17-039, WX24-P4-039 | 数字宣言（宣言できる数字を絞れる版・タスク12(xlvi)(c)）。「数字１つを宣言する。…宣言した数字と同じ レベルを持つシグニを手札に加える」（PR-434）のように宣言値を filter に使うだけの効果はこちら。 ⚠**§6.4 … |
| `LIFE_CRASH_PREVENTION` | 7 | 7 | WD06-008, WD13-010, SP38-002 | 「このターン、あなたのライフクロスは（ダメージ以外によっては）クラッシュされない」 |
| `MOVE_TO_OTHER_SIGNI_ZONE` | 6 | 6 | WX14-050, WX14-052, WX14-053 | このシグニを他のシグニゾーンに配置する（すでにシグニがあるゾーンには配置できない） |
| `PER_OWN_LRIG_COLOR_SCALE` | 6 | 2 | WX25-P3-050, WXDi-P08-064 | PER_OWN_LRIG_COLOR_SCALE（§6.4 O-34(d)）:「あなたの場にいる〈色〉のルリグ１体につき〈効果〉」＝ その色の自ルリグ体数だけ本体を繰り返す。 🔑**数える対象はセンター＋アシスト2枠の最前面**（`lr… |
| `PLACE_CARD_UNDER_SIGNI` | 6 | 6 | WX24-P2-056, WX24-P4-046, WX25-P3-110 | `placeUnder` が指すものをシグニの下に置く。 |
| `PREVENT_DEFEAT_THIS_TURN` | 6 | 5 | SP36-001, WX24-P3-004, WX25-P3-049 | 敗北無効フラグ 🆕§5.3 `O-555`(a)＝`fromLrigDamage`＝「対戦相手のルリグからのダメージによって」だけ／   `UNTIL_NEXT_TURN`＝「次の対戦相手のターン終了時まで」（旧＝ターン終了時に消えて相… |
| `DECLARE_CLASS` | 5 | 5 | PR-431, WD08-008, WX24-P1-035 | クラス1つを宣言する |
| `LRIG_GROW_RESTRICT` | 5 | 5 | WX17-002, WX25-P2-032, WX25-P2-033 | このルリグは指定された名前/色のルリグにしかグロウできない |
| `OPP_LRIG_DECK_TO_LRIG_TRASH` | 5 | 5 | SPDi43-25, WX24-P4-014, WX25-P3-019 |  |
| `TRASH_OWN_KEY_OPTIONAL` | 5 | 5 | WXK08-010, WXK08-015, WXK08-016 | あなたのキー１枚を場からルリグトラッシュに置いてもよい（置いた場合だけ続きの「そうした場合」が起きる） |
| `DECK_REVEAL_UNTIL` | 4 | 4 | WDK04-006, WDK13-017, WX22-021 | 条件を満たすカードが公開されるまでデッキの上からカードを公開する |
| `DECLARE_COLOR` | 4 | 4 | WX22-042, WX26-P2-113, WXDi-P07-059 |  |
| `DECLARE_COLORS` | 4 | 4 | WX11-074, WX11-077, WX11-080 | 原文が列挙した候補から重複なしで複数色を同時宣言する。 |
| `LIFE_TO_ENERGY` | 4 | 3 | SP38-004, WX25-CP1-020, WXK09-003 | 対象プレイヤーのライフクロス上1枚を、そのプレイヤーのエナゾーンへ置く。 クラッシュではないためライフバースト/check は発生させない。 |
| `OPP_CHOOSE_YOUR_HAND_DISCARD` | 4 | 4 | WD21-004, WX17-014, WX19-005 | 対戦相手が手札を1枚選んで捨てる |
| `SET_NEXT_LIFE_CRASH_COUNTER` | 4 | 2 | WX25-P1-004, WXDi-P12-030 | 次にあなたのライフクロスが（限定があればその発生源によって）クラッシュされたとき、対戦相手のライフクロスをクラッシュし返す |
| `TRASH_ALL_SIGNI_AND_KEY` | 4 | 4 | WX07-017, WX16-033, WXEX2-21 | 🆕🔴**§5.3 `O-60` 第59バッチ（2026-09-03）＝原文 regex を撤去して payload で決める。**   旧実装は `sourceAbilityText(ctx)` に `各プレイヤー\|すべてのシグニ`… |
| `GAIN_MIKOMIKO_GUARD` | 3 | 3 | WX25-P3-023, WX25-P3-058, WXDi-P12-050 | 【みこみこ親衛隊】を1つ得る |
| `INTERNAL_NOOP` | 3 | 3 | WX24-P3-050, WX26-CP1-092, WXK10-060 | 盤面を変えない内部マーカー（SELECT_TARGET_ONLY の thenAction 等）。 |
| `REMOVE_VIRUS_TARGET_ZONE` | 3 | 3 | WD19-007, WX15-064, WX15-115 | この方法で対象にしたシグニと同じゾーンにある【ウィルス】1つを取り除く |
| `REVEAL_CLASS_SIGNI_FROM_HAND` | 3 | 3 | WDK08-Y11, WXK04-034, WXK05-043 | 手札のクラスシグニを好きな枚数公開（公開＝SELECT_TARGET、デッキに触れない） 🆕**絞り込みは payload（`handCardPick`）**（§5.3 `O-60` 第51バッチ・2026-09-03）。 🔴旧実装は… |
| `STRIP_ATTACHED_AND_UNDER` | 3 | 3 | WX18-029, WX19-064, WXDi-P07-041 | STRIP_ATTACHED_AND_UNDER（§6.4 O-34(a)・`WX19-064-E1` 選択肢③）: 「シグニ１体を対象とし、**それに付いているすべてのカード**と、**下に置かれているすべてのカード**を  トラッシュ… |
| `SUPPRESS_LIFE_BURST_ON_CARD` | 3 | 3 | WXEX1-72, WX25-P3-032, WX26-P1-083 | ライフバースト抑制：対戦相手の suppress_life_burst フラグをセット 🆕**`nextCrashOnly`＝「次にクラッシュされる1枚」だけ**（§5.3 `O-522`・2026-09-16）。   🔴旧は `tr… |
| `TK3_DECLARE_DISCARD` | 3 | 3 | WD03-006, WXDi-D09-P04, WXDi-P14-061 | 数字を宣言し、対戦相手の手札から宣言レベルのシグニをすべて捨てさせる |
| `CRASH_LIFE_TO_HAND` | 2 | 2 | WX24-P2-048, WXDi-P07-001 | ライフクロスの一番上を手札に加える 🆕**どちらのライフかは payload（既存の汎用 `owner`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。 🔴旧実装は `EffectText + BurstText… |
| `DISCARD_IF_ATTACKED_THIS_TURN` | 2 | 2 | WX12-047, WX12-048 | このターンにこのシグニがアタックしていた場合、手札を1枚捨てる |
| `EXTRA_COST_REMOVE_VIRUS` | 2 | 2 | WX16-023, WX16-048 | ウイルスを任意数取り除いてからN+1択の効果を選ぶ。 |
| `LRIG_UNDER_TRASH_ANY` | 2 | 2 | PR-238, WD21-009 | あなたのルリグ（アシスト含む）の下からカードを好きな枚数選び、ルリグトラッシュに置く |
| `OPP_CHOOSE_OWN_SIGNI_TO_ENERGY` | 2 | 2 | WXDi-P12-051, WXDi-P16-077 | 対戦相手が自分のシグニを選んでエナに置く 🆕**パワー下限は payload（`oppSigniPowerMin`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。 🔴旧実装は **カード全文**へ `/パワー(\… |
| `OPP_GUARD_COST_COLORLESS` | 2 | 2 | WX24-P3-069, WXDi-P16-059 | 実行型の「このターン、追加で《無》N枚」。until 省略の CONTINUOUS 宣言は collector が処理する。 |
| `OPP_HAND_TO_DECK_TOP` | 2 | 2 | WXK06-028, WXK06-041 | 相手の手札をデッキトップに置く 🆕**枚数は payload（`oppHandToDeckCount`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。 🔴旧実装は **カード全文**へ `/手札を(\d+)枚/`… |
| `OPP_SIGNI_TO_DECK_AND_SHUFFLE` | 2 | 2 | WX26-P1-051, WXK10-006 | 相手シグニをデッキに加えてシャッフル |
| `SELF_TO_DECK_TOP` | 2 | 2 | WXDi-P02-058, WXK03-051 | 自シグニをデッキトップに置く |
| `SET_DISPAIR_BURST_GRANT` | 2 | 2 | WX24-P3-022, WX25-P3-027 | ディスペア：次の対戦相手ターンだけ、自分の全ゾーンの非LBカードへ指定LBを付与する。 |
| `SUPPRESS_LIFE_BURST_ON_CRASH` | 2 | 2 | WX16-067, WXEX1-32 | ライフバースト抑制：対戦相手の suppress_life_burst フラグをセット 🆕**`nextCrashOnly`＝「次にクラッシュされる1枚」だけ**（§5.3 `O-522`・2026-09-16）。   🔴旧は `tr… |
| `TRASHED_CARD_TO_HAND_OR_ENERGY` | 2 | 2 | WX24-P3-007, WX24-P3-030 | トラッシュに置かれたカードを手札かエナに |
| `UNLIMITED_KEYS` | 2 | 2 | WXK03-003A, WXK03-003B | ゲームプレイに影響しない説明テキストは無音でスキップ。 ⚠`UNLIMITED_KEYS` は説明テキストではなく**【常】の実効果**だが、読み手は `BattleScreen` の   キーセット可否ゲートと配置先（`hasUnlim… |
| `VIEW_AND_DISCARD_SPELL` | 2 | 2 | WX14-038, WXDi-P16-050 | 相手の手札を見てスペルを捨てさせる 🆕**コスト上限と枚数は payload（`viewDiscardSpell`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。 🔴旧実装は **カード全文**へ2本の rege… |
| `ACCE_BANISH_SUBSTITUTE` | 1 | 1 | WXDi-P09-TK03A | アクセクラフトによる場離れ代替（オンタマ等） |
| `ARTS_ATTACK_EMPTY_ZONE_AS_FRONT` | 1 | 1 | WX16-021 | 「このターン、あなたの＜英知＞のシグニがシグニのない対戦相手のシグニゾーンにアタックする場合、     代わりにそのアタックではそのシグニゾーンの正面にあるかのように対戦相手にダメージを与える。」 ⚠クラスは**構造（`sideAttac… |
| `BANISH_ATTACKER_IF_WEAKER_THAN_FRONT` | 1 | 1 | WD07-012 | WD07-012 コードアンチ ヴィマナ【自】。 |
| `BANISH_FROM_GAME` | 1 | 1 | WX14-064 | ゲームから除外：トラッシュにある自シグニを任意で除外（後続効果条件） |
| `CHOOSE_GRANT_FIVE_KEYWORDS` | 1 | 1 | WD21-007 | 以下の5つから1つを選び、対象のシグニ1体が選んだ能力を得る（ベット時はもう1回） |
| `DECLARE_PARITY_OPPONENT` | 1 | 1 | WDK04-006 | WDK04-006: 対戦相手が偶数/奇数を宣言する。値は汎用 declared_number に偶=0/奇=1で保存し、 ガード制限用 declared_guard_restrict_level は立てない。 |
| `DECLARE_TWO_GUARD_LEVELS` | 1 | 1 | WD21-009 | 異なるレベルを2つ宣言する（対戦相手はそのレベルのシグニで【ガード】できない） |
| `DISCARD_IF_NO_CLASS_SIGNI` | 1 | 1 | WXDi-P07-062 | ⚠**payload が無ければ何もしない**（fail-closed）。 |
| `DISRUPT_OPP_LRIG_UNDER_BY_TYPE` | 1 | 1 | PR-465 | このシグニがアタックしたとき、対戦相手のセンタールリグの下のカードを最大2枚、 |
| `EACH_PLAYER_DRAW_DISCARD` | 1 | 1 | WXDi-P04-010 | 各プレイヤーがカードをN枚引き、M枚捨てる 🆕**§5.3 `O-60` 第23バッチ（2026-09-03）＝枚数は payload（`eachPlayerDrawDiscard`）で受け取る。** 🔴旧実装は `EffectTex… |
| `EACH_PLAYER_LOOK_PICK_PLACE` | 1 | 1 | WXDi-P01-026 | 各プレイヤーは自分のデッキの上からN枚見て、その中から好きな枚数のシグニを場に出し、残りをトラッシュに置く |
| `EXILE_ARTS_FROM_LRIG_DECK_SKIP_SIGNI_STEP` | 1 | 1 | WXK11-001 | WXK11-001 ②「あなたのルリグデッキにあるコストの合計が２以上のアーツ１枚をゲームから除外してもよい。   そうした場合、このターン、シグニアタックステップをスキップする。」 ⚠**スキップ機構は既に完備**（同カード①のルリグ側… |
| `GRANT_BURST_TO_NTH_CHECKED_LIFE` | 1 | 1 | WXDi-P12-036 | 🆕**§5.3 `O-239`（2026-09-04）＝「このターン、1枚目と2枚目にあなたのチェックゾーンに置かれた   ライフクロスは【ライフバースト】「…」を得る」**（`WXDi-P12-036-E1`）。   🔴旧 `DEF… |
| `HAND_NONCOLORLESS_TO_ENERGY` | 1 | 1 | WXK10-083 | 手札から無色でないカードをエナに置く |
| `INSTALL_GAME_GRANTED_AUTO` | 1 | 1 | WX25-P2-009 | ゲーム全体能力付与 |
| `INTERNAL_GRANT_ATTACK_BANISH_TO_ARMORED` | 1 | 1 | WXK04-030 | ターン終了時まで、あなたの血晶武装状態のすべてのシグニは「【自】：このシグニがアタックしたとき、自身のパワー以下の対戦相手のシグニ1体を対象とし、それをバニッシュする」を得る |
| `INTERNAL_TOP_TO_BOTTOM` | 1 | 1 | WX26-P1-007 |  |
| `LRIG_GAIN_ATTACK_PHASE_POWER_DOWN` | 1 | 1 | WX24-P2-030 | アタックフェイズの間、対戦相手のシグニのパワーをあなたの場にあるシグニ1体につき－Nする |
| `LRIG_GAIN_BLOCK_OPP_SIGNI_AUTO` | 1 | 1 | WXDi-P16-044 | 次の対戦相手のターン終了時まで、対戦相手のシグニの【自】能力は発動しない |
| `LRIG_GAIN_OPP_ACTIVATE_COST_UP` | 1 | 1 | WXDi-P15-033 | 対戦相手のカードの【起】能力の使用コストは《無×N》増える |
| `LRIG_GAIN_OPP_SIGNI_AUTO_PAY_GATE` | 1 | 1 | SPDi43-01 | 対戦相手のシグニの【自】能力が発動する場合、対戦相手が指定コストを支払わないかぎりその能力は何もしない |
| `LRIG_UNDER_CARD_OP` | 1 | 1 | WXDi-CP02-054 | `underCardOp` が指す操作を1つだけ行う。 |
| `MAGIC_BOX_FLIP_GRANT_ASSASSIN_DC` | 1 | 1 | WX24-P4-016 | 「このターンのアタックフェイズの間、効果によってあなたの【マジックボックス】１つが表向きに     なったとき、あなたのシグニ１体を対象とし、ターン終了時まで、それは【アサシン】か     【ダブルクラッシュ】を得る。」 ⚠**印字能力で… |
| `MASS_TRASH` | 1 | 1 | WX11-020 | 対戦相手のエナゾーンにあるすべての有色（白・赤・青・緑・黒）のカードと対戦相手の場にあるすべてのシグニをトラッシュに置く |
| `MUGEN_Q_RESET_AND_FLIP` | 1 | 1 | WXDi-P11-010A | WXDi-P11-010A 夢限 -Q-: reset and flip in one indivisible state write. Field SIGNI leave triggers are collected later by … |
| `NEGATE_ATTACK_ON_TRIGGER` | 1 | 1 | WXDi-P11-055 |  |
| `NON_GUARD_DISCARD_TO_ENERGY` | 1 | 1 | WX24-P2-051 | ガードアイコンなしカードを捨てたとき、そのカードをエナへ |
| `OPP_ENERGY_COLORLESS_ABILITY_LOSS` | 1 | 1 | WXK10-008 | このターン、対戦相手のエナゾーンにあるカードは色と能力を失う |
| `OPP_ENERGY_EXCESS_TRASH` | 1 | 1 | WXEX1-07 | 対戦相手のエナゾーンが閾値以上の場合、1枚トラッシュに 🆕**しきい値は payload（`oppEnergyThreshold`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。 🔴旧実装は `EffectTex… |
| `OPP_REVEAL_ARTS_PIECE_WHITELIST` | 1 | 1 | WX26-P1-018 | 対戦相手はルリグデッキからアーツとピースを合計3枚まで公開する。このターンと次のターンの間、対戦相手はそれらとカード名の異なる、アーツとピースを使用できない |
| `OPP_REVEAL_SPELL_USE_FREE` | 1 | 1 | WX04-015 | 対戦相手はデッキを上からスペルがめくれるまで公開し、あなたはそのスペルをコストを支払わず限定を無視して使用してもよい（使用しなかった場合、そのスペルは対戦相手のトラッシュに置かれる） |
| `OPP_SIGNI_ENERGY_TO_DECK_BOTTOM` | 1 | 1 | WX25-CP1-003 | 対戦相手のシグニがエナゾーンに置かれる場合、代わりにデッキの一番下に置かれる |
| `OPP_SPLIT_LRIG_DECK_LOOK_PILE_ARTS_TO_LRIG_TRASH` | 1 | 1 | WXEX2-12 | 対戦相手は自分のルリグデッキを裏向きで2つの束に分け、あなたはどちらかの束を見てアーツ1枚をルリグトラッシュに置く |
| `OPP_TRASH_TO_DECK_TOP` | 1 | 1 | WXDi-P07-076 | 相手のトラッシュからカードをデッキトップに（もよい） |
| `OPTIONAL_DISCARD_CLASS_SIGNI` | 1 | 1 | PR-328 | 手札からクラスシグニを任意枚数捨てる 🆕**絞り込みと上限枚数は payload（`handCardPick`）**（§5.3 `O-60` 第51バッチ・2026-09-03）。 🔴旧実装は `EffectText + BurstT… |
| `PIECE_IGNORES_LRIG_COUNT_RULE` | 1 | 1 | WXDi-P16-TK01 |  |
| `PLACE_REV_SIGNI` | 1 | 1 | PR-Di017A | あなたのライフクロスが1枚以下の場合、このカードを裏返して指定の《REV》のシグニを場に出す（場に出せなかった場合はトラッシュに置く） |
| `PLACE_TRASH_SIGNI_FACING_SAME_POWER` | 1 | 1 | WXDi-CP01-024 | ═══ PLACE_TRASH_SIGNI_FACING_SAME_POWER（§6.4 O-32・`WXDi-CP01-024-E1`）═══ 「あなたのトラッシュから**対戦相手の場にあるシグニ１体と同じパワー**の＜X＞のシグニを１… |
| `PLAY_MILLED_SIGNI_DELAYED_TRASH` | 1 | 1 | WXDi-P09-079 | 「あなたのデッキからレベル１のシグニ１枚がトラッシュに置かれたとき、そのシグニを場に出す。     ターン終了時、そのシグニを場からトラッシュに置く。」 ⚠**timing・triggerCondition は既に配線済み**（`ON_C… |
| `POWER_MOD_BY_FIELD_CLASS_LEVEL_SUM` | 1 | 1 | WX13-060 | 自分の場の＜X＞シグニのレベル合計×deltaPerLevel で対象のパワーを修正 |
| `POWER_PLUS_BANISHED_POWER` | 1 | 1 | WX24-P2-049 | 対象のパワーを、そのバニッシュしたシグニのパワーぶん＋する |
| `PREVENT_DEFEAT` | 1 | 1 | WX12-002 |  |
| `PREVENT_DEFEAT_UNTIL_NEXT_TURN` | 1 | 1 | WXEX2-08 |  |
| `REMOVE_MIKOMIKO_GUARD` | 1 | 1 | WX25-P3-058 | 対戦相手の【みこみこ親衛隊】を好きな数取り除く |
| `REPLACE_NEXT_OPP_REFRESH_MILL_LRIG` | 1 | 1 | WX25-P2-009 |  |
| `REVEAL_EACH_PLAYER_DECK_TOP` | 1 | 1 | SPDi43-25 | 対戦相手のライフクロス上を見る（複数枚パターン対応） REVEAL_EACH_PLAYER_DECK_TOP（§6.4 O-35・続き530）＝「各プレイヤーは自分のデッキの一番上のカードを公開する」。 🔴従来は parser がこの文… |
| `REVEAL_PICK_CLASS_TO_ENERGY` | 1 | 1 | WX18-034 | デッキ上N枚を公開し、条件に合うカードをエナへ、残りを指定の行き先へ |
| `REVEAL_PICK_HAND_SHUFFLE_BOTTOM` | 1 | 1 | WX14-037 | デッキ上N枚公開してM枚を手札に加え残りをデッキ下/トラッシュ/エナゾーンへ |
| `SELF_TO_LRIG_DECK_AND_FETCH_SAME_NAME` | 1 | 1 | PR-470A | このシグニをルリグデッキに戻し、あなたのルリグデッキから指定されたカードを場に出す |
| `SET_ALL_ZONE_BURST_GRANT_THIS_TURN` | 1 | 1 | WX12-002 | このターン、あなたのすべての領域にあるカードは【ライフバースト】〈内容〉を持つ |
| `SET_KEY_PLACE_LIMIT` | 1 | 1 | WXK02-004 | このゲームの間に場へ出せるキーの枚数を N まで引き上げる |
| `SIGNI_GRANT_CHOSEN_ABILITY` | 1 | 1 | WXK09-050 | WXK09-050 コードアート Ｒ・Ｌ・Ｃ【出】。 |
| `SKIP_MAIN_PHASE` | 1 | 1 | WXK06-078 | 「このメインフェイズを終了する」（`WXK06-078-E1`・§6.4 O-3 続き491）。 ⚠🔴従来は**ログを1行出すだけ**で state を一切書いていなかった＝`census:stubs` は「ハンドラがある」   ことを… |
| `STOP_DECLARED_LIFE_BURST` | 1 | 1 | WXDi-P12-047 | そのカードのライフバーストは発動しない |
| `TOP_TO_BOTTOM_OPTIONAL` | 1 | 1 | WXDi-P03-050 | デッキトップを見て下に置いてもよい |
| `USE_SEARCHED_SPELL_OR_TRASH` | 1 | 1 | WX20-077 | USE_SEARCHED_SPELL_OR_TRASH（§6.4 O-34(b)・`WX20-077-E2`）: 「その後、デッキをシャッフルし、**それをコストを支払わずに使用するかトラッシュに置く**」＝ 直前のサーチで見つけたカード… |
| `VARIABLE_ENERGY_TRASH_LEVEL_BOUNCE` | 1 | 1 | WX25-CP1-040 | エナゾーンからN枚までトラッシュに置き、この方法で置いた枚数と同じレベルの対戦相手のシグニ1体を手札に戻す |

### execStubPart2.ts（163 種）

| STUB ID | 件数 | カード数 | 代表カード | 説明 |
|---|---:|---:|---|---|
| `TRAP_OPERATION` | 21 | 16 | SP26-001, WX15-047, WX15-053 | O-56: TRAP_OP / TRAP_OPERATION の文単位ペイロード（どの文に一致したかは parser が渡す）。 |
| `DESIGNATE_SIGNI_ZONE` | 17 | 15 | WDK10-009, WX08-021, WX10-051 | シグニゾーンを1つ指定する。 |
| `USE_SPELL_FROM_TRASH_PAYING_COST` | 12 | 12 | PR-433, WX11-043, WX12-003 | ── USE_SPELL_FROM_TRASH_PAYING_COST（§6.4 O-35・続き530）── 「あなたのトラッシュから〈修飾〉スペル1枚を対象とし、それを**使用**してもよい」（`WXDi-P13-008-E1`）。 �… |
| `RIDE_ON` | 11 | 10 | WDK01-001, WDK01-002, WDK01-003 | ルリグが乗機シグニ1体に任意でライド（【ライド】・`WXK03-022-E2/E3`「〜に乗ってもよい」）。 |
| `PICK_FROM_TRASHED_CARDS` | 7 | 6 | WXEX2-49, WX24-P4-034, WX25-P1-061 | 「この方法でトラッシュに置いたカードの中から」N枚（まで）選び、行き先へ送る。 |
| `PLACE_TRAP_OPTIONAL` | 7 | 7 | WX15-084, WX15-086, WX16-015 | 【トラップ】設置 |
| `TRAP_TO_HAND` | 7 | 7 | WD23-040-A, WX16-017, WX16-028 | 自分の【トラップ】を `trapToHand.count` 枚だけ手札に加える。 |
| `ACTIVATE_TRAP` | 6 | 6 | SP26-001, WX15-017, WX15-035 | トラップを表向きにしてTRAP_ICON効果を発動 |
| `BLOCK_OPP_ZONE_PLACEMENT` | 6 | 6 | WX08-032, WX10-051, WXEX1-24 | 対戦相手のシグニゾーンへの新規配置を禁止する。禁止するゾーンの供給源は |
| `CRAFT_TO_LRIG_DECK` | 6 | 6 | WX25-P1-034, WXDi-P14-006, WXDi-P14-007 | クラフトをルリグデッキへ |
| `DOUBLE_OWN_POWER_MINUS` | 6 | 6 | WX24-P1-049, WX25-P2-103, WX25-CP1-070 | 対象のシグニが受ける、あなたの効果によるパワーのマイナスを2倍にする |
| `MAKE_SERVANT_ZERO` | 6 | 4 | WX17-005, WX19-002, WXDi-P07-041 | ALL_OPP_SIGNI_SERVANT_ZERO / MAKE_SERVANT_ZERO / MAKE_MULTI_SERVANT_ZERO / SIGNI_SERVANT_ZERO: 対象シグニをサーバントZERO（WXDi-P07… |
| `REMOVE_SIGNI_ZONE` | 6 | 6 | PR-K085, WX25-P3-015, WXDi-P00-015 | 対戦相手のシグニゾーンを1つ削除 |
| `ADD_CARD_TO_LRIG_DECK_HIDDEN` | 5 | 5 | WX25-P2-017, WX25-P2-021, WXDi-P11-013 | lastProcessedCards をルリグデッキに加える |
| `ARTS_IMMOVABLE` | 5 | 5 | WX25-P1-TK1, WX25-P1-TK2, WX25-P1-TK3 | このアーツはあなたのルリグトラッシュから移動しない |
| `CONDITIONAL_CARD_COST_BY_OPP_LRIG` | 5 | 5 | WX03-002, WX03-003, WX03-004 | 対戦相手のセンタールリグ色による基本コスト置換の**宣言**。 |
| `DECK_TOP_CHECK_LEVEL_HAND` | 5 | 5 | WX20-Re05, WX20-Re06, WXEX1-58 | デッキトップを公開してレベル一致なら手札に加える |
| `GAIN_EXTRA_TURN` | 5 | 5 | SP26-006, SP38-006, WX05-001 | 追加ターンフラグをセット（BattleScreen側でターン終了時に追加ターンを付与） |
| `SEED_BLOOM` | 5 | 4 | WDK07-Y01, WDK07-Y07, WXK04-001 | シード1枚（または好きな枚数）を開花する |
| `SET_OPP_SIGNI_AS_TRAP` | 5 | 2 | WX21-003, WX21-025 | 相手のシグニ1体をトラップとして設置 |
| `TRAP_OP` | 5 | 5 | WX16-061, WX17-062, WX21-003 | O-56: TRAP_OP / TRAP_OPERATION の文単位ペイロード（どの文に一致したかは parser が渡す）。 |
| `DECK_TOP_DECLARED_NUM_TRASH` | 4 | 4 | WX06-014, WXDi-P06-013, WXK03-076 | 宣言した数だけデッキ上からトラッシュへ |
| `DRAW_DISCARD_COUNT_PLUS_N` | 4 | 3 | PR-427, WXEX2-39, WXDi-P00-018 | 捨てた枚数+Nドロー |
| `GUARD_ALTERNATIVE_COST` | 4 | 4 | WX24-P2-026, WX25-P1-071, WX26-P1-073 |  |
| `ADD_CRAFT_TO_LRIG_DECK` | 3 | 3 | WXDi-P16-009, WXDi-P16-010, WXDi-P16-011 | クラフトをルリグデッキへ |
| `CONDITIONAL_COST_REDUCTION_BY_FIELD` | 3 | 3 | WX10-031, WX12-049, WX15-034 | 場の条件による使用コスト軽減の**宣言**。 |
| `DECK_TOP_CHECK_LEVEL_ENERGY` | 3 | 2 | WXK04-062, WXK10-031 | デッキ上を公開し、宣言したレベルのシグニならエナゾーンへ |
| `FLIP_FACE_DOWN_SIGNI` | 3 | 3 | WXDi-P01-040, WXDi-P05-037, WXDi-P09-034 | この方法で裏向きにした対象だけをターン終了時の表向き復帰へ予約 |
| `FREE_GROW_NEXT_TURN` | 3 | 3 | PR-477, WX03-024, WX03-027 | 次の自分ターンのグロウコストを0にする予約（WX03-024-BURST） |
| `LAYER_ABILITY_COPY` | 3 | 3 | WX20-023, WXEX1-32, WXEX2-59 | 対象シグニの《レイヤーアイコン》能力を自シグニにコピー |
| `PLACE_TRAP_FROM_REVEALED` | 3 | 3 | WX16-061, WX17-029, WXEX2-15 | 前のLOOK_AND_REORDERで公開されたデッキ上N枚からトラップ設置 |
| `PLAY_SPELL_FREE_IGNORE_RESTRICTION` | 3 | 2 | WX14-014, WXEX2-14 | 〈場所〉のスペルをコストなし・限定条件無視で使用 |
| `PREVENT_DAMAGE_FROM_OPP_EFFECTS` | 3 | 3 | SPDi44-04, WX25-P1-026, WXK03-011 | 「あなたは対戦相手の**効果によって**ダメージを受けない」の**【常】宣言型**（§5.3 `O-295` 第259バッチ）。 🔴**`prevent_lrig_damage` を書かない**＝上の `PREVENT_LRIG_DAM… |
| `PREVENT_LRIG_DAMAGE` | 3 | 3 | WX24-P3-003, WXK01-002, WXK03-001 | 「あなたはルリグによってダメージを受けない」の**宣言型**（§6.4 O-3 続き492）。 ⚠🔴これは【常】＝場にあるかぎり有効なので、**state に1回きりのフラグを書いてはいけない**   （書くと1回防いだ時点で消え、以後… |
| `PREVENT_POWER_MINUS_BY_OPP` | 3 | 3 | WXDi-P07-085, WXDi-P11-062, WXK03-026 |  |
| `SELF_TRASH_IF_NO_OPP_CHARM` | 3 | 3 | WX13-086, WX13-089, WX13-093 | 相手の場に【チャーム】がなければ自トラッシュ（WX13-086等） |
| `SIGNI_CANT_BOUNCE_FROM_FIELD` | 3 | 3 | WX13-029, WX22-Re04, WXK05-024 | このターン、あなたのシグニは場から手札に戻らない |
| `SIGNI_FLIP_FACEDOWN` | 3 | 3 | WXDi-P01-040, WXDi-P05-037, WXDi-P09-009 | 自シグニ（または相手lastProcessed）を裏向きにする |
| `ALL_OPP_SIGNI_SERVANT_ZERO` | 2 | 2 | WX17-005, WXK04-005 | ALL_OPP_SIGNI_SERVANT_ZERO / MAKE_SERVANT_ZERO / MAKE_MULTI_SERVANT_ZERO / SIGNI_SERVANT_ZERO: 対象シグニをサーバントZERO（WXDi-P07… |
| `COPY_TARGET_POWER` | 2 | 2 | WXDi-P02-079, WXDi-P09-051 | 対象シグニのパワーを自シグニの基本パワーにする |
| `DECLARED_NAME_TO_SERVANT_ZERO` | 2 | 2 | WXEX2-10, WXK03-002 | 宣言したカード名の対戦相手のカードを《サーバント　ＺＥＲＯ》として扱う規則を置く（value:'field' で場だけ／until:'END_OF_TURN' でこのターンだけ） |
| `EXTRA_GUARD_COST_FROM_HAND` | 2 | 2 | WDK04-001, WX19-001 | 対戦相手は、手札から《ガードアイコン》を持つカードを追加で1枚捨てないかぎり【ガード】ができない |
| `FACE_DOWN_OPP_SIGNI` | 2 | 2 | WXDi-P07-010, WXDi-P09-034 | 相手シグニを対象選択→裏向きにする |
| `FIELD_ENERGY_SIGNI_GAIN_COLOR` | 2 | 2 | WXDi-P06-040, WXDi-P12-010 | CONTINUOUS効果はeffectEngineで処理済み（no-op） |
| `GRANT_CHOSEN_ABILITY` | 2 | 2 | WXK04-002, WXK10-018 | 選んだキーワード/保護能力付与（シグニ対象・SELECT_TARGET→CHOOSEインタラクション） ※ SIGNI_GRANT_CHOSEN_ABILITY（WXK09-050＝表記パワー比較＋DOWN/BOUNCE 保護）は exe… |
| `GRANT_UNDER_SIGNI_ALL_ABILITIES` | 2 | 2 | WX21-024, WX26-P2-060 |  |
| `INTERNAL_ASK_TRAP_ZONE` | 2 | 2 | WD23-008-A, WD23-033-A | INTERNAL_ASK_TRAP_ZONE / INTERNAL_PICK_TO_TRAP（LOOK_PICK_CHAIN の then:'trap'・タスク12(xlvi)(g)）。 ⚠既存の INTERNAL_SET_TRAP は … |
| `INTERNAL_SEED_FROM_DECK_TOP_PLACE` | 2 | 2 | WXK04-060, WXK10-059 | デッキ上1枚をシードとして設置 |
| `LOCK_OPP_TRASH_MOVE` | 2 | 2 | WX24-P4-007, WXDi-P14-005 | LOCK_OPP_TRASH_MOVE（タスク12(lxxiii)）: 「**次の**対戦相手のメインフェイズとアタックフェイズの間、 対戦相手のトラッシュにあるカードは対戦相手の効果によって他の領域に移動しない」（`WX24-P4-00… |
| `LOOK_OPP_HAND_DISCARD_SIGNI` | 2 | 2 | WX08-067, WX16-066 | 対戦相手の手札を見て無色ではないシグニを1枚選び、捨てさせる |
| `OPP_SIGNI_ATTACK_POWER_RESTRICT` | 2 | 2 | WXDi-P05-031, WXDi-CP01-017 | 相手シグニアタック時パワー制限 |
| `OPP_SIGNI_LEAVE_TO_TRASH` | 2 | 2 | WX24-P4-002, WXDi-P04-037 | 「〈期間〉、〈フィルタ〉対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる」。 |
| `PLACE_SIGNI_UNDER_SIGNI` | 2 | 2 | WXDi-P05-060, WXDi-P09-078 | このカードを、対象にしたシグニ（または場に出たシグニ）の下に置く |
| `POWER_DOUBLE_ALL` | 2 | 2 | WX04-049, WX07-029 | 全自シグニのパワーを2倍にする（現在値と同量をデルタ追加） |
| `POWER_MOD_BY_ATTACKER_LEVEL` | 2 | 1 | WXK10-084 | アタックしたシグニのレベルに基づくパワー修正 🆕**§5.3 `O-60` 第59バッチ（2026-09-03）＝単価と対象の奇偶は payload（`powerPerUnit`）で受け取る。**   🔴`WXK10-084` は奇偶… |
| `PREVENT_FIRST_DAMAGE_NEXT_OPP_TURN` | 2 | 2 | WXDi-P07-002, WXDi-P09-008 | 相手の次ターン最初のダメージを無効 |
| `PREVENT_LOW_LEVEL_LRIG_DAMAGE` | 2 | 2 | PR-K084, WXK11-012 | 「あなたは対戦相手のレベルN以下のルリグによってダメージを受けない」の**宣言型**（§6.4 O-3 続き492）。 ⚠上の `PREVENT_LRIG_DAMAGE` と同じ理由でフラグを書かない＝**レベル限定を state では表… |
| `PREVENT_NON_FIELD_MOVE_BY_OPP` | 2 | 2 | WXEX2-22, WXK03-011 | **【常】の宣言型**（§6.4 O-3 続き493）。 |
| `PREVENT_OWN_ARTS_USE` | 2 | 2 | WD15-006, WX13-026 | 自分のアーツ使用封じ |
| `PREVENT_SIGNI_ABILITY_LOSS_BY_OPP` | 2 | 2 | WX25-P2-053, WXK10-024 |  |
| `PREVENT_ZONE_MOVE_BY_OPP` | 2 | 1 | WX19-047 | **【常】の宣言型**（§6.4 O-3 続き493）。 |
| `SET_OPP_SIGNI_POWER_BY_SELF_POWER` | 2 | 2 | PR-K076, WXK11-043 | 自パワーに合わせて相手シグニのパワーを設定 |
| `SPECIFIC_CARD_COST_REDUCE` | 2 | 2 | WXDi-CP01-027, WXDi-CP01-048 |  |
| `TRASH_IF_ZONE_OCCUPIED` | 2 | 2 | WXDi-P05-037, WXDi-P09-034 | この方法で裏向きにしたカードの元ゾーンがターン終了時に埋まっていればトラッシュ |
| `USE_OWN_LRIG_ABILITY_FREE` | 2 | 2 | WX21-Re04, WX22-014 | 🆕**§5.3 `O-283`（2026-09-08）＝「ルリグの能力」をコストなしで使う。**   原文＝`WX22-014-E3`「このルリグの**エクシード能力**１つをコストを支払わずに使用する」／         `WX21-… |
| `ACCE_BANISH_SELF_TRASH` | 1 | 1 | WXK04-031 | アクセを自分のトラッシュへ |
| `ACCE_COST_REDUCTION` | 1 | 1 | WX16-044 | このシグニにアクセするためのエナゾーンにあるシグニの【起】能力の使用コストは減る |
| `ADD_CARD_TO_LRIG_DECK` | 1 | 1 | WXDi-P09-007 | lastProcessedCards をルリグデッキに加える |
| `ARTS_COST_REDUCTION_BY_COST_THRESHOLD` | 1 | 1 | WDK03-014 |  |
| `BLOCK_OPP_ENCORE_AND_BET` | 1 | 1 | WXK08-025 | 相手のアンコール/ベット封じ |
| `BOTH_DISCARD_BY_CENTER_LEVEL` | 1 | 1 | WX16-016 | 両者センタールリグのレベル分捨て |
| `CAST_FROM_OPP_TRASH` | 1 | 1 | WXEX1-46 | lastProcessedCards未設定時は相手トラッシュからスペル選択 |
| `CHARM_POWER_MINUS_MULTIPLIER` | 1 | 1 | WX25-P2-103 | CHARM_POWER_MINUS_MULTIPLIER（§6.4 O-10・続き507）＝`WX25-P2-103-E1` の選択肢② 「それに【チャーム】が付いている場合、このターン、あなたの効果によってそれのパワーが－される場合、 … |
| `CONDITIONAL_FREE_GROW` | 1 | 1 | WX19-007 | ルリグデッキの指定したルリグへその場でグロウする（コストは payload 次第） |
| `CONDITIONAL_TRASH_TO_ENERGY` | 1 | 1 | WX14-029 | このカードをトラッシュからエナゾーンに置く。 |
| `COPY_ABILITY` | 1 | 1 | WXDi-P04-035 | このシグニはその能力を得る |
| `DECLARE_COLOR_COND_ENERGY_TRASH` | 1 | 1 | SPDi43-22 | 色を宣言し、エナから宣言色のカードを任意でトラッシュ |
| `DRAW_BY_CHARM_COUNT` | 1 | 1 | WX18-038 | 🆕§5.0 実装キュー 第221バッチ＝`WX18-038-BURST`（原文「対戦相手の場にある【チャーム】の数に   １を加えた枚数のカードを引く」）。旧実装は①**自分の**場のチャームを数え②**+1もしない**③チャーム0で … |
| `EACH_PLAYER_REVEAL_HAND_CARD` | 1 | 1 | WXEX2-80 | 各プレイヤーは自分の手札からカードを1枚選んで公開する（公開した2枚を「この方法で公開された」カードとして後段が参照する） |
| `ENERGY_TO_TRASH` | 1 | 1 | WXDi-P06-069 | エナゾーンからカード1枚選んでトラッシュ（SELECT→INTERNAL） |
| `FACEDOWN_RELEASE_BY_OPP_PAYMENT` | 1 | 1 | WXDi-P07-010 | ═══ §6.4 O-9(b)＝**繰り返す**遅延ゲート（`WXDi-P07-010-E2`）═══ 「各アタックフェイズ開始時、裏向きのそれと同じ場所にシグニがない場合、   対戦相手は《無》《無》を支払うか手札を２枚捨ててもよい。そ… |
| `FROM_TRASH_TO_CENTER_ZONE` | 1 | 1 | WXDi-P03-087 | トラッシュからカードを中央シグニゾーン（zone[1]）に出す |
| `FROZEN_SIGNI_BANISH_TO_DECK_BOTTOM` | 1 | 1 | WXDi-P13-071 | 凍結シグニのバニッシュをデッキ下へ |
| `FROZEN_SIGNI_TO_TRASH_ON_LEAVE` | 1 | 1 | WXEX1-30 | 凍結状態のシグニが退場するとトラッシュへ |
| `GAIN_ASSIST_GROW_UNDER_LRIG_SUB` | 1 | 1 | WX26-P2-049 | このゲームの間、あなたがアシストルリグのグロウコストを支払う際、《無×1》を支払う代わりにあなたのルリグの下からカード1枚をルリグトラッシュに置いてもよい |
| `GAIN_COIN_AND_DISCARD` | 1 | 1 | WD23-004-E | コイン獲得+手札から捨て。 |
| `GAIN_DECLARED_COLOR_THIS_TURN` | 1 | 1 | WX26-P2-113 | ターン終了時まで、このシグニは宣言した色を得る |
| `GAIN_DECLARED_COLOR_UNTIL_OPP_TURN_END` | 1 | 1 | SPDi43-22 | 次の対戦相手のターン終了時まで、このシグニは追加で宣言した色を得る |
| `GRANT_CHOSEN_ABILITY_FROM_PLAY` | 1 | 1 | WX22-Re04 | 【出】能力で選んだ能力を、このシグニが場にあるかぎり得る |
| `GRANT_CHOSEN_ABILITY_SELF` | 1 | 1 | WXK08-026 | 選んだキーワード/保護能力付与（シグニ対象・SELECT_TARGET→CHOOSEインタラクション） ※ SIGNI_GRANT_CHOSEN_ABILITY（WXK09-050＝表記パワー比較＋DOWN/BOUNCE 保護）は exe… |
| `GRANT_LRIG_TRASH_ACTIVATE_ABILITY` | 1 | 1 | WXEX2-12 | あなたのルリグトラッシュにあるカードの【起】能力を使用できるようになる |
| `GRANT_SIGNI_CLASS` | 1 | 1 | WX21-Re03 | このシグニに＜X＞クラスを付与 |
| `GRANT_UNDER_LRIG_ACTIVATE_ABILITY` | 1 | 1 | WX12-001 |  |
| `GRANT_UNDER_LRIG_AUTO_ABILITY` | 1 | 1 | WX21-003 |  |
| `GRANT_UNDER_SIGNI_AUTO_ABILITY_ATTACK_PHASE` | 1 | 1 | WXK08-048 |  |
| `GRANT_UNDER_SIGNI_CONSTANT_ABILITY` | 1 | 1 | WX19-027 |  |
| `GROW_COST_SUBSTITUTE_TRASH_SIGNI` | 1 | 1 | SP07-001 |  |
| `GROW_IGNORE_LEVEL_NEXT_TURN` | 1 | 1 | PR-477 | 次の自分ターン、指定レベルのセンタールリグは同一のルリグタイプのルリグへレベルを無視してグロウできる |
| `HAND_SIGNI_HAS_GUARD_ICON` | 1 | 1 | WD13-014 | ガードアイコン付与（手札のシグニに付与: フラグ設定） |
| `HAND_SIGNI_UNDER_SIGNI` | 1 | 1 | WXDi-P15-067 | （原文「あなたの＜解放派＞のシグニ１体の下に置いてもよい」が丸ごと死んでいた）。 🔑置き先の選択を先に済ませ、選んだシグニを `hostCardNum` へ焼き込んでから手札を選ばせる（2段）。 ⚠**payload が無ければ何もしな… |
| `LEAVE_FIELD_TO_DECK_BOTTOM` | 1 | 1 | WXDi-P08-046 | このシグニが場を離れる場合、代わりにこれをデッキの一番下に置く |
| `LEVEL_MOD_PER_COUNT` | 1 | 1 | WX10-036 | このシグニのレベルが、指定されたカードの枚数1つにつき増減する |
| `LIFE_TO_HAND_OPTIONAL` | 1 | 1 | WXDi-P11-040 | ライフクロス1枚を手札に加える |
| `LOOK_PLACE_FACEDOWN_DELAYED` | 1 | 1 | WXDi-P10-034 | デッキ上 count 枚を見て、1枚を裏向きでシグニゾーンに置き（ゾーンは選ぶ）、 |
| `LOOK_TOP_ONE_RETURN_REST_BOTTOM` | 1 | 1 | WXDi-CP01-036 | デッキ上N枚を確認し1枚をトップ・残りをデッキ下に デッキ上N枚を見て1枚をトップへ・残りを好きな順番でデッキ下へ |
| `LOOK_TOP_SIGNI_TO_FIELD` | 1 | 1 | WXDi-P08-046 | デッキの一番上と一番下を見て、その中からシグニを1枚まで場に出し、残りを手札に加える |
| `LRIG_LIMIT_UP_AND_COLOR_GAIN` | 1 | 1 | WX22-014 | ルリグリミット増加（+1）と色獲得（log） |
| `LRIG_TRASH_KEY_TO_CENTER_UNDER` | 1 | 1 | WXK09-005 | ルリグトラッシュのキーをセンタールリグの下に置く |
| `MAKE_MULTI_SERVANT_ZERO` | 1 | 1 | WXDi-P09-005 | ALL_OPP_SIGNI_SERVANT_ZERO / MAKE_SERVANT_ZERO / MAKE_MULTI_SERVANT_ZERO / SIGNI_SERVANT_ZERO: 対象シグニをサーバントZERO（WXDi-P07… |
| `MILL_EACH_REPEAT_ON_NAME` | 1 | 1 | WX12-037 | 🏁**`CONDITIONAL_PER_TRASH` は撤去した**（2026-09-05 §5.3 `O-60` 第74バッチ）＝   **live 0 の死んだ枝**。アビリティブロックの原文に `トラッシュにN枚以上` を当てて … |
| `NO_ABILITY_SIGNI_TO_DECK_BOTTOM` | 1 | 1 | WXEX2-30 | アタックフェイズの間、能力を持たない対戦相手のシグニが場を離れる場合、代わりにデッキの一番下に置かれる |
| `OPP_HAND_TO_DECK_BOTTOM_IF_LESS_HAND` | 1 | 1 | WXK10-025 | あなたの手札が対戦相手より少ない場合、対戦相手は手札を1枚デッキの一番下に置く |
| `OPP_LRIG_DECK_BLIND_REVEAL` | 1 | 1 | PR-469 | 対戦相手のルリグデッキからカードを1枚見ないで選び公開する。それがルリグでない場合、それをルリグトラッシュに置く |
| `OPP_LRIG_LEVEL_MINUS_UNTIL_END_OF_TURN` | 1 | 1 | SP38-005 | 対戦相手のルリグ1体を対象とし、ターン終了時まで、それのレベルを－1する |
| `OPP_SIGNI_TO_DECK_BY_GATE` | 1 | 1 | WDK09-001 | 対戦相手は【ゲート】がある自分のシグニゾーンのシグニをすべてデッキに加えてシャッフルする |
| `OPP_TRASH_TO_OPP_SIGNI_UNDER` | 1 | 1 | WXK11-069 | 対戦相手のトラッシュから選んだカード1枚を、下にカードがない対戦相手のシグニ1体の下に置く |
| `PLACE_LRIG_FROM_DECK_ON_TOP` | 1 | 1 | WXEX1-20 | ルリグデッキから＜X＞のルリグ１枚をこのルリグの上に置く（【グロウ】やグロウコストは無視） |
| `PLACE_VIRUS_CENTER` | 1 | 1 | WXEX2-79 | 相手の中央のシグニゾーンにウィルスを設置 |
| `PLAY_EFFECT_TARGET_CLASS_CHANGE` | 1 | 1 | WX14-032 |  |
| `POWER_COPY_FROM_DOWNED` | 1 | 1 | WXDi-P16-052 | ダウンしたシグニのパワーを自シグニに加算 |
| `POWER_EQUALS_FRONT_SIGNI` | 1 | 1 | PR-K021 | 前のシグニのパワーと等しく設定（自シグニを前シグニのパワーに） |
| `POWER_MOD_BY_COLOR_VARIETY` | 1 | 1 | WXDi-D06-016 | 自場シグニの色の種類数×delta → 1体相手シグニパワー修正（SELECT_TARGET→自己再帰） |
| `POWER_MOD_BY_LRIG_LEVEL_SUM` | 1 | 1 | WXDi-P05-055 | ルリグレベル合計に基づくパワー修正（自分のルリグ全体のレベル合計を参照） 🆕**§5.3 `O-60` 第59バッチ（2026-09-03）＝単価は payload（`powerPerUnit`）で受け取る。**   ⚠**payloa… |
| `POWER_MOD_BY_TRASHED_SIGNI_LEVEL` | 1 | 1 | WXDi-P10-009 | トラッシュしたシグニのレベル×-2000 → 1体相手シグニパワー修正（SELECT→INTERNAL） |
| `POWER_MOD_DOUBLE_DIFF` | 1 | 1 | WX24-P4-054 | 対象のパワーを、表記されているパワーとの差の2倍だけマイナスする |
| `POWER_MOD_MIRROR` | 1 | 1 | WXK06-049 | 捨てたシグニのパワーを±として対象に適用 |
| `POWER_UP_BY_DISCARDED_SIGNI_POWER` | 1 | 1 | WDK08-Y01 | 捨てたシグニのパワーだけ自場シグニ1体をパワーアップ（SELECT自場→自己再帰） |
| `PREVENT_ABILITY_CHANGE_BY_OPP` | 1 | 1 | WXEX2-49 |  |
| `PREVENT_DAMAGE_AND_LIFE_MOVE_BY_OPP` | 1 | 1 | WX19-046 | 「あなたは対戦相手の**効果によって**ダメージを受けない」の**【常】宣言型**（§5.3 `O-295` 第259バッチ）。 🔴**`prevent_lrig_damage` を書かない**＝上の `PREVENT_LRIG_DAM… |
| `PREVENT_INFECTED_SIGNI_ACTIVATE` | 1 | 1 | WXEX1-51 |  |
| `PREVENT_OPP_POWER_PLUS` | 1 | 1 | WXDi-P14-048 |  |
| `PREVENT_OPP_SIGNI_ABILITY_GAIN` | 1 | 1 | WX14-023 |  |
| `PREVENT_SELF_MOVE_BY_OPP_EXCEPT_BANISH` | 1 | 1 | WXK11-026 |  |
| `PREVENT_SIGNI_DOWN_BY_OPP` | 1 | 1 | WX13-029 | このターン、あなたのシグニは対戦相手の効果によってダウンしない |
| `PREVENT_SIGNI_DOWN_BY_OPP_ALL` | 1 | 1 | WX20-025 | PREVENT_SIGNI_DOWN_BY_OPP_ALL / PREVENT_SELF_DOWN_BY_OPP / PREVENT_SIGNI_DOWN_BY_OPP: 相手によるシグニダウン防止 |
| `PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH` | 1 | 1 | WXK07-031 | 保護・移動防止系（engine: 各防止フラグシステム未実装） |
| `PREVENT_TARGET_LRIG_ATTACK_THIS_TURN` | 1 | 1 | WX09-Re03 | このターン対象ルリグのアタックを防ぐ |
| `REDUCE_PLAY_ABILITY_COST` | 1 | 1 | WXK04-075 | 次の【出】能力コストを軽減。 |
| `REMOVE_OWN_MIKOMIKO_GUARD` | 1 | 1 | WX25-P3-TK03 | あなたの【みこみこ親衛隊】1つ（これ）を取り除く |
| `REPEAT_BODY_SELF` | 1 | 1 | WXDi-CP01-033 | 繰り返しの再帰点（`REPEAT_BODY_WHILE` が実行前に自分自身へ差し替える目印） |
| `REPEAT_BODY_WHILE` | 1 | 1 | WXDi-CP01-033 | 条件を満たすかぎり、この効果の本体をもう一度実行して再判定する |
| `RETURN_TRAP_TO_HAND_ONE` | 1 | 1 | WX17-041 | 【トラップ】1つを対象とし、それを手札に戻す |
| `REVEAL_OPP_FACEDOWN_ONE` | 1 | 1 | WX26-P2-061 | 対戦相手のルリグゾーンにある裏向きのカード1枚を対象とし、それを公開する。シグニならトラッシュに置き、スペルなら次の対戦相手のターンの間、それと同じカード名のスペルの使用コストは《無×2》増える |
| `SEED_BLOOM_OPTIONAL` | 1 | 1 | WXK10-059 | 任意でシード1枚を開花する |
| `SEED_FLOWER_OP` | 1 | 1 | WXK05-050 | 別シード1枚を開花してデッキ上をシード設置（ヤマレンゲ系） |
| `SEED_HAND_AND_BLOOM_FROM_DECK_TOP` | 1 | 1 | WDK07-Y20 | シード1枚を手札に加え、デッキ上をシード設置 |
| `SELF_SIGNI_SERVANT_ZERO_THIS_TURN` | 1 | 1 | WXK11-014 | ターン終了時まで、そのシグニ（直前に場に出したあなたのシグニ）を《サーバント　ＺＥＲＯ》にする |
| `SELF_TRASH_IF_NO_OPP_VIRUS` | 1 | 1 | WX20-030 | 相手にウィルスがなければ自トラッシュ |
| `SET_HAND_CARD_AS_TRAP` | 1 | 1 | WX21-057 |  |
| `SET_LEVEL_RANGE` | 1 | 1 | WX19-065 | 自シグニ1体を選んでレベル1～4に変更（ターン終了時まで） |
| `SIGNI_PROTECT_MOVE_EXCEPT_ENERGY` | 1 | 1 | WXDi-P03-043 |  |
| `SKIP_NEXT_TURN` | 1 | 1 | WD20-006 | 次の自分のターンを丸ごと飛ばす（`WD20-006-E1`・§6.4 O-3 続き491）。 |
| `SUPPRESS_GAIN_ABILITY` | 1 | 1 | WX13-029 |  |
| `SUPPRESS_LIFEBURST_COLOR_CONDITION` | 1 | 1 | WX25-P3-003 | 条件を満たす対戦相手のライフクロスの【ライフバースト】は発動しない |
| `TRADE_SELF_AND_OPP_TO_ENERGY` | 1 | 1 | WXDi-P14-064 | このシグニのパワー以下の対戦相手のシグニ1体を対象とし、それとこのシグニをエナゾーンに置いてもよい |
| `TRAP_TO_SIGNI_IF_ZONE_EMPTY` | 1 | 1 | WXEX1-67 | このカードのゾーンにシグニがない場合、signi_traps[zone]→signi[zone] |
| `TRASH_ALL_BY_NAME_FROM_FIELD_AND_ENERGY` | 1 | 1 | WXEX2-10 | 対戦相手の場／エナから「カード名に《X》を含む」カードを一掃 |
| `TRASH_ALL_OPP_CARDS` | 1 | 1 | WXK11-047 | 対戦相手の指定ゾーンにあるカードをすべてトラッシュへ |
| `TRASH_CLASS_TO_HAND_OR_ENERGY` | 1 | 1 | WX26-CP1-022 | トラッシュからクラスシグニを手札かエナへ選択 🆕**絞り込みと上限枚数は payload（`trashPickSplit`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。 🔴旧実装は `EffectText + … |
| `TRASH_TRAP_ONE` | 1 | 1 | WX19-064 | 【トラップ】1つを対象とし、それをトラッシュに置く |
| `TRIPLE_ZONE_DISTRIBUTE_FROM_TRASH` | 1 | 1 | WXEX1-19 | あなたのトラッシュからカード1枚をエナゾーンに置き、1枚を手札に加え、1枚をデッキの一番下に置く |
| `UNDER_SIGNI_TO_ENERGY` | 1 | 1 | WXDi-P07-080 | シグニの下のカードをエナゾーンに置く |
| `UNDER_SIGNI_TO_ENERGY_IF_NO_CLASS` | 1 | 1 | WX25-P1-089 | ソースシグニの下のカードを対象とし、エナに同クラスがなければエナへ |

### execStubPart3.ts（271 種）

| STUB ID | 件数 | カード数 | 代表カード | 説明 |
|---|---:|---:|---|---|
| `TRASH_AT_TURN_END` | 17 | 16 | WD17-008, WX02-005, WX03-047 | ターン終了時にlastProcessedCardsのシグニをフィールドからトラッシュに置く（WX02-005 ホワイト・ホープ） |
| `PLACE_LIMIT_UPPER` | 16 | 16 | WX24-P1-031, WX24-P1-032, WX24-P2-041 | 【リミットアッパー】トークンをルリグゾーンに置く（1つまで） |
| `DECLARE_NUMBER_RANGE` | 14 | 14 | WX16-Re02, WX25-CP1-007, WX26-P2-002 | 「N～Mの数字１つを宣言する」。 |
| `GAIN_LRIG_BARRIER` | 14 | 14 | SPDi43-26, WX24-P1-001, WX24-P3-026 | 【ルリグバリア】を得る（フリーゾーンにトークンとして設置。ルリグアタック1回を無効） |
| `NEGATE_NTH_ATTACK` | 12 | 11 | SP27-016, SPK01-07, WX05-025 | このターン、対象種別の相手アタックを共有カウントでN回目まで自動無効化 |
| `PLACE_MAGIC_BOX` | 12 | 12 | WX24-P3-067, WX24-P3-070, WX24-P3-072 | この方法で処理したカードを【マジックボックス】として設置する |
| `SUMMON_RESONA_FROM_LRIG_DECK` | 11 | 11 | WD12-007, WD23-001-E, WX07-050 | ═══ SUMMON_RESONA_FROM_LRIG_DECK（§6.4 O-5）═══ 「あなたのルリグデッキから〈絞り込み〉のレゾナを〈枚数〉出現条件を無視して場に出す」。  🔴**旧実装はカード全文 regex でクラスだけを読… |
| `DEPLOY_RESTRICT` | 9 | 9 | WX07-006, WX12-008, WXDi-P05-024 | 配置制限（CONTINUOUSは動的処理、AUTOはフラグ設置） |
| `GUARD_EXTRA_COST_BY_OPP` | 9 | 9 | WX24-P2-047, WX24-D1-05, WX26-P2-001 |  |
| `GAIN_SIGNI_BARRIER` | 8 | 8 | SPDi43-23, WX26-CP1-001, WX26-P1-001 | 【シグニバリア】を得る（フリーゾーンにトークンとして設置。相手シグニからのダメージ1回を無効） |
| `LOSE_COLOR_ALL_ZONES` | 8 | 8 | WXDi-P16-086, WXDi-P16-087, WXDi-P16-088 | CONTINUOUS効果（effectEngine.collectColorlessOverridesで動的計算） |
| `LEVEL_REFERENCE_OVERRIDE` | 7 | 7 | WD21-012, WX17-059, WX17-061 |  |
| `INTERNAL_ASK_ACCE_HOST` | 6 | 6 | PR-K072, WD18-009, WDK07-E07 | INTERNAL_ASK_ACCE_HOST / INTERNAL_ATTACH_ACCE_TO_HOST（§6.4 O-11・2026-08-16）＝ 「あなたのデッキから〈X〉のシグニ1枚を探して**それの【アクセ】にし**、デッキを… |
| `RETURN_SELF_ARTS_TO_LRIG_DECK` | 6 | 6 | WDK17-008, SP07-009, WXDi-P06-023 | 使用後の自身をルリグデッキに戻す。 |
| `SET_CANCEL_ATTACK_FLAG` | 6 | 6 | SPDi43-06, WX24-P3-050, WX24-P3-069 | そのアタックを無効にする |
| `BANISH_SUBSTITUTE` | 5 | 5 | WX12-024, WX20-055, WXEX2-60 | バニッシュ時の任意身代わり置換（CONTINUOUS宣言・BattleScreen側で対話処理） |
| `BANISH_TO_LRIG_TRASH_INSTEAD` | 5 | 5 | WX10-008, WX10-020, WX10-024 |  |
| `CHOOSE_HAND_OR_ENERGY` | 5 | 5 | WX24-P1-025, WX24-P2-042, WX26-P2-007 | デッキ上N枚から任意枚数を手札に加え、残りをエナへ（LOOK_AND_REORDER後）。 |
| `COLLAB` | 5 | 5 | WXDi-CP01-004, WXDi-CP01-005, WXDi-CP01-006 | コラボ効果（「コラボライバーN人を呼ぶ」） |
| `HAND_REVEAL_CLASS_SIGNI` | 5 | 5 | WX05-030, WX06-019, WX14-072 | 手札のクラスシグニを選択して公開（SELECT_TARGET） |
| `OPEN_MAGIC_BOX` | 5 | 5 | WX24-P3-050, WX24-P3-066, WX24-P3-069 | このシグニと同ゾーンのMBを表向きにしてトラッシュへ（任意） |
| `OPP_REVEAL_TOP_AND_HAND` | 5 | 5 | WX26-P2-015, WX26-P2-067, WX26-P2-074 | 公開ログ |
| `PREVENT_ABILITY_GAIN_BY_OPP` | 5 | 5 | WX20-056, WX24-P1-043, WX25-CP1-044 |  |
| `SIGNI_REPOSITION` | 5 | 5 | WDK09-015, WXEX2-04, WX24-P2-089 | シグニを別のゾーンに移動（自or相手、1体 or 全体） |
| `CLASS_CHANGE` | 4 | 4 | WX21-049, WXEX2-06, WX25-P1-058 | シグニのクラスを一時変更 |
| `EXILE_SELF_AFTER_USE` | 4 | 3 | PR-378, SP36-001, WXK11-070 | 使用後の既定配置を excluded に置換する。 |
| `REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER` | 4 | 4 | WX26-P1-102, WX26-P2-057, WXDi-P05-038 |  |
| `TURN_CARD_COST_REDUCE` | 4 | 4 | WD16-010, WXDi-P16-009, WXDi-P16-010 | このターン、指定カード名の使用コストが《無×N》減る |
| `ATTACK_PHASE_LEVEL_OVERRIDE` | 3 | 3 | WX20-044-CB, WX21-029, WXEX2-47 | ダメージ特殊（engine: ダメージ処理拡張必要） |
| `BAKE_LAST_PROCESSED_REFS` | 3 | 3 | WXEX2-29, WX24-P4-048, WX26-P1-072 | 直前に処理したカードのレベル／パワーを後続アクションへ具体値として焼き込んでから実行する |
| `COPY_LRIG_TRASH_ACTIVATED` | 3 | 3 | WX05-002, WX05-003, WX05-004 |  |
| `DISCARD_OR_PENALTY` | 3 | 3 | WX04-047, WX24-P3-079, WXDi-P14-023 | 特定カード1枚捨てるかペナルティ（N枚捨て）を選ぶ |
| `FORCE_TARGET_SELF` | 3 | 3 | WX25-CP1-060, WXDi-P03-053, WXDi-P11-040 | このシグニしか対象にできない（ログのみ） |
| `HAND_SIZE_INCREASE` | 3 | 3 | WD23-001-E, WX19-003, WX25-P2-005 | 手札上限を増やす / REDUCE_OPP_HAND_LIMIT: 相手の手札上限を減らす |
| `IGNORE_LRIG_RESTRICTION_ARTS` | 3 | 3 | PR-K060, WX05-006, WX14-003 | ルリグ制限アーツを無視（ログのみ） |
| `LIMIT_OPP_DRAW_COUNT` | 3 | 3 | WXEX1-10, WXDi-P12-008, WXK06-004 | ドロー枚数制限（次のターン） 🆕**上限は payload（`drawLimit`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。 🔴旧実装は **カード全文**へ `/合計(\d+)枚までしか引けない/` を当… |
| `MARK_MATERIAL_TARGET` | 3 | 1 | WXK09-TK-01A | 直前に処理したシグニ（lastProcessedCards＝《改造素材》を |
| `MARK_SELF_DELAYED_EXILE` | 3 | 3 | WD22-035-G, WX16-040, WX21-Re06 | この解決で実際に場へ戻った自身だけを遅延除外対象にする。 |
| `MOVE_TO_ATTACKER_FRONT` | 3 | 3 | WX04-029, WXDi-D06-012, WXDi-P02-052 | 相手シグニアタック時、正面が空なら自分をそのアタッカーの正面ゾーンに移動（してもよい）。実装済み（stub.value 優先、なければ attacked_signi_ids から動的特定） |
| `MULTI_ACCE_LIMIT` | 3 | 3 | WX16-031, WX20-028, WXK11-037 | アクセを特定枚数に制限（ログのみ） |
| `MULTI_ZONE_ATTACK` | 3 | 3 | WX15-037, WXK04-070, WXK04-072 |  |
| `ONE_ATTACK_PER_TURN` | 3 | 3 | WXDi-P11-071, WXDi-P12-078, WXDi-P15-069 | このシグニは各ターンに一度しかアタックできない |
| `PLACE_OWN_GATE` | 3 | 3 | WXDi-P15-003, WXDi-P15-010, WXDi-P15-011 | あなたのシグニゾーン1つにTHE DOOR【ゲート】を置く（own_gate_zones）。 |
| `REVEAL_OPP_HAND_CARD` | 3 | 3 | PR-459A, WX24-P4-105, WXDi-P14-060 | 相手の手札のカードを1枚公開 |
| `REVEAL_TOP_PLACE_AS_ATTACKER_IF_SIGNI` | 3 | 3 | WDK05-T15, WXK02-071, WXK10-057 | このシグニを手札に戻した場合のみ、デッキの一番上を公開し、シグニならアタッカーの元ゾーンにダウン状態で出してアタックを継続する（G186） |
| `SET_ACCE_CHOICE` | 3 | 1 | SPK01-11 | アクセ装着時に選んだ付与能力のインデックスを記録（SPK01-11 ラズベリー）。 |
| `TRIGGER_LIFE_BURST` | 3 | 3 | WX13-032, WXEX1-11, WXEX2-13 | この方法で処理したカードをチェックゾーンに置き、その【ライフバースト】を発動する |
| `ALL_COLOR` | 2 | 2 | WX22-025, WXK05-029 | このシグニはすべての色を得る |
| `ARTS_SELF_RECYCLE_ON_TRIGGER` | 2 | 2 | WX10-015, WX10-027 | ルリグトラッシュのアーツがトリガー時に自己回収 |
| `BLOCK_OPP_ARTS_SPELL_ACT_NEXT_TURN` | 2 | 2 | WX15-003, WX25-P1-050 | 次のターンの間、対戦相手はアーツとスペルと【起】能力を使用できない |
| `BLOCK_OPP_AUTO_ABILITY_EXTENDED` | 2 | 2 | WX26-P2-005, WXDi-P13-006 | このターンと次のターン、相手シグニの【自】能力は発動しない |
| `BLOCK_OPP_SIGNI_AUTO_THIS_TURN` | 2 | 2 | WX26-P1-006, WX26-P1-030 | このターン、対戦相手のシグニの【自】能力は発動しない |
| `CENTER_LRIG_DISMOUNT` | 2 | 2 | WXK03-036, WXK10-063 | センタールリグがすべての乗機シグニから降りる（ドライブ解除・任意） |
| `CENTER_LRIG_RIDES_ON_SIGNI` | 2 | 2 | WDK01-008, SPK01-01 | センタールリグが選択した1体の乗機シグニに乗る（乗り換え可） |
| `COIN_USE_RESTRICTION` | 2 | 2 | WXDi-P15-008, WXDi-P15-009 | コイン使用先をスペルとシグニに限定（ゲーム中永続） |
| `COPY_CARD` | 2 | 2 | WX21-034, WXDi-P07-041 | ターン終了時まで、このシグニは対象にしたカードと同じカードになる |
| `COPY_SIGNI` | 2 | 2 | WX17-001, WXK04-005 | 自フィールドシグニ1体をトラッシュのシグニと同じカードにする（ターン終了時まで） |
| `CRASH_TO_TRASH_INSTEAD` | 2 | 2 | WX19-034, WX25-P3-032 | このターン相手のライフクロスクラッシュ時、エナではなくトラッシュへ |
| `DECK_SIGNI_LEVEL_OVERRIDE` | 2 | 2 | WX18-065, WXK07-056 | デッキ内指定クラスのシグニレベルをN扱い（このターン） |
| `DEFEAT` | 2 | 2 | PR-422, WXK02-002 | 敗北処理 - ライフクロスを0にしてゲーム終了を誘発 |
| `DRAW_AT_TURN_END` | 2 | 2 | WXK01-054, WXK01-089 | このターン終了時にカードをN枚引く予約（場を離れても引く。WXK01-054/089） |
| `GATE` | 2 | 2 | WDK09-001, WDK09-006 | ゲート効果（ログのみ） 相手のシグニゾーン1つに【ゲート】を設置（次のアタックフェイズに条件付きでアタック不可） |
| `INTERNAL_DISCARD_CLASS_OR_PENALTY` | 2 | 2 | WX22-021, WXK04-014 | 「＜クラス＞のシグニを1枚捨てないかぎり、カードをN枚捨てる」（WXK04-014①）。 |
| `LIFE_BURST_DOUBLE` | 2 | 2 | WD23-006-E, WXDi-P12-035 | 「次に」ありは1回消費、無しはこのターン中の全ライフバーストを2回発動する。 |
| `LIMIT_OPP_SIGNI_ATTACKS_ONCE` | 2 | 2 | WX13-005A, WXDi-P11-TK02 | 対戦相手は各シグニアタックステップにシグニで合計一度しかアタックできない |
| `LOSE_SIGNI_BARRIER` | 2 | 2 | WX24-P1-043, WX26-P2-003 | 対戦相手は【○バリア】Nつを失う |
| `LOSE_THIS_ABILITY_THIS_TURN` | 2 | 2 | WX26-P1-022, WX26-P2-027 | ターン終了時まで、このルリグはこの能力を失う |
| `LRIG_RIDE_SIGNI` | 2 | 2 | WXEX2-11, WXK01-038 | センタールリグがすべての乗機シグニに乗る（ドライブ状態） |
| `MOVE_TARGET_SIGNI_TO_OTHER_ZONE` | 2 | 2 | WXDi-P00-015, WXDi-P00-068 | 対象の自シグニを他のシグニゾーンへ移動（同処理） |
| `NEGATE_COIN_ABILITY` | 2 | 1 | WX16-002 | このターンの前のターンに発動されたコイン技を無効にする |
| `NEGATE_THAT_ATTACK` | 2 | 2 | WXEX2-17, WXDi-D06-010 | 現在のアタックを無効化 |
| `OPP_DECLARE_COLOR` | 2 | 2 | WXEX1-07, WXK09-037 | 相手が色を宣言（5色CHOOSE opponentResponds→INTERNAL_SET_OPP_DECLARED_COLOR） |
| `OPP_DRAW_LIMIT` | 2 | 2 | WXDi-P05-039, WXDi-P16-005 | 対戦相手のターン開始時、そのターンのドローを1枚に制限（triggerScope: any_opp で相手ターン発動） |
| `OPP_LRIG_UNDER_TO_LRIG_TRASH` | 2 | 2 | WD23-012-A, WXK11-002 | 対戦相手のセンタールリグの下からカードを対象とし、それらをルリグトラッシュに置く |
| `OPP_SIGNI_ONE_ATTACK_TOTAL` | 2 | 2 | WX26-P2-010, WXDi-P04-023 | このターン、対戦相手はシグニで合計一度しかアタックできない |
| `OPTIONAL_RETURN_SELF_ARTS_FIRST_USE` | 2 | 1 | WX24-P3-036 | このターンにあなたがこのカードを使用したのが一度目の場合、このカードをルリグデッキに戻してもよい |
| `RESTORE_REVEALED_DECK_CARDS` | 2 | 2 | WX26-P1-007, WXDi-P06-036 | この効果で公開したカードを参照し直す（間にドロー等を挟んでも後続の条件が公開カードを見られるようにする） |
| `RETURN_SUMMONED_RESONA_AT_TURN_END` | 2 | 2 | WX07-050, WX16-Re18 | 「ターン終了時、（その）レゾナを場からルリグデッキに戻す」の予約。 |
| `SELF_LRIG_LOSE_ABILITY` | 2 | 2 | WXDi-D08-004, WXK08-002 | ターン終了時まで、あなたのセンタールリグは能力を失う |
| `TRASH_SIGNI_TO_BEAT` | 2 | 2 | WDK14-011, WXK08-029 |  |
| `UPKEEP_OR_NO_UP` | 2 | 2 | WXDi-P06-002, WXDi-P13-075 | 次の相手UPフェーズに条件未達でセンタールリグをアップさせない。 |
| `ACCE_FROM_HAND` | 1 | 1 | WX16-074 | このカード自身を自分のシグニに【アクセ】として付ける（手札発が大半だが、 |
| `ACCE_FROM_TRASH_MULTI` | 1 | 1 | WXK04-033 | 🆕§5.3 `O-314`（2026-09-12）＝**トラッシュから最大N枚を自分のシグニの【アクセ】にし、   ターン終了時に「この方法でアクセにしたカードだけ」を手札へ戻す**（`WXK04-033-E1`）。 🔴旧 live … |
| `ACCE_SIGNI_ALL_COLOR` | 1 | 1 | WX22-043 | アクセ中のシグニを全色にする |
| `ACTIVATE_COST_ZERO_BLACK` | 1 | 1 | WD08-001 | トラッシュのシグニを選択→次の起動コストを《黒×0》に |
| `ACTIVATE_EICHI_ABILITY` | 1 | 1 | WXEX1-18 | このターンのアタックフェイズの間、あなたの【英知】能力は有効になる |
| `ADD_RESONANCE_CONDITION` | 1 | 1 | WX20-052 | あなたのルリグデッキにあるレゾナを、アタックフェイズにも場に出せるようになる |
| `ADJACENT_ZONE_ATTACK` | 1 | 1 | WD20-009 |  |
| `ALL_CARDS_COLOR_CHANGE_BLACK` | 1 | 1 | WXK07-005 | あなたのすべてのカードは黒でもある |
| `ALL_CENTER_LRIG_GAIN_TYPE_GAME_WIDE` | 1 | 1 | PR-471 | ゲーム全体ルリグタイプ付与（effectEngine lrig_gained_types参照） |
| `ALL_CLASS` | 1 | 1 | WX21-021 | このシグニはすべてのクラスを持つ |
| `ALL_PLAYER_MILL` | 1 | 1 | WX22-017 | 各プレイヤーが自分のデッキ上N枚をトラッシュ |
| `ALL_ZONE_BLACK` | 1 | 1 | WDA-F02-17 | このシグニはすべての領域で黒でもある |
| `ALLOW_ATTACK_WHILE_DRIVE` | 1 | 1 | WXEX2-11 |  |
| `ARTS_COLORLESS_MUST_PAY_CENTER_COLOR` | 1 | 1 | WX16-006 |  |
| `ASSIST_GROW_TO_LV3` | 1 | 1 | WX26-P1-049 | あなたのセンタールリグがレベル3以上の場合、あなたのレベル2のアシストルリグ1体はルリグデッキのレベル3のルリグ1枚にグロウする（グロウコストを支払う）。そうした場合、このゲームの間、センタールリグのリミットを＋1する |
| `ASSIST_LRIG_ATTACK_THIS_TURN` | 1 | 1 | WX25-P1-048 | このターン、レベルが minLevel 以上のアシストルリグでアタックできる |
| `ATTACK_COUNT_BY_POWER` | 1 | 1 | WX22-022 |  |
| `BANISH_REDIRECT_POWER0_TRASH` | 1 | 1 | WX04-038 | このターン、パワー0以下のシグニがバニッシュされる場合エナの代わりにトラッシュへ（所有者問わず。WX04-038-E1） |
| `BANISH_REDIRECT_TO_HAND` | 1 | 1 | WXDi-P13-045 | このターン、対戦相手のシグニがバニッシュされる場合エナゾーンではなく手札に戻る |
| `BANISH_SUBSTITUTE_RISE_STACK` | 1 | 1 | WX22-034 |  |
| `BANISH_THRESHOLD_BOOST_7_15` | 1 | 1 | WX09-027 | あなたの場にある他のシグニの「パワー7000以下のシグニ1体をバニッシュする」が「パワー15000以下のシグニ1体をバニッシュする」になる |
| `BATTLE_BANISH_LIFE_BURST` | 1 | 1 | WXEX2-40 | バトルでバニッシュしたシグニの【ライフバースト】を、自分のチェックゾーンにあるかのように発動させてもよい |
| `BATTLE_LEAVE_REPLACE_DOWN_TRASH_UNDER_ENERGY` | 1 | 1 | WXDi-P06-034 | バニッシュされる代わりに、アップ状態のこのシグニをダウンし、このシグニの下からカード1枚とあなたのエナゾーンからカード1枚をトラッシュに置く |
| `BATTLE_LEAVE_REPLACE_WITH_DOWN` | 1 | 1 | WXDi-CP02-TK01A | 「アップ状態のこのシグニが**バトルか対戦相手の効果によって** |
| `BATTLE_LEAVE_REPLACE_WITH_EXILE` | 1 | 1 | WXK05-024 | このシグニが場を離れる場合、代わりにこのシグニをゲームから除外する |
| `BLOCK_ALL_OPP_ACTIVATE_ABILITY` | 1 | 1 | WXEX2-54 | 全相手起動能力封じ |
| `BLOCK_COLORLESS_ENERGY_PAY` | 1 | 1 | WXK07-001 | このアタックフェイズの間、対戦相手は無色のカードでエナコストを支払えない |
| `BLOCK_COLORLESS_PLAY` | 1 | 1 | WX14-017 | 相手の無色プレイを封じる |
| `BLOCK_FRONT_SIGNI_ATTACK` | 1 | 1 | WXDi-P16-047 |  |
| `BLOCK_LOW_COST_SPELL_BY_CHARM_COUNT` | 1 | 1 | WX18-020 |  |
| `BLOCK_NON_WHITE_SPELL` | 1 | 1 | WXDi-P03-052 |  |
| `BLOCK_OPP_DECK_TO_ENERGY` | 1 | 1 | WXK11-068 |  |
| `BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT` | 1 | 1 | WXK11-042 |  |
| `BLOCK_OPP_SIGNI_PLAY_IF_OPP_TURN` | 1 | 1 | WXK10-013 | このターン、対戦相手はシグニを新たに場に出せない |
| `BLOCK_OPP_SPELL_ACT_NEXT_TURN` | 1 | 1 | WXDi-P09-007 | 次の対戦相手のターン中、スペルと起動能力を使用できない |
| `BLOCK_SELF_SIGNI_PLAY_BY_EFFECT` | 1 | 1 | WX26-P1-010 | このターン、あなたは自分の効果によってシグニを場に出せない |
| `BOUNCE_SIGNI_ZONE_CARD` | 1 | 1 | WXK08-024 | 🆕§5.3 `O-313`（2026-09-12）＝**シグニゾーンにある「カード」1枚を手札に戻す**   （`WXK08-024-E2`「各ターン終了時、対戦相手のシグニゾーンからカード１枚を対象とし、それを手札に戻してもよい」）。… |
| `CARDS_OUTSIDE_ENERGY_BECOME_WHITE` | 1 | 1 | WX08-005 |  |
| `CENTER_LRIG_COLOR_CHANGE_BLACK` | 1 | 1 | WXK03-006 |  |
| `CHANGE_ALL_SIGNI_COLOR_TO_BLACK` | 1 | 1 | WX05-005 |  |
| `CHANGE_BASE_LEVEL` | 1 | 1 | WX19-027 | このシグニの基本レベルを1～3にしてもよい（ターン終了まで） |
| `CHANGE_EICHI_SIGNI_BASE_LEVEL` | 1 | 1 | WXEX1-71 | 英知シグニを選択→基本レベルを1～3に変更（ターン終了まで） |
| `CHANGE_SIGNI_COLOR` | 1 | 1 | WX25-P3-111 | 対象シグニの色を指定色に変更（ターン終了時まで） |
| `CHECK_ZONE_FLIP_FREE_GROW` | 1 | 1 | WXDi-P16-001A | チェックゾーンにあるこのカードを裏返し、コストを支払わずにグロウする |
| `CHECK_ZONE_FREE_CAST` | 1 | 1 | WXDi-P10-007 | ── CHECK_ZONE_FREE_CAST（§5.3 `O-244`・2026-09-04）── 「デッキの上からN枚見る。その中から**コストの合計がM以下になるように**スペルをK枚まで**チェックゾーンに置き**、   残りをデ… |
| `COIN_ABILITY_BOOST` | 1 | 1 | SPK06-01 | 🆕COIN_ABILITY_BOOST: 「このゲームの間、あなたの＜レイラ＞が持つコイン技の《ゲーム１回》を   《ゲーム２回》にし、あなたが次に使用するコイン技の使用コストは《コイン×1》減る」   （§5.3 `O-259` 第1… |
| `COIN_SPEND_CONDITION` | 1 | 1 | WXDi-P16-083 | ターン終了時にコイン消費チェック、未達時トラッシュ |
| `CONDITIONAL_GROW_AND_KEY_DISABLE` | 1 | 1 | WXK02-029 | WXK02-029 ビカム・ユー（アーツ）の選択肢①。 |
| `CONDITIONAL_TRASH_UNDER_SIGNI` | 1 | 1 | WXDi-P16-064 | 相手エナN枚以上の場合、シグニ下カードを任意でトラッシュ |
| `COOKING_BANISH_SUBSTITUTE` | 1 | 1 | WX17-048 |  |
| `COST_COLOR_SELECT` | 1 | 1 | WX04-063 | 支払われたエナ1つにつきその色を1つ選択し、選択した「色の種類」1つにつき その色のシグニ1枚をデッキから探して公開・手札に加える（その後シャッフル）。無色は色に含まれない。 |
| `COUNTER_TEAM_PIECE_AND_EXILE` | 1 | 1 | WXDi-P05-006 | 【使用条件】【チーム】を持つ対戦相手のピース1枚を対象とし、それの効果を打ち消す（打ち消されたピースはゲームから除外される） |
| `CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM` | 1 | 1 | WX21-028 | ── CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM（§5.3 `O-243`・2026-09-04）── 「**対戦相手の、シグニ1体とエナゾーンにあるカード1枚とトラッシュにあるカード1枚**を対象とし… |
| `DECK_SIGNI_LEVEL_OVERRIDE_ALL` | 1 | 1 | WXK07-034 | 「このターン、あなたのデッキにある**シグニ**のレベルはNになる」 |
| `DECLARE_ZONE_FOR_CLASS_CHANGE` | 1 | 1 | WX14-032 | メインデッキ/手札/シグニゾーン/トラッシュの1つを指定 |
| `DECLARED_ICON_HAND_DISCARD_BANISH` | 1 | 1 | WXDi-P12-055 | ═══ DECLARED_ICON_HAND_DISCARD_BANISH（§6.4 O-34(e)・`WXDi-P12-055-E1`）═══ 「対戦相手のシグニ１体を対象とし、あなたの手札を１枚選んでもよい。そうした場合、対戦相手は … |
| `DISCARD_BY_POWER_MATCH` | 1 | 1 | WXK10-026 | コストで捨てたシグニと同パワーの相手手札シグニを捨てさせる |
| `DISONA_RESTRICTION` | 1 | 1 | WXDi-P12-075 | 「このターン、あなたは《ディソナアイコン》ではないスペルを使用できない」 |
| `DOUBLE_POWER_MINUS_THIS_TURN` | 1 | 1 | WX04-038 | このターン、あなたのシグニの効果で対戦相手のシグニのパワーが－される場合2倍－される（WX04-038-E1） |
| `DOWN_UP_SIGNI_AND_CHOOSE` | 1 | 1 | SPDi43-23 | アップ状態の〈条件〉シグニをN体（まで）ダウンする（コスト軽減素材） |
| `DRAW_UNTIL_HAND_SIZE` | 1 | 1 | SPK16-13E | 手札がN枚（value、既定6）になるまで引く |
| `DRAWN_COUNT_HAND_TO_DECK_BOTTOM` | 1 | 1 | WXK03-025 | この方法で引いた枚数と同じ枚数のカードを手札から好きな順番でデッキの一番下に置く |
| `DRIVE_SIGNI_PREVENT_DOWN` | 1 | 1 | WXK03-035 | ドライブ状態のシグニに対戦相手の効果によるダウン防止を付与 |
| `DYNAMIC_LEVEL_BY_ENERGY` | 1 | 1 | WX20-Re18 |  |
| `END_ATTACK_IF_EXTRA_TURN` | 1 | 1 | WX10-026 | このターンが効果によって追加されたターンである場合、このアタックフェイズを終了する |
| `ENERGY_COLOR_SUBSTITUTE_TRASH` | 1 | 1 | WXK07-005 | エナコストを支払う代わりに、エナゾーンからカードをトラッシュに置いて支払う |
| `ENERGY_NON_COLORLESS_ALL_COLORS` | 1 | 1 | WX14-017 |  |
| `ENERGY_SUBSTITUTE_TRASH_KEY` | 1 | 1 | WXK02-023 |  |
| `ENERGY_SUBSTITUTE_TRASH_SIGNI` | 1 | 1 | WX16-Re06 | エナコストを支払う代わりに、エナゾーンからシグニをトラッシュに置いて支払う |
| `ENERGY_SUBSTITUTE_WHITE_TRASH_SIGNI` | 1 | 1 | SP07-011 |  |
| `EXILE_CRAFTS_RESET_ZONES_AND_DRAW` | 1 | 1 | WX24-P2-014 | 「各プレイヤーは自分の手札とシグニゾーンとエナゾーンとトラッシュにある、すべてのクラフトを     ゲームから除外し、すべてのカードをデッキに加えてシャッフルし、カードをN枚引く」 ⚠**両プレイヤーに同じ処理をする**（従来は自分の D… |
| `FIRST_SPELL_COST_UP` | 1 | 1 | WXDi-P13-072 | 各ターン、対戦相手が最初に使用するスペルの使用コストが《無×1》増える |
| `GAIN_ADDITIONAL_LRIG_TYPE` | 1 | 1 | WXK09-005 |  |
| `GAIN_GUARD_ALT_LOSE_ABILITY_THIS_TURN` | 1 | 1 | WX26-P1-002 | ターン終了時まで、あなたは「【常】：あなたが【ガード】する際、《ガードアイコン》を持つカードを1枚捨てる代わりにこの能力を失ってもよい。」を得る |
| `GAIN_HOLOGRAPH_TOKEN` | 1 | 1 | WX26-P1-026 | あなたは【ホログラフ】1つを得る |
| `GAIN_LRIG_COLOR` | 1 | 1 | WXDi-P16-058 |  |
| `GRANT_ATTACK_NOT_NEGATED_BY_SELF` | 1 | 1 | WXDi-P05-068 | 対象のシグニ1体は、このターン、自分自身の効果ではアタックを無効にされない |
| `GRANT_MULTI_ACCE_WHILE_ON_FIELD` | 1 | 1 | WXK04-053 | 宣言したシグニは場にあるかぎり、好きな枚数の【アクセ】を付けることができる |
| `GRANT_NEXT_SPELL_UNCOUNTERABLE` | 1 | 1 | WX04-008 | 次にあなたが使用するスペルは対戦相手の効果によって打ち消されない |
| `GROW_BY_EFFECT` | 1 | 1 | SP38-001 | GROW_BY_EFFECT（§5.3 `O-83`・`SP38-001-E1`）＝「あなたのセンタールリグをグロウしてもよい」。 🔑**engine は予約だけ**＝実際のグロウは BattleScreen が `executeGro… |
| `GROW_BY_EFFECT_SUPPRESS_ON_PLAY` | 1 | 1 | SP38-001 | GROW_BY_EFFECT_SUPPRESS_ON_PLAY（§5.3 `O-83`）＝「この方法でグロウしたルリグの【出】能力は発動しない」。 ⚠**直前の `GROW_BY_EFFECT` の予約へ載せる**＝ターン全体のフラグ（`… |
| `GROW_FROM_LEVEL0` | 1 | 1 | PR-469 |  |
| `HASTARLIQ` | 1 | 1 | WXDi-P05-016 | 対戦相手のシグニゾーン1つに【ハスターリク】1つを置く |
| `HASTARLIQ_TRIGGER` | 1 | 1 | WXDi-P05-TK01A | 対戦相手が手札を1枚捨てるか《無》を支払わないかぎり、このシグニゾーンにあるシグニをバニッシュする |
| `HOLOGRAPH_TOKEN_REVEAL_NEGATE` | 1 | 1 | WX26-P1-TK01B | あなたと対戦相手は自分のデッキの一番上を公開する。どちらも【ライフバースト】を持つか、どちらも持たない場合、そのアタックを無効にし、この【ホログラフ】を取り除く |
| `INCREASE_ACT_ABILITY_COST` | 1 | 1 | WXDi-P06-031 | 起動能力のコストを増加（ログのみ） |
| `INHERIT_OPP_LRIG_TYPE` | 1 | 1 | WXEX2-23 |  |
| `INHERIT_UNDER_SIGNI_COLOR` | 1 | 1 | WXEX2-81 |  |
| `INTERNAL_ACCE_PICKED_TO_SELF` | 1 | 1 | WDK07-E15 | この方法で公開したカードをこのシグニの【アクセ】にする |
| `INTERNAL_ARTS_RECYCLE_EXECUTE` | 1 | 1 | SP26-007 | アーツをルリグトラッシュからルリグデッキへ回収実行 |
| `INTERNAL_KIYOHIME_CHOOSE` | 1 | 1 | WDK08-L14 | 以下の3つから1つを選ぶ（血晶武装状態なら代わりに3つまで選び、同じ選択肢を2回以上選んでもよい）。①ターン終了時まで対戦相手のすべてのシグニのパワーを－1000する ②対戦相手のシグニ1体を対象とし、それのパワーが4000以下の場合それ… |
| `INTERNAL_OPEN_MB_SKIP` | 1 | 1 | WX24-P3-050 | 【マジックボックス】を表向きにしない（「〜してもよい」を断った枝） |
| `LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT` | 1 | 1 | WXEX1-62 | このカード自身のレベル参照をLv4として扱う（デッキ/手札/トラッシュ在中） |
| `LIFE_PICK_TO_FIELD_OR_ENERGY` | 1 | 1 | WX25-P2-026 | ライフクロスをすべて見て、その中からカード1枚を場に出すかエナゾーンに置き、残りをシャッフルする |
| `LIFE_TOP_SIGNI_TO_FIELD_OR_SPELL_FREE` | 1 | 1 | PR-474 | ライフクロスの一番上を見て、シグニなら場に出してもよい／スペルならコストを支払わずに使用してもよい |
| `LIMIT_OPP_ATTACK_ONCE` | 1 | 1 | WD13-010 | このターン、対戦相手のセンタールリグとシグニはそれぞれ一度しかアタックできない |
| `LOOK_DECK_BOTTOM` | 1 | 1 | WXDi-P13-049 | デッキ下を1枚確認 |
| `LOOK_TOP_OPP_CHOOSE_TRASH` | 1 | 1 | WXK11-064 | 公開したカードから相手がN枚選んでトラッシュ、残りは手札へ |
| `LOSE_LRIG_BARRIER` | 1 | 1 | WX26-P2-003 | 対戦相手は【○バリア】Nつを失う |
| `LRIG_ALL_NAMES` | 1 | 1 | WX25-P3-037 | ルリグシステム（未実装残） |
| `LRIG_ATTACK_LIMIT` | 1 | 1 | WXDi-D04-011 | 🏁**§5.3 `O-246`（2026-09-04）＝実装した。**   🔴旧 `GRID_REVEAL_PLUS` は `grid_reveal_plus_one_this_turn` を立てるだけで**読み手が1人もいなかった*… |
| `LRIG_ATTACK_NEGATE_IMMUNE_THIS_TURN` | 1 | 1 | WX26-P1-022 | このターン、このルリグのアタックは対戦相手の効果によって無効にならない |
| `LRIG_DECK_ARTS_TO_LRIG_TRASH` | 1 | 1 | WX26-P1-048 | あなたのルリグデッキからアーツ1枚をルリグトラッシュに置いてもよい |
| `LRIG_TRASH_TO_UNDER_AND_RETURN_ARTS` | 1 | 1 | WXEX2-84 | あなたのルリグトラッシュからすべてのルリグをこのカードの下に置き、対象のアーツをルリグデッキに加える |
| `MAGIC_BOX_REVEAL` | 1 | 1 | WX24-P3-018 | 場のMBを表向きにしてシグニにする。 |
| `MAGIC_BOX_TO_HAND` | 1 | 1 | WX26-P1-058 | あなたの【マジックボックス】を指定の数まで手札に戻す |
| `MARK_PLACED_DELAYED_EXILE` | 1 | 1 | WXDi-P13-004A | この方法で場に出したカードが場を離れる場合、代わりにゲームから除外する |
| `MB_FRONT_OF_ATTACKER_NEGATE` | 1 | 1 | WX26-P1-026 | アタックしたシグニの正面の、中身が＜トリック＞のシグニである【マジックボックス】を表向きにしトラッシュに置いてもよい。それとアタックしたシグニのライフバーストの有無が揃えば、そのアタックを無効にし、ターン終了時まで、この能力を失う |
| `MOVE_ACCE_TO_SIGNI` | 1 | 1 | WXK05-064 | あなたの【アクセ】1枚をあなたの＜調理＞のシグニ1体に付け替えてもよい |
| `MULTI_DAMAGE_ON_LRIG_ATTACK` | 1 | 1 | WXK01-004 | このターン、ルリグアタックをN回与える（lrig_attack_remainingフラグでBattleScreen側が管理） |
| `MY_HAND_BLIND_REVEAL` | 1 | 1 | PR-K078 | 対戦相手があなたの手札を1枚見ないで選び、あなたはそれを公開する |
| `MY_LRIG_DECK_BLIND_REVEAL` | 1 | 1 | PR-K070 | 対戦相手があなたのルリグデッキからカードを1枚見ないで選び、あなたはそれを公開する |
| `NAMED_SIGNI_ACCE_FROM_TRASH` | 1 | 1 | WDK17-011 | あなたのトラッシュから指定の名前のカード1枚をこのシグニの【アクセ】にする |
| `NEGATE_ALL_OPP_EFFECTS` | 1 | 1 | WXK02-001 | ターン終了時まで、現在影響している対戦相手のすべての効果は何もしない |
| `NEGATE_OPP_SIGNI_ABILITY_BY_UNDER_TRASH` | 1 | 1 | WXDi-P08-044 | 対戦相手のシグニの【自】【出】【起】能力が発動する場合、このシグニの下からカード２枚をトラッシュに置いてもよい。そうした場合、代わりにその能力は何もしない |
| `NEXT_SPELL_WILD_COST_SLOT` | 1 | 1 | WXDi-P06-066 | 🆕NEXT_SPELL_WILD_COST_SLOT: 「このターン、あなたが次にスペルを使用する場合、その使用コストに   含まれるエナコスト1つを選んで代わりに《無》として支払ってもよい」   （§5.3 `O-259` 第8バッチ… |
| `ODD_LEVEL_SIGNI_CANT_ATTACK` | 1 | 1 | WXK03-028 | レベルが奇数の対戦相手のシグニは「アタックできない」を得る |
| `OPP_CENTER_LRIG_LIMIT_SET_5` | 1 | 1 | WXEX1-26 | 対戦相手のセンタールリグの基本リミットは5になる |
| `OPP_DECK_BOTTOM_MILL` | 1 | 1 | WXDi-P00-037 | 対戦相手のデッキの一番下のカードをトラッシュに置く |
| `OPP_DECK_TOP_REVEAL_TO_BOTTOM` | 1 | 1 | WXDi-P00-063 | 対戦相手のデッキの一番上を、あなたがそのデッキの一番下に置いてもよい |
| `OPP_DIRECT_ATTACK_NEGATE` | 1 | 1 | WX04-004 | 対戦相手のシグニが正面にシグニがない状態でアタックしたとき、コストを支払ってそのアタックを無効にしてもよい |
| `OPP_DRAW_LIMIT_PER_TURN` | 1 | 1 | WX25-P2-TK05 | ドローフェイズ中の相手ドローを1枚に制限（BattleScreen側処理） |
| `OPP_ENERGY_REDUCE_TO_N` | 1 | 1 | WXK06-055 | 対戦相手は、自分のエナゾーンにあるカードが指定の枚数になるように、エナゾーンからカードをトラッシュに置く |
| `OPP_FIELD_OR_ENERGY_PER_COLOR_TO_HAND` | 1 | 1 | WX24-P4-022 | 対戦相手のシグニゾーンかエナゾーンから、色ごとにカードを1枚まで対象とし手札に戻す |
| `OPP_HAND_BLIND_LOOK_TO_DECK_BOTTOM` | 1 | 1 | WXDi-P00-037 | 対戦相手の手札をN枚まで見ないで選び、それらを見て1枚を対戦相手のデッキの一番下に置く |
| `OPP_LRIG_ATTACK_COST` | 1 | 1 | WX25-P2-014 | 対戦相手は《無》を支払わないかぎりルリグでアタックできない |
| `OPP_REVEAL_HAND_AND_LRIG_DECK` | 1 | 1 | WX15-001 | 公開ログ |
| `OPP_REVEAL_LRIG_DECK` | 1 | 1 | WXDi-P09-039 | 公開ログ |
| `OPP_SPLIT_HAND_TWO_PILES` | 1 | 1 | WX25-P2-022 | 対戦相手は手札を裏向きで2つの束に分け、あなたが選んだ束を対戦相手が捨てる |
| `OPP_TRASH_LOSE_COLOR_AND_CLASS` | 1 | 1 | WXK11-026 | 対戦相手のトラッシュにあるカードは色とクラスを失う |
| `OPP_TRASH_TO_DECK_TOP_OPP_ORDERS` | 1 | 1 | WXK06-028 | 対戦相手のトラッシュからカードをN枚まで対象としデッキの一番上に置く（置く順番は対戦相手が非公開で選ぶ） |
| `OPP_ZONE_PLACEMENT_RESTRICT` | 1 | 1 | WXDi-P14-068 | CONTINUOUS効果（effectEngineで動的判定） |
| `OPPONENT_OPTIONAL_ENERGY_CHARGE` | 1 | 1 | WXDi-P06-011 | 対戦相手は【エナチャージ】をしてもよい（するかどうかは対戦相手が選ぶ） |
| `OPTIONAL_HAND_REVEAL_NAMED` | 1 | 1 | WX05-038 | 名称指定で手札カードを任意公開 |
| `OPTIONAL_SELF_MILL_TOP` | 1 | 1 | WX24-P4-085 | あなたのデッキの一番上のカードをトラッシュに置いてもよい |
| `PEEP_HAND` | 1 | 1 | PR-K070 | 相手の手札を見る（名前は見た本人だけの行） |
| `PIECE_FLIP_SELF_TO_FIELD` | 1 | 1 | WXDi-P13-004A | このカードを裏返して、裏面を場に出す |
| `PLACE_CHOKKIN` | 1 | 1 | WX17-034 | このシグニがあるシグニゾーンに【貯菌】カウンターを1つ置く |
| `PLACE_DECK_TOP_UNDER_WEAPON_SIGNI` | 1 | 1 | WXK08-088 | あなたの＜ウェポン＞のシグニ1体を対象とし、デッキの一番上のカードをそれの下に置く |
| `PLACE_LOOKED_CARD_UNDER_SIGNI` | 1 | 1 | WXK08-084 | あなたの対象のシグニ1体を選び、デッキの上から2枚のうち1枚をその下に置き、残りをデッキの一番下に置く |
| `PLACE_TRASH_SIGNI_UNDER_ALL_WEAPON` | 1 | 1 | WXK08-030 | あなたのすべての＜ウェポン＞のシグニの下に、それぞれトラッシュからシグニを1枚ずつ選んで置く |
| `PRDI035_PARADISE_COLOR` | 1 | 1 | PR-Di035 | 次のアタックフェイズ開始時判定フラグをセット。 |
| `PREVENT_LIFE_REFRESH_TRASH` | 1 | 1 | WXDi-P00-041 |  |
| `PREVENT_OPP_UPKEEP` | 1 | 1 | WXK10-012 | このターン、対戦相手のセンタールリグとシグニはアップしない |
| `PREVENT_SELF_MOVE_BY_OPP` | 1 | 1 | WXDi-P07-050 |  |
| `RECORD_ON_PLAY_CHOSEN_SIGNI` | 1 | 1 | WXDi-P10-052 | 【出】で選んだシグニを効果元ごとに記録する（「このシグニの【出】能力で選んだシグニ」の受け皿） |
| `REDIRECT_ATTACK_TO_SELF_ZONE` | 1 | 1 | WXDi-CP02-TK01A | 相手シグニの直接アタックをこのシグニゾーンにリダイレクト（BattleScreen側処理） |
| `REDUCE_OPP_HAND_LIMIT` | 1 | 1 | WDK09-009 | 手札上限増加（CONTINUOUS：シグニがフィールドにある間） 手札上限を増やす / REDUCE_OPP_HAND_LIMIT: 相手の手札上限を減らす 🆕**§5.3 `O-60` 第19バッチ（2026-09-03）＝ここは【常… |
| `REMOVE_SELF_SIGNI_FROM_GAME` | 1 | 1 | WXDi-CP02-TK01A | このシグニをゲームから除外する（クラフトルール適用） |
| `REPLACE_PLUS_N` | 1 | 1 | WXK10-005 | このターン、相手シグニへの正パワー修正を負に置換 |
| `RESONANCE_COST_CARDS_TO_ENERGY` | 1 | 1 | WXEX1-16 | そのレゾナの出現条件のためにトラッシュに置いたカードを２枚までエナゾーンに置く |
| `RESONANCE_LEAVE_SELF_TRASH_SUBSTITUTE` | 1 | 1 | WXEX2-32 |  |
| `RESONATOR_SUMMON` | 1 | 1 | PR-K065A | このキーをルリグトラッシュに置き、トラッシュからレベルの合計が６以下で共通する色とクラスを持つシグニ２枚を除外して、《レゾネーター》をレゾナとして場に出す |
| `RESTRICT_CHARMED_SIGNI_ACTIVATED` | 1 | 1 | WX08-006 |  |
| `RETURN_SELF_SPELL_TO_HAND` | 1 | 1 | WXK08-040 | このスペルを手札に戻す |
| `RETURN_TO_HAND_AT_TURN_END` | 1 | 1 | WXK08-002 | ターン終了時、それを場から手札に戻す |
| `REVEAL_COUNT_PLUS_ONE_OPTIONAL` | 1 | 1 | WX06-033 |  |
| `REVEAL_DECK_TOP_AND_REDUCE_LRIG_ATTACK_LIMIT` | 1 | 1 | WXDi-D04-011 | 🆕§5.3 `O-236`＝デッキの一番上を公開し、そのレベルに応じて上限を減らす（`WXDi-D04-011-E1` の【自】）。   ⚠**一致しないレベルなら何も減らさない**（原文はレベル1と2しか書いていない＝過剰に減らさない… |
| `REVERSE_OPP_POWER_MINUS` | 1 | 1 | WXDi-P00-039 | このシグニのパワーが対戦相手の効果によって－される場合、代わりに＋される |
| `RISE_BANISH_SUBSTITUTE` | 1 | 1 | WX16-002 | 《ライズアイコン》を持つこのシグニがバニッシュされる場合、代わりにその下からカードをトラッシュに置いてもよい |
| `RISE_LEAVE_DISCARD_STACK` | 1 | 1 | WXEX2-09 | 《ライズアイコン》を持つこのシグニが場を離れるとき、その下のカードをトラッシュに置く |
| `SELECT_OPP_SIGNI_FOR_BOTTOM_MILL` | 1 | 1 | WXK03-039 | 対戦相手のシグニ1体を対象とし、デッキの下から4枚をトラッシュに置く（この方法でレベルの異なるシグニ4枚が置かれた場合、それをバニッシュする） |
| `SELECT_SIGNI_ZONE_CARD` | 1 | 1 | WXK06-030 | 対戦相手のシグニゾーンからカード1枚（シグニ・付いているカード・下にあるカード・裏向きのカード）を対象とする |
| `SELF_BECOME_ACCE_OF_PLAYED_SIGNI` | 1 | 1 | WDK17-015 | このシグニを、場に出たあなたのシグニの【アクセ】にしてもよい |
| `SELF_FROM_TRASH_TO_DECK_BOTTOM` | 1 | 1 | WX22-Re17 | このカードをトラッシュからデッキの一番下に置く |
| `SELF_SIGNI_ATTACK_NEGATE_IMMUNITY` | 1 | 1 | WX24-P4-016 | このターン、あなたの効果によってシグニのアタックは無効にならない |
| `SELF_SIGNI_COLOR_TO_DECLARED` | 1 | 1 | WX22-042 | このシグニは色を失い、宣言した色を得る（ターン終了時まで） |
| `SET_CANCEL_OPP_ATTACK_FLAG` | 1 | 1 | WX15-016 | 守備側の効果が「対戦相手のアタック」を無効化する場合に使う。 |
| `SET_LAST_PROCESSED_OTHER_OWN_SIGNI` | 1 | 1 | WX26-P1-063 | あなたの場にある他のシグニ（対象にはしない） |
| `SET_STORED_BASE_LEVEL` | 1 | 1 | WXK08-002 | この方法で対象にしたシグニの基本レベルを記録して参照する |
| `SIGNI_GAIN_ONE_LRIG_COLOR` | 1 | 1 | WXDi-P03-074 | このシグニは、あなたのルリグ（アシストルリグを含む）1体が持つ色1つを得る（ターン終了時まで） |
| `SIGNI_LOSE_COLOR` | 1 | 1 | WX25-P1-063 | 対戦相手のシグニ1体が色を失う（ターン終了時まで） |
| `SIGNI_UNDER_WEAPON_SIGNI` | 1 | 1 | WDK15-013 | 自シグニ1体を自＜ウェポン＞シグニの下に置く |
| `STACK_ALL_LRIG_UNDER` | 1 | 1 | WX14-001 | ルリグトラッシュ全ルリグをこのカードの下に置く |
| `SUBSTITUTE_DAMAGE_WITH_SELF_TRASH` | 1 | 1 | WXDi-P08-054 | このシグニをトラッシュに置く代わりにダメージ無効（任意） |
| `SUPPRESS_CENTER_ON_PLAY` | 1 | 1 | WX12-011 | このターン自分のセンタールリグの【出】効果を抑制 |
| `SUPPRESS_OPP_SIGNI_TRIGGERS_THIS_TURN` | 1 | 1 | SP26-002 | §5.3 O-337：対戦相手の全領域のシグニトリガーを、LB 以外このターン抑止する。 |
| `SWAP_DECK_TOP_WITH_SELF_IN_ENERGY` | 1 | 1 | WXDi-P10-047 | DEFERRED_SWAP_OPP_LIFE_TOP_AND_DECK_TOP / DEFERRED_SWAP_DECK_TOP_WITH_SELF_IN_ENERGY:   **2つのゾーンの一番上を入れ替える**（**機構が無い**・… |
| `TARGET_OPP_SIGNI_FROM_CONTEXT_CHOOSE` | 1 | 1 | WXDi-P10-033 | 相手シグニ1体を対象とし、バウンスかトラッシュを選ぶ |
| `TRASH_ACCE_AT_TURN_END` | 1 | 1 | WX16-044 | アクセカードをターン終了時にトラッシュ（即座に処理） このシグニに付いているアクセ1枚をトラッシュへ |
| `TRASH_ENERGY_AT_TURN_END` | 1 | 1 | SPK01-10 | ターン終了時に lastProcessedCards を**エナゾーンから**トラッシュへ（SPK01-10）。 |
| `TRASH_ONE_CARD_EITHER_PLAYER` | 1 | 1 | WXK09-001 | いずれかのプレイヤーの、センタールリグの下のカード1枚をルリグトラッシュに置くか、シグニゾーンかエナゾーンのカード1枚をトラッシュに置くか、ライフクロス1枚をトラッシュに置く |
| `TRASH_SELF_ACCE_ALL` | 1 | 1 | WX20-028 | 効果元シグニに付いている全【アクセ】をトラッシュへ。 |
| `TRASH_SIGNI_ZONE_NON_SIGNI` | 1 | 1 | WXK07-003 | 🆕§5.3 `O-313`（2026-09-12）＝**シグニゾーン1つの「シグニではないカード」全部をトラッシュへ**   （`WXK07-003-E1`「対戦相手のシグニゾーン１つにある、シグニではないすべてのカードをトラッシュに置… |
| `TRASH_SPELL_FREE_USE_LIMIT` | 1 | 1 | WX25-P2-034 | トラッシュスペル無料使用制限（ログのみ） トラッシュからコスト上限以下のスペルをコストなしで使用 |
| `TRASH_STORED_SIGNI_ZONE_CARD` | 1 | 1 | WXK06-030 | 対象にしたシグニゾーンのカードをトラッシュに置く |
| `TRASH_UNDER_SIGNI_UP_TO_ALL` | 1 | 1 | WXK08-055 | あなたのシグニの下にあるカードを好きな枚数選び、それらをトラッシュに置く |
| `TREAT_SELF_AS_RESONA` | 1 | 1 | WX25-P2-052 | 一致させる（非対称の緩和が既存）ので、差し替えるだけで両方に当たる。 🆕2026-12-22（§5.3 `O-605`）＝シグニが**得る**能力＝付与の表へ（旧＝専用の一覧＝能力を失っても効き続けた）。 |
| `TRIGGER_OTHER_SIGNI_EICHI_ABILITY` | 1 | 1 | PR-366 | 他の自シグニを選択し、その英知AUTO能力を発動させる |
| `WHITE_SIGNI_ABILITY_PROTECT` | 1 | 1 | WXDi-P15-085 |  |


---

## 付録: 内部/動的生成 STUB（JSON 0 件・ハンドラのみ 424 種）

他の STUB やパーサーが実行時に動的生成する `INTERNAL_*` 系などが大半。JSON には静的には現れない。

| STUB ID | 件数 | カード数 | 代表カード | 説明 |
|---|---:|---:|---|---|
| `ABILITY_CHECK_ELSE_TRASH` | 0 | 0 |  | 「それを手札に戻す。**それ**が能力を持たない場合、代わりにそれをトラッシュに置く」 |
| `ACCE_FROM_TRASH` | 0 | 0 |  | トラッシュのアクセカードを自分のシグニに付ける |
| `ACCE_OP` | 0 | 0 |  | アクセ操作（汎用ログ） |
| `ACCE_SIGNI_GRANT_ABILITY` | 0 | 0 |  | アクセ中のシグニにキーワード能力を付与 |
| `ACCE_TO_ENERGY` | 0 | 0 |  | アクセカードをエナゾーンへ |
| `ACTIVATE_TRAP_IN_FIELD` | 0 | 0 |  | トラップを表向きにしてTRAP_ICON効果を発動 |
| `ADD_DECLARED_GUARD_LEVEL` | 0 | 0 |  |  |
| `ALL_OPP_SIGNI_POWER_DOWN_HALF` | 0 | 0 |  | 自シグニのパワーの半分だけ全相手シグニをパワーマイナス |
| `ARM_SIGNI_LRIG_PROTECTION` | 0 | 0 |  |  |
| `ARTS_USE_DISCARD_LRIG_DECK` | 0 | 0 |  | アーツ使用時にルリグデッキからアーツを任意でルリグトラッシュへ |
| `ATTACH_CHARM_FROM_TRASH` | 0 | 0 |  | トラッシュのシグニをチャームとして付与（ログのみ近似） |
| `AWAKEN` | 0 | 0 |  | 覚醒メカニクス（ルリグ変身） |
| `BANISH` | 0 | 0 |  | この方法で処理したカード（無ければこのカード自身）をバニッシュする |
| `BANISH_BY_SELF_GOES_TO_TRASH` | 0 | 0 |  | このシグニによるバニッシュはエナでなくトラッシュへ |
| `BANISH_FACING_IF_SELF_POWER_GE_15000` | 0 | 0 |  | アタック時、自パワー15000以上なら正面相手シグニをバニッシュ（WD17-009） |
| `BANISH_IF_DISCARDED_3_THIS_TURN` | 0 | 0 |  | このターン手札3枚以上捨てていればバニッシュ+相手エナトラッシュ（WXK03-021 ON_ATTACK_PHASE_START） |
| `BET_ALTERNATIVE` | 0 | 0 |  | ベット強化済みなのでスキップ（BET_MECHANICで処理済み） |
| `BLOCK_OPP_ARTS_SPELL_ACT` | 0 | 0 |  | このターン対戦相手はアーツ・スペル・起動能力を使用できない |
| `BLOOM_CHOOSE` | 0 | 0 |  | 開花したとき選択効果（個別効果テキスト依存） |
| `BUFF_HOST_WHEN_PLACED_UNDER` | 0 | 0 |  | このカードがシグニの下に置かれたとき上のシグニ+2000（WXDi-P11-063） |
| `CENTER_ZONE_CONDITION` | 0 | 0 |  | このシグニが中央ゾーン（zone[1]）にある場合のみ続行 |
| `CHOOSE_COLOR_FROM_LIST` | 0 | 0 |  | エナゾーンの色から選ぶ（最大N色）→ selectedColors に保存 |
| `CHOOSE_HAND_CARD` | 0 | 0 |  | 手札から1枚選択（lastProcessedCardsに設定） |
| `CHOSEN_TO_ENERGY_OR_HAND` | 0 | 0 |  | 選んだカードをエナか手札か選択して追加 |
| `CONDITIONAL_ADD_HAND` | 0 | 0 |  | フィールドにシグニがあれば手札に1枚追加 |
| `CONDITIONAL_SEARCH_IF_FIELD` | 0 | 0 |  | フィールドにシグニがある場合サーチ |
| `CONDITIONAL_SEARCH_IF_RESONA` | 0 | 0 |  | フィールドにレゾナがある場合サーチ |
| `DECK_REVEAL_UNTIL_CLASS` | 0 | 0 |  | デッキを条件が満たされるまで公開する 🆕**§5.3 `O-60` 第75バッチ（2026-09-05）＝停止条件も公開札の行き先も payload（`deckRevealUntil`）で受け取る。** 🔴旧実装は効果元の **カード… |
| `DECLARE_AND_MILL` | 0 | 0 |  | effects.jsonではDECLARE_NUMBER+MILL(useDeclaredCount)に移行済み |
| `DECLARE_NUMBER_POWER` | 0 | 0 |  | パワーの値1つを宣言する |
| `DEFERRED_GRANT_QUOTED_ACTIVATE_ABILITY` | 0 | 0 |  | 引用された【起】能力をプレイヤーが得る（**機構が無い**）。 |
| `DEFERRED_TRASH_ACCE_TO_ENERGY_IF_BANISHED_SOURCE_WAS_ACCED` | 0 | 0 |  | バニッシュ時、トラッシュの《アクセアイコン》を持つシグニ1枚を対象とし、効果元がアクセされていた場合だけエナゾーンに置く（除去直前状態の解決時持ち回りは未実装） |
| `DISABLE_FIRST_ABILITY_ON_ATTACK` | 0 | 0 |  | アタック時最初の能力を無効化（ログのみ） |
| `DRAW` | 0 | 0 |  | N枚ドロー |
| `DRAW_AND_PUT_HAND_TO_DECK_BOTTOM` | 0 | 0 |  | 各プレイヤーがカードを1枚引き手札を1枚デッキ下に置く |
| `DRAW_IF_OPP_DISCARDED_HAND` | 0 | 0 |  | 相手が手札を捨てたときドロー（トリガー系・ログのみ） |
| `DRAW_UP_TO_SIX` | 0 | 0 |  | 手札が6枚未満のとき、6枚になるまでカードを引く（SPK16-13E③用） |
| `DRIVE_AUTO_BANISH_ALL_OPP` | 0 | 0 |  | ドライブ自→アタック時に相手全シグニをバニッシュ（IS_DRIVE_STATEチェック付き） |
| `DRIVE_CONT_BANISH_RESIST` | 0 | 0 |  | ドライブ常→このシグニはバニッシュされない（effectEngineで処理） |
| `ENCORE` | 0 | 0 |  | アンコールメカニクス（ルリグトラッシュのアーツをコストなしで使用） |
| `ENERGY_TO_HAND_ON_DECK` | 0 | 0 |  | エナゾーンからカードを手札へ（SELECT→INTERNAL） |
| `EVDIVA_PER_LRIG_COLOR` | 0 | 0 |  | WX25-P3-050 エビディバ!!!!! 場の色別ルリグ数ぶんに各効果を行う。 |
| `EXILE_FROM_CHECK_ZONE` | 0 | 0 |  | この効果が使わせたカードは、チェックゾーンから移動する代わりにゲームから除外される |
| `EXTRA_PHASE_RESTRICT` | 0 | 0 |  | その他ゾーン/レベル/フェイズ制限 |
| `FACEDOWN_FLIP_TO_HAND` | 0 | 0 |  | 次の自メインフェイズ開始時、裏向きカードを表向きにするか選ぶ（合成トリガーから発火）。 |
| `FACEDOWN_FLIP_UP` | 0 | 0 |  | 次の自メインフェイズ開始時、裏向きカードを表向きにするか選ぶ（合成トリガーから発火）。 |
| `FORCE_COLOR_BLACK` | 0 | 0 |  | エナゾーン以外の領域にあるシグニは黒になる（collectFieldSigniExtraColorsで処理） |
| `FROZEN_LOSES_ABILITIES` | 0 | 0 |  | 対戦相手の凍結状態のシグニは能力を失う（effectEngineで処理） |
| `GRANT_ABILITY_UNTIL_OPP_TURN` | 0 | 0 |  | 次の対戦相手のターン終了時まで①の能力を付与 |
| `GRANT_CONDITIONAL_ASSASSIN_ABILITY` | 0 | 0 |  | 対象のシグニは「正面に凍結状態のシグニがあるかぎり【アサシン】を得る」を得る |
| `GRANT_LRIG_ABILITY` | 0 | 0 |  | あなたのルリグは指定された能力を得る |
| `GRANT_LRIG_TYPE_GAME_WIDE` | 0 | 0 |  |  |
| `GRANT_PRIOKE_PENDING_ATTACK_TRASH` | 0 | 0 |  | FUTURE SESSION③ 次のAPS時にプリオケシグニへ能力付与をフラグとして予約 |
| `GRANT_TURN_TRIGGER_3RD_DOWN` | 0 | 0 |  | このターン植物シグニ3回目ダウン時トリガー付与（WX05-042 増武） |
| `GROW_CENTER_IF_LEVEL_LTE_OPP` | 0 | 0 |  | センタールリグのレベルが相手以下なら無コストグロウ |
| `GROW_COST_ZERO` | 0 | 0 |  | このターン、グロウコストを支払わずにグロウできるようになる |
| `HAND_EXCESS_TO_ENERGY` | 0 | 0 |  | 手札がN枚（value、既定5）より多い場合、差分を手札からエナゾーンへ（WDK08-Y08） |
| `INHERIT_LRIG_TRASH_ABILITIES` | 0 | 0 |  | ルリグトラッシュにあるルリグの起動能力を継承する（BattleScreen側処理） |
| `INTERNAL_ACCE_ATTACH_TO_ZONE` | 0 | 0 |  |  |
| `INTERNAL_ACCE_PICK_HOST` | 0 | 0 |  |  |
| `INTERNAL_ACLDH_APPLY` | 0 | 0 |  | ADD_CARD_TO_LRIG_DECK_HIDDEN の選択後処理 |
| `INTERNAL_APPLY_CARD_NAME_LOCK` | 0 | 0 |  | 宣言されたカード名を使用禁止（blacklist）／許可（whitelist）へ書き込む。 |
| `INTERNAL_APPLY_CLASS_CHANGE` | 0 | 0 |  | 選択シグニのクラスを変更 |
| `INTERNAL_APPLY_PRIOKE_ATTACK_TRASH` | 0 | 0 |  | 予約したアタック時トラッシュ能力を対象プリオケシグニに適用 |
| `INTERNAL_ASK_NEGATE_ABILITY` | 0 | 0 |  | 能力を発動した側の対戦相手が、打ち消すかどうかを選ぶ |
| `INTERNAL_ASK_SOUL_UNDER` | 0 | 0 |  | 選んだシグニの【ソウル】にするカードを、ルリグの下から選ぶ |
| `INTERNAL_ASSIST_GROW_TO_LV3_DO` | 0 | 0 |  |  |
| `INTERNAL_ATTACH_ACCE_TO_HOST` | 0 | 0 |  |  |
| `INTERNAL_ATTACH_SOUL_FROM_LRIG` | 0 | 0 |  | ソウル付与（ルリグの下カードを選択シグニに付与） |
| `INTERNAL_ATTACH_SOUL_PICKED` | 0 | 0 |  |  |
| `INTERNAL_BANISH_ALL_POWER_GTE` | 0 | 0 |  | パワーN以上のすべてのシグニ（両プレイヤー）をバニッシュ |
| `INTERNAL_BANISH_FROM_GAME_DO` | 0 | 0 |  |  |
| `INTERNAL_BANISH_FROM_GAME_SKIP` | 0 | 0 |  |  |
| `INTERNAL_BANISH_OPP_POWER_GTE` | 0 | 0 |  | 相手のパワーN以上のシグニ1体をバニッシュ |
| `INTERNAL_BANISH_OPP_POWER_LTE` | 0 | 0 |  | パワーN以下の相手シグニをバニッシュ（対象選択） |
| `INTERNAL_BIDC_BANISH` | 0 | 0 |  |  |
| `INTERNAL_BIDC_ENERGY` | 0 | 0 |  |  |
| `INTERNAL_BLOCK_ATTACK_THIS_TURN` | 0 | 0 |  | 対象がアタックできない |
| `INTERNAL_BLOOM_SEED` | 0 | 0 |  | 指定ゾーンのシードを開花する |
| `INTERNAL_BOUNCE_TO_DECK` | 0 | 0 |  | 選択シグニをデッキにランダム挿入 |
| `INTERNAL_CHARGE_PER_CENTER_LEVEL` | 0 | 0 |  | センタールリグのレベル1につきエナチャージ1 |
| `INTERNAL_CHOOSE_SOUL_LRIG` | 0 | 0 |  | ソウル付与（ルリグトラッシュからルリグを選択シグニに付与） |
| `INTERNAL_CLEAR_OPTIONAL_EFFECT_TAKEN` | 0 | 0 |  |  |
| `INTERNAL_CMCLG_APPLY_POWER_MOD` | 0 | 0 |  | POWER_MOD_BY_CLASS_LEVELS の続き |
| `INTERNAL_CMCLG_DEDUCT` | 0 | 0 |  | 任意コストのエナを消費（実行時に組み立てる汎用の支払いステップ。 |
| `INTERNAL_CMCLG_GRANT_LAYER_LEAVE_BOUNCE` | 0 | 0 |  | 【レイヤー】持ちシグニに「場を離れたとき手札に戻す」を付与 |
| `INTERNAL_CONSUME_LRIG_UNDER` | 0 | 0 |  | ルリグの下からN枚をルリグトラッシュへ（OPTIONAL_LRIG_UNDER_COST の実行部） |
| `INTERNAL_COPY_SIGNI_APPLY` | 0 | 0 |  | card_identity_overrides_this_turn を設定してコピーを適用 |
| `INTERNAL_CZFC_REMOVE_CHECK` | 0 | 0 |  | 使用する1枚をチェックゾーンから外す（§5.3 `O-244`）。 |
| `INTERNAL_CZT_PAID` | 0 | 0 |  | 同じ効果のコストで選んだ1枚を積んで再入 |
| `INTERNAL_CZT_PICKED` | 0 | 0 |  |  |
| `INTERNAL_DBPM_DISCARD` | 0 | 0 |  |  |
| `INTERNAL_DC_DECK_PICK` | 0 | 0 |  | WX24-P1-035用 |
| `INTERNAL_DC_TRASH_RETRIEVE` | 0 | 0 |  | WXDi-P09-004用 |
| `INTERNAL_DCCE_TRASH_COLOR` | 0 | 0 |  | 宣言色のエナ1枚をトラッシュ |
| `INTERNAL_DECK_BOTTOM_LEVEL_DOWN` | 0 | 0 |  | デッキ下1枚トラッシュ→シグニなら同レベル相手シグニをダウン |
| `INTERNAL_DECK_BOTTOM_SUMMON` | 0 | 0 |  | デッキ下1枚トラッシュ→シグニなら場に出す |
| `INTERNAL_DECK_SEARCH_REVEAL_TO_HAND` | 0 | 0 |  | デッキを探している間にこのカードを公開して手札に加える |
| `INTERNAL_DECK_TRASH_BOTH` | 0 | 0 |  | 両プレイヤーのデッキ上N枚をトラッシュ |
| `INTERNAL_DECLARE_CARD_NAME` | 0 | 0 |  |  |
| `INTERNAL_DECLARE_DECK_TOP_ICON` | 0 | 0 |  | 宣言後にデッキの一番上を公開し、外れていたら帰結を実行する（§6.4 O-4）。 |
| `INTERNAL_DECLARE_ZONE_EXECUTE` | 0 | 0 |  | 選択した領域を declared_class_zones に記録 |
| `INTERNAL_DECLARED_ICON_DECLARE` | 0 | 0 |  |  |
| `INTERNAL_DECLARED_ICON_PICK_HAND` | 0 | 0 |  |  |
| `INTERNAL_DECLARED_ICON_RESOLVE` | 0 | 0 |  |  |
| `INTERNAL_DEPLOY_LIMIT_ASK` | 0 | 0 |  | 🆕2026-12-05＝配置数の上限を超えている側に、残すシグニを選ばせる（`DEPLOY_RESTRICT` の count）。   🔑候補は**場のすべてのシグニ**＝ルール処理なので「対戦相手の効果を受けない」・シャドウで外さな… |
| `INTERNAL_DEPLOY_LIMIT_TRASH` | 0 | 0 |  |  |
| `INTERNAL_DESIGNATE_ZONE` | 0 | 0 |  | 選択したゾーンを対象側の State へ**追記**する（複数指定に対応・§6.4 O-16） |
| `INTERNAL_DIRC_DECLARE_ICON` | 0 | 0 |  | ═══ DECLARE_ICON_REVEAL_CHECK（§5.3 `O-163`・2026-09-02 索引 B 第2巡）═══ 「あなたの手札を１枚選ぶ。対戦相手は《白》〜《無》から１つ（と、シグニかスペルから１つ）を宣言する。  … |
| `INTERNAL_DIRC_DECLARE_TYPE` | 0 | 0 |  |  |
| `INTERNAL_DIRC_RESOLVE` | 0 | 0 |  |  |
| `INTERNAL_DISCARD_ALL_DRAW_N` | 0 | 0 |  | 手札をすべて捨てN枚引く |
| `INTERNAL_DISCARD_LRIG_DECK_ARTS` | 0 | 0 |  | INTERNAL: ルリグデッキからアーツをルリグトラッシュへ（CHOOSEの続き） |
| `INTERNAL_DISCARD_MATCHING_HAND_DOP` | 0 | 0 |  |  |
| `INTERNAL_DISCARD_PENALTY` | 0 | 0 |  |  |
| `INTERNAL_DISMOUNT_DO` | 0 | 0 |  |  |
| `INTERNAL_DISRUPT_LRIG_UNDER_COST` | 0 | 0 |  | DISRUPT_OPP_LRIG_UNDER_BY_TYPE の実行部（コスト支払い＋除去） |
| `INTERNAL_DISRUPT_LRIG_UNDER_EXEC` | 0 | 0 |  |  |
| `INTERNAL_DO_COLLAB` | 0 | 0 |  | 「コラボライバーN人とコラボする」＝ライバートークンをN個取り除く（§5.3 `O-292`）。 |
| `INTERNAL_DOWN_AND_FREEZE_OPP` | 0 | 0 |  | 相手シグニ1体をダウン+全シグニを凍結 |
| `INTERNAL_DOWN_SELECTED_SIGNI` | 0 | 0 |  | 選ばれたシグニをまとめてダウンする（ダウンした分を lastProcessedCards に残す） |
| `INTERNAL_DPE_DO_DISCARD` | 0 | 0 |  |  |
| `INTERNAL_DPE_PAY` | 0 | 0 |  |  |
| `INTERNAL_DPE_SELECT_DISCARD` | 0 | 0 |  |  |
| `INTERNAL_DRAW_PER_CENTER_LEVEL` | 0 | 0 |  | センタールリグのレベル1につき1ドロー |
| `INTERNAL_EACH_REVEAL_HAND_APPLY` | 0 | 0 |  |  |
| `INTERNAL_EACH_REVEAL_HAND_OPP` | 0 | 0 |  |  |
| `INTERNAL_ECRV_APPLY` | 0 | 0 |  | ウイルスN個除去→(N+1)択効果を選ぶ |
| `INTERNAL_EFFECT_USE_DECLARE` | 0 | 0 |  | 効果で使うカードの宣言（選ぶ数・ベット・アンコール）／使わなかった |
| `INTERNAL_EFFECT_USE_SKIP` | 0 | 0 |  |  |
| `INTERNAL_ENCORE_USE` | 0 | 0 |  | 選択したアーツをコストなしで実行 |
| `INTERNAL_ENERGY_TO_HAND` | 0 | 0 |  | ENERGY_TO_HAND_ON_DECK 後処理：選択エナを手札へ |
| `INTERNAL_ENERGY_TO_TRASH` | 0 | 0 |  | ENERGY_TO_TRASH の後処理：選択したエナカードをトラッシュへ |
| `INTERNAL_EVDIVA_RED_BANISH` | 0 | 0 |  | 選択したシグニのパワー合計が12000以下ならバニッシュ（エビディバ赤効果） |
| `INTERNAL_EXCEED_PICKED` | 0 | 0 |  | エクシードで置くカードを選んだあとの支払い |
| `INTERNAL_EXILE_ARTS_FROM_LRIG_DECK_SELECT` | 0 | 0 |  |  |
| `INTERNAL_EXILE_OPP_TRASH` | 0 | 0 |  | 相手トラッシュのカードをゲームから除外（2枚まで） |
| `INTERNAL_EXILE_SELECTED_ARTS_AND_SKIP_SIGNI_STEP` | 0 | 0 |  |  |
| `INTERNAL_FACEDOWN_RELEASE_FLIP` | 0 | 0 |  | 支払い後に裏向きカードを同じゾーンへ表向きで戻し、予約を解除する。 |
| `INTERNAL_FOCUS_REVEALED` | 0 | 0 |  | 公開した札のうち、いま処理する札を「公開したカード」にする（《グリッド》で2枚公開したとき）。 |
| `INTERNAL_FREEZE_OPP_LRIG` | 0 | 0 |  | 相手センタールリグを凍結（ダウン+凍結状態） |
| `INTERNAL_GCA_APPLY` | 0 | 0 |  | 選んだ保護（ダウン/バウンス）をターン終了時まで付与 |
| `INTERNAL_GCA_SELECT` | 0 | 0 |  | 表記パワーより現在パワーが高いあなたの＜電機＞シグニ１体を対象に選ぶ |
| `INTERNAL_GEN_TOKEN_TO_LRIG_DECK` | 0 | 0 |  | 指定 base CardNum のトークンをゲーム外生成しルリグデッキへ（フェゾーネ等） |
| `INTERNAL_GRANT_ATTACK_NOT_NEGATED_BY_SELF` | 0 | 0 |  | 対象のシグニ1体は、このターン、自分自身の効果ではアタックを無効にされない 🆕§5.3 `O-241`（2026-09-04）＝原文（`WXDi-P05-068-E1`）＝「あなたの《大罠　ハーメルン》１体を対象とし、   ターン終了時… |
| `INTERNAL_GRANT_KEYWORD_TO_TARGET` | 0 | 0 |  | 選択されたキーワード/保護能力を対象シグニに付与 |
| `INTERNAL_GRANT_NO_ATTACK_LRIG` | 0 | 0 |  | CHOOSE_SAME_OPTION_TWICEから呼ばれる内部ハンドラ |
| `INTERNAL_GRANT_TRASH_SPELL_USE` | 0 | 0 |  | ── INTERNAL_GRANT_TRASH_SPELL_USE（§5.3 `O-185`・2026-09-04）── 「このターン、あなたは**それら**を使用してもよい」＝**選んだカードを動かさずに、そのターンだけ使用可能にする*… |
| `INTERNAL_HAND_OR_ENERGY` | 0 | 0 |  | 「それぞれ手札に加えるかエナゾーンに置き」を1枚ずつ問うチェーン（タスク12(xlvi)(h)）。 |
| `INTERNAL_HAND_PILE_DISCARD` | 0 | 0 |  |  |
| `INTERNAL_HAND_PILES_CHOOSE` | 0 | 0 |  |  |
| `INTERNAL_HAND_TO_DECK_BOTTOM` | 0 | 0 |  |  |
| `INTERNAL_HAND_TO_ENERGY` | 0 | 0 |  | 手札から任意でエナゾーンに置くは §5.3 `O-60` 第15バッチで既存の `ENERGY_CHARGE{target:{HAND_CARD, upToCount}}` へ移した。 旧 `STUB{HAND_TO_ENERGY_OPT… |
| `INTERNAL_HOLOGRAPH_TOKEN_COMPARE` | 0 | 0 |  |  |
| `INTERNAL_HSUS_PICK_HAND` | 0 | 0 |  | `HAND_SIGNI_UNDER_SIGNI` の2段目＝置き先（`stub.value`）を焼き込んで手札を選ばせる。 |
| `INTERNAL_KEEP_ON_DECK_TOP` | 0 | 0 |  |  |
| `INTERNAL_KEY_TO_CENTER_UNDER` | 0 | 0 |  | 🗑**`STUB{LRIG_LIMIT_MODIFY}` は撤去した**（§5.3 `O-60` 第52バッチ・2026-09-03）＝   受け皿は**最初から typed `LRIG_LIMIT_MODIFY`（`LrigLimit… |
| `INTERNAL_LAYER_COPY_APPLY` | 0 | 0 |  | 選択シグニのレイヤー能力を自シグニに付与 |
| `INTERNAL_LCLTR_TRASH` | 0 | 0 |  |  |
| `INTERNAL_LEAVE_TO_TRASH` | 0 | 0 |  | 選択シグニをトラッシュに置く |
| `INTERNAL_LIFE_PICK_MOVE` | 0 | 0 |  | 選んだライフクロスのカードを場に出す（またはエナゾーンに置く）。残りをシャッフルする |
| `INTERNAL_LIFE_TO_HAND_DO` | 0 | 0 |  |  |
| `INTERNAL_LIFE_TOP_TAKE` | 0 | 0 |  | ライフクロスの一番上のシグニを場に出す |
| `INTERNAL_LIFE_TOP_TO_FIELD` | 0 | 0 |  | ライフクロスの一番上のシグニを場に出す |
| `INTERNAL_LOOKED_CARD_UNDER_APPLY` | 0 | 0 |  |  |
| `INTERNAL_LOOKED_REST_TO_HAND` | 0 | 0 |  |  |
| `INTERNAL_LRIG_DECK_TO_LRIG_TRASH` | 0 | 0 |  |  |
| `INTERNAL_LRIG_DOWN_PICKED` | 0 | 0 |  | 選んだルリグで元のコスト（または「ルリグをダウンする」効果）をやり直す |
| `INTERNAL_LRIG_PILE_PICK_ARTS` | 0 | 0 |  | 選んだ束を見て、その中からアーツ1枚を対戦相手のルリグトラッシュに置く（O-307 の3段目） |
| `INTERNAL_LRIG_PILES_CHOOSE` | 0 | 0 |  | 対戦相手が分けた2つの束のどちらを見るかを効果使用者が選ぶ（O-307 の2段目） |
| `INTERNAL_LRIG_UNDER_TRASH_SELECTED` | 0 | 0 |  |  |
| `INTERNAL_LTOCT_APPLY` | 0 | 0 |  | 公開カードのうち相手が選んだ分をトラッシュへ、残りを手札へ |
| `INTERNAL_MAGIC_BOX_REVEAL` | 0 | 0 |  | 旧payload無しは従来互換で全MBを処理。内部actionは選ばれたゾーンだけを処理する。 |
| `INTERNAL_MAGIC_BOX_TO_HAND` | 0 | 0 |  |  |
| `INTERNAL_MARK_CHOICE_TAKEN` | 0 | 0 |  | `CHOOSE{noRepeat}`（「まだ選んでいないもの１つを選ぶ」）で |
| `INTERNAL_MARK_PUPPET` | 0 | 0 |  | 選んだゾーンに置いたシグニを傀儡状態にする |
| `INTERNAL_MARK_REVEALED_FROM_HAND` | 0 | 0 |  | 手札公開の記録（applyDirectAction経由で選択カードごとに呼ばれる） |
| `INTERNAL_MARK_REVEALED_NAMED` | 0 | 0 |  | 手札公開の記録（applyDirectAction経由で選択カードごとに呼ばれる） BattleScreenが hand_revealed_just を検出してON_REVEALED_FROM_HANDトリガーを発火しクリアする |
| `INTERNAL_MB_FRONT_OF_ATTACKER_DO` | 0 | 0 |  | 正面の【マジックボックス】を表向きにしてトラッシュへ置き、ライフバーストの有無が揃えばアタックを無効にする |
| `INTERNAL_MOVE_TO_BEAT` | 0 | 0 |  | 選択シグニをビートゾーンへ移動（TRASH_SIGNI_TO_BEAT の後段） |
| `INTERNAL_MOVE_TO_ZONE` | 0 | 0 |  |  |
| `INTERNAL_NEGATE_ABILITY` | 0 | 0 |  | 選択シグニの能力を無効化 |
| `INTERNAL_NEGATE_ABILITY_PAID` | 0 | 0 |  | 選んだカードをトラッシュに置く（能力は何もしない） |
| `INTERNAL_NEGATE_ABILITY_PAY` | 0 | 0 |  | 下に置いてあるカードから、置くカードを持ち主が選ぶ（ちょうどの枚数なら選ばない） |
| `INTERNAL_ODC_COLOR_CHECK` | 0 | 0 |  | 色宣言後、lastProcessedCards[0]の色を確認してペナルティ適用 |
| `INTERNAL_OPEN_MB_DO` | 0 | 0 |  | MB表向き確定後のトラッシュ移動 |
| `INTERNAL_OPP_DECK_TOP_PLACE` | 0 | 0 |  | 相手トラッシュの札を `revealed` の順（先頭＝一番上）で相手デッキの一番上へ置く |
| `INTERNAL_OPP_DECK_TOP_TO_BOTTOM` | 0 | 0 |  |  |
| `INTERNAL_OPP_DECK_TRASH_N` | 0 | 0 |  | 相手デッキの上からN枚をトラッシュ |
| `INTERNAL_OPP_ENERGY_TO_TRASH` | 0 | 0 |  |  |
| `INTERNAL_OPP_FIELD_TO_ENERGY` | 0 | 0 |  | lastProcessedCards[0]を相手フィールドからエナゾーンへ移動 |
| `INTERNAL_OPP_HAND_TO_DECK_BOTTOM_N` | 0 | 0 |  | 選択した相手手札をデッキ下へ |
| `INTERNAL_OPP_HAND_TO_DECK_TOP` | 0 | 0 |  |  |
| `INTERNAL_OPP_LRIG_DECK_TO_LRIG_TRASH_APPLY` | 0 | 0 |  |  |
| `INTERNAL_OPP_LRIG_UNDER_TRASHED` | 0 | 0 |  | 上で選んだ相手ルリグ下のカードを、相手のルリグトラッシュへ移す。 |
| `INTERNAL_OPP_ORDERS_DECK_TOP` | 0 | 0 |  | 選ばれた相手トラッシュの札の置く順番を対戦相手に選ばせる（2枚のときだけ対話） |
| `INTERNAL_OPP_PAY_COST` | 0 | 0 |  |  |
| `INTERNAL_OPP_REVEAL_ARTS_PIECE_WHITELIST_APPLY` | 0 | 0 |  |  |
| `INTERNAL_OPP_SIGNI_TO_DECK_SHUFFLE` | 0 | 0 |  |  |
| `INTERNAL_OPP_SIGNI_TO_TRAP` | 0 | 0 |  | 選択した相手シグニをトラップゾーンへ |
| `INTERNAL_OPP_SKIP_COST` | 0 | 0 |  |  |
| `INTERNAL_OPP_SPELL_TO_TRASH` | 0 | 0 |  | 使用しなかった公開スペルを対戦相手のトラッシュへ（WX04-015） |
| `INTERNAL_OPP_TRASH_TO_DECK_TOP` | 0 | 0 |  |  |
| `INTERNAL_OPP_TRASH_UNDER_SIGNI_ZONE` | 0 | 0 |  | stub.value=置くカード、stub.count=ゾーン番号 |
| `INTERNAL_OTEC_MOVE_SELECTED` | 0 | 0 |  | applyDirectActionのdefault経由で呼ばれ、lastProcessedCards[0]を移動 |
| `INTERNAL_OTEC_SELECT` | 0 | 0 |  | エナゾーンから特定クラスのカードを選択してトラッシュ/手札へ |
| `INTERNAL_PAY_BEAT_SIGNI` | 0 | 0 |  |  |
| `INTERNAL_PAY_CHARM_PICK` | 0 | 0 |  | 🆕2026-09-29（報告 08499934 の同型）＝どの【チャーム】を置くかを選ばせる（選ぶ余地が無ければ従来どおり左から）。 |
| `INTERNAL_PAY_CHARM_TRASH` | 0 | 0 |  | 🆕2026-09-29（報告 08499934 の同型）＝どの【チャーム】を置くかを選ばせる（選ぶ余地が無ければ従来どおり左から）。 |
| `INTERNAL_PAY_CHARM_TRASH_VARIABLE` | 0 | 0 |  | 🆕2026-09-29（報告 08499934 の同型）＝どの【チャーム】を置くかを選ばせる（選ぶ余地が無ければ従来どおり左から）。 |
| `INTERNAL_PAY_EXCEED` | 0 | 0 |  |  |
| `INTERNAL_PAY_LRIG_DOWN` | 0 | 0 |  |  |
| `INTERNAL_PAY_LRIG_DOWN_VARIABLE` | 0 | 0 |  |  |
| `INTERNAL_PAY_QUEUED_ADDITIONAL` | 0 | 0 |  | 効果で使うスペルの使用時の追加コストを払い、モード・対象の宣言へ進む（`effectUseGate.ts`） |
| `INTERNAL_PAY_REMOVE_OPP_VIRUS` | 0 | 0 |  |  |
| `INTERNAL_PAY_TRASH_ARTS_FROM_LRIG_DECK` | 0 | 0 |  |  |
| `INTERNAL_PDTUW_PLACE` | 0 | 0 |  | あなたの＜ウェポン＞のシグニ1体を対象とし、デッキの一番上のカードをそれの下に置く |
| `INTERNAL_PICK_FOR_DECK_BOTTOM` | 0 | 0 |  | 選んだカードの行き先を画面に出すための印（動かすのは続きの処理） |
| `INTERNAL_PICK_FOR_ENERGY` | 0 | 0 |  | 選んだカードの行き先を画面に出すための印（動かすのは続きの処理） |
| `INTERNAL_PICK_FOR_HAND` | 0 | 0 |  | 選んだカードの行き先を画面に出すための印（動かすのは続きの処理） |
| `INTERNAL_PICK_SIGNI_ZONE_CARD` | 0 | 0 |  |  |
| `INTERNAL_PICK_TO_ENERGY` | 0 | 0 |  | 公開中のカード（stub.value）をデッキ/トラッシュからエナゾーンへ（handOrEnergy のエナ分岐）。 |
| `INTERNAL_PICK_TO_HAND` | 0 | 0 |  | 公開中のカード（stub.value）をデッキ/トラッシュ/エナから手札へ（handOrField の手札分岐）。 |
| `INTERNAL_PICK_TO_TRAP` | 0 | 0 |  |  |
| `INTERNAL_PIN_LEVEL` | 0 | 0 |  | その札を選んだレベルとして扱う（この効果の終わりまで） |
| `INTERNAL_PLACE_FACING_SAME_POWER` | 0 | 0 |  | ═══ PLACE_TRASH_SIGNI_FACING_SAME_POWER（§6.4 O-32・`WXDi-CP01-024-E1`）═══ 「あなたのトラッシュから**対戦相手の場にあるシグニ１体と同じパワー**の＜X＞のシグニを１… |
| `INTERNAL_PLACE_LRIG_UNDER_CENTER` | 0 | 0 |  | ルリグトラッシュから選択ルリグをセンタールリグ下に配置 |
| `INTERNAL_PLACE_PUPPET` | 0 | 0 |  | 選択した相手トラッシュのシグニ1枚を、傀儡状態で自分の空きゾーンに出す（applyDirectActionが1枚ずつ呼ぶ） |
| `INTERNAL_PLACE_SELECTED_LRIG_ON_TOP` | 0 | 0 |  | 選んだルリグをルリグデッキからセンタールリグの上に置く |
| `INTERNAL_PLACE_SELF_UNDER_SIGNI` | 0 | 0 |  | 自シグニを選択シグニのスタック下に移動。 |
| `INTERNAL_PLACE_SUMMONED_RESONAS` | 0 | 0 |  | 選ばれたレゾナを1枚ずつ空きゾーンへ置く（§6.4 O-5）。 |
| `INTERNAL_PMBTSL_APPLY` | 0 | 0 |  |  |
| `INTERNAL_PMOP_APPLY` | 0 | 0 |  |  |
| `INTERNAL_POWER_MOD_ALL_OPP` | 0 | 0 |  | 全相手シグニへのパワー修正 |
| `INTERNAL_POWER_MOD_OPP_ONE` | 0 | 0 |  | 相手の1体にパワー修正 |
| `INTERNAL_PTFR_CHOOSE_ZONE` | 0 | 0 |  | PLACE_TRAP_FROM_REVEALED用のゾーン選択 |
| `INTERNAL_PTSUAW_CHOSEN` | 0 | 0 |  | 選んだ＜ウェポン＞の下に、トラッシュのシグニを1枚ずつ置く |
| `INTERNAL_PTSUAW_PLACE` | 0 | 0 |  | ウェポン下シグニ配置の実行（value＝"置き先,残りの置き先…"＝残りがあれば次の＜ウェポン＞へ） |
| `INTERNAL_REMOVE_MIKOMIKO_GUARD_N` | 0 | 0 |  |  |
| `INTERNAL_REMOVE_SIGNI_ZONE` | 0 | 0 |  | 選択したゾーンを削除してシグニをトラッシュへ |
| `INTERNAL_REMOVE_VIRUS_AT_ZONE` | 0 | 0 |  |  |
| `INTERNAL_REMOVE_VIRUS_CHOICE` | 0 | 0 |  | N個ウイルスを除去（effectExecutorのREMOVE_VIRUS+IS_MY_TURNハンドラから使用） |
| `INTERNAL_REMOVE_VIRUS_N` | 0 | 0 |  |  |
| `INTERNAL_REORDER_LIFE_APPLY` | 0 | 0 |  | N枚のライフをトラッシュに置き、デッキ上からN枚をライフに追加 |
| `INTERNAL_REORDER_REMAINDER` | 0 | 0 |  | 公開してピックしなかった残りを |
| `INTERNAL_REPOSITION_MOVE` | 0 | 0 |  | 選択シグニを空きゾーンへ移動（後方互換） |
| `INTERNAL_REPOSITION_TO_ZONE` | 0 | 0 |  | 選択シグニを指定ゾーンへ移動（SIGNI_REPOSITIONの後半） |
| `INTERNAL_RESOLVE_PILES` | 0 | 0 |  |  |
| `INTERNAL_RESONATOR_FINISH` | 0 | 0 |  | コストを払い、《レゾネーター》をレゾナとして場に出す |
| `INTERNAL_RESONATOR_PICK2` | 0 | 0 |  | 除外するシグニの2枚目を選ぶ |
| `INTERNAL_RESTORE_ABILITY_SOURCE` | 0 | 0 |  | 別カードの能力を発動し終えたので、残りの手順は元の効果として解決する |
| `INTERNAL_RETURN_ACCED_CARDS_TO_HAND` | 0 | 0 |  |  |
| `INTERNAL_RETURN_LRIG_TO_DECK` | 0 | 0 |  | ルリグトラッシュの最初のルリグをlrig_deckへ移動 |
| `INTERNAL_RETURN_SELECTED_TRAP` | 0 | 0 |  |  |
| `INTERNAL_REVEAL_OPP_FACEDOWN_ONE` | 0 | 0 |  | 対戦相手のルリグゾーンにある裏向きのカード1枚を対象とし、それを公開する。シグニならトラッシュに置き、スペルなら次の対戦相手のターンの間、それと同じカード名のスペルの使用コストは《無×2》増える |
| `INTERNAL_RIDE_ON_APPLY` | 0 | 0 |  |  |
| `INTERNAL_RV_BATCH_TRANSFER` | 0 | 0 |  | N個ウイルス除去 + トラッシュからシグニN枚を手札へ（WX15-028型） |
| `INTERNAL_SDWT_DO` | 0 | 0 |  | シグニトラッシュ+ダメージ無効実行 |
| `INTERNAL_SEED_FROM_DECK` | 0 | 0 |  | SEARCHで選択したカードをデッキから取り出してゾーン選択 |
| `INTERNAL_SEED_TO_HAND_THEN_DECK_TOP` | 0 | 0 |  | 指定ゾーンのシードを手札に加えてデッキ上をシード設置 |
| `INTERNAL_SEEDS_PLACE_LOOP` | 0 | 0 |  | 選択した【シード】候補を1枚ずつ順次設置する。残りは CHOOSE の continuation に積んで |
| `INTERNAL_SELECT_COLOR` | 0 | 0 |  |  |
| `INTERNAL_SELF_MILL_TOP_APPLY` | 0 | 0 |  |  |
| `INTERNAL_SELF_MILL_TOP_SKIP` | 0 | 0 |  |  |
| `INTERNAL_SELF_TO_ACCE_OF_TRIGGER` | 0 | 0 |  |  |
| `INTERNAL_SET_DECLARED_COLOR` | 0 | 0 |  |  |
| `INTERNAL_SET_GATE` | 0 | 0 |  |  |
| `INTERNAL_SET_LAST_PROCESSED_COUNT` | 0 | 0 |  |  |
| `INTERNAL_SET_LEVEL_RANGE` | 0 | 0 |  |  |
| `INTERNAL_SET_MAGIC_BOX` | 0 | 0 |  | ゾーン確定後の実設置処理 |
| `INTERNAL_SET_OPP_DECLARED_COLOR` | 0 | 0 |  |  |
| `INTERNAL_SET_OPTIONAL_EFFECT_TAKEN` | 0 | 0 |  |  |
| `INTERNAL_SET_OWN_GATE` | 0 | 0 |  |  |
| `INTERNAL_SET_SEED` | 0 | 0 |  | 指定ゾーンにシード設置。設置カードは stub.seedCards[0]（複数枚設置の順次配置）優先、なければ lastProcessedCards[0]。 |
| `INTERNAL_SET_SOUL_FROM_LRIG_TRASH_RESULT` | 0 | 0 |  | ルリグトラッシュ選択後ソウル付与 |
| `INTERNAL_SET_TRAP` | 0 | 0 |  | ゾーン番号をstub.valueで受け取りトラップ設置 手札の1枚を指定ゾーンへ【トラップ】として置く（`lastProcessedCards[0]` を使う）。 |
| `INTERNAL_SIGNI_UNDER_WEAPON` | 0 | 0 |  | 選択シグニを＜ウェポン＞の下に配置 |
| `INTERNAL_SIGNI_ZONE_CARD_TO_HAND` | 0 | 0 |  |  |
| `INTERNAL_SKIP_OPTIONAL_ACTION` | 0 | 0 |  | 任意の全件処理（手札全公開／手札・エナ全トラッシュ）の非実行枝。 直前効果の記録を持ち越さず、後続 LAST_PROCESSED_* 条件を確実に不成立にする。 |
| `INTERNAL_SNC_AFTER_SEARCH` | 0 | 0 |  | SEARCHで非選択→trash済み、選択カードはまだdeckに残っている |
| `INTERNAL_SNC_MOVE_TO_ENERGY` | 0 | 0 |  | 指定カードをデッキからエナゾーンへ |
| `INTERNAL_SNC_MOVE_TO_HAND` | 0 | 0 |  | 指定カードをデッキから手札へ |
| `INTERNAL_SONG_FRAGMENT` | 0 | 0 |  | SELECT_TARGETで選択されたカードで歌のカケラ発動 |
| `INTERNAL_SPLIT_REVEALED` | 0 | 0 |  | INTERNAL_SPLIT_REVEALED（タスク12(lix)）: 公開してピックしなかった残りを「好きな枚数をデッキの一番下・ 残りを一番上」へ振り分けさせる。カードは resumeSearch が既にデッキから抜いてあるので、 … |
| `INTERNAL_STUTO_SELECT_OTHERS` | 0 | 0 |  |  |
| `INTERNAL_STUTO_TRASH_SELECTED` | 0 | 0 |  |  |
| `INTERNAL_STUTO_TRASH_SELF` | 0 | 0 |  |  |
| `INTERNAL_TOSFC_AFTER_SELECT` | 0 | 0 |  | 選択後にバウンスかトラッシュを選択 |
| `INTERNAL_TOSFC_BOUNCE` | 0 | 0 |  | 選択した相手シグニをバウンス |
| `INTERNAL_TOSFC_TRASH` | 0 | 0 |  | 選択した相手シグニをトラッシュ |
| `INTERNAL_TOSO_AFTER_SELECT` | 0 | 0 |  | 選択後、対戦相手の手札が2枚未満なら強制でデッキ下へ。 |
| `INTERNAL_TOSO_TO_DECK` | 0 | 0 |  | 選択した相手シグニをデッキの一番下へ |
| `INTERNAL_TRAP_TRASH_PICKED` | 0 | 0 |  | 選んだ【トラップ】をトラッシュに置く |
| `INTERNAL_TRASH_CARD` | 0 | 0 |  | 手札からスペルを選んでトラッシュへ |
| `INTERNAL_TRASH_CLASS_SPLIT` | 0 | 0 |  | 対象にしたカードの中から1枚まで手札に加え、残りをエナゾーンに置く |
| `INTERNAL_TRASH_FIELD_TRAP_COST` | 0 | 0 |  | 候補提示／INTERNAL_TRASH_SELECTED_FIELD_TRAP_COST: 選択済み1枚の移動。 |
| `INTERNAL_TRASH_OWN_KEY` | 0 | 0 |  |  |
| `INTERNAL_TRASH_SEARCHED_CARD` | 0 | 0 |  | `USE_SEARCHED_SPELL_OR_TRASH` の「使わない」枝。 |
| `INTERNAL_TRASH_SELECTED_ARTS_FROM_LRIG_DECK` | 0 | 0 |  |  |
| `INTERNAL_TRASH_SELECTED_FIELD_TRAP_COST` | 0 | 0 |  |  |
| `INTERNAL_TRASH_SELECTED_TRAP` | 0 | 0 |  |  |
| `INTERNAL_TRASH_SIGNI_TO_HAND` | 0 | 0 |  | トラッシュからシグニ1枚を手札へ（CONDITIONAL_MULTI_CHOOSE系） |
| `INTERNAL_TRASH_TO_ENERGY` | 0 | 0 |  | TRASHED_CARD_TO_HAND_OR_ENERGY → エナ選択後処理 |
| `INTERNAL_TRASH_TO_HAND` | 0 | 0 |  | TRASHED_CARD_TO_HAND_OR_ENERGY → 手札選択後処理 |
| `INTERNAL_TRASH_TO_LIFE` | 0 | 0 |  |  |
| `INTERNAL_TRASH_TRAP_AT_ZONE` | 0 | 0 |  |  |
| `INTERNAL_TRASH_UNDER_SIGNI` | 0 | 0 |  | シグニ下カードをトラッシュへ移動 |
| `INTERNAL_TRASHED_PICK_HAND_OR_FIELD` | 0 | 0 |  | 上の選択結果（lastProcessedCards）を1枚ずつ手札／場へ振り分ける。 |
| `INTERNAL_TRASHED_PICK_HAND_OR_FIELD_REST` | 0 | 0 |  |  |
| `INTERNAL_TRASHED_TO_ENERGY` | 0 | 0 |  |  |
| `INTERNAL_TRASHED_TO_HAND` | 0 | 0 |  |  |
| `INTERNAL_TSU_CHOOSE_ZONE` | 0 | 0 |  | 選択トラッシュシグニをどのフィールドシグニの下に置くか選択 |
| `INTERNAL_TSU_DO_PLACE` | 0 | 0 |  | トラッシュ→フィールド下配置実行、残りがあれば継続 |
| `INTERNAL_TTH_APPLY` | 0 | 0 |  | TRAP_TO_HAND選択完了後の適用 |
| `INTERNAL_TUSP_APPLY` | 0 | 0 |  |  |
| `INTERNAL_TUSP_TRASH` | 0 | 0 |  |  |
| `INTERNAL_UNKNOWN_NESTED_SKIP` | 0 | 0 |  |  |
| `INTERNAL_UNKNOWN_NESTED_TRASH` | 0 | 0 |  |  |
| `INTERNAL_USE_OPP_SPELL_FREE` | 0 | 0 |  | 公開した相手スペルをコストなし・限定条件無視で使用し、使用後は相手トラッシュへ（WX04-015） |
| `INTERNAL_USE_SEARCHED_SPELL` | 0 | 0 |  | `USE_SEARCHED_SPELL_OR_TRASH` の「使う」枝。 |
| `INTERNAL_WD007_APPLY` | 0 | 0 |  | 選択した対象に能力を付与し、ベットしていれば1回繰り返す |
| `INTERNAL_WD007_GRANT` | 0 | 0 |  | 対象のシグニ1体を選ぶ。 |
| `LEVEL_BASED_CONDITIONAL` | 0 | 0 |  | 公開したシグニのレベルN枚だけ手札を捨てる |
| `LIFE_CLOTH_LOOK_TRASH_REFILL` | 0 | 0 |  | 全ライフクロスを見て好きな枚数トラッシュ→同数デッキ上から補充（WX05-010） |
| `LOOK_TOP_BOTTOM` | 0 | 0 |  | デッキ上1枚とデッキ下1枚を確認 |
| `LRIG_GAIN_ABILITY` | 0 | 0 |  | ルリグシステム（未実装残） |
| `LRIG_LEVEL_RESTRICT` | 0 | 0 |  | その他ゾーン/レベル/フェイズ制限 |
| `LRIG_ZONE_RESTRICT` | 0 | 0 |  | その他ゾーン/レベル/フェイズ制限 |
| `MOVE_LRIG_TRASH_UNDER` | 0 | 0 |  | ルリグトラッシュからルリグをセンタールリグの下に置き、白/黒アーツをルリグデッキへ |
| `MULTI_ACCE_FROM_HAND` | 0 | 0 |  | このカード自身を自分のシグニに【アクセ】として付ける（手札発が大半だが、   🆕§5.0 実装キュー 第221バッチ＝`WX16-074-E1`「このカードを**エナゾーンから**…【アクセ】にする」も   同じ parser catc… |
| `NEGATE_ABILITY` | 0 | 0 |  | 対象にしたシグニの能力を失わせる |
| `NEGATE_SPELL` | 0 | 0 |  | コスト合計5以下のスペルを打ち消す（WX11-017 ブルー・パニッシュ） |
| `NON_LRIG_TO_LRIG_TRASH` | 0 | 0 |  | ルリグデッキにカードを追加（非ルリグをルリグトラッシュへ） |
| `OPP_DECK_REVEAL_UNTIL` | 0 | 0 |  | デッキを条件が満たされるまで公開する 🆕**§5.3 `O-60` 第75バッチ（2026-09-05）＝停止条件も公開札の行き先も payload（`deckRevealUntil`）で受け取る。** 🔴旧実装は効果元の **カード… |
| `OPP_DECLARE_CHOICE` | 0 | 0 |  | 対戦相手が《色》を宣言する（ウリス系のエクシード）。 |
| `OPP_DECLARE_COLOR_COND_ENERGY_TRASH` | 0 | 0 |  | 相手が宣言した色に応じてエナをトラッシュ（相手の宣言が必要→スキップ） 色を宣言し、エナから宣言色のカードを任意でトラッシュ |
| `OPP_DIRECT_ATTACK_NEGATE_PAY` | 0 | 0 |  | ＜美巧＞捨て選択の後続。エナ（costColors）を支払い、 |
| `OPP_DISCARD_OR_PAY_ENERGY` | 0 | 0 |  | アタックフェイズ開始時、対戦相手は《無》を支払うか手札を1枚捨てる |
| `OPP_ENERGY_OR_DISCARD_CONDITION` | 0 | 0 |  | 相手はエナゾーンかトラッシュか選択 |
| `OPP_LRIG_LOSE_ABILITY` | 0 | 0 |  | 相手ターンの場合、ターン終了時まで相手センタールリグは能力を失う（WX20-003） |
| `OPP_MAIN_PHASE_LIMIT_DOWN` | 0 | 0 |  | 次の相手メインフェイズの間、センタールリグのリミット-2 |
| `OPP_PUNISHER_CHOICE` | 0 | 0 |  | 相手が3択（手札2捨て/エナ3トラッシュ/シグニ1トラッシュ）を選ぶ（WXK05-001【出】） |
| `OPP_RETURN_HAND_ON_SELF_BANISH` | 0 | 0 |  | バニッシュされたとき、対戦相手は手札を1枚デッキの一番上に置く |
| `OPP_SIGNI_ATTACK_COST` | 0 | 0 |  | ターン終了時まで、相手シグニのアタックに《無》×2コスト |
| `OPP_SIGNI_TO_DECK_NTH` | 0 | 0 |  | 相手シグニをデッキのN番目に挿入 |
| `OPTIONAL_DISCARD_GUARD` | 0 | 0 |  | 手札から任意カードを捨ててガード可能フラグを設定 |
| `OPTIONAL_RETURN_TO_LRIG_DECK` | 0 | 0 |  | 任意コストを支払ってルリグトラッシュからルリグをルリグデッキに戻す |
| `OPTIONAL_TRADE_GUARD_SIGNI` | 0 | 0 |  |  |
| `PLACE_ACCE_SIGNI_TO_ENERGY` | 0 | 0 |  | アクセカードをエナゾーンへ |
| `PLACE_FACEDOWN_SIGNI` | 0 | 0 |  | SEARCH で選んだ1枚（lastProcessedCards[0]）を置くシグニゾーンを選ぶ（空いているゾーンを先に並べる）。 |
| `PLACE_FACEDOWN_SIGNI_AT` | 0 | 0 |  | 選んだゾーンへ裏向きで置き、見た残りを好きな順番でデッキの一番下へ。 |
| `PLACE_SEED_FROM_REVEALED` | 0 | 0 |  | デッキ上4枚を見て1枚を【シード】として設置 |
| `PLACE_SEEDS_FROM_REVEALED` | 0 | 0 |  | デッキ上4枚を見て stub.value 枚まで【シード】設置（WXK04-010 アンコール・シード）。 |
| `PLACE_VIRUS_TO_2` | 0 | 0 |  | 相手の場のウィルス合計が2になるようにウィルスを置く（WX19-045） |
| `PLAY_FREE` | 0 | 0 |  | この方法で処理したカードをコストを支払わずに使用する |
| `PLAY_SPELL_FROM_HAND` | 0 | 0 |  |  |
| `PLAY_SPELL_FROM_HAND_FREE` | 0 | 0 |  |  |
| `POWER_EQUAL_TO_SELF_POWER` | 0 | 0 |  | 自シグニのパワーに等しく相手シグニのパワーを設定 |
| `POWER_MINUS_PER_OWN_LEVEL` | 0 | 0 |  | このシグニのレベル×2000だけ対戦相手シグニのパワーを下げる |
| `POWER_MOD_ON_FRONT_PLACE` | 0 | 0 |  | 正面に配置された相手シグニに任意で-3000 |
| `PRDI035_APPLY_PARADISE` | 0 | 0 |  | PR-Di035 OPEN DREAM LAND! 色分岐（アタックフェイズ開始時に評価）。 |
| `PREVENT_ALL_SIGNI_POWER_MINUS_BY_OPP` | 0 | 0 |  | 全シグニの相手パワーマイナス防止（effectEngineで動的処理） |
| `PREVENT_ATTACK_UNTIL_OPP_ATTACK_PHASE` | 0 | 0 |  | 次の相手ATKフェイズ開始時、このシグニはアタック不可 |
| `PREVENT_BOUNCE_AND_DOWN_BY_OPP` | 0 | 0 |  |  |
| `PREVENT_DAMAGE_UNTIL_OPP_TURN_END` | 0 | 0 |  | 期間つき版は `PREVENT_DAMAGE{scope:'LRIG'}` へ移行済み（続き492）。旧 id は手パッチ JSON 互換で残す。 |
| `PREVENT_LRIG_DAMAGE_THIS_TURN` | 0 | 0 |  | このターンのルリグダメージ無効：ownerState に prevent_lrig_damage フラグをセット |
| `PREVENT_LRIG_DAMAGE_UNTIL_NEXT_TURN` | 0 | 0 |  | 期間つき版は `PREVENT_DAMAGE{scope:'LRIG'}` へ移行済み（続き492）。旧 id は手パッチ JSON 互換で残す。 |
| `PREVENT_NEXT_DAMAGE` | 0 | 0 |  |  |
| `PREVENT_NEXT_DAMAGE_THIS_TURN` | 0 | 0 |  |  |
| `PREVENT_OPP_GUARD_THIS_TURN` | 0 | 0 |  | このターン相手はガードできない（追加コストを払えば可能な語彙とは分離） |
| `PREVENT_SELF_DOWN_BY_OPP` | 0 | 0 |  | PREVENT_SIGNI_DOWN_BY_OPP_ALL / PREVENT_SELF_DOWN_BY_OPP / PREVENT_SIGNI_DOWN_BY_OPP: 相手によるシグニダウン防止 |
| `REACTIVE_POWER_UP` | 0 | 0 |  | あなたの効果で相手シグニのパワーが減ったとき、その分だけ自シグニのパワーを上げる |
| `REDUCE_LRIG_ATTACK_LIMIT` | 0 | 0 |  |  |
| `REMOVE_OPP_MULTI_ENA` | 0 | 0 |  | OPP_TRASH_TO_DECK_TOP は line 1211 の handler で処理済み（dead code 削除） この2 id は parser から生成されず、生成されれば原文の「能力を失う」と食い違ってエナをトラッシュす… |
| `REMOVE_OPP_MULTI_ENA_ONLY` | 0 | 0 |  | OPP_TRASH_TO_DECK_TOP は line 1211 の handler で処理済み（dead code 削除） この2 id は parser から生成されず、生成されれば原文の「能力を失う」と食い違ってエナをトラッシュす… |
| `REORDER_LIFE_CLOTHS` | 0 | 0 |  | ライフクロスを好きな枚数トラッシュに置き同数デッキ上から補充し並び替え |
| `REPEAT_EFFECT` | 0 | 0 |  | REPEAT_N_TIMES / REPEAT_EFFECT（§6.4 O-32 で本体は撤去） 🔴**旧実装はカード全文の regex を読んで自分でN回ぶん実行する O-20 クラスの受け皿**だった＝   `SEQUENCE` の… |
| `REPEAT_N_TIMES` | 0 | 0 |  | REPEAT_N_TIMES / REPEAT_EFFECT（§6.4 O-32 で本体は撤去） 🔴**旧実装はカード全文の regex を読んで自分でN回ぶん実行する O-20 クラスの受け皿**だった＝   `SEQUENCE` の… |
| `RESOLVE_EXTRA_ATTACK_PHASE_START` | 0 | 0 |  | 追加したアタックフェイズの開始時本文を1件取り出して実行する。 |
| `RESOLVE_FACEDOWN_FLIP` | 0 | 0 |  | 次の自メインフェイズ開始時、裏向きカードを表向きにするか選ぶ（合成トリガーから発火）。 |
| `RESOLVE_FACEDOWN_RELEASE_PAYMENT` | 0 | 0 |  | 上の予約を各アタックフェイズ開始時に問う合成トリガー。 |
| `RESOLVE_NEXT_OPP_ATTACK_PHASE_EFFECT` | 0 | 0 |  | 「次の対戦相手のアタックフェイズ開始時、〜」の本文を |
| `RESOLVE_NEXT_OPP_TURN_END_EFFECT` | 0 | 0 |  | 「次の対戦相手のターン終了時、〜」の本文を |
| `RESOLVE_OPP_ATTACK_FACEDOWN_FLIPS` | 0 | 0 |  | 次の対戦相手アタックフェイズ開始時の合成トリガー。 |
| `RESOLVE_OWN_TURN_END_EFFECT` | 0 | 0 |  | 「次の**あなたの**ターン終了時、〜」の本文を1件取り出して実行する。 |
| `RETURN_ANGEL_SIGNI_TO_DECK` | 0 | 0 |  | トラッシュから天使シグニ7枚をデッキ下に置く（WX06-001 タウィル＝フィーラ E2） |
| `RETURN_UNIQUE_ANGEL_SIGNI_TO_DECK` | 0 | 0 |  | トラッシュから名前の異なる天使シグニ7枚をデッキ下に置く（WX06-001 E3） |
| `REVEAL` | 0 | 0 |  | デッキ上を公開（名前ログ） |
| `REVEAL_SECOND_PICK_ENERGY` | 0 | 0 |  | 2段階ピックの2段目。1段目で公開した残りのうち、 |
| `REVEAL_TOP_LEVEL_ROUTE` | 0 | 0 |  | デッキの一番上を公開しシグニのレベル別効果を実行（WX12-CB02） |
| `REVEALED_SIGNI_TO_FIELD_REST_TRASH` | 0 | 0 |  | 公開したシグニをフィールドに出し、残りをトラッシュ |
| `SELECT_NO_COMMON_COLOR` | 0 | 0 |  | 共通色なしを選択（ログのみ） WX22-050 エンジェル・アウェイク |
| `SELECT_OTHER_SIGNI` | 0 | 0 |  | ソース以外のシグニを選択 |
| `SELF_CRASH_TO_TRASH_AND_REFILL` | 0 | 0 |  | この方法でチェックゾーンに置かれたカードがエナゾーンに置かれる場合、代わりにそれをトラッシュへ置きデッキの一番上のカードをライフクロスに加える |
| `SELF_TRASH_UNLESS_TRASH_OTHERS` | 0 | 0 |  | 他の＜原子＞2体をトラッシュしないかぎり自分をトラッシュ（WXK10-039【出】） |
| `SET_DECLARED_NUMBER` | 0 | 0 |  | DECLARE_NUMBER の宣言値を PlayerState に格納する。 🔴**2026-08-22（§6.4 O-41）まで `declared_guard_restrict_level` へ書いており、宣言しただけで   「対… |
| `SET_DECLARED_NUMBER_PLAIN` | 0 | 0 |  |  |
| `SET_DECLARED_PARITY` | 0 | 0 |  |  |
| `SHUFFLE_DECK_POWER_HALF` | 0 | 0 |  | シャッフル後に全シグニのパワーを半減 |
| `SHUFFLE_REMAINDER_INTO_DECK` | 0 | 0 |  | 「残りをデッキに加えてシャッフルする」 |
| `SIGNI_GRANT_QUOTED_CONSTANT_ABILITY` | 0 | 0 |  | 引用【常】能力の付与（**構造化できなかったときの残余**）。 |
| `SIGNI_SERVANT_ZERO` | 0 | 0 |  | ALL_OPP_SIGNI_SERVANT_ZERO / MAKE_SERVANT_ZERO / MAKE_MULTI_SERVANT_ZERO / SIGNI_SERVANT_ZERO: 対象シグニをサーバントZERO（WXDi-P07… |
| `SPELL_COST_REDUCTION_BY_TRASH_COUNT` | 0 | 0 |  |  |
| `SUMMON_FROM_ENERGY` | 0 | 0 |  | 🆕**§5.3 `O-60` 第35バッチ（2026-09-03）＝レベル制限は payload（`summonFromEnergy.maxLevel`）で受け取る。** 🔴旧実装は `card.EffectText` に `/レベル… |
| `SUMMON_FROM_TRASH_TO_HAND_BLACK` | 0 | 0 |  | あなたのトラッシュから黒のシグニ1枚を手札に加える |
| `SUPPRESS_OPP_SIGNI_ABILITIES` | 0 | 0 |  | 相手フィールドの全シグニの能力を消去 |
| `SWAP_OPTIONAL` | 0 | 0 |  |  |
| `TARGET_AND_DISCARD_HAND` | 0 | 0 |  | 手札を捨てて対戦相手シグニを対象とする効果（スタンドアロン時：手札1枚捨て+相手シグニをlastProcessedCardsへ） |
| `TARGET_OPP_SIGNI_ONLY` | 0 | 0 |  | 「対戦相手のシグニ１体を対象とする。対戦相手は手札を２枚捨てないかぎり、それをデッキの一番下に置く。」 |
| `TK3_DISCARD_BY_LEVEL` | 0 | 0 |  | REVEAL_CARDS 確認後、宣言レベルのシグニを相手手札からすべて捨てさせる |
| `TRADE_BANISH_SELF_SIGNI` | 0 | 0 |  | トレード：自シグニ1体をトラッシュに置き、相手シグニ1体をバニッシュ |
| `TRASH` | 0 | 0 |  | この方法で処理したカード（無ければこのカード自身）をトラッシュに置く |
| `TRASH_ALL_CHARMS_DRAW_CHARGE` | 0 | 0 |  | 場の全チャームをトラッシュ→同枚数ドロー+エナチャ |
| `TRASH_ATTACHED_OR_UNDER_CARD` | 0 | 0 |  | シグニに付いているカードまたは下のカード1枚をトラッシュ |
| `TRASH_UNDER_LRIG_CARD` | 0 | 0 |  | センタールリグの下にあるカード1枚をルリグトラッシュに置く |
| `TRASH_UNDER_SPELLS_POWER_MINUS` | 0 | 0 |  | このシグニの下スペルを任意枚数トラッシュ→相手シグニに-5000×枚数（WXDi-P10-040） |
| `UNKNOWN_NESTED` | 0 | 0 |  | 自シグニを任意でトラッシュに置く（そうした場合に後続効果が発動） |
| `USE_CONDITION_ARTS_USED` | 0 | 0 |  | このターンにアーツを使用していた場合、このカードは使用不可 |
| `USE_CONDITION_TEXT` | 0 | 0 |  | ゲームプレイに影響しない説明テキストは無音でスキップ。 ⚠`UNLIMITED_KEYS` は説明テキストではなく**【常】の実効果**だが、読み手は `BattleScreen` の   キーセット可否ゲートと配置先（`hasUnlim… |
| `USE_SPELL_FROM_TRASH` | 0 | 0 |  |  |
| `WEAPON_SIGNI_PREVENT_DOWN` | 0 | 0 |  |  |
| `WEAPON_SIGNI_PROTECT_DOWN` | 0 | 0 |  |  |
| `WEAPON_SIGNI_PROTECTION` | 0 | 0 |  |  |
| `WXK07_043_CHARM_BANISH` | 0 | 0 |  | WXK07-043「羅菌 マグネ」: 対戦相手のAPS開始時、チャームがある場合バニッシュされない（ターン終了まで） |
