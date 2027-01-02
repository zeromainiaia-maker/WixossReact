import notImplementedCards from '../data/notImplementedCards.json';
import deferredLowResCards from '../data/deferredLowResCards.json';
import erratumArtCards from '../data/erratumArtCards.json';

// カードデータに入っていない番号（実装しないカード・画像の大きさで見送ったカード・エラッタカード）＝絵柄としても残さない
const NOT_IMPLEMENTED_NUMS = new Set([...notImplementedCards, ...deferredLowResCards, ...erratumArtCards].map(c => c.num));

/**
 * 🆕2026-12-16（ユーザー決定）＝**エラッタカード**（テキスト変更前の印刷）を外し、同じカードの別の印刷を本体にした。
 * 例＝`WX03-032`《羅植　カーノ》→ `WX15-Re09`。保存済みのデッキはその本体へ付け替える（絵柄としては残さない）。
 */
const MERGED_ERRATUM_ART: Readonly<Record<string, string>> =
  Object.fromEntries(erratumArtCards.map(c => [c.num, c.replacedBy]));

/**
 * **本体から絵柄違い（`_Variants.csv`）へ移したカード番号**（2026-10-23 ユーザー要望）。
 *
 * 🔑同じカードが表記ゆれで別名になり、本体が2枚に割れていたものを1枚へまとめた。移した番号はもう本体に無いので、
 *   その番号を入れて保存されたデッキは**読み込むときに本体の番号へ付け替え、元の番号は絵柄の指定として残す**。
 *   ⚠DB の行は書き換えない（他のユーザーの行には書けない）＝読むたびに付け替える。
 * - `WXDi-D03-020`《サーバント　＃》→ `WXDi-D01-020`《サーバント　#》（全角11枚・半角79枚＝多いほうの半角へ統一）
 * - ほか17組（全角・半角／空白／＝と=／ⅢとIII の違いだけで本体が2枚）＝本文・効果が完全一致することを確かめてから、
 *   先に収録された本体へまとめた。表記は**本体と絵柄違いを合わせて多いほう**、同数なら**同じシリーズの多いほう**
 *   （タウィル・ウムルは「＝」／あーやは「Ⅲ」「Ⅱ」／羅原は全角英字／英の札は「＃」／名前の区切りは全角空白）。
 */
export const MERGED_CARD_NUMS_SQL_2026_10_23: Readonly<Record<string, string>> = {
  'WXDi-D03-020': 'WXDi-D01-020',
  'SP12-013': 'WX06-010',       // 永らえし者　タウィル＝ノル
  'PR-186': 'WX09-007',         // 導きし者　タウィル＝フィーラ
  'PR-187': 'WX09-009',         // 虚心の鍵主　ウムル＝フィーラ
  'WD23-009-A': 'WX16-013',     // とってもあーや！Ⅲ
  'WD23-010-A': 'WX16-014',     // きらめきあーや！Ⅱ
  'PR-247': 'WX17-Re03',        // コードアート　B・B・Q
  'SP12-006': 'PR-202',         // エルドラ×マーク０
  'SPK16-8C': 'PR-465',         // 時英の埋設　＃タイプス＃
  'SPK03-21': 'WXK09-022',      // コード・ピルルク　GND
  'WDK-F01-02': 'WDA-F02-02',   // アロス・ピルルク　ＴＲＩ
  'WDK-F01-04': 'WDA-F02-04',   // アロス・ピルルク　ＭＯＮＯ
  'WDK-F01-03': 'WDK02-003',    // アロス・ピルルク　ＤＩ
  'WXDi-D09-P27': 'WXDi-D05-021', // RANDOM　BAD
  'WX25-P2-118': 'WXDi-P09-048',  // コードハート　ピルルクAPEX//メモリア
  'SPDi01-121': 'WX25-P1-115',    // 羅原　Ｄｙ
  'WX25-CD1-06': 'WX25-CP1-030',  // 出張！百夜堂　海の家FC計画
  'SPDi37-06': 'WX24-D3-25',      // TOO　BADLY
};

/**
 * **レベル０のルリグで、名前が違っても絵柄違いとしてまとめたもの**（2026-12-02 ユーザー指定）。
 * 組の指定（各行の先頭が本体）は `docs/lists/lv0_lrig_variants.csv`。レベル０のルリグは効果を持たないので、本体の性能だけが残る。
 * 移したカードに付いていた絵柄違いも、名前を本体に合わせて本体の絵柄違いへ移した。
 * PR-340 は名前を「あーや！」→「あーや！０」に変えた（ユーザー指示）。
 * ⚠DB の行は書き換えていない＝読み込むたびに付け替える。
 */
