/**
 * 🆕**CPU のポリシー**（§5.7 `S-9`・2026-09-19）＝**CPU の判断に使う数値を1つの束にまとめたもの**。
 *
 * ■ なぜ要るか＝`S-5` で `npm run selfplay` は通ったが、**両席とも同じ `cpuTurnAction` が同じ定数を読む**ので、
 *   勝率に出るのは**先攻有利と乱数だけ**だった。⇒ **席ごとに違う数値を当てられる**ようにして初めて
 *   「A より B のほうが強い」が測れる（§5.7 `S-9`）。以降の `S-10`〜`S-18` は**全部この口を通して A/B する**。
 *
 * ■ 規律（§5.6.3 のまま）＝ここにあるのは**数値だけ**。可否の判定も実行も書かない。
 *   🔴**「どう判断するか」の分岐をここへ足さない**＝足すなら「新しい数値（閾値・重み）」の形にする。
 *   分岐を flag で持つと、**どの組み合わせが実際に走ったか**が勝率表から読めなくなる。
 *
 * ■ 既定値の在処＝**ここが唯一の正**。`cpuLookahead.BOARD_WEIGHTS` / `SPELL_GAIN_MIN` /
 *   `cpuBoardEval.CPU_KEEP_GUARDS` は**ここから導出した別名**（既存の import と golden を壊さないために残してある）。
 *   ⚠**値を2か所に書かない**＝片方だけ直すと「画面と自己対戦で違う CPU が動く」になる。
 *
 * ⚠**ポリシーを渡さなければ既定**＝`BattleScreen` は渡さないので、**実機の挙動は1ビットも変わらない**。
 */
// 🔴**型だけの import**＝実行時の依存は `cpuCardStrength` → `cpuPolicy` の一方向（循環しない）。
import type { CardFeatures } from './cpuCardStrength';

/**
 * 🆕§5.7 `S-6` 第2段＝**カードの強さ表の重み**（`cpuCardStrength.WEIGHTS` の実体）。
 * 🔴**`CardFeatures` のキーと1対1**＝特徴量を足したのにここへ入れ忘れると型で落ちる。
 * ⚠`--a-set` では **`strength.` を前に付ける**（`strength.removal=9000`）＝`energy`/`search` が `BoardWeights` と衝突するため。
 */
export type StrengthWeights = Record<keyof CardFeatures, number>;

/**
 * 🆕§5.7 `S-6` 第2段＝**デッキの作戦データ（`S-2`）の足し引き**（`cpuDeckPlan.PLAN_WEIGHTS` の実体）。
 * ⚠`--a-set` では **`plan.` を前に付ける**（`plan.comboFirst=10000`）。
 */
export interface PlanWeights {
  // 🔴2026-09-27＝`keyKeep`・`comboKeep`・`priorityDeploy`・`targetAvoid` は撤去した（`cpuDeckPlan.ts` 冒頭）。
  /** コンボの始動札（相方が手札にある）。 */
  comboFirst: number;
  /** コンボの仕上げ札（始動札が場にある）。 */
  comboThenReady: number;
  /** コンボの仕上げ札を温存（始動札が手札にあって、まだ場にいない）＝**負の値**。 */
  comboThenHold: number;
  /** 🆕§5.7 `S-32`＝**コンボの手が名指しした「選ぶ先」の札**への加点。 */
  targetPrefer: number;
}

/**
 * 盤面の採点の重み（パワー換算）。
 *
 * 🆕🔴📏**§5.7 `S-6` 第3段（2026-09-22）＝1項ずつ 0 にして測った（各 6デッキ × 8シード × 2戦＝96戦）。**
 * | 0 にした項 | 全山合算のライフ差 [95%CI] | 決着した組/48 |
 * |---|---|---|
 * | **全部（`no-board-eval`＝負の対照）** | **-3.60 [-4.44, -2.77]** | 29 |
 * | `openLane` | **-1.44 [-2.11, -0.76]** | 21 |
 * | `fieldPowerScale` | **-0.73 [-1.11, -0.35]** | 15 |
 * | `life` | **-0.46 [-0.83, -0.09]**（ただし**6山中5山は1手も変わらない**） | 4 |
 * | `laneWin` | -0.27 [-0.71, 0.17] | 19 |
 * | `hand` | -0.21 [-0.58, 0.16] | 12 |
 * | `growReady` | -0.06 [-0.19, 0.06] | 0 |
 * | `lrigLevel` | **+0.00 [0.00, 0.00]＝1手も変えない** | 0 |
 * 🔑**読み方**＝単項の和（約 -3.2）が対照（-3.60）にほぼ一致＝**項は加法的に効いていて、単独で支配的な項は無い**。
 * 🔴**勝率で調整できるのは「探索が動かせる量」だけ**＝`openLane`／`fieldPowerScale`（＝`MAIN` の手で変わる）。
 *   `life`・`lrigLevel`・`growReady` は探索が比べる盤面で**値が変わらない**＝定数オフセットになって argmax から消える。
 *   ⚠**アタックまで探索させても `life` は効くようにならない**（`--a-set life=0,searchAttacks=1` vs `searchAttacks=1`
 *   ＝**-0.29 [-0.68, 0.10]＝差なし**・3山が同一手順）＝地平線を伸ばすだけでは解けない（§5.7 `S-35`）。
 */
export interface BoardWeights {
  /**
   * ライフクロス1枚。
   * ⚠📏`S-6` 第3段＝**6山中5山で1手も変えない**（ライフが減るのはアタックの解決で、探索が比べる手では変わらない）。
   */
  life: number;
  /** 手札1枚。 */
  hand: number;
  /** エナ1枚。 */
  energy: number;
  /** 正面が空いている（＝ライフへアタックが通る）シグニ1体。除去の大きな価値はここ。 */
  openLane: number;
  /** 相手の凍結しているシグニ1体（次のアップフェイズに起き上がれない）。 */
  oppFrozen: number;
  /**
   * 🆕§5.7 `S-10`＝**場のシグニの生パワーに掛ける係数**（既定 0.25）。
   * 🔴**1.0 にすると「パワーを上げる効果は必ず満額の得」に戻る**＝旧挙動（`legacy-power`）。
   * 🔑0.25 は `cpuCardStrength.WEIGHTS.powerUp` と同じ値＝**「使う前」と「使った後」で同じ値段にする**のが狙い。
   */
  fieldPowerScale: number;
  /**
   * 🆕§5.7 `S-10`＝**正面とのバトルに勝てているレーン1つ**（`cpuAttackValueOf` の `winBattle`）。
   * 🔑パワーの価値の本体はここ＝**勝敗が反転しないバフは（`fieldPowerScale` のぶんを除いて）0 点**になる。
   * 🔴**`openLane` より小さくする**＝正面が空いている（ライフに通る）ほうが、正面に格上で立っている状態より**常に良い**。
   *   同値にすると「正面を除去する」と「単に格上で立つ」が**同点**になり、**除去の価値が消える**
   *   （2026-09-20 に 3000 で試して golden `§5.7 S-4` が落ちて気付いた＝**除去が決まる盤面と決まらない盤面の差が 450 点**になった）。
   */
  laneWin: number;
  /**
   * 🆕§5.7 `S-18`＝**次のグロウのコストがいま払えるか**（払えるなら加点）。
   * 🔑**なぜ要るか**＝旧の採点は `hand:1500` / `energy:1000` の**線形の枚数**だけで、
   *   「エナを使い切って次のターン何もできない」が1点も映らなかった（`S-16` の探索は**エナチャージを −500 と見て「置かない」を選んだ**＝実測）。
   * ⚠**グロウ先が1枚も無いときは加点しない**（払うものが無い＝この項の対象外）。
   */
  growReady: number;
  /** 🆕§5.7 `S-18`＝**手札が0**（次のターンはドローの2枚だけで動く羽目になる）＝**負の値**を入れる。 */
  handEmpty: number;
  /** 🆕§5.7 `S-18`＝手札に残っている【ガード】1枚（`keepGuards` 枚まで数える）＝守りの札を温存する。 */
  guardKept: number;
  /**
   * 🆕§5.7 `S-18`＝**センタールリグのレベル1つ**（＝リミットと出せるシグニのレベルの上限）。
   * 🔴**これが無いとグロウが「エナを払うだけの損」に見える**＝`S-16` の探索が**グロウしない**を選ぶ（2026-09-20 実測）。
   * ⚠**相手のルリグのレベルも引く**（盤面の採点は差で見る＝先にグロウされたら不利）。
   *
   * 🆕🔴📏**§5.7 `S-6` 第3段（2026-09-22）の ablation＝この重みは「1手も変えない」**＝
   *   `--a-set lrigLevel=0` を 6デッキ × 8シード × 2戦（96戦）に掛けて
   *   **48組すべてが1勝1敗・ライフ差 +0.00 [0.00, 0.00]**＝**2つのポリシーが最初から最後まで同じ手を打った**。
   * 🔑**理由は値の大小ではなく「探索が動かせない量」だから**＝グロウは `GROW` フェイズ（探索の外＝貪欲）で決まり、
   *   `MAIN` の探索が比べる盤面では**ルリグレベルが常に等しい**＝**定数オフセットとして argmax から消える**。
   * ⚠**だからここを A/B で調整しようとしない**（何を入れても勝率は動かない）。
   *   グロウの価値を効かせたいなら**判断が実際に行われる場所**（`cpuGrowReserve`／GROW の候補比較）に書く＝§5.7 `S-35`。
   *   🔑**消していないのは「探索の地平線を伸ばしたときに効き始める」から**（構造を変えたら測り直す）。
   */
  lrigLevel: number;
  /**
   * 🆕§5.7 `S-21`＝**このターンに通るダメージ**（登録票の案①の安い形・既定 0＝従来どおり）。
   *
   * 🔑**なぜ要るか**＝`openLane` は**左右対称**に数えている（自分の空きレーン − 相手の空きレーン）が、
   *   **ターンは対称ではない**＝いまアタックするのは**手番側だけ**。
   *   ⇒ **手番側の空きレーンにだけ上乗せ**する＝「このターンの終端はアタック後」に近づける安い近似。
   * 🔑**これが `S-21` の本命**＝探索が「打たない」を選ぶのは、**盤面へ出す価値が手札1枚より安い**からで、
   *   その差の実体は「出したシグニは**このターンに殃る**」が1点も入っていないこと。
   * 🔑**ダウン・凍結しているシグニは数えない**（殴れない）＝これが【起】の《ダウン》コスト（live 284効果）の値段になる
   *   （`evaluateBoard` は `signi_down` をどこでも見ておらず、《ダウン》は**タダのコスト**に見えていた）。
   * ⚠**アタック制限の付与までは見ていない**＝そこまで見るのは `S-17`。
   * ⚠`ATTACK_ARTS_OP`（相手のターンの応答）では**相手側に上乗せ**する（`isCpuTurn:false`）。
   */
  turnDamage: number;
  /**
   * 🆕2026-10-23＝**次の相手ターンに殴られるレーン**（手番側から見て・既定 0＝従来どおり）。
   * 🔑**なぜ要るか（自己対戦180戦の弱い手の調査）**＝正面に相手のシグニがいる空きゾーンを残してメインを終える手が9件。
   *   低パワーのシグニで塞いでも `openLane`(+3000) − `laneWin`(−1500) − `hand`(−1500) ≒ 0 で、
   *   **次の相手ターンにライフ1枚を守れる**ことが1点も入っていなかった（`openLane` は左右対称＝ターンを見ない）。
   * ⇒ 手番側の「相手の正面が空いているシグニ」の数（凍結は次のアップでも起きないので除く）だけ引く。
   * ⚠`openLane=6000` と違い**自分の攻めの価値は動かさない**（守りの欠落だけを埋める）。
   */
  nextThreat: number;
  /**
   * 🆕2026-10-25＝**次の相手ターンにバトルで落とされる見込みのシグニ**の価値を割り引く割合（手番側だけ・既定 0＝従来どおり）。
   * 🔑ユーザー要望「次のターンの予想までしてカードを残す判断」＝正面の相手シグニのほうがパワーが上なら、
   *   次の相手のアタックでバトルに負けて場から消える見込み＝その札の場の価値 × この割合を引く。
   *   ⇒ 強い相手の正面に弱いシグニを出すより手札に残す／落とされる札を場からエナへ置く、を探索と採点が比べられる。
   * ⚠同じパワーは割り引かない（このターンにこちらが先に殴ればこちらが勝つ）。⚠凍結している相手シグニは次のターンにアップしない＝殴られない。
   * ⚠壁として1点を防ぐ価値は `openLane`／`nextThreat` 側（この項は「消える札の価値」だけ）。
   */
  nextTurnLoss?: number;
  /**
   * 🆕2026-09-22＝**ルリグデッキに残っているアーツ1枚**（自分側だけ）。
   * 🔴**なぜ要るか（ユーザーのバグ報告 `aa903772`）**＝アーツは**1回しか使えない資源**なのに採点に1点も入っていなかった
   *   ⇒ 探索（`S-16`）には**アーツを使うことがタダ**に見え、**少しでも点が上がれば撃つ**。
   *   実例＝すでに正面（1000）に勝っているパンダン（6000）へ《奇奇怪怪》（＋5000）を撃った＝得は `fieldPowerScale` ぶんの 1250 点だけ。
   * 🔑**手札1枚（`hand`）より高く置く**＝アーツは手札の1枚より強い札が多く、しかも引き直せない。
   * ⚠**自分側だけ**＝相手のルリグデッキの中身は非公開（`guardKept` と同じ理由）。
   * ⚠**旧挙動は `CPU_POLICIES['legacy-arts']`**（A/B の A 側）。
   */
  artsKept: number;
}

