/**
 * 「以下の３つから１つを選ぶ」の選択肢ラベルを原文の①②③の文で出す（2026-09-28 バグ報告 7e71c7d1）。
 *
 * 🔴live の `CHOOSE` の選択肢は **562カード／1,310肢が `選択肢1`〜の汎用ラベル**のまま＝画面には
 *   「選択肢1／選択肢2／選択肢3」としか出ず、どれが何の効果か分からなかった（`WX20-078` エンザ）。
 * 🔑カード原文の丸数字の区切りから k 番目の文を引く。**①〜の並びが原文に1組だけのとき**に限る
 *   （複数の能力がそれぞれ①②③を持つカードは、どの組か決められないので汎用ラベルのまま）。
 *   ⚠**肢の数＝丸数字の数**のときだけ当てる＝`WX20-078` ①の中の「エナゾーンに置くかカードを１枚引く」の2択は
 *   同じ `選択肢1/2` のラベルを持つが、①②の文ではない。
 * ⚠React 非依存の純関数＝golden から import して検査する。
 */
const CIRCLED = '①②③④⑤⑥⑦⑧⑨';

export function choiceLabelFromText(label: string, effectText: string | undefined, optionCount: number): string {
  // 手で書いた「①…」（原文と言い回しが違う）も、その番号の原文にする＝表示は原文の1通りだけ。
  const m = /^選択肢(\d)$|^([①-⑨])/.exec(label);
  if (!m || !effectText) return label;
  const k = m[1] ? Number(m[1]) : CIRCLED.indexOf(m[2]) + 1;
  if (k < 1 || k > CIRCLED.length) return label;
  // ①の出現が1回だけ（＝①②③の組が1つだけ）のときに限る。
  //   「①を行う」「①か②を行う」「①の効果では」は肢の番号を指しているだけ＝数えない（`WXDi-P07-010`・`WD14-011`）。
  const heads = [...effectText.matchAll(/①(?!を行う|か[②-⑨]|と[②-⑨]|の効果)/g)].map(h => h.index);
  if (heads.length !== 1) return label;
  const firstPos = heads[0];
  // 肢の数が丸数字の数と一致するときだけ（入れ子の「AかBを選ぶ」の2択を①②へ誤って当てない）
  const marks = [...CIRCLED].filter(c => effectText.includes(c)).length;
  if (m[1] && marks !== optionCount) return label;
  const start = effectText.indexOf(CIRCLED[k - 1], firstPos);
  if (start < 0) return label;
  let end = effectText.length;
  const next = effectText.indexOf(CIRCLED[k] ?? '\u0000', start + 1);
  if (next >= 0) end = next;
  // 最後の肢は次の能力（【…】）の手前まで
  //   ⚠`【ウィルス】` のような語も【】で書かれる＝能力の見出し（【自】【起】【常】【出】…）だけで切る
  if (next < 0) end = lastChoiceEnd(effectText, start);
  const body = effectText.slice(start, end).trim();
  return body.length > 1 ? body : label;
}

/**
 * 最後の肢の終わり。
 * 🔴2026-12-28＝旧は能力の見出し（【自】【常】…）を最初に見つけた所で切っていた＝**「それは「【常】：アタックできない。」を得る」が
 *   「それは「」で途切れていた**（17肢）。⇒「」の中は見出しと数えない。
 * 逆に、選択の全体が「」で囲まれた付与能力（『【自】：…②…。』を得る）は、自分より外側の閉じカッコで終わる（余分な「」を得る。」が付いていた）。
 * 肢の後ろの注釈（…）は、選ぶ中身ではないので付けない。
 */
function lastChoiceEnd(text: string, start: number): number {
  const ability = /^【(自|起|常|出|絆[^】]*|ライフバースト|チーム[^】]*|ソウル|トラップ)】/;
  let depth = 0;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '「' || c === '『') depth++;
    else if (c === '」' || c === '』') { if (depth === 0) return i; depth--; }
    else if (depth === 0 && (text.slice(i - 1, i) === '。' && c === '（' || c === '【' && ability.test(text.slice(i, i + 24)))) return i;
  }
  return text.length;
}

/** 原文に①②の無い2択の文の表記を、カードの原文に揃える（枚数は全角・【エナチャージ１】をする）。カード名は触らない。 */
function unifyChoiceNotation(label: string): string {
  return label
    .replace(/(^|[^0-9０-９])([0-9])(?=枚|体|つ|回)/g, (_, pre: string, d: string) => pre + String.fromCharCode(d.charCodeAt(0) + 0xFEE0))
    .replace(/^(?:【エナチャージ([0-9０-９])】|エナチャージ([0-9０-９]))(?:をする)?$/, (_, a?: string, b?: string) =>
      `【エナチャージ${(a ?? b)!.replace(/[0-9]/, d => String.fromCharCode(d.charCodeAt(0) + 0xFEE0))}】をする`);
}

/**
 * 🆕2026-12-25＝いま解決している能力の文（ライフバースト・ドライブなど）から先に引き、無ければカードの効果欄から引く。
 * 🔴旧は効果欄（`EffectText`）だけを見ていた＝**ライフバーストの選択肢が206効果で「選択肢1／選択肢2」のまま**だった。
 */
export function choiceLabelOfEffect(label: string, abilityText: string | undefined, effectText: string | undefined, optionCount: number, actionType?: string): string {
  const own = choiceLabelFromText(label, abilityText, optionCount);
  if (own !== label) return own;
  const card = choiceLabelFromText(label, effectText, optionCount);
  if (card !== label) return card;
  if (!/^選択肢\d$/.test(label)) return unifyChoiceNotation(label);
  // ①②の無い「カードを引くか【エナチャージ】をする」の2択＝することをそのまま書く
  return /^DRAW/.test(actionType ?? '') ? 'カードを引く' : /^ENERGY_CHARGE/.test(actionType ?? '') ? '【エナチャージ】をする' : label;
}