const MERGED_LV0_LRIGS: Readonly<Record<string, string>> = {
  // MC.LION-standby
  'WXDi-P15-024': 'WXDi-D04-001', 'SPDi03-04': 'WXDi-D04-001',
  // 英血の器　優羽莉　Ｌｖ０
  'PR-K042': 'WDK08-L05',
  // DJ.LOVIT-standby
  'SPDi03-05': 'WXDi-D04-005',
  // VJ.WOLF-standby
  'SPDi03-06': 'WXDi-D04-008',
  // アイヤイ★ベット
  'PR-302': 'WD12-005',
  // 未来へ前進　アキノ
  'WXDi-P14-072': 'WXDi-D03-005', 'SPDi03-02': 'WXDi-D03-005',
  // 未来へ進む　アザエラ
  'SPDi34-25': 'WXDi-P16-020',
  // 紡ぎし扉　アト＝ノル
  'SPDi44-01': 'WXDi-D01-001', 'SPDi34-24': 'WXDi-D01-001',
  // あーや！０
  'PR-351': 'PR-340', 'PR-390': 'PR-340', 'SP20-003': 'PR-340',
  // 黒衣の花嫁　アルフォウ
  'WDK17-005': 'SP35-026', 'PR-299': 'SP35-026', 'WXDi-P11-020': 'SP35-026',
  // 奇跡の軌跡　アン
  'PR-448': 'SP07-005', 'PR-168': 'SP07-005', 'WXDi-P14-016': 'SP07-005',
  // ゼロ/メイデン　イオナ
  'PR-067': 'WD07-005',
  // 花蕾の巫女　ユキ
  'SP18-002': 'WDK07-Y05', 'PR-K040': 'WDK07-Y05',
  // 創造の鍵主　ウムル＝ノル
  'PR-452': 'WD08-005', 'PR-170': 'WD08-005', 'SPDi44-13': 'WD08-005',
  // 奏世の鍵主　ウムル＝ノル
  'PR-K053': 'WDK09-005', 'WXDi-D01-008': 'WDK09-005',
  // 閻魔　ウリス
  'PR-K055': 'WD05-005', 'WD14-006': 'WD05-005', 'WDK10-005': 'WD05-005', 'WXDi-P14-019': 'WD05-005',
  // エルドラ＝マーク０
  'PR-068': 'WD06-005', 'PR-202': 'WD06-005', 'PR-239': 'WD06-005', 'WDK07-E05': 'WD06-005',
  'WXDi-P15-015': 'WD06-005',
  // カーニバル　―０―
  'PR-379': 'WD21-005', 'PR-412': 'WD21-005',
  // 意思を紡ぐ　ガブリエラ
  'SPDi34-27': 'WXDi-P16-017',
  // 駄姫　グズ子
  'PR-413': 'WDA-F05-06', 'PR-K025': 'WDA-F05-06', 'WXDi-P15-021': 'WDA-F05-06',
  // 悠久の使者　サシェ・ヌーベル
  'PR-300': 'WD09-005', 'PR-210': 'WD09-005',
  // サンガ　START
  'SPDi03-12': 'WXDi-D06-008',
  // 永らえし者　タウィル＝ノル
  'PR-171': 'WX06-010', 'PR-278': 'WX06-010', 'SPDi44-09': 'WX06-010',
  // 奏でし者　タウィル＝ノル
  'WXDi-D01-005': 'WDK14-005',
  // 新月の巫女　タマヨリヒメ
  'PR-103': 'WD01-005', 'PR-150': 'WD01-005', 'PR-408': 'WD01-005', 'PR-425': 'WD01-005',
  'PR-K057': 'WD01-005', 'PR-Di036': 'WD01-005', 'WD13-007': 'WD01-005', 'SP01-005': 'WD01-005',
  'SPDi16-03': 'WD01-005',
  // タマヨリヒメ之零
  'SPDi44-05': 'WD10-005',
  // ニューボーン　Dr.タマゴ
  'WXDi-P15-027': 'WXDi-D05-001', 'SPDi03-07': 'WXDi-D05-001',
  // ドーナ　START
  'PR-410': 'WDA-F04-06',
  // ナナシ　其ノ無
  'PR-353': 'WD19-005',
  // 月ノ美兎
  'WXK10-114': 'WXK10-120', 'SPK24-11': 'WXK10-120', 'SPK24-16': 'WXK10-120', 'SPK24-15': 'WXK10-120',
  'SPK24-14': 'WXK10-120', 'SPK24-13': 'WXK10-120', 'SPK24-12': 'WXK10-120', 'SPK24-08': 'WXK10-120',
  'SPK24-07': 'WXK10-120', 'SPK24-02': 'WXK10-120', 'SPK24-03': 'WXK10-120', 'SPK24-01': 'WXK10-120',
  'SPK23-24': 'WXK10-120', 'SPK23-22': 'WXK10-120', 'SPK23-21': 'WXK10-120', 'SPK23-23': 'WXK10-120',
  'SPK23-20': 'WXK10-120', 'SPK23-19': 'WXK10-120', 'SPK23-18': 'WXK10-120', 'SPK23-17': 'WXK10-120',
  'SPK23-16': 'WXK10-120', 'SPK23-15': 'WXK10-120', 'SPK23-14': 'WXK10-120', 'SPK23-12': 'WXK10-120',
  'SPK23-13': 'WXK10-120', 'SPK23-11': 'WXK10-120', 'SPK23-02': 'WXK10-120', 'SPK23-09': 'WXK10-120',
  'SPK23-06': 'WXK10-120', 'SPK23-08': 'WXK10-120', 'SPK23-07': 'WXK10-120', 'SPK23-05': 'WXK10-120',
  'WXK10-115': 'WXK10-120', 'SPK23-04': 'WXK10-120', 'SPK23-03': 'WXK10-120', 'SPK23-01': 'WXK10-120',
  'WXK10-116': 'WXK10-120', 'WXK11-093': 'WXK10-120', 'WXK11-092': 'WXK10-120',
  'WXK10-117': 'WXK10-120', 'WXK11-091': 'WXK10-120', 'WXK10-118': 'WXK10-120', 'WXK10-119': 'WXK10-120',
  'WXK11-087': 'WXK10-120', 'WXK11-090': 'WXK10-120',
  // 樋口楓
  'SPK24-10': 'WXK10-121', 'WXK11-088': 'WXK10-121',
  // 静凛
  'SPK24-09': 'WXK10-122', 'WXK11-089': 'WXK10-122',
  // ニューボーン　ノヴァ
  'SPDi03-08': 'WXDi-D05-005',
  // 冥者　ハナレ
  'PR-303': 'SP35-027',
  // ニューボーン　バン
  'SPDi03-09': 'WXDi-D05-008',
  // 欠片へ一歩　ヒラナ
  'SPDi03-01': 'WXDi-D03-001',
  // コード・ピルルク
  'PR-172': 'WD03-005', 'PR-282': 'WD03-005', 'PR-400': 'WD03-005', 'PR-401': 'WD03-005',
  'SPDi16-02': 'WD03-005', 'PR-K009': 'WD03-005', 'PR-Di023': 'WD03-005', 'WXDi-P14-013': 'WD03-005',
  'SP09-003': 'WD03-005', 'PR-Di037': 'WD03-005', 'WDA-F02-05': 'WD03-005',
  // マドカ　START
  'SPDi03-11': 'WXDi-D06-005',
  // ママ♥０
  'SPDi17-01': 'WD20-005', 'SPDi17-02': 'WD20-005', 'SPDi17-03': 'WD20-005', 'WX26-P2-024': 'WD20-005',
  'PR-409': 'WD20-005',
  // 現実の行方　ミカエラ
  'SPDi34-26': 'WXDi-P16-023',
  // みこみこ☆ぜろ
  'SPDi34-05': 'WXDi-P12-017', // 2026-12-02 ディソナのみこみこ☆ぜろぜろへ移した（ユーザー指定）
  // ミュウ＝ハッチ
  'PR-301': 'WD11-005', 'PR-K062': 'WD11-005', 'WXDi-P13-091': 'WD11-005',
  // ミルルン・ノット
  'PR-169': 'SP06-005',
  // ムジカ　START
  'SPDi03-10': 'WXDi-D06-001',
  // メル＝レディ
  'PR-352': 'WD18-005',
  // 遊月・零
  'PR-069': 'WD15-005', 'PR-306': 'WD15-005', 'SPDi34-13': 'WD15-005', 'WXDi-P14-010': 'WD15-005',
  // リゼ　レベル０
  'SPDi02-02': 'WXDi-D02-01LAT',
  // 星占の巫女　リメンバ
  'WXDi-P10-010': 'SP12-012', 'PR-298': 'SP12-012', 'WX24-P3-011': 'SP12-012',
  // 純真の記憶　リル
  'PR-350': 'WD17-005', 'SPDi16-01': 'WD17-005', 'WXDi-P15-012': 'WD17-005',
  // 明日へ飛翔　レイ
  'SPDi03-03': 'WXDi-D03-008',
  // レイラ＝ニュートラル
  'PR-K001': 'WDK01-005',
  // 花代・零
  'PR-438': 'WD02-005', 'WXK07-010': 'WD02-005', 'SP09-002': 'WD02-005', 'SPK22-04': 'WD02-005',
  // 闘娘　緑姫
  'PR-K003': 'WD04-005', 'WDK03-005': 'WD04-005', 'SP09-004': 'WD04-005',
  'SPDi34-09': 'WXDi-P13-020', // 2026-12-02 ディソナの霊令　緑姫へ移した（ユーザー指定）
};