/** 1つの CPU の「強さの設定」＝これを席ごとに変えて勝率を比べる。 */
export interface CpuPolicy {
  /** 勝率表・ログに出る名前（`--a` / `--b` に書く文字列）。 */
  readonly name: string;
  /** 盤面の採点の重み（`cpuLookahead.evaluateBoard`）。 */
  readonly boardWeights: BoardWeights;
  /** スペルを使う価値があるとみなす増分の下限（`cpuSpell.pickCpuMainSpell`）。 */
  readonly spellGainMin: number;
  /** 手札に残す【ガード】の枚数（`cpuBoardEval.pickCpuDeployCard`）。 */
  readonly keepGuards: number;
  /**
   * 🆕2026-09-25＝**探索（`searchCpuMove`）でも手札に残す【ガード】の枚数**。0 なら探索では制限しない（＝導入前）。
   * ⚠`keepGuards` は貪欲側（`pickCpuDeployCard`）＝探索が既定になってから召喚はこちらで決まる。
   */
  readonly searchKeepGuards: number;
  /**
   * 🆕§5.7 `S-16`＝**メインフェイズの探索のビーム幅**（`cpuSearch.searchCpuMove`）。**0 なら探索しない**＝従来の優先順。
   * 🔑**分岐 flag ではなく数値**＝どの幅で回した結果かが勝率表から読める（§5.7 `S-9` の規律）。
   * ⚠**既定は 0**＝実機の挙動は変えない。上げる判断は A/B（`--b search`）で行う。
   */
  readonly searchWidth: number;
  /** 🆕§5.7 `S-16`＝探索の深さ（1ターンに続けて打つ手の数の上限）。`searchWidth` が 0 なら使わない。 */
  readonly searchDepth: number;
  /**
   * 🆕§5.7 `S-21`＝**「行動する」側への下駄**（パワー換算・既定 0＝従来どおり）。
   * 登録票の案③「『何もしない』を選ばせない」の**連続版**＝`Infinity` なら候補がある限り必ず打つ。
   * 🔑**案①（`turnDamage`）とは別の軸**＝あちらは「価値の欠落を埋める」、こちらは「欠落を埋めずに行動を優先する」。
   *   **A/B でどちらが効くかを決める**（手で決めない＝登録票）。
   */
  readonly actionBias: number;
  /**
   * 🆕§5.7 `S-17` 第2段＝**アタックの手順も探索で決めるか**（既定 `false`）。
   *
   * 🔴**`searchWidth` と別の switch にした理由（2026-09-20 実測）**＝同じ数値で両方を入切すると
   *   **`S-16`（メイン）と `S-17`（アタック）の勝率を切り分けられない**。
   *   実際、最初に `search` プリセット（＝両方 on）を本物のデッキ（WD13）で A/B したら
   *   **組で 0-4-4＝「A のほうが弱い」**と出たが、**どちらの軸が弱いのか分からなかった**。
   * ⚠**探索が決めるのは順番だけ**（撃つ／撃たないは `cpuTurn.ts` が従来の価値表へ落とす）。
   */
  readonly searchAttacks: boolean;
  /**
   * 🆕2026-12-02（バグ報告 7d1f3f0a）＝**アタックの順番 v2**（`pickCpuAttackZone`）＝ライフを割るアタックを最後に回し、
   * 何も起きず【自】も無いアタック（格上の正面へ突っ込むだけ）は撃たない。`false`＝v1（ライフに通る札から・全部撃つ）。
   */
  readonly attackOrderV2: boolean;
  /**
   * 🆕§5.7 `S-17` 第3段＝**ライフクロスを1枚割ったときに【ライフバースト】が解決する損**（パワー換算・**既定 0＝見ない**）。
   *
   * 期待損＝`P(バースト) × この値`。確率は**公開ゾーンだけ**から出す（`cpuAttackRisk.lifeBurstProbability`）＝
   * 🔴**伏せ札（相手の山・ライフクロス・手札の中身）は読まない**＝どのバーストが来るかは原理的に分からない。
   * 📏**実測（2026-09-21・実デッキ27／LB 528枚）**＝解決したときの価値は**平均 2,960 / 中央 2,500 / p90 6,000**。
   * ⚠**手で決めない**＝この実測は「A/B に掛ける初期値」であって既定値ではない（`search-attack-burst` プリセット）。
   */
  readonly lifeBurstCost: number;
  /**
   * 🆕§5.7 `S-17` 第3段＝**相手のデッキに入っている【ガード】の想定枚数**（**既定 0＝ガードを見ない**）。
   *
   * ルリグアタックが防がれる確率を**相手の手札の枚数**（公開情報）から出すのに使う（`cpuAttackRisk.guardProbability`）。
   * 📏**実測（2026-09-21・実デッキ27／主デッキ 1,080枚）**＝**204枚（18.9%）＝中央 8/40**。
   * ⚠**全カードの比率（23/6,713＝0.3%）とは桁が違う**＝サーバントは1デッキに固まって入る。
   */
  readonly guardDeckCount: number;
  /**
   * 🆕§5.7 `S-6` 第2段＝**カードの強さ表の重み**（`cpuCardStrength`）。
   * 🔑**なぜ載せたか**＝第1段の篩で**振れるのは49個中20個だけ**と実測した＝**残り29個は調整対象から外れていた**。
   * ⚠**`--a-set` は `strength.` を前に付ける**（`energy`/`search` が `BoardWeights` と同名）。
   */
  readonly strengthWeights: StrengthWeights;
  /**
   * 🆕§5.7 `S-6` 第2段＝**キーワード1つの点数**（`GRANT_KEYWORD` の実測上位）。
   * ⚠**`--a-set` は `keyword.` を前に付ける**（`keyword.ランサー=4000`）。⚠**知らないキーワード名は例外**（打ち間違いを黙って捨てない）。
   */
  readonly keywordValues: Readonly<Record<string, number>>;
  /** 🆕§5.7 `S-6` 第2段＝**作戦データ（`S-2`）の足し引き**。⚠**`--a-set` は `plan.` を前に付ける**。 */
  readonly planWeights: PlanWeights;
  /**
   * 🆕§5.7 `S-6` 第2段＝**手札の【ガード】を手元に置く価値**（`cpuInteraction`＝効果で手札を捨てるときに最後まで残す）。
   * ⚠`keepGuards`（何枚残すか＝召喚側）とは別物。こちらは**捨て札の並び**に効く点数。
   */
  readonly guardKeepValue: number;
  /**
   * 🆕§5.7 `S-26`＝**次のグロウに要る色の札をエナへ回す**優先度（パワー換算・**キープ値からの減点**）。
   * 🔴**なぜ要るか（実測 2026-09-21）**＝**グロウ機会 214 のうち 15（7%）が払えず**、うち**7件は色の問題**
   *   （天使軸1＝エナが無色しか無いのに《白》が要る）。`pickCpuEnergyChargeIndex` は**色を1度も見ていなかった**。
   * 🔑**「グロウしないことがかなりの悪手」**（ユーザー）＝**予約（使わない）だけでなく確保（置きに行く）**が要る。
   */
  readonly chargeGrowColor: number;
  /**
   * 🆕§5.7 `S-26`＝**いまのルリグレベルで出せるシグニが足りないとき、その札を手札に残す**加点（パワー換算）。
   * 🔴**なぜ要るか（実測 2026-09-21）**＝**ターン1（ルリグ Lv0〜1）でレベル1のシグニをエナへ置いている**
   *   （ケトッシー軸＝`Lv1-ルリグLv0` が6回）。結果、**MAIN で空きゾーンがあるのに出せる札が手札に無い盤面が 22/98（22%）**。
   * 🔑**終盤にレベル1を置くのは正しい**（`Lv1-ルリグLv4` は5回＝弱い札）＝**ルリグレベル相対**で決める。
   */
  readonly chargeKeepPlayable: number;
  /**
   * 🆕§5.7 `S-26`＝**当分出せないシグニ**（レベルがルリグレベル＋2以上）のキープ値に掛ける係数。
   * ⚠**旧実装の 0.6 をそのまま数値にしただけ**（既定は挙動不変）。
   */
  readonly chargeFarLevelScale: number;
  /**
   * 🆕§5.7 `S-28`＝**正面に格上がいて場に残しても邪魔なシグニ**を、エナへ回しやすくする減点（パワー換算）。
   * 🔴**0 ならこの機構そのものが止まる**（＝場のシグニは1度もチャージされない＝旧挙動）。
   * 🔑**門は別に2つある**（正面に格上がいる／手札に置き換えがある）＝この数値は**手札と比べる重み**だけを決める。
   * 📏実測＝この条件が立つ ENERGY の盤面は **WD13 56% / WD06 24% / ケトッシー軸 0%**。
   */
  readonly chargeFieldBlocked: number;
  /**
   * 🆕2026-09-26（ユーザー指摘「CPU がスペルを積極的にエナチャージしてしまう」）＝**手札のスペルをエナへ置かない**加点（パワー換算）。
   * 🔴**なぜ要るか**＝スペルは**パワーを持たない**ので強さ（`cardStrength`）が効果の点数だけになり、
   *   シグニより必ず安く見えて**真っ先にエナへ行く**。しかも**エナに置いたスペルはほとんど再利用できない**
   *   （シグニは場に出す／エナから回収する経路が多いが、スペルはエナで色を払うだけになる）。
   * ⚠**0 で旧挙動**（`legacy-spellcharge`）。
   */
  readonly chargeSpellKeep: number;
  /** 🆕2026-12-19（報告 `bccce011`）＝**無色で【マルチエナ】を持たない札をエナへ置かない**加点（パワー換算・0＝従来）。 */
  readonly chargeColorlessKeep: number;
  /**
   * 🆕2026-12-06（要望 `26dfee4e`）＝**いまのルリグレベルとその次のレベルのシグニは、エナ・コスト・捨て札にしない**加点（パワー換算）。
   *   ルリグ Lv1 なら Lv1・2、Lv2 なら Lv2・3、Lv3 なら Lv3・4、Lv4 なら Lv4・5 を手元に残し、それ以外（低すぎる・当分出せない）から手放す。
   *   🔑**エナチャージ・手札上限・【起】のコスト・効果で選ぶ捨て札**の全部で同じ1本を使う（`cpuLevelKeep`）。
   */
  readonly levelKeep: number;
  /**
   * 🆕2026-12-14（CPU観戦の報告 014a8307／5af7b64c）＝**クロスの相方が手札か場にあるシグニ**を、エナ・コスト・捨て札にしない加点（パワー換算・0＝従来）。
   *   🔴旧＝相方を見ておらず、《Ｆ・Ｍ》と《Ｄ・Ｐ》（このターンに並べられる）が手札に揃っているのに片方をエナへ置いた。
   *   🔑`levelKeep` と同じ1か所（手札を手放す並び）に足す（`cpuCrossKeep`）。
   */
  readonly crossPairKeep: number;
  /** 🆕2026-12-25（`docs/CPU_PLAN.md` CP-15・ユーザー要望）＝「あなたの場に〜があるかぎり／ある場合」の札と、その条件を満たす相方を手元に残す加点（`cpuCondKeep`・0＝従来）。 */
  readonly condPairKeep: number;
  /** 🆕2026-12-25（CP-16・ユーザー要望）＝手札・エナ・トラッシュの枚数や中身が条件の効果を、**達成度**で数える重み（`cpuCondition.ts`・0＝従来）。 */
  readonly conditionProgressValue: number;
  /** 🆕2026-12-25（CP-17・ユーザー要望）＝「〜するたびに（したとき）」の【自】（スペル使用・効果のドロー・相手のライフのクラッシュ・効果での相手シグニのバニッシュ）を手の先読みで解く（0＝従来）。 */
  readonly watchTriggers: number;
  /** 🆕2026-12-25（CP-18）＝**自分のターンにも**「ターン終了時まで」のパワー修正を場の点・レーンの勝ち負けから外す（このターンのバトルに勝てる得は `battleDoomedOpp` がいまのパワーで数える）。0＝従来＝ずっと残る強さとして数える。 */
  readonly tempPowerExpire: number;
  /**
   * 🆕2026-12-25（CP-19）＝**このターンにまだルリグがアタックできること**の点（メインフェイズ・アーツステップ・0＝数えない＝従来）。
   *   通ればライフ1枚（相手のエナ+1）・ガードされれば相手の手札1枚＝相手の手札があれば半々で数える。
   *   🔴旧＝とどめにならないかぎり0点＝ルリグの【起】《ダウン》（1枚サーチなど）を、アタックを捨てる損なしで使っていた。
   */
  readonly lrigAttackReady: number;
  /**
   * 🆕2026-12-25（CP-20）＝自分の**コイン1枚**の点（デッキ全体の収支で足りない分だけ＝`cpuCoins.ts`・0＝数えない＝従来）。
   *   🔴旧＝採点にコインの項が無い＝「《赤》を払うとコイン2枚を得る」【出】（《蒼天の記憶　リル》ほか）を、エナが余っていても毎回断った。
   */
  readonly coinValue: number;
  /**
   * 🆕2026-12-14（同）＝**クロスを盤面の採点とアタックの判断に入れる**（1＝入れる／0＝従来）。
   *   ①クロスしていないシグニの【クロス〜】の効果は点数に数えない ②《ヘブン》で誘発する能力が残っているなら、格上の正面へもアタックする。
   */
  readonly crossAwareEval: number;
  /** 🆕2026-12-25（CP-25）＝**《ヘブン》を実際に解決して、クロスの組を先に殴るか決める**（1＝する／0＝【ランサー】が渡る形だけ見る・`heavenForecast`）。 */
  readonly heavenForecast: number;
  /** 🆕2026-12-25（CP-25）＝**「アップ状態のシグニをダウンする」コストを、払った後の盤面で比べて選ぶ**（1／0＝左から・`cpuFieldDownPicks`）。 */
  readonly fieldDownChoice: number;
  /** 🆕2026-12-25（CP-25）＝**【出】が空振りするキー・次のグロウで無料で出るキーを、コストを払って出さない**（1／0＝払えればすぐ出す・`holdKeyForLater`）。 */
  readonly keyHold: number;
  /**
   * 🆕2026-12-26（CP-12）＝**相手のアーツステップの先読みでは、対象も候補ごとに比べる**（1／0＝一番強いシグニに決め打ち）。
   * 🔴旧＝自分の大きいシグニが受け止める相手を「止める」と読んで得なしと判断し、正面の空いた1体を止めれば負けないアーツ
   *   （《ロマネ・ディフェンス》）を、エナを余らせたまま使わずに負けていた。実際の対象選び（`targetLookahead`）は前から比べている。
   */
  readonly defenseTargetSearch: number;
  /**
   * 🆕2026-12-20（ユーザー指摘）＝**クロスのシグニの置き場所**（`crossSlotScore` に掛ける点・0＝見ない）。
   *   もうクロスできないゾーン（「《X》の右」を左端に置くなど）を減点する。効果で場に出すときのゾーンも同じ判断。
   *   🔁2026-12-27（CP-32）＝4000 → 1500＝**置き場所を選ぶための点であって、置かない理由ではない**。旧の値は空いた正面1つ分（約4000）を上回り、
   *   相方の席を空けておくために、出せるシグニを手札に残して正面を空けたままターンを終えていた。
   */
  readonly crossSlotValue: number;
  /**
   * 🆕2026-09-27（ユーザー指摘「エナが大量にあってもエナチャージして手札を減らし弱くなっている」）＝
   * **エナが「このターンのグロウ ＋ 1ターンの支払い（`chargeTurnSpend`） ＋ この枚数」に届いていればエナチャージしない**（`cpuShouldChargeEnergy`）。
   * 🔴**負なら常に置く**（旧挙動＝`legacy-chargeskip`）。⚠色が足りない／手札が上限を超えているときは、この値に関わらず置く。
   */
  readonly chargeSkipSlack: number;
  /**
   * 🆕2026-12-25（CP-23・ユーザー決定）＝「足りる」を、**1ターンの支払いの合計**（一番重いアーツ1枚＋手札のスペル・シグニ全部＋シグニの【起】【出】）で数える重み。
   *   🔴旧（0）＝一番重い支払い1回分だけ＝シグニでまだエナを使うのに「足りる」と見送り、メインの終わりにエナ0〜1枚になっていた。旧挙動は `legacy-turnspend`。
   */
  readonly chargeTurnSpend: number;
  /**
   * 🆕2026-12-24（`docs/CPU_PLAN.md` CP-03）＝**空きゾーンを埋めるシグニは、エナが「グロウ ＋ この枚数」あれば置かない**
   *   （`cpuKeepsForField`・0＝従来＝`legacy-cp03`）。
   */
  readonly chargeTempoAt: number;
  /**
   * 🆕2026-09-27（ユーザー指摘「WDA3 のディノスを CPU が弱く使っている」）＝**「AかB」の選択肢を各肢を解決した盤面で比べる**か
   * （`cpuLookahead.bestChoiceByLookahead`）。🔴**0 なら旧挙動＝押せる肢から乱数**（`legacy-choice`）。
   */
  readonly choiceLookahead: number;
  /**
   * 🆕2026-09-28（ユーザー指示「アシストグロウは実質アーツ＝扱いをアーツと同じに」）＝**アシストグロウを「するか」をアーツと同じ規則で決める**
   * （メインは探索が【出】まで解いて比べる／探索の外は `cpuAssistGrow.ts`）。🔴**0 なら旧挙動＝候補の先頭を必ず使う**（`legacy-assistgrow`）。
   */
  readonly assistGrowAsArts: number;
  /**
   * 🆕2026-10-20＝**コスト付きの任意【出】（「《X》：〜してもよい」）を CPU も使う**か（`wrapOptionalOnPlay` が「払いますか？」の選択に包む）。
   * 🔴**0 なら旧挙動＝一切使わない**（`legacy-onplaycost`）＝実測で**場に出たのに一度も動かなかった【出】の 214 / 235 件**がこれだった
   *   （＝CPU に使われたときが一度も試されていない機構・§5.6 の原則）。
   */
  readonly onPlayCostPay: number;
  /** 🆕2026-12-27＝**捨てた札のレベルの合計で対象が決まる【起】は、相手の場に合う組を捨てる**（1／0＝弱い札を最低枚数・`cpuDiscardSetsByLevel`）。 */
  readonly discardLevelMatch: number;
  /** 🆕2026-12-27＝**キーを置くコインも「これから使う分」に数える**（1／0＝旧・`cpuCoins.ts`）。 */
  readonly coinKeyCost: number;
  /**
   * 🆕2026-12-27（CP-31）＝**アタックの制限と【ガード】できない決着を採点に入れる**（1／0＝旧）。
   *   ①シグニだけで決着できるなら `lethalValue` を半分にしない ②「シグニで合計一度しかアタックできない」は一番得な1体だけ殴れると数え、
   *   その1回はライフを割るアタックに使う ③場の【常】で「アタックできない」シグニを殴り手に数えない。
   */
  readonly attackLimitAware: number;
  /**
   * 🆕2026-10-23＝**カード知識ベースの「使いどき」でアーツの窓を決める**か（0＝使わない）。
   * 🔑対象は**作戦データに書いていない ∧ CPU が分類（無効化／除去／軽減）できないアーツだけ**＝いまは1枚も撃たない札
   *   （ドロー・サーチ・強化・展開…）を、知識ベースの `when`（自分のターン／相手のターン／両方）の窓で撃てるようにする。
   *   分類できる札・作戦データで指定した札は変えない（`cpuDeckPlan.withKnowledgeArtsUse`）。
   */
  readonly knowledgeArtsUse: number;
  /**
   * 🆕2026-10-21＝**「このキーを場からルリグトラッシュに置く」をコストにするキーの【起】も CPU が使う**か（0＝使わない＝既定）。
   * 🔑キーを失う【起】は**得になる場面を選ぶ判断**が要る（いまの CPU は撃てる【起】を先頭から撃つだけ）＝既定では温存し、
   *   自己対戦の被覆を広げるときだけ `--policy-set "keyTrashAbility=1"` で使わせる。
   * ⚠キーを失わない【起】はこの値に関係なく使う（ルリグの【起】と同じ扱い）。
   */
  readonly keyTrashAbility: number;
  /**
   * 🆕§5.7 `S-22`＝**`thenAction` から損得が読めない対象選択を「置き場（`targetScope`）」で決める**か（0＝旧挙動＝乱数）。
   * 🔴**0 にすると対象宣言が乱数に戻る**（`STUB{SELECT_TARGET_ONLY}` は `thenAction` に印しか持たない）。
   * 📏実測（修正前・本物のデッキ6つ × 1戦）＝CPU が答えた `SELECT_TARGET` **66件のうち32件（48%）が乱数**。
   */
  readonly targetIntentByScope: number;
  /**
   * 🆕§5.7 `S-24`（2026-09-21 ユーザー決定「**マリガンはレベル1を優先して持っておきたい**」）＝
   * **マリガンで確保しに行く「レベル1のシグニ」の枚数**。手札がこれに満たなければ**レベル2のシグニも戻して掘る**。
   * 🔴**0 なら旧規則**（レベル3以上だけを戻す）＝`legacy-mulligan`。
   * ⚠**上げても届かない**＝レベル1は山に12枚しかなく、全部掘っても手札平均2.2枚が上限（実測）。
   */
  readonly mulliganLv1Target: number;
  /**
   * 🆕§5.6 `C-11`（2026-09-22）＝**カットインでスペルを打ち消すために要る「得」の下限**（パワー換算）。
   *
   * 🔴**なぜ要るか**＝`C-10` 第2段の v1 は**「打ち消せるなら打ち消す・エナの軽い順」だけ**＝
   *   **ドローだけのスペルに最後のアーツを吐く**。⇒ **打ち消した盤面**と**打ち消さずに解決させた盤面**を
   *   `evaluateBoard` で採点して比べ、差がこの値に届かないなら撃たない（判定は `cutinCounterGain`）。
   * 🔑**この値が「使い切りの札1枚」の値段**＝`evaluateBoard` は `lrig_deck` のカードを1点も数えないので、
   *   閾値を 0 にするとエナの減り（1枚 1000）より大きい損なら何にでも撃つ。
   *   📏**既定 4000 の根拠（2026-09-22 実測・`tmp` の採点器で直接測った）**＝
   *     **相手がドロー2枚するだけのスペル＝得 1,000〜3,000**（`hand` 1500 × 2 − 払うエナ）／
   *     **自分のシグニ1体が消えるスペル＝得 5,000〜7,000**（場の点数＋`openLane` 3000 の振れ − 払うエナ）。
   *     ⇒ **4,000 は2つの帯の間**＝エナコスト 0〜2 のどれでも判定が反転しない（golden `§5.6 C-11` が固定）。
   *   ⚠**手で置いた初期値**＝A/B（`--a legacy-cutin --b default`）で動かす対象（§5.7 `S-9` の規律）。
   * ⚠**先読みが解けない効果は従来どおり打ち消す**（`simulateEffect` が `null`＝判断の材料が無い）。
   */
  readonly cutinGainMin: number;
  /**
   * 🆕2026-10-25＝**リムーブを手に入れる**（1＝メインフェイズの探索がリムーブ→より強いシグニを出す、を比べる／0＝使わない＝従来）。
   *   ⚠新しい判断なので既定を変えるのはユーザー判断（`scripts/cpuTurnEval.ts` で測ってから）。
   */
  readonly removeMoves: number;
  /**
   * 🆕2026-10-25＝**先読みで、効果で場を離れたシグニの【自】（バニッシュされたとき・場を離れたとき 等）も解決する**（1＝見る／0＝見ない＝従来）。
   *   ⚠既定を変えるのはユーザー判断（`scripts/cpuTurnEval.ts` で測ってから）。
   */
  readonly leaveTriggers: number;
  /**
   * 🆕2026-10-26＝**効果の対象を先読みで比べる**（1＝本番の応答で、候補ごとに効果を最後まで解決した盤面を採点して選ぶ／
   *   2＝探索の中の先読みでも同じことをする（測って差なし＝時間だけ増える）／0＝従来＝強さの並びだけ＝`legacy-targetlookahead`）。
   */
  readonly targetLookahead: number;
  /**
   * 🆕2026-10-26＝**相手ターンのアーツを先読みで選ぶ**（1＝応答窓の全アーツを「使った盤面＋このアタックフェイズに通るクラッシュ」で採点し、
   *   一番良くなる札を使う・良くならなければ除去は撃たない／0＝従来＝分類の優先順＝`legacy-defensearts`）。
   */
  readonly defenseArtsLookahead: number;
  /**
   * 🆕2026-10-26＝**「以下の４つから２つまで選ぶ」を先読みで選ぶ**（1＝組み合わせを全部解決して比べる／0＝従来＝押せる肢から乱数）。
   *   旧挙動＝`legacy-multichoice`。
   */
  readonly multiChoiceLookahead: number;
  /**
   * 🆕2026-12-01（バグ報告 e605399b）＝**自分のターンのアタック前に効果の対象を先読みで選ぶとき、「このターンにアタックできるシグニの正面が空く」に乗せる点**
   *   （`boardWeights.turnDamage` をこの値まで引き上げて採点する・0＝従来＝`legacy-targetturndamage`）。
   * 🔴なぜ要るか＝《爆砲　ランチャン》2体で【起】（《ダウン》）を撃ち、**ダウンした自分の正面**を除去してライフに1点も入らなかった。
   *   `openLane` は左右対称でダウンを見ない・`turnDamage` は既定 0＝どちらの正面を空けても同点に見えていた。
   * ⚠探索・他の先読みの採点は変えない（`turnDamage` の既定を変えるのは自己対戦で測ってから）。
   */
  readonly targetTurnDamage: number;
  /**
   * 🆕2026-10-26＝**パワー0以下のシグニはルール処理でバニッシュ＝持ち主のエナが1枚増える**のを採点に入れる
   *   （1＝その枚数 × `energy` を持ち主側へ足す／0＝従来＝場から消えるだけ）。`scripts/cpuSimDrift.ts` の所見⑥。
   */
  readonly zeroPowerEnergy: number;
  /**
   * 🆕2026-10-26＝**先読みの効果解決に保護・常時効果を入れる**（1＝実戦のスタック解決と同じ「対戦相手の効果を受けない」・バニッシュ耐性等／
   *   0＝従来＝入れない＝守られたシグニも対象にできる前提で読む）。`scripts/cpuSimDrift.ts` の所見。
   */
  readonly simProtection: number;
  /**
   * 🆕2026-10-26＝**山札の並び・相手の手札の中身で結果が変わる効果を何通り試すか**（1＝従来＝1通り／N＝山を N 通りに混ぜて解決し、
   *   点数が真ん中の結果を予想に使う）。山札の枚数が変わる効果だけ（公開・ドロー・サーチ・ミル）。
   */
  readonly deckSamples: number;
  /** 🆕2026-10-26＝**チアゾーンのシグニの効果の点数を盤面の採点に入れる**（1＝入れる＝既定／0＝従来＝チアガールは場から消えた扱い＝`legacy-cheer`）。 */
  readonly cheerValue: number;
  /** 🆕2026-10-26＝**任意のコストを、払った盤面と断った盤面で比べる**（1＝断るほうが高ければ断る／0＝従来＝払えるなら払う）。 */
  readonly optionalCostLookahead: number;
  /**
   * 🆕2026-12-14（バグ報告 929d142b）＝**手番の側の手札は上限（`collectHandLimits`）までしか数えない**（1＝数えない／0＝従来＝全部数える）。
   *   🔴旧＝ターン終了時に捨てる札まで手札1枚ぶんの値で数えた＝手札7枚でもリムーブして出し直す得が見えなかった。
   */
  readonly handLimitCap: number;
  /**
   * 🆕2026-12-15（バグ報告 4d68a928）＝**CPU の手番に、このターンのバトルで落とせる相手のシグニを場の価値に数えない**
   *   （1＝数えない＝既定／0＝従来＝`legacy-doomed`）。相手の手札があれば半分（【ガード】で残りうる）。
   *   🔴旧＝アタックでも倒せるシグニを【起】やアーツで先に除く手が得に見えた（エナとアタックを無駄にした）。
   */
  readonly battleDoomedOpp: number;
  /**
   * 🆕2026-12-14（バグ報告 a24fa2ba）＝**使っても手札が減らないスペル**（「カードを１枚引く」など・使った札の代わりに引いた）への加点（0＝従来）。
   *   🔴旧＝手札は枚数でしか見ないので「1枚使って1枚引く」が差0＝同点で何もしないを選んだ（《噴流する知識》を最後まで使わない）。
   *   🔑引いた札は使った札より手段が多い（使い終えたスペルが手札に残るより、山の1枚を見るほうが良い）＝同点を破る程度の小さな値。
   */
  readonly spellCycleBonus: number;
  /**
   * 🆕2026-12-24（`docs/CPU_PLAN.md` CP-01）＝**サーチ・回収で手札が減らないスペル**への加点（0＝従来・`spellCycleBonus` に上乗せ）。
   *   🔴旧＝手札は枚数だけで数えるので「1枚使って好きな1枚を取る」がエナの分だけ損＝《ゲット・バイブル》をエナ10枚でも使わなかった。
   */
  readonly searchSpellBonus: number;
  /**
   * 🆕2026-12-24（CP-01）＝**エナはこの枚数まで満額**（`boardWeights.energy`）、超えた分は `energyPlentyScale` 倍（0＝従来＝常に満額）。
   *   🔴旧＝エナが10枚余っていても1枚目と同じ値段で数え、使わずに抱えたまま負けた。
   */
  readonly energyPlentyAt: number;
  readonly energyPlentyScale: number;
  /**
   * 🆕2026-12-24（CP-01）＝**ライフが残り少ないときの手札の【ガード】**を重く見る（1＝見る／0＝従来）。
   *   ライフ0＝守れないルリグアタックは負け。サーチ・回収でも、手札に【ガード】が無ければ先に取る。
   */
  readonly guardLowLife: number;
  /**
   * 🆕2026-12-24（`docs/CPU_PLAN.md` CP-02）＝**相手のアーツステップで「このターンに負ける盤面」への減点**（0＝従来）。
   *   `lethalValue` の守り側。ルリグアタックは、手札に【ガード】が無い（またはガードできない）ときだけ通ると数える。
   *   🔴旧＝守りの先読みはシグニが空けたレーンしか数えず、ライフ0・エナ8でもルリグを止めるアーツを使わずに負けた。
   */
  readonly defenseLethal: number;
  /**
   * 🆕2026-12-25（`docs/CPU_PLAN.md` CP-08）＝**効果で掛かった制限・渡した能力を採点に入れる**（0＝従来）＝
   *   「〜を支払わないかぎりアタックできない」「バニッシュされない」・先読みの盤面で渡した「アタックしたとき」の能力。
   */
  readonly grantAwareEval: number;
  /** 🆕2026-12-25（CP-08）＝メインフェイズ専用のアーツの温存の値段を、ライフがこの枚数を下回ると比例して下げる（0＝従来）。 */
  readonly mainArtsLate: number;
  /** 🆕2026-12-25（CP-12）＝メインフェイズ専用のアーツの温存の値段の倍率（守りに使えるアーツ＝1・1＝従来）。 */
  readonly mainArtsScale: number;
  /** 🆕2026-12-25（`docs/CPU_PLAN.md` CP-14）＝次の相手ターンのバトルを**相手のターンのパワー**で数える（「対戦相手のターンの間、基本パワーは～」）。0＝自分のターンのパワー（従来）。 */
  readonly oppTurnPower: number;
  /** 🆕2026-12-25（CP-13）＝自分のターンの終わりの盤面のまま**次の相手ターンに負ける**ときの減点（0＝従来）。いま場にいる相手のシグニだけで負けるなら全額、これから出るシグニが要るなら4割。 */
  readonly nextTurnLethal: number;
  /** 🆕2026-12-25（CP-14）＝メインフェイズの上位の手順だけ、アタック時の【自】を**この盤面で解いた結果**で数え直す重み（0＝固定の点数のまま）。 */
  readonly attackTriggerSim: number;
  /** 🆕2026-12-25（CP-09）＝山が8枚を切ったとき、トラッシュの値（`trashFuelValue`）を0にせず山の枚数に比例して下げる（0＝従来）。 */
  readonly trashFuelTaper: number;
  /**
   * 🆕2026-12-14（バグ報告 96576c82／fcfe38b9）＝**自分のアーツステップの【起】（シグニ・ルリグ・場以外）を探索で比べる**（1＝比べる／0＝従来＝撃てるものから撃つ）。
   *   🔑先読みで解けない【起】は従来どおり撃つ（探索が比べていない）。アーツ・ピース・キー・アシストグロウは対象外。
   */
  readonly attackArtsSearch: number;
  /** 🆕2026-12-14（バグ報告 77503cdd／4b442442）＝**レゾナを探索の候補に入れる**（1＝入れる／0＝従来＝探索の外で貪欲に出す）。 */
  readonly resonaSearch: number;
  /** 🆕2026-12-14（バグ報告 c888a4a5）＝**ターン終了時にトラッシュする予定のシグニはパワーを数えない**（1＝数えない／0＝従来）。 */
  readonly turnEndTrashValue: number;
  /**
   * 🆕2026-12-14（バグ報告 7d618cff／2b45d1af）＝**このターンに割れるライフが相手のライフを超える盤面への加点**（0＝従来）。
   *   相手の手札が1枚以上ならガードを見て半分。あわせて【ランサー】で勝てるレーンを `turnDamage` に数える（0 のときは数えない）。
   */
  readonly lethalValue: number;
  /**
   * 🆕2026-12-14（ユーザー指摘）＝**アタックで割る枚数を【アサシン】【ランサー】【ダブル／トリプルクラッシュ】込みで数える**
   *   （`crashLanesOf`・1枚＝`openLane`／`turnDamage` 1つぶん）。0＝従来＝正面が空いたレーンだけを1枚で数える（`legacy-crashkeyword`）。
   */
  readonly crashKeywordValue: number;
  /** 🆕2026-12-14＝**「このカードを使用する際〜してもよい。そうした場合コストが減る」を宣言する**（1＝する／0＝従来＝`legacy-usetimepay`）。 */
  readonly useTimePay: number;
  /** 🆕2026-12-14＝**盤面が育てば安くなる札を高いうちに使う減点**（安くなりうるエナ1つにつき・0＝従来）。 */
  readonly costWaitValue: number;
  /** 🆕2026-12-15＝**アーツの使用時の宣言**（【アンコール】【ブースト】・選ぶ数）を先読みで比べて決める（1＝する／0＝宣言しない＝`legacy-artsdeclare`・数は一番小さい形）。 */
  readonly artsDeclare: number;
  /** 🆕2026-12-15＝**カード名の宣言を効果の狙いで選ぶ**（相手のデッキの一番上を当てる・相手の場のシグニ・自分のデッキから探す…）（1＝する／0＝名前順の先頭＝`legacy-declarename`）。 */
  readonly declareNameSmart: number;
  // ── 🆕2026-12-19（CPU観戦のバグ報告22件＝PLAN §5.7 `S-41`）。旧挙動は全部まとめて `legacy-s41`。
  /**
   * **メインフェイズの任意コスト（と「〜してもよい」）は、払った後／断った後の盤面をさらに浅く探索して比べる**（報告 9787360a・0＝直後の盤面だけ）。
   *   🔴旧＝グピピの【出】《青》（チアガールにする）を、空いた場所に2体目を出す続きを見ずに断っていた。
   */
  readonly optionalCostSearch: number;
  /** **条件つきの【常】は、どちらのターンでも条件を満たさないなら点数に数えない**（報告 a9e346bd・0＝従来＝満額）。 */
  readonly condAwareEval: number;
  /** **シグニがドライブ状態になったときの【自】を先読みで解く**（報告 cf92d815＝ライドの得が見えなかった・0＝従来）。 */
  readonly driveTriggers: number;
  /**
   * **「このターンにスペルを N 回以上使用していた場合」のアタック時【自】を持つシグニが殴れるときの、回数の進みへの点**
   *   （満たした時の値・途中は回数で按分・報告 041e3b53／8af29e90・0＝従来）。
   */
  readonly spellCountValue: number;
  /** **自分のデッキがトラッシュを使うとき、トラッシュ1枚の値**（報告 6e91cc5d・使う札の割合 `trashFuel` を掛ける・0＝従来）。 */
  readonly trashFuelValue: number;
  /** **リムーブ1回の値段**（報告 1fd650bb＝札を1枚失うのに、わずかな点差で置き換えていた・0＝従来）。 */
  readonly removeCost: number;
  // ── 🆕2026-12-20（`S-41` の残り3件）。旧挙動はまとめて `legacy-s41b`（耐性は `legacy-simprotection`）。
  /** **2体以上を選ぶ対象も、1体ずつ入れ替えて解決した盤面を比べる**（報告 4a9e71fa＝蘇生する2体の組を並び順だけで選んでいた・0＝従来）。 */
  readonly multiTargetLookahead: number;
  /** **「N枚まで場に出す」アーツ・スペルで、場の空きが足りず出せなかった1体ごとの減点**（報告 4a9e71fa・0＝従来）。 */
  readonly reviveShortCost: number;
  /** **メインフェイズでリムーブするつもりのシグニは、先にエナチャージに使う**（報告 2acf608c・0＝従来）。 */
  readonly chargePlannedRemove: number;
  /** **エナに置くとこのターンに出せるシグニの数が減る札を残す加点**（レベル・リミット込み・報告 761c08af・0＝従来）。 */
  readonly chargeDeployKeep: number;
  /** **`chargeDeployKeep` の「出せる数」を【ガード】持ち抜きでも数える**（2026-12-22 ユーザー指摘＝Lv1 をエナに置いてサーバントを場に出していた・0＝従来）。 */
  readonly chargeGuardFree: number;
  /** **サーチで、いま出せる（出せる数が増える）シグニを優先する加点**（報告 3f2651cb・0＝従来＝価値の高い順だけ）。 */
  readonly searchDeployNow: number;
  /** **センタールリグがアタック時に自分をアップする能力を持つなら、とどめの計算に2回目のアタックを数える**（報告 e8e0792d・0＝従来）。 */
  readonly lrigReattack: number;
  // ── 🆕2026-12-21（CPU観戦の報告4件）。旧挙動はまとめて `legacy-s42`。
  /** **ライズも探索に入れる**（報告 949ce279＝【ダブルクラッシュ】を渡したシグニの上に必ずライズして能力を消していた・0＝従来＝出せれば必ず出す）。
   *  値＝ライズ1回ごとの加点＝ライズのシグニは重ねて出す以外に使い道が無いので、手札が減るだけの小さな損なら出す。 */
  readonly riseSearch: number;
  /** **サーチ・回収で手札に加えるとき、次のルリグレベルでも出せないシグニの減点**（報告 04001beb＝レベル2のときにレベル5をサーチ・0＝従来）。 */
  readonly searchFarLevel: number;
  /** **自分のターンのアーツで場を離れた相手のシグニがレベル1以下だけのときの減点**（報告 b0888063・0＝従来。とどめの加点には負ける）。 */
  readonly weakTargetArtsCost: number;
  /**
   * 🆕2026-12-27（報告 26dac03b＝手札4枚で《ドロー・エンハンス》）＝**1回しか使えない札（アーツ・アシストグロウ・ルリグデッキのスペル）で増えた手札のうち、
   *   この枚数を超えて残る分は点に数えない**（0＝従来＝上限まで全部数える）。引く札は手札が減ってから使えばよい。
   */
  readonly oneShotHandKeep: number;
  /** 🆕2026-12-27（報告 c9c91231＝相手の場が空なのに《ロココアド・バウンダリー》）＝**1回しか使えない札の「相手のシグニを除く」部分が空振りするときの減点**（0＝従来）。 */
  readonly oneShotWhiffCost: number;
  /** **「手札（エナ）を好きな枚数捨てる」の枚数を、1枚ずつ増やして解決した盤面で比べる**（報告 002e0a1c＝いつも0枚だった・0＝従来）。 */
  readonly discardCountLookahead: number;
  /**
   * 🆕2026-09-22＝**コイン1枚の値段**（【ベット】の判断・`cpuBet.ts`）。
   *   「ベットして使った盤面」と「ベットせずに使った盤面」の増分の差が **この値 × ベット枚数** 以上ならベットする。
   *   🔑値段が要る理由＝`evaluateBoard` はコインを数えない（0 にすると差が1点でもベットする）。
   *   ⚠**手で置いた初期値**（1500＝手札1枚と同じ）＝A/B（`--a legacy-bet --b default`）で動かす対象。
   */
  readonly betCoinValue: number;
}

