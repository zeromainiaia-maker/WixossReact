// フレーバーテキストの話者（「～タマ～」）の前後を半角スペース1つで区切る（2026-12-22 ユーザー要望）。
//   ・すでに半角スペースならそのまま、全角スペースは半角に入れ替える。文頭・文末と改行の隣には足さない。
//   ・「う～ん」「みるる～！」のように、のばす音の「～」も多い ⇒ 話者と分かる組だけを区切る。
//     話者＝①全カードの「本文～話者～」の形から集めた名前、②文の終わりの記号の直後か文末にある、記号を含まない名前。
const SPEAKER_END = /^[^～~]*[～~]([^～~。！？」♪、]+)[～~]$/;
const PLAIN_NAME = /^[^～~。！？「」♪、\s]([^～~。！？「」♪、\r\n]*[^～~。！？「」♪、\s])?$/;
const SENTENCE_END = /[。！？!?」…‥・♪★☆）)]$/;
// 話者の名前の中に「～」や「！」があって上の規則では切り出せないもの。
const SPECIAL_NAMES = ['きゅるきゅる～ん☆', 'ミガワリアーヤ！'];
const SPACES = /[ \t\u3000]*/;

/** 全カードの文から話者の名前を集める。 */
export function flavorSpeakers(flavors) {
  return new Set(['ギルダ', ...flavors.map(t => SPEAKER_END.exec(t)?.[1]).filter(Boolean)]); // ギルダ＝記号の後でも文末でもない形（WDK11-013）でしか出ない
}

/** `text` の中の話者の範囲（両端の「～」を含む）。 */
function speakerSpans(text, speakers) {
  const at = [...text.matchAll(/[～~]/g)].map(m => m.index);
  const spans = [];
  for (const n of SPECIAL_NAMES) if (text.endsWith(`～${n}～`)) return [[text.length - n.length - 2, text.length]];
  for (let i = 0; i + 1 < at.length; i++) {
    const name = text.slice(at[i] + 1, at[i + 1]);
    const before = text.slice(0, at[i]).trimEnd();
    const isEnd = at[i + 1] === text.length - 1;
    if (speakers.has(name) || (PLAIN_NAME.test(name) && (isEnd || SENTENCE_END.test(before)))) { spans.push([at[i], at[i + 1] + 1]); i++; }
  }
  // 閉じの「～」が無い話者（「…予防です！～カヤッパ」）。
  const last = at.at(-1);
  if (last !== undefined && last >= (spans.at(-1)?.[1] ?? 0) && SENTENCE_END.test(text.slice(0, last).trimEnd()) && PLAIN_NAME.test(text.slice(last + 1))) spans.push([last, text.length]);
  return spans;
}

export function spaceFlavorSpeakers(text, speakers) {
  let out = '', from = 0;
  for (const [s, e] of speakerSpans(text, speakers)) {
    const head = (out + text.slice(from, s)).replace(/[ \t\u3000]+$/, m => (/^ +$/.test(m) ? m : ' '));
    out = head + (head && !/\s$/.test(head) ? ' ' : '') + text.slice(s, e);
    const gap = SPACES.exec(text.slice(e))[0];
    from = e + gap.length;
    if (from < text.length && !/[\r\n]/.test(text[from])) out += gap && /^ +$/.test(gap) ? gap : ' ';
  }
  return out + text.slice(from);
}