/** 付け替え先がさらに移されていたら最後の本体までたどる（例: SP12-006 → PR-202 → WD06-005）。 */
const flattenMerged = (m: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(m).map(([from, to]) => {
    let t = to;
    for (let i = 0; i < 10 && m[t]; i++) t = m[t];
    return [from, t];
  }));

export const MERGED_CARD_NUMS: Readonly<Record<string, string>> =
  flattenMerged({ ...MERGED_CARD_NUMS_SQL_2026_10_23, ...MERGED_LV0_LRIGS, ...MERGED_ERRATUM_ART });

type DeckLike = {
  main_deck?: string[] | null;
  lrig_deck?: string[] | null;
  thumbnail_card_num?: string | null;
  thumbnail_sub_l?: string | null;
  thumbnail_sub_r?: string | null;
  center_lrig?: string | null;
  assist_lrig_l?: string | null;
  assist_lrig_r?: string | null;
  art_overrides?: Record<string, string> | null;
  cpu_plan?: unknown;
};

const remap = (n: string) => {
  const [num, ...rest] = String(n).split('#');
  const to = MERGED_CARD_NUMS[num];
  return to ? [to, ...rest].join('#') : n;
};

const remapDeep = (v: unknown): unknown =>
  typeof v === 'string' ? remap(v)
    : Array.isArray(v) ? v.map(remapDeep)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remapDeep(x)]))
        : v;