/**
 * 🔴**既定のポリシー＝いまの CPU そのもの**（`npm run selfplay` も `BattleScreen` もこれで動く）。
 * ⚠**ここの数値を「良くしよう」として触らない**＝触るときは**必ず A/B（`S-9`）で勝率を測ってから**、
 *   かつ**旧値をプリセットとして残す**（`legacy-*`）＝残さないと後から比較できない。
 * 🆕**変更履歴**＝2026-09-19 新設（`S-9`・当時の定数をそのまま移設）／
 *   2026-09-20 `S-10` で `fieldPowerScale: 0.25` と `laneWin: 3000` を追加（旧値は `legacy-power`）。
 */
export const DEFAULT_CPU_POLICY: CpuPolicy = {
  name: 'default',
  boardWeights: {
    // 🆕2026-10-23＝`openLane` 3000 → 6000（旧値は `legacy-openlane`）。自己対戦 A/B を山とシードを変えて3回＝
    //   決着した組 10-1／12-9／22-9（合計 54-28）・ライフ差 -0.42／-0.30／-0.29（既定から見て）＝3回とも同じ向き。
    //   🔑きっかけ＝正面に相手がいる空きゾーンを残してメインを終える手（塞ぐ価値が ≒0）。⚠守りだけを足す `nextThreat` は差なし（19-19）＝効いているのは攻めの側。
    life: 7000, hand: 1500, energy: 1000, openLane: 6000, oppFrozen: 2500, fieldPowerScale: 0.25, laneWin: 1500,
    // 🆕§5.7 `S-18`（2026-09-20）＝次のターンの制約。⚠**手で決めた初期値**＝`S-6`／A/B で調整する対象。
    growReady: 2500, handEmpty: -2000, guardKept: 800, lrigLevel: 2500,
    // 🆕§5.7 `S-21`（2026-09-20）＝**既定 0＝入れる前と同じ振る舞い**。値は A/B で決める（`search-damage` ほか）。
    turnDamage: 3000,
    // 🆕2026-10-23＝次の相手ターンに殴られるレーン。既定 0＝入れる前と同じ。
    nextThreat: 0,
    // 🆕2026-10-25（ユーザー決定）＝既定 0.5。計器（`cpuTurnEval`）では差なし（28/473 ターンで分かれ 良2／悪3）＝人間らしい手のために入れた。旧挙動は `legacy-nextturnloss`。
    nextTurnLoss: 0.5,
    // 🆕2026-09-22＝アーツを使い切る値段（バグ報告 `aa903772`）。⚠手で決めた初期値＝A/B で調整する対象。
    artsKept: 2500,
  },
  spellGainMin: 1000,
  keepGuards: 1,
  // 🆕2026-09-25（ユーザー決定）＝**探索でも【ガード】を1枚は手札に残す。ただし、ほかに出せるシグニがあるときだけ**
  //   （出せるのが【ガード】だけなら場を空けない）。自己対戦 A/B（6デッキ × 8シード＝96戦）＝**差なし**
  //   （ライフ差 +0.00 [-0.21, 0.21]）＝CPU 同士では害が無いことだけ確かめた。人間の毎ターンのルリグアタックに対する価値は
  //   自己対戦に映らないので、ユーザーの判断で既定にした。⚠例外なしの禁止は**弱くなった**（旧が2連勝12・新2）。
  //   🔑旧挙動は `legacy-guard-search`（`searchKeepGuards: 0`）。
  searchKeepGuards: 1,
  // 🆕🔴§5.7 `S-16`／`S-25`＝**2026-09-21 に既定を 4/4 へ上げた（ユーザー決定）**＝**実機の CPU が探索で打つようになった**。
  //   **根拠（`S-25` の実測・`search` vs `default`・6デッキ × 8シード＝96戦・止まり0）**＝
  //   **合算 組 83.3% [66.4, 92.7]**（強い＝ケトッシー軸 8-0-0／天使軸1 6-2-0／WD06 6-2-0／
  //   差なし＝WD15 3-5-0／WD16 2-5-1／**弱い＝WD13 0-4-4 だけ**）。
  //   ⚠**WD13 系は弱くなる**ことを承知のうえで上げている（原因＝盤面の採点に「アップ」の価値が無い＝§5.7 `S-25` ①）。
  //   🔑**旧値は `legacy-greedy` プリセットに残してある**＝いつでも A/B で戻せる。
  //   ⚠コストは1手あたり **2.4〜4.7ms**（実測・`--census-moves`）＝実機では体感ゼロ。
  searchWidth: 4,
  searchDepth: 4,
  // 🆕§5.7 `S-21`＝**既定 0＝「何もしない」と同点なら打たない**（従来どおり）。
  actionBias: 0,
  // 🆕§5.7 `S-17` 第2段＝**既定はアタックを探索しない**＝挙動不変。A/B で勝率を見てから上げる。
  searchAttacks: false,
  attackOrderV2: true,
  // 🆕§5.7 `S-17` 第3段＝**既定 0＝ライフバースト・ガードの期待損を見ない**（＝第2段と同じ楽観的な近似）。
  //   値は A/B で決める（`search-attack-burst` / `search-attack-guard` / `search-attack-risk`）。
  lifeBurstCost: 0,
  guardDeckCount: 0,
  // 🆕§5.7 `S-6` 第2段（2026-09-21）＝**旧 `cpuCardStrength.WEIGHTS` をそのまま移設**（値は1つも変えていない）。
  strengthWeights: {
    removal: 6000, powerDown: 0.5, powerUp: 0.25, draw: 2500, energy: 1500, search: 2500, summon: 3500,
    disrupt: 2500, handDisrupt: 2500, protection: 2000, lifeCrash: 5000, coin: 1000, banishRedirect: 4000, keyword: 1, misc: 500,
  },
  // 🆕§5.7 `S-6` 第2段＝**旧 `cpuCardStrength.KEYWORD_VALUE` をそのまま移設**。
  keywordValues: {
    'ランサー': 3000, 'Sランサー': 4000, 'ダブルクラッシュ': 4000, 'トリプルクラッシュ': 6000,
    'アサシン': 3500, 'シャドウ': 2500, 'バニッシュされない': 3000, 'シュート': 2000,
  },
  // 🆕§5.7 `S-6` 第2段＝**旧 `cpuDeckPlan.PLAN_WEIGHTS` をそのまま移設**。
  planWeights: {
    comboFirst: 5000, comboThenReady: 8000, comboThenHold: -8000,
    // 🆕§5.7 `S-32`（2026-09-21 ユーザー要望）＝**コンボの手が名指しした「選ぶ先」の札**への加点。
    //   🔴2026-09-27＝デッキ全体の「狙う／避ける」（と `targetAvoid`）は撤去した＝いまはコンボの手の指定だけが使う。
    //   値は `comboThenReady`（8000）より大きい桁に置いた＝**「この札を選べ」は強さの差（パワー数千）を覆す**。
    targetPrefer: 12000,
  },
  // 🆕§5.7 `S-6` 第2段＝**旧 `cpuInteraction.CPU_GUARD_KEEP_VALUE` をそのまま移設**。
  guardKeepValue: 8000,
  // 🆕§5.7 `S-26`（2026-09-21）＝**エナチャージの選び方**。🔴**既定を 0 にしない**＝これは調整つまみではなく
  //   **実測したバグの修正**（グロウ機会の7%が払えない／出せる札が無い盤面が最大22%）。
  //   ⚠**実機の挙動が変わる回**＝自己対戦の乱数列も動くので、この回にベースラインを撮り直す。
  //   🔑値の根拠＝どちらも `guardKeepValue`（8000＝【ガード】を手元に置く価値）と同じ桁に置いた＝
  //   **「グロウできない」「出す札が無い」は【ガード】を捨てるのと同じくらい避けたい**、という序列。
  chargeGrowColor: 8000,
  chargeKeepPlayable: 8000,
  // 旧実装の 0.6 をそのまま（挙動不変）。
  chargeFarLevelScale: 0.6,
  // 🆕§5.7 `S-28`（2026-09-21）＝**場のシグニをエナへ置く**。値は `guardKeepValue` と同じ桁に置いた
  //   （＝「バトルで落ちる札を残す」ことは【ガード】を捨てるのと同じくらい避けたい、という序列）。
  chargeFieldBlocked: 8000,
  // 🆕2026-09-26＝**スペルをエナへ置かない**（ユーザー指摘）。値は他のチャージの補正と同じ桁
  //   （＝「使えるスペルを色の足しにする」ことは【ガード】を捨てるのと同じくらい避けたい、という序列）。
  //   ⚠次のグロウに要る色（`chargeGrowColor`）と同額＝**グロウの色が足りないときは、その色のスペルも置きに行く**（引き分けは強さで決まる）。
  chargeSpellKeep: 8000,
  chargeColorlessKeep: 8000,
  // 🆕2026-12-06（要望 26dfee4e）＝他のチャージの補正と同じ桁（＝「次に出すレベルの札を手放す」は【ガード】を捨てるのと同じくらい避けたい）。
  levelKeep: 20000,
  crossPairKeep: 20000,
  condPairKeep: 0,
  conditionProgressValue: 0,
  watchTriggers: 0,
  tempPowerExpire: 0,
  lrigAttackReady: 1,
  coinValue: 1200,
  crossAwareEval: 1,
  heavenForecast: 1,
  fieldDownChoice: 1,
  keyHold: 1,
  defenseTargetSearch: 1,
  // 🆕2026-12-20。旧挙動は `legacy-crossslot`。
  crossSlotValue: 1500,
  // 🆕2026-09-27＝**エナが足りていればチャージしない**（ユーザー指摘）。値は自己対戦（`selfplay:ab`）で決める。
  chargeSkipSlack: 1,
  chargeTurnSpend: 1,
  // 🆕2026-12-24（CP-03）。旧挙動は `legacy-cp03`。
  chargeTempoAt: 4,
  // 🆕2026-09-27＝「AかB」を先読みで選ぶ（ユーザー指摘）。
  choiceLookahead: 1,
  // 🆕2026-09-28＝アシストグロウをアーツと同じ扱いにする（ユーザー指示）。
  assistGrowAsArts: 1,
  // 🆕2026-10-20＝コスト付き任意【出】も使う（払うかは「払いますか？」の選択で決める）。
  onPlayCostPay: 1,
  discardLevelMatch: 1,
  coinKeyCost: 1,
  attackLimitAware: 1,
  // 🆕2026-10-23＝知識ベースの使いどきでアーツを撃つ。
  knowledgeArtsUse: 0,
  keyTrashAbility: 0,
  // 🆕§5.7 `S-22`（2026-09-21）＝**既定で有効**。🔴これは調整つまみではなく**実測したバグの修正**
  //   （対象選択の 48% が乱数で、最大の塊は「宣言の後ろでバニッシュされる相手のシグニ」を乱数で選んでいた）。
  //   ⚠**実機の挙動が変わる回**＝自己対戦の乱数列も動くので、この回にベースラインを撮り直す。
  targetIntentByScope: 1,
  // 🆕§5.7 `S-24`（2026-09-21 ユーザー決定）＝**レベル1を2枚は持っておく**（足りなければレベル2も戻して掘る）。
  mulliganLv1Target: 2,
  // 🆕§5.6 `C-11`（2026-09-22）＝**打ち消す価値のないスペルに札を使わない**。旧挙動（常に打ち消す）は `legacy-cutin`。
  cutinGainMin: 4000,
  // 🆕2026-10-25（ユーザー決定）＝既定で使う。計器では差なし（リムーブ 良21／悪19・【自】6/473 ターン）＝人間らしい手のために入れた。
  //   旧挙動は `legacy-remove`／`legacy-leavetriggers`。
  removeMoves: 1,
  leaveTriggers: 1,
  // 🆕2026-10-26 ユーザー決定＝既定にした（cpuTurnEval 3シード：対象 21/11・相手ターンのアーツ 23/3、どちらも有意）。
  targetLookahead: 1,
  defenseArtsLookahead: 1,
  // 🆕2026-10-26 ユーザー決定＝既定にした（3シード 17/12・有意ではないが乱数の選択をなくす・アーツの予想のズレ 1687→976）。
  multiChoiceLookahead: 1,
  // 🆕2026-12-01（バグ報告 e605399b）＝対象の先読みだけ、アタックできるシグニの正面が空く点を入れる。旧挙動は `legacy-targetturndamage`。
  targetTurnDamage: 3000,
  zeroPowerEnergy: 0,
  // 🆕2026-12-20（報告 7647e05d・ユーザー了承）＝既定にした（効果を受けないシグニに《ロココ・バウンダリー》を撃っていた）。旧挙動は `legacy-simprotection`。
  simProtection: 1,
  deckSamples: 1,
  // 🆕2026-10-26 ユーザー決定＝既定にした（cpuTurnEval 3シード 11/3・+0.092 [0.019, 0.164] 有意）。旧挙動は `legacy-cheer`。
  cheerValue: 1,
  // 🆕2026-12-19＝2＝手札を捨てるなどエナ・コイン以外の任意のコストも比べる（報告 b8ea5823／93ec9b78／29161d39）。1＝エナ・コインだけ（旧）。
  optionalCostLookahead: 2,
  // 🆕2026-12-14（バグ報告 929d142b・a24fa2ba）。旧挙動は `legacy-handvalue`。
  handLimitCap: 1,
  // 🆕2026-12-15（バグ報告 4d68a928）。旧挙動は `legacy-doomed`。
  battleDoomedOpp: 1,
  spellCycleBonus: 200,
  // 🆕2026-12-24（`docs/CPU_PLAN.md` CP-01）。旧挙動は `legacy-cp01`。
  searchSpellBonus: 1200,
  energyPlentyAt: 5,
  energyPlentyScale: 0.4,
  guardLowLife: 1,
  // 🆕2026-12-24（CP-02）。旧挙動は `legacy-cp02`。
  defenseLethal: 20000,
  // 🆕2026-12-25（CP-08）。旧挙動は `legacy-cp08`。
  grantAwareEval: 1,
  mainArtsLate: 4,
  mainArtsScale: 0.5,
  oppTurnPower: 0,
  nextTurnLethal: 20000,
  attackTriggerSim: 0,
  trashFuelTaper: 1,
  // 🆕2026-12-14（バグ報告 96576c82／fcfe38b9）。旧挙動は `legacy-attackartssearch`。
  attackArtsSearch: 1,
  // 🆕2026-12-14。旧挙動は `legacy-resonasearch`。
  resonaSearch: 1,
  // 🆕2026-12-14。旧挙動は `legacy-turnendtrash`。
  turnEndTrashValue: 1,
  // 🆕2026-12-14。旧挙動は `legacy-lethal`。
  lethalValue: 20000,
  // 🆕2026-12-14（ユーザー指摘）。旧挙動は `legacy-crashkeyword`／`legacy-usetimepay`。
  crashKeywordValue: 1,
  useTimePay: 1,
  costWaitValue: 500,
  // 🆕2026-12-15（`O-592`／`O-593`）。旧挙動は `legacy-artsdeclare`。
  artsDeclare: 1,
  // 🆕2026-12-15＝カード名の宣言を効果の狙いで選ぶ。旧挙動は `legacy-declarename`。
  declareNameSmart: 1,
  // 🆕2026-12-19（`S-41`）。旧挙動は `legacy-s41`。
  optionalCostSearch: 1,
  condAwareEval: 1,
  driveTriggers: 1,
  spellCountValue: 6000,
  trashFuelValue: 400,
  removeCost: 3000,
  multiTargetLookahead: 1,
  reviveShortCost: 3000,
  chargePlannedRemove: 1,
  chargeDeployKeep: 60000,
  chargeGuardFree: 1,
  searchDeployNow: 8000,
  lrigReattack: 1,
  riseSearch: 3000,
  searchFarLevel: 20000,
  weakTargetArtsCost: 5000,
  oneShotHandKeep: 3,
  oneShotWhiffCost: 2500,
  discardCountLookahead: 1,
  // 🆕2026-09-22＝ベットを判断する。旧挙動（一度もベットしない）は `legacy-bet`。
  betCoinValue: 1500,
};

