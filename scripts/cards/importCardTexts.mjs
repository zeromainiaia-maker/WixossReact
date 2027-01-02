// フリガナとフレーバーテキストの取り込み（2026-12-21）。書き先＝`public/data/CardDatas/_Texts.csv`（CardNum,Furigana,FlavorText）。
//   node scripts/cards/importCardTexts.mjs <CSV>            … 下見（件数・直した所・気になる読み）
//   node scripts/cards/importCardTexts.mjs <CSV> --apply    … 取り込む（CSV にある番号だけ上書き・無い番号は残す）
//   node scripts/cards/importCardTexts.mjs --missing        … まだ文の無いカードを記入用 CSV（incoming-cards/card_texts_missing.csv）に書き出す
//   node scripts/cards/importCardTexts.mjs --respace        … いまある文の話者（「～タマ～」）の前後の空白だけを揃え直す（取り込みでも自動で掛かる）
// CSV の列＝CardNum, CardName, フリガナ, フレーバーテキスト の順（見出しの文言は問わない）。「-」は「無し」。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { CARD_DATA_DIR, cardCsvPaths, variantsCsvPath, textsCsvPath, readCsvText } from './cardDataFiles.mjs';
import { flavorSpeakers, spaceFlavorSpeakers } from './flavorSpacing.mjs';

const parse = text => Papa.parse(text, { skipEmptyLines: true }).data;
const cards = new Map([...cardCsvPaths(), variantsCsvPath()].flatMap(p => parse(readCsvText(p)).slice(1)).map(r => [r[0], r[1]]));
const texts = new Map(parse(readCsvText(textsCsvPath())).slice(1).map(r => [r[0], [r[1], r[2]]]));

// 公式サイトの読みが誤っているもの（別のカードの読みが入っている・字が抜けている）。カード名から読みが1つに決まるものだけ。
const READING_FIX = {
  'WXK07-104': 'チュウビンハンプティダンプティ', 'WX14-063': 'ラショクソテツ', 'WX15-096': 'ロンエイノスウシキフェルマ',
  'WD06-004': 'エルドラマークワンダッシュ', 'PR-Di093': 'シャメンノシントハイティ', 'WXK04-057': 'ゲンスイタイガーサラマン',
  'WD09-003': 'ユウキュウノシシャサシェカルティエ', 'WD09-004': 'ユウキュウノシシャサシェクロワス',
  'WD17-010': 'コキノエンタクランスロット', 'WDK15-008': 'ハイアングルバズーカ', 'WXDi-P00-038': 'コードアンシエンツパルテノ',
  'WXDi-P02-073': 'ラセイオフューカス', 'WXDi-P04-029': 'タウィルハングアウト', 'WX25-CP1-026': 'カクサレシイサンヲモトメテ',
  'WX10-030': 'ラセキイリスアゲート', 'PR-413': 'ダキグズコ', 'PR-K004': 'ダキグズコ',
  'WXDi-P07-080': 'コードフードツナマヨ',   // ユーザー確認 2026-12-21
};
/** 空白（一部の行だけに入っている）・ダッシュ・漢字の「二」・分かれた濁点・ひらがなを、正しいカタカナに揃える。 */
const fixReading = (num, s) => READING_FIX[num] ?? s.replace(/\s/g, '').replace(/[―－‐—]/g, 'ー').replace(/ウ[゛ﾞ\u3099]/g, 'ヴ').replace(/二/g, 'ニ')
  .replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/グズ子/g, 'グズコ');
const fixFlavor = s => s.replace(/<\/?br\s*\/?>/gi, '').replace(/&amp;/g, '&').trim();
const none = s => (!s || s.trim() === '-' ? '' : s);

if (process.argv.includes('--missing')) {
  const rows = [...cards].filter(([n]) => !texts.has(n));
  const out = join(CARD_DATA_DIR, '../../../incoming-cards/card_texts_missing.csv');
  writeFileSync(out, '\uFEFF' + Papa.unparse([['CardNum', 'CardName', 'Furigana', 'FlavorText'], ...rows.map(([n, name]) => [n, name, '', ''])]) + '\r\n');
  console.log(`文の無いカード ${rows.length}枚 → incoming-cards/card_texts_missing.csv`);
  process.exit(0);
}

/** 話者の前後の空白を揃えて書く。 */
function save() {
  const speakers = flavorSpeakers([...texts.values()].map(t => t[1]));
  const out = [...cards.keys()].filter(n => texts.has(n)).map(n => [n, texts.get(n)[0], spaceFlavorSpeakers(texts.get(n)[1], speakers)]);
  const spaced = out.filter(([n, , t]) => t !== texts.get(n)[1]).length;
  writeFileSync(textsCsvPath(), Papa.unparse([['CardNum', 'Furigana', 'FlavorText'], ...out], { newline: '\r\n' }) + '\r\n');
  console.log(`書いた：${out.length}行（話者の空白を揃えた ${spaced}行）`);
}
if (process.argv.includes('--respace')) { save(); process.exit(0); }

const file = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!file) { console.error('CSV を指定する'); process.exit(2); }
const rows = parse(readFileSync(file, 'utf-8').replace(/^\uFEFF/, '')).filter(r => r[0] && r[0] !== 'CardNum');
const unknown = rows.filter(r => !cards.has(r[0])).map(r => r[0]);
const seen = new Set(); const dup = rows.filter(r => seen.has(r[0]) || !seen.add(r[0])).map(r => r[0]);
const shifted = rows.filter(r => cards.has(r[0]) && cards.get(r[0]).trim() !== (r[1] ?? '').trim()).map(r => r[0]);
if (unknown.length || dup.length || shifted.length) {
  console.error(`🔴止めた：知らない番号 ${unknown.slice(0, 10)}／重複 ${dup.slice(0, 10)}／名前が違う（行ずれ） ${shifted.slice(0, 10)}`);
  process.exit(1);
}
let fixed = 0; const odd = [];
for (const r of rows) {
  const before = none(r[2]); const f = before && fixReading(r[0], before); const t = fixFlavor(none(r[3]));
  if (f !== before) { fixed++; console.log(`  読みを直した ${r[0]} ${r[1]}：${before} → ${f}`); }
  if (f && !/^[ァ-ヶー]+$/.test(f)) odd.push(`${r[0]} ${r[1]}：${f}`);
  texts.set(r[0], [f, t]);
}
if (odd.length) console.log(`⚠カタカナ以外が残る読み ${odd.length}件\n  ${odd.join('\n  ')}`);
console.log(`${rows.length}行（読みを直した ${fixed}・フレーバー有り ${rows.filter(r => none(r[3])).length}）／文の無いカード ${[...cards.keys()].filter(n => !texts.has(n)).length}枚`);
if (!process.argv.includes('--apply')) { console.log('下見だけ（書くには --apply）'); process.exit(0); }
save();