/** デッキの行に残っている移した番号を本体の番号へ付け替える（移した番号は `art_overrides` に絵柄として残す）。 */
export function migrateMergedCardNums<T extends DeckLike>(row: T): T {
  const used = [...(row.main_deck ?? []), ...(row.lrig_deck ?? [])].map(n => String(n).split('#')[0]);
  const hits = Object.keys(MERGED_CARD_NUMS).filter(n => used.includes(n) || row.thumbnail_card_num === n
    || row.thumbnail_sub_l === n || row.thumbnail_sub_r === n);
  if (hits.length === 0) return row;
  const art = { ...(row.art_overrides ?? {}) };
  // 移した番号を本体として選んでいた絵柄（`art_overrides` のキー）も本体へ引き継ぐ
  for (const from of Object.keys(art)) {
    const to = MERGED_CARD_NUMS[from];
    if (!to) continue;
    art[to] ??= art[from];
    delete art[from];
  }
  // 実装しないカード・画像の大きさで見送ったカードは絵柄違いに無い＝絵柄としては残さない
  for (const from of hits) if (!NOT_IMPLEMENTED_NUMS.has(from)) art[MERGED_CARD_NUMS[from]] ??= from;
  return {
    ...row,
    main_deck: row.main_deck?.map(remap) ?? row.main_deck,
    lrig_deck: row.lrig_deck?.map(remap) ?? row.lrig_deck,
    thumbnail_card_num: row.thumbnail_card_num ? remap(row.thumbnail_card_num) : row.thumbnail_card_num,
    thumbnail_sub_l: row.thumbnail_sub_l ? remap(row.thumbnail_sub_l) : row.thumbnail_sub_l,
    thumbnail_sub_r: row.thumbnail_sub_r ? remap(row.thumbnail_sub_r) : row.thumbnail_sub_r,
    center_lrig: row.center_lrig ? remap(row.center_lrig) : row.center_lrig,
    assist_lrig_l: row.assist_lrig_l ? remap(row.assist_lrig_l) : row.assist_lrig_l,
    assist_lrig_r: row.assist_lrig_r ? remap(row.assist_lrig_r) : row.assist_lrig_r,
    art_overrides: art,
    cpu_plan: row.cpu_plan === undefined ? row.cpu_plan : remapDeep(row.cpu_plan),
  };
}