/** ポリシーを1項目だけ差し替える（プリセットの定義用）。 */
const variant = (name: string, over: Partial<Omit<CpuPolicy, 'name'>>): CpuPolicy =>
  ({ ...DEFAULT_CPU_POLICY, ...over, name });

/**
 * 名前つきプリセット。
 *
 * ■ 2種類ある（混ぜない）
 *   - **自己検査用**（`no-spell` / `no-guard-keep` / `ignore-life`）＝**強い CPU の候補ではない**。
 *     どれも既定より弱くなるはずの方向へ振ってあり、**A/B が「差を検出できる」ことを確かめる**ために使う
 *     （差が出ないなら配線が死んでいる）。
 *   - 🆕**旧実装**（`legacy-*`）＝**その項目を入れる前の CPU**。A/B の A 側。⚠**消さない**。
 * 🔑**新しい候補を足すときは、ここに名前つきで足して `--b <名前>` で当てる。**
 */
export const CPU_POLICIES: Record<string, CpuPolicy> = {
  default: DEFAULT_CPU_POLICY,
  /** スペルを一切使わない（増分がこの下限に届かない）＝配線の自己検査用。 */
  'no-spell': variant('no-spell', { spellGainMin: Number.POSITIVE_INFINITY }),
  /** 【ガード】を手札に残さず全部場に出す＝配線の自己検査用。 */
  'no-guard-keep': variant('no-guard-keep', { keepGuards: 0 }),
  /** 🆕2026-09-25＝探索で【ガード】を温存しない（`searchKeepGuards` を入れる前の既定）。 */
  'legacy-guard-search': variant('legacy-guard-search', { searchKeepGuards: 0 }),
  /**
   * 🆕🔴§5.7 `S-6` 第3段（2026-09-22）＝**盤面をまったく採点しない**（`BoardWeights` を1つ残らず 0）。
   *
   * 🔴**これは「強い CPU の候補」ではなく、測定台の負の対照**＝
   *   「この A/B 台は**評価関数の質の差**を検出できるのか」を1コマンドで確かめるための基準。
   *   📏**実測（2026-09-22・6デッキ × 8シード × 2戦＝96戦）**＝
   *   **A が強い山 0／A が弱い山 4**（`WD06` は 組 0-0-8）／**全山合算のライフ差 -3.60 [-4.44, -2.77]**（48組）。
   *   ⇒ **台は「大きな差」なら確実に検出する**＝`S-6` 第2段の「微調整では差が出ない」は
   *   **「測れていない」ではなく「差が無い」**と読んでよい（この対照が無いと2つを分けられない）。
   * 🔑**キーを手で列挙しない**＝`BoardWeights` に重みを足したとき、対照から**その1つだけが漏れる**と
   *   「盤面を採点しない」が成立しなくなる（golden `§5.7 S-6 第3段` がキーの一致を検査する）。
   * ⚠**消さない**＝重みの構成を変えたら、まずこの対照で台の検出力を測り直す。
   */
  'no-board-eval': variant('no-board-eval', {
    boardWeights: (Object.fromEntries(
      Object.keys(DEFAULT_CPU_POLICY.boardWeights).map(k => [k, 0]),
    ) as unknown) as BoardWeights,
  }),
  /** ライフの価値を見ない（盤面の物量だけで判断する）＝配線の自己検査用。 */
  'ignore-life': variant('ignore-life', { boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, life: 0 } }),
  /**
   * 🆕§5.6 `C-11` の **A 側＝「打ち消せるなら必ず打ち消す」だった頃のカットイン判断**（`C-10` 第2段の v1）。
   * ⚠**消さない**＝`C-11` の A/B（`--a legacy-cutin --b default`）で使う。
   */
  /** 🆕2026-10-25＝リムーブを使わない（既定にする前の CPU）。⚠消さない＝A/B の A 側。 */
  'legacy-remove': variant('legacy-remove', { removeMoves: 0 }),
  /** 🆕2026-10-25＝場を離れたときの【自】を先読みに入れない（既定にする前の CPU）。 */
  'legacy-leavetriggers': variant('legacy-leavetriggers', { leaveTriggers: 0 }),
  'legacy-targetlookahead': variant('legacy-targetlookahead', { targetLookahead: 0 }),
  'legacy-defensearts': variant('legacy-defensearts', { defenseArtsLookahead: 0 }),
  'legacy-multichoice': variant('legacy-multichoice', { multiChoiceLookahead: 0 }),
  'legacy-targetturndamage': variant('legacy-targetturndamage', { targetTurnDamage: 0 }),
  /** 🆕2026-10-26＝パワー0以下のバニッシュで持ち主のエナが増えるのを採点に入れる（既定にする前の試験）。 */
  'zero-power-energy': variant('zero-power-energy', { zeroPowerEnergy: 1 }),
  /** 🆕2026-10-26＝先読みに保護・常時効果を入れる／山札の並びを4通り試す（既定にする前の試験）。 */
  'legacy-simprotection': variant('legacy-simprotection', { simProtection: 0 }),
  'legacy-s41b': variant('legacy-s41b', { multiTargetLookahead: 0, reviveShortCost: 0, chargePlannedRemove: 0 }),
  'deck-samples': variant('deck-samples', { deckSamples: 4 }),
  'cheer-value': variant('cheer-value', { cheerValue: 1, optionalCostLookahead: 1 }),
  /** 🆕2026-10-26＝チアガールを場から消えた扱い・任意コストは払えるなら払う（既定にする前の CPU）。 */
  'legacy-cheer': variant('legacy-cheer', { cheerValue: 0, optionalCostLookahead: 0 }),
  'legacy-handvalue': variant('legacy-handvalue', { handLimitCap: 0, spellCycleBonus: 0 }),
  'legacy-cp01': variant('legacy-cp01', { searchSpellBonus: 0, energyPlentyAt: 0, guardLowLife: 0 }),
  'legacy-cp03': variant('legacy-cp03', { chargeTempoAt: 0 }),
  'legacy-cp02': variant('legacy-cp02', { defenseLethal: 0 }),
  /** 🆕2026-12-25（CP-08）＝制限・渡した能力を採点に入れない／メイン専用アーツの値段を下げない／山が8枚を切るとトラッシュの値が0（CP-09）。 */
  'legacy-cp08': variant('legacy-cp08', { grantAwareEval: 0, mainArtsLate: 0, trashFuelTaper: 0, mainArtsScale: 1 }),
  /** 🆕2026-12-25（CP-12）＝メイン専用アーツの値段が守りのアーツと同じ。 */
  'legacy-cp12': variant('legacy-cp12', { mainArtsScale: 1 }),
  /** 🆕2026-12-25（CP-25）＝《ヘブン》の結果を読まずに殴る順番を決める。 */
  'legacy-heaven': variant('legacy-heaven', { heavenForecast: 0 }),
  /** 🆕2026-12-25（CP-25）＝ダウンのコストは左から・キーは払えればすぐ出す。 */
  'legacy-cp13': variant('legacy-cp13', { nextTurnLethal: 0 }),
  'legacy-defensetarget': variant('legacy-defensetarget', { defenseTargetSearch: 0 }),
  'legacy-cp25': variant('legacy-cp25', { fieldDownChoice: 0, keyHold: 0 }),
  /** 🆕2026-12-25（CP-23）＝エナが足りるかを、一番重い支払い1回分だけで決める。 */
  'legacy-turnspend': variant('legacy-turnspend', { chargeTurnSpend: 0 }),
  /** 🆕2026-12-25（CP-19）＝まだアタックできるルリグに点を付けない（【起】《ダウン》でアタックを捨てる損を見ない）。 */
  'legacy-lrigready': variant('legacy-lrigready', { lrigAttackReady: 0 }),
  /** 🆕2026-12-25（CP-20）＝コインの値段がベット1枚いくらの固定（もう使わないコインも惜しむ）。 */
  'legacy-coin': variant('legacy-coin', { coinValue: 0 }),
  'legacy-doomed': variant('legacy-doomed', { battleDoomedOpp: 0 }),
  'legacy-attackartssearch': variant('legacy-attackartssearch', { attackArtsSearch: 0 }),
  // 🆕2026-12-14＝クロスを見ない（報告 014a8307／5af7b64c の前）。
  'legacy-cross': variant('legacy-cross', { crossPairKeep: 0, crossAwareEval: 0, crossSlotValue: 0 }),
  'legacy-crossslot': variant('legacy-crossslot', { crossSlotValue: 0 }),
  'legacy-crossslot4000': variant('legacy-crossslot4000', { crossSlotValue: 4000 }),
  'legacy-resonasearch': variant('legacy-resonasearch', { resonaSearch: 0 }),
  'legacy-turnendtrash': variant('legacy-turnendtrash', { turnEndTrashValue: 0 }),
  'legacy-lethal': variant('legacy-lethal', { lethalValue: 0 }),
  'legacy-crashkeyword': variant('legacy-crashkeyword', { crashKeywordValue: 0 }),
  'legacy-usetimepay': variant('legacy-usetimepay', { useTimePay: 0, costWaitValue: 0 }),
  'legacy-artsdeclare': variant('legacy-artsdeclare', { artsDeclare: 0 }),
  /** 🆕2026-12-19＝CPU のバグ報告22件（`S-41`）で直す前の判断。 */
  'legacy-s41': variant('legacy-s41', {
    optionalCostLookahead: 1, optionalCostSearch: 0, condAwareEval: 0, driveTriggers: 0, spellCountValue: 0,
    trashFuelValue: 0, removeCost: 0, chargeDeployKeep: 0, searchDeployNow: 0, lrigReattack: 0, strengthWeights: { ...DEFAULT_CPU_POLICY.strengthWeights, banishRedirect: 0 },
  }),
  /** 🆕2026-12-21＝CPU観戦の報告4件（ライズ・サーチ・弱い相手へのアーツ・捨てる枚数）で直す前の判断。 */
  'legacy-s42': variant('legacy-s42', { riseSearch: 0, searchFarLevel: 0, weakTargetArtsCost: 0, discardCountLookahead: 0 }),
  /** 🆕2026-12-27＝手札が多くても・除く相手がいなくても、1回きりの札を使う（直す前の判断）。 */
  'legacy-oneshot': variant('legacy-oneshot', { oneShotHandKeep: 0, oneShotWhiffCost: 0 }),
  'legacy-chargeguard': variant('legacy-chargeguard', { chargeGuardFree: 0, chargeDeployKeep: 25000 }),
  'legacy-declarename': variant('legacy-declarename', { declareNameSmart: 0 }),
  /** 🆕2026-10-25＝次の相手ターンにバトルで落とされる見込みを割り引かない（既定にする前の CPU）。 */
  'legacy-nextturnloss': variant('legacy-nextturnloss', { boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, nextTurnLoss: 0 } }),
  'legacy-cutin': variant('legacy-cutin', { cutinGainMin: Number.NEGATIVE_INFINITY }),
  // 🆕2026-09-22＝ベットを一度も宣言しない（直す前の CPU）。
  'legacy-bet': variant('legacy-bet', { betCoinValue: Number.POSITIVE_INFINITY, coinValue: 0 }),
  /**
   * 🆕§5.7 `S-10` の **A 側＝2026-09-20 以前の盤面の採点そのもの**（生パワーを係数1.0 で加算・バトルの閾値項なし）。
   * 🔴**これは自己検査用ではなく「旧実装」**＝`S-10` の A/B（`--a legacy-power --b default`）で使う。
   * ⚠**消さない**＝消すと `S-10` の判断が再現できなくなる（`S-6` が重みを動かしたあとでも旧点との比較が要る）。
   */
  /**
   * 🆕2026-09-22 の **A 側＝アーツを使い切る値段を入れる前の採点**（`artsKept: 0`）。
   * ⚠**消さない**＝`--a legacy-arts --b default` の A/B で使う。
   */
  /** 🆕2026-10-23 に `openLane` を 6000 へ上げる前の採点。 */
  'legacy-openlane': variant('legacy-openlane', { boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, openLane: 3000 } }),
  'legacy-arts': variant('legacy-arts', { boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, artsKept: 0 } }),
  'legacy-power': variant('legacy-power', {
    boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, fieldPowerScale: 1, laneWin: 0 },
  }),
  /**
   * 🆕§5.7 `S-18` の **A 側＝「次のターン」項を入れる前の採点**（枚数の線形だけ）。
   * ⚠**消さない**＝`S-18` の A/B（`--a legacy-nextturn --b default`）で使う。
   */
  /**
   * 🆕§5.7 `S-16` の **B 側＝メインフェイズをビーム探索で決める CPU**（幅4・深さ4＝`--census-moves` の実測値）。
   * ⚠**探索が扱えない手**（アシストグロウ・レゾナ・ライズ・キー／ピース）は**従来の優先順のまま**。
   */
  search: variant('search', { searchWidth: 4, searchDepth: 4 }),
  /**
   * 🆕🔴§5.7 `S-25`（2026-09-21）＝**探索を入れる前の CPU（貪欲な優先順）**＝**既定を 4/4 へ上げたときの A 側**。
   * ⚠**消さない**＝「探索を入れて弱くなった」を後から測り直す唯一の口（`--a legacy-greedy --b default`）。
   */
  'legacy-greedy': variant('legacy-greedy', { searchWidth: 0, searchDepth: 0 }),
  /**
   * 🆕§5.7 `S-17` 第2段＝**メインの探索に加えてアタックの手順も探索する**。
   * 🔑**A/B の相手は `search`**（`default` ではない）＝**アタック探索だけの差**が出る。
   */
  'attack-order-v1': variant('attack-order-v1', { attackOrderV2: false }),
  'search-attack': variant('search-attack', { searchWidth: 4, searchDepth: 4, searchAttacks: true }),
  /**
   * 🆕§5.7 `S-17` 第3段＝**アタックの期待損を確率で見る**3本。🔑**A/B の相手は `search-attack`**（`default` ではない）
   *   ＝**第3段だけの差**が出る（第2段の混入を避ける＝`searchAttacks` を別 switch にしたのと同じ理由）。
   * ⚠**数値は実測の中央値**（LB の解決価値 2,500／デッキのガード 8枚）＝**手で「良さそうな値」を選んでいない**。
   */
  'search-attack-burst': variant('search-attack-burst', { searchWidth: 4, searchDepth: 4, searchAttacks: true, lifeBurstCost: 2500 }),
  'search-attack-guard': variant('search-attack-guard', { searchWidth: 4, searchDepth: 4, searchAttacks: true, guardDeckCount: 8 }),
  'search-attack-risk': variant('search-attack-risk', { searchWidth: 4, searchDepth: 4, searchAttacks: true, lifeBurstCost: 2500, guardDeckCount: 8 }),
  /** 🆕幅を広げた版（コストと勝率の関係を見る用）。 */
  'search-wide': variant('search-wide', { searchWidth: 8, searchDepth: 6 }),
  /**
   * 🆕§5.7 `S-16`＝**探索 ＋ 場のシグニを満額で数える**（`fieldPowerScale: 1`）。
   * 🔑**仮説の切り分け用**＝探索を入れると弱くなる（実測 27.5%）原因が「**召喚が損に見える**
   *   （手札 1500 ＞ 生パワー3000 の 0.25 倍＝750）」なのかを確かめる。
   */
  'search-power': variant('search-power', {
    searchWidth: 4, searchDepth: 4,
    boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, fieldPowerScale: 1 },
  }),
  /**
   * 🆕🔴§5.7 `S-26`（2026-09-21）＝**エナチャージが「強さだけ」で選んでいた頃の CPU**＝A/B の A 側。
   * ⚠**消さない**＝「ターンをまたいだチャージにして弱くなった」を後から測り直す唯一の口
   *   （`--a legacy-charge --b default`）。
   * 📏直した根拠＝**グロウ機会 214 のうち 15（7%）が払えず**（色7／枚数8）、
   *   **MAIN で空きゾーンがあるのに出せる札が手札に無い盤面が 22/98（22%）**（ケトッシー軸）。
   */
  'legacy-charge': variant('legacy-charge', { chargeGrowColor: 0, chargeKeepPlayable: 0, chargeFieldBlocked: 0 }),
  /**
   * 🆕§5.7 `S-28`＝**場のシグニをエナへ置く前の CPU**＝A/B の A 側（`--a legacy-fieldcharge --b default`）。
   * ⚠**消さない**＝この機構だけを切り分けて測り直す唯一の口。
   */
  'legacy-fieldcharge': variant('legacy-fieldcharge', { chargeFieldBlocked: 0 }),
  // 🆕2026-09-27＝エナが足りていても常にチャージする（旧挙動）。
  'legacy-chargeskip': variant('legacy-chargeskip', { chargeSkipSlack: -1 }),
  // 🆕2026-09-27＝「AかB」の選択肢を乱数で選ぶ（旧挙動）。
  'legacy-choice': variant('legacy-choice', { choiceLookahead: 0 }),
  // 🆕2026-09-28＝アシストグロウは候補の先頭を必ず使う（旧挙動）。
  'legacy-assistgrow': variant('legacy-assistgrow', { assistGrowAsArts: 0 }),
  // 🆕2026-10-20＝コスト付き任意【出】を使わない（旧挙動）。
  'legacy-onplaycost': variant('legacy-onplaycost', { onPlayCostPay: 0 }),
  // 🆕2026-12-27＝レベルの合計を見ずに捨てる（旧挙動）。
  'legacy-attacklimit': variant('legacy-attacklimit', { attackLimitAware: 0 }),
  'legacy-coinkey': variant('legacy-coinkey', { coinKeyCost: 0 }),
  'legacy-discardlevel': variant('legacy-discardlevel', { discardLevelMatch: 0 }),
  // 🆕2026-10-23＝知識ベースの使いどきでアーツを撃つ（A/B 用）。
  'kb-arts': variant('kb-arts', { knowledgeArtsUse: 1 }),
  /** 🆕2026-09-26＝**スペルを手札に残す加点を入れる前**（スペルは効果の点数だけで比べられ、真っ先にエナへ行っていた）。 */
  'legacy-spellcharge': variant('legacy-spellcharge', { chargeSpellKeep: 0 }),
  /** 🆕2026-12-19＝無色の札をエナへ置かない加点を入れる前。 */
  'legacy-colorlesscharge': variant('legacy-colorlesscharge', { chargeColorlessKeep: 0 }),
  /** 🆕§5.7 `S-22` を入れる前＝`thenAction` で読めない対象選択は乱数（対象宣言が全部ここに落ちていた）。 */
  'legacy-targetrandom': variant('legacy-targetrandom', { targetIntentByScope: 0 }),
  /** 🆕§5.7 `S-24` を入れる前のマリガン規則＝レベル3以上だけを戻す（レベル2は掘らない）。 */
  'legacy-mulligan': variant('legacy-mulligan', { mulliganLv1Target: 0 }),
  'legacy-nextturn': variant('legacy-nextturn', {
    boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, growReady: 0, handEmpty: 0, guardKept: 0, lrigLevel: 0 },
  }),
  // ─── 🆕§5.7 `S-21`＝探索の目的関数の候補（どれも `search` を A 側にして比べる）───
  /**
   * 🆕**案①＝このターンに通るダメージを終端に入れる**（`turnDamage`）。
   * 🔑**手番側の空きレーンにだけ上乗せ**する＝「出したシグニはこのターンに殴る」を価格に入れる。
   * 初期値 3000＝`openLane` と同額（合計 6000＝ライフ 7000 の 0.86枚分）。⚠**手で決めた初期値**。
   */
  'search-damage': variant('search-damage', {
    searchWidth: 4, searchDepth: 4,
    boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, turnDamage: 3000 },
  }),
  /**
   * 🆕**案③＝「何もしない」を選ばせない**（`actionBias: Infinity`）。
   * 🔑**候補が1つでも適用できたら必ず打つ**＝行動の中の最善だけを比べる。
   * ⚠**上限の検査**でもある＝これが負けるなら「打つこと自体が損」の盤面が実在する。
   */
  'search-act': variant('search-act', { searchWidth: 4, searchDepth: 4, actionBias: Number.POSITIVE_INFINITY }),
  /** 🆕**案③の控えめ版**＝「少しぐらい損でも打つ」（手札1枚分＝1500）。 */
  'search-act-mild': variant('search-act-mild', { searchWidth: 4, searchDepth: 4, actionBias: 1500 }),
  /** 🆕**案①＋③**＝価値の欠落を埋めつつ、同点なら打つ側へ寄せる。 */
  'search-damage-act': variant('search-damage-act', {
    searchWidth: 4, searchDepth: 4, actionBias: 1500,
    boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, turnDamage: 3000 },
  }),
  /**
   * 🆕**案①を探索なしで**＝`turnDamage` は `evaluateBoard` の項なので
   *   **従来の貪欲な選択（召喚・スペル・アーツ）にも効く**。探索の効果と分けて測るための側。
   */
  'damage-only': variant('damage-only', {
    boardWeights: { ...DEFAULT_CPU_POLICY.boardWeights, turnDamage: 3000 },
  }),
};

/** 名前からポリシーを引く。⚠**知らない名前は黙って既定に落とさない**（A と B が同じものになって勝率が無意味になる）。 */
export function resolveCpuPolicy(name: string): CpuPolicy {
  const p = CPU_POLICIES[name];
  if (!p) throw new Error(`unknown CPU policy: ${name}（使えるのは ${Object.keys(CPU_POLICIES).join(' / ')}）`);
  return p;
}

/**
 * 🆕§5.7 `S-25` ①／`S-6`＝**ポリシーの数値を名前で差し替える**（`"fieldPowerScale=1,openLane=1500"`）。
 *
 * 🔑**なぜ要るか**＝いままで仮説を1つ試すたびに `CPU_POLICIES` へプリセットを足していた＝
 *   **コードを変えないと測れない**＝重みの調整（`S-6`）が1歩も進まない。
 * 🔴**知らないキーは例外**（`resolveCpuPolicy` と同じ規律）＝打ち間違いが「既定のまま測った」に化けない。
 * ⚠**`boardWeights` のキーが先**（`life`／`openLane`／`fieldPowerScale` …）＝同名はポリシー側に無い。
 * ⚠**数値だけ**（`searchAttacks` のような真偽値は `1`／`0` で書く）。
 * ⚠**名前は `<元の名前>+<差分>`** になる＝勝率表にどの数値で回したかが残る（`S-9` の規律）。
 */
export function patchCpuPolicy(base: CpuPolicy, spec: string): CpuPolicy {
  const parts = spec.split(',').map(x => x.trim()).filter(Boolean);
  if (parts.length === 0) return base;
  let weights = { ...base.boardWeights };
  // 🆕§5.7 `S-6` 第2段＝接頭辞つきの3群（`BoardWeights` と同名のキーがあるので名前空間を分ける）。
  let strength = { ...base.strengthWeights };
  let keywords = { ...base.keywordValues };
  let planW = { ...base.planWeights };
  const top: Record<string, number | boolean> = {};
  for (const part of parts) {
    const [rawKey, rawVal] = part.split('=');
    const key = (rawKey ?? '').trim();
    const num = Number((rawVal ?? '').trim());
    if (!key || rawVal === undefined || !Number.isFinite(num)) {
      throw new Error(`CPU policy override の書き方: "key=数値[,key=数値…]"（受け取った: ${part}）`);
    }
    // 🔴**接頭辞つきは「知らない名前なら例外」**＝打ち間違いが「既定のまま測った」に化けない（下の既定の規律と同じ）。
    if (key.startsWith('strength.')) {
      const k = key.slice('strength.'.length);
      if (!(k in strength)) throw new Error(`unknown strength weight: ${k}（${Object.keys(strength).join(' / ')}）`);
      strength = { ...strength, [k]: num }; continue;
    }
    if (key.startsWith('keyword.')) {
      const k = key.slice('keyword.'.length);
      if (!(k in keywords)) throw new Error(`unknown keyword: ${k}（${Object.keys(keywords).join(' / ')}）`);
      keywords = { ...keywords, [k]: num }; continue;
    }
    if (key.startsWith('plan.')) {
      const k = key.slice('plan.'.length);
      if (!(k in planW)) throw new Error(`unknown plan weight: ${k}（${Object.keys(planW).join(' / ')}）`);
      planW = { ...planW, [k]: num }; continue;
    }
    if (key in weights) { weights = { ...weights, [key]: num }; continue; }
    if (key === 'attackLimitAware' || key === 'discardLevelMatch' || key === 'coinKeyCost' || key === 'chargeTurnSpend' || key === 'heavenForecast' || key === 'fieldDownChoice' || key === 'keyHold' || key === 'defenseTargetSearch' || key === 'condPairKeep' || key === 'conditionProgressValue' || key === 'watchTriggers' || key === 'tempPowerExpire' || key === 'lrigAttackReady' || key === 'coinValue' || key === 'oppTurnPower' || key === 'nextTurnLethal' || key === 'attackTriggerSim' || key === 'searchWidth' || key === 'searchDepth' || key === 'spellGainMin' || key === 'keepGuards' || key === 'searchKeepGuards' || key === 'actionBias'
      || key === 'lifeBurstCost' || key === 'guardDeckCount' || key === 'guardKeepValue'
      || key === 'chargeGrowColor' || key === 'chargeKeepPlayable' || key === 'chargeFarLevelScale'
      || key === 'chargeFieldBlocked' || key === 'chargeSpellKeep' || key === 'chargeColorlessKeep' || key === 'optionalCostSearch' || key === 'condAwareEval' || key === 'driveTriggers' || key === 'spellCountValue' || key === 'trashFuelValue' || key === 'removeCost' || key === 'multiTargetLookahead' || key === 'reviveShortCost' || key === 'chargePlannedRemove' || key === 'chargeDeployKeep' || key === 'chargeGuardFree' || key === 'searchDeployNow' || key === 'lrigReattack' || key === 'riseSearch' || key === 'searchFarLevel' || key === 'weakTargetArtsCost' || key === 'oneShotHandKeep' || key === 'oneShotWhiffCost' || key === 'discardCountLookahead' || key === 'levelKeep' || key === 'crossPairKeep' || key === 'crossAwareEval' || key === 'crossSlotValue' || key === 'chargeSkipSlack' || key === 'choiceLookahead' || key === 'assistGrowAsArts' || key === 'onPlayCostPay' || key === 'knowledgeArtsUse' || key === 'keyTrashAbility' || key === 'targetIntentByScope' || key === 'mulliganLv1Target'
      || key === 'cutinGainMin' || key === 'betCoinValue' || key === 'removeMoves' || key === 'leaveTriggers' || key === 'targetLookahead' || key === 'defenseArtsLookahead' || key === 'multiChoiceLookahead' || key === 'targetTurnDamage' || key === 'zeroPowerEnergy' || key === 'simProtection' || key === 'deckSamples' || key === 'cheerValue' || key === 'optionalCostLookahead' || key === 'handLimitCap' || key === 'battleDoomedOpp' || key === 'spellCycleBonus' || key === 'searchSpellBonus' || key === 'energyPlentyAt' || key === 'energyPlentyScale' || key === 'guardLowLife' || key === 'chargeTempoAt' || key === 'defenseLethal' || key === 'grantAwareEval' || key === 'mainArtsLate' || key === 'mainArtsScale' || key === 'trashFuelTaper' || key === 'attackArtsSearch' || key === 'resonaSearch' || key === 'turnEndTrashValue' || key === 'lethalValue' || key === 'crashKeywordValue' || key === 'useTimePay' || key === 'costWaitValue' || key === 'artsDeclare' || key === 'declareNameSmart') {
      top[key] = num; continue;
    }
    if (key === 'searchAttacks' || key === 'attackOrderV2') { top[key] = num !== 0; continue; }
    throw new Error(`unknown CPU policy key: ${key}（重み＝${Object.keys(base.boardWeights).join(' / ')}`
      + ` ／ ポリシー＝attackLimitAware / discardLevelMatch / coinKeyCost / chargeTurnSpend / heavenForecast / fieldDownChoice / keyHold / defenseTargetSearch / condPairKeep / conditionProgressValue / watchTriggers / tempPowerExpire / lrigAttackReady / coinValue / oppTurnPower / nextTurnLethal / attackTriggerSim / searchWidth / searchDepth / spellGainMin / keepGuards / searchKeepGuards / actionBias / searchAttacks`
      + ` / lifeBurstCost / guardDeckCount / guardKeepValue / chargeGrowColor / chargeKeepPlayable / chargeFarLevelScale / chargeFieldBlocked / chargeSpellKeep / chargeColorlessKeep / optionalCostSearch / condAwareEval / driveTriggers / spellCountValue / trashFuelValue / removeCost / multiTargetLookahead / reviveShortCost / chargePlannedRemove / chargeDeployKeep / chargeGuardFree / searchDeployNow / lrigReattack / riseSearch / searchFarLevel / weakTargetArtsCost / oneShotHandKeep / oneShotWhiffCost / discardCountLookahead / levelKeep / crossPairKeep / crossAwareEval / crossSlotValue / chargeSkipSlack / choiceLookahead / assistGrowAsArts / onPlayCostPay / knowledgeArtsUse / keyTrashAbility / targetIntentByScope / mulliganLv1Target / cutinGainMin / betCoinValue / removeMoves / leaveTriggers / targetLookahead / defenseArtsLookahead / multiChoiceLookahead / targetTurnDamage / zeroPowerEnergy / simProtection / grantAwareEval / mainArtsLate / mainArtsScale / trashFuelTaper / deckSamples / cheerValue / optionalCostLookahead / handLimitCap / battleDoomedOpp / spellCycleBonus / searchSpellBonus / energyPlentyAt / energyPlentyScale / guardLowLife / chargeTempoAt / defenseLethal / attackArtsSearch / resonaSearch / turnEndTrashValue / lethalValue / crashKeywordValue / useTimePay / costWaitValue / artsDeclare / declareNameSmart`
      + ` ／ 接頭辞つき＝strength.<${Object.keys(base.strengthWeights).join('|')}>`
      + ` / plan.<${Object.keys(base.planWeights).join('|')}> / keyword.<キーワード名>）`);
  }
  return {
    ...base, ...top, boardWeights: weights, strengthWeights: strength, keywordValues: keywords, planWeights: planW,
    name: `${base.name}+${parts.join(',')}`,
  };
}
