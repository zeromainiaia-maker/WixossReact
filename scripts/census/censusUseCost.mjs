/**
 * コスト・使用条件センサス（2026-12-27 新設・`npm run census:usecost`）。
 * 効果の原文の「：」より前（コスト・回数・タイミング）を**parser とは別の規則で**読み、効果データの `cost`・`usageLimit`・`timing` と突き合わせる。
 * あわせて「〜にしか使用できない」を持つのに条件データの無い効果を出す。`--conds` は条件文とデータの一覧（目で読む用）。
 */
import fs from 'node:fs';
import Papa from 'papaparse';
import { cardCsvPaths, readCsvText } from '../cards/cardDataFiles.mjs';
const src = JSON.parse(fs.readFileSync('docs/generated/_effect_srctext.json', 'utf8'));
const effs = {};
for (const f of fs.readdirSync('public/data').filter(f => /^effects_.*json$/.test(f))) Object.assign(effs, JSON.parse(fs.readFileSync('public/data/' + f, 'utf8')));
const cards = new Map(cardCsvPaths().flatMap(p => Papa.parse(readCsvText(p), { header: true, skipEmptyLines: true }).data).map(c => [c.CardNum, c]));
const z = s => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s+/g, '');
const N = s => Number(s);
const LIMIT = { ターン1回: 'once_per_turn', ゲーム1回: 'once_per_game', ターン2回: 'twice_per_turn' };
const out = [], conds = [];
let checked = 0;

/** コスト文の1句 → [キー, 値, 絞り込みの語]。読めない句は null。 */
const RULES = [
  [/^エクシード(\d+)/, m => ['exceed', N(m[1])]],
  [/^《コインアイコン》(?:×(\d+))?/, m => ['coin', N(m[1] ?? 1)]],
  [/^《ダウンアイコン》|^《ダウン》/, () => ['down_self', true]],
  [/^《([白赤青緑黒無|/]+)×(\d+)》|^《([白赤青緑黒無])》(?:×(\d+))?/, m => ['energy', [m[1] ?? m[3], N(m[2] ?? m[4] ?? 1)]]],
  [/^手札から(.{0,40}?)を(\d+)枚(?:捨て|トラッシュに置)(?:る|き)/, m => ['handDiscard', N(m[2]), m[1]]],
  [/^手札を(\d+)枚捨て(?:る)?/, m => ['handDiscard', N(m[1]), '']],
  [/^手札をすべて捨て(?:る)?/, () => ['discardAll', true]],
  [/^(?:手札から)?このカードを(?:手札から)?捨て(?:る)?/, () => ['discardSelfFromHand', true]],
  [/^このシグニを場からトラッシュに置(?:く|き)/, () => ['trash_self', true]],
  [/^このキーを場からルリグトラッシュに置(?:く|き)/, () => ['trash_key', true]],
  [/^エナゾーンから(.{0,60}?)(\d+)枚を(?:エナゾーンから)?トラッシュに置(?:く|き)/, m => ['energyTrash', N(m[2]), m[1]]],
  [/^エナゾーンにあるすべてのカードをトラッシュに置(?:く|き)|^エナゾーンからすべてのカードをトラッシュに置(?:く|き)/, () => ['energyTrashAll', true]],
  [/^(?:あなたの)?(他の)?(.{0,40}?)シグニ(\d+)体を場からトラッシュに置(?:く|き)/, m => ['fieldTrash', N(m[3]), m[2], !!m[1]]],
  [/^(?:あなたの)?(?:アップ状態の)?(他の)?(?:アップ状態の)?(.{0,40}?)シグニ(\d+)体をダウンする?/, m => ['fieldDown', N(m[3]), m[2], !!m[1]]],
  [/^(?:あなたの)?(?:アップ状態の)?(.{0,30}?)ルリグ(\d+)体をダウンする?/, m => ['lrigDown', N(m[2]), m[1]]],
  [/^ライフクロス(\d+)枚をトラッシュに置(?:く|き)/, m => ['lifeTrash', N(m[1])]],
  [/^ライフクロス(\d+)枚をクラッシュ(?:する|し)/, m => ['life_crash', N(m[1])]],
  [/^(.{0,60}?)(\d+)枚をエナゾーンからトラッシュに置(?:く|き)/, m => ['energyTrash', N(m[2]), m[1]]],
  [/^トラッシュにある(.{0,40}?)(\d+)枚をゲームから除外(?:する|し)/, m => ['trashExile', N(m[2]), m[1]]],
  [/^(?:他の)?(.{0,30}?)シグニ(\d+)体を場からデッキの一番上に置(?:く|き)/, m => ['fieldToDeckTop', N(m[2]), m[1]]],
  [/^(?:このシグニの下|この下)から(.{0,40}?)(\d+)枚をトラッシュに置(?:く|き)/, m => ['underSelfTrash', N(m[2]), m[1]]],
  [/^トラッシュにあるこのカードをゲームから除外(?:する|し)/, () => ['trashExile', 'self']],
  [/^(?:あなたの)?トラッシュから(.{0,60}?)(\d+)枚をゲームから除外(?:する|し)/, m => ['trashExile', N(m[2]), m[1]]],
  [/^(?:あなたの)?デッキの一?番?上からカード(?:を)?(\d+)枚(?:を)?トラッシュに置(?:く|き)/, m => ['deckTrash', N(m[1])]],
  [/^(?:対戦相手の場にある|対戦相手の場から)【ウィルス】(\d+)つを取り除(?:く|き)/, m => ['removeOppVirus', N(m[1])]],
  [/^(?:あなたの)?ルリグデッキから(.{0,30}?)アーツ(\d+)枚をルリグトラッシュに置(?:く|き)/, m => ['trashArtsFromLrigDeck', N(m[2]), m[1]]],
];
const SAME = {
  handDiscard: c => c.handDiscardSigni?.count ?? c.discard,
  exceed: c => c.exceed, coin: c => c.coin, down_self: c => c.down_self, discardAll: c => c.discardAll, trash_self: c => c.trash_self, trash_key: c => c.trash_key,
  discardSelfFromHand: c => c.discardSelfFromHand, energyTrash: c => c.energyTrash?.count, energyTrashAll: c => c.energyTrashAll, fieldTrash: c => c.fieldTrash?.count,
  lifeTrash: c => c.lifeTrash, life_crash: c => c.life_crash, fieldToDeckTop: c => c.fieldToDeckTop?.count,
  fieldDown: c => c.fieldDown?.count, lrigDown: c => c.lrigDown?.count, underSelfTrash: c => c.underSelfTrash?.count, deckTrash: c => c.deckTrash,
  trashExile: c => (c.trashExile?.self ? 'self' : c.trashExile?.count), removeOppVirus: c => c.removeOppVirus, trashArtsFromLrigDeck: c => c.trashArtsFromLrigDeck?.count,
};
const node = (k, c) => (k === 'handDiscard' ? [c.handDiscardSigni, c.discardFilter, c.discardGroups] : c[k]);
/** 絞り込みの語（色・クラス・レベル・種別・《名前》）がデータに全部あるか／データにだけある語が無いか。 */
function words(phrase, data) {
  const j = JSON.stringify(data ?? {}), bad = [];
  for (const m of phrase.matchAll(/＜([^＞]+)＞/g)) if (!j.includes(m[1])) bad.push(`＜${m[1]}＞が無い`);
  for (const m of phrase.matchAll(/([白赤青緑黒])(?=の|か|と)/g)) if (!j.includes(`"${m[1]}"`)) bad.push(`${m[1]}が無い`);
  for (const m of phrase.matchAll(/レベル(\d)/g)) if (!new RegExp(`"(level|max|min)":"?${m[1]}`).test(j)) bad.push(`レベル${m[1]}が無い`);
  for (const m of phrase.matchAll(/《([^》]+)》/g)) if (!/アイコン/.test(m[1]) && !j.replace(/\s/g, '').includes(m[1])) bad.push(`《${m[1]}》が無い`);
  if (/シグニ/.test(phrase) && !/シグニ|story|handDiscardSigni|level|color/.test(j)) bad.push('シグニ限定が無い');
  if (/スペル/.test(phrase) && !j.includes('スペル')) bad.push('スペル限定が無い');
  if (/無色ではない/.test(phrase) && !/colorless|無/i.test(j)) bad.push('無色除外が無い');
  for (const m of j.matchAll(/"(?:story|cardClass)":"([^"]+)"/g)) if (!phrase.includes(m[1])) bad.push(`データだけに＜${m[1]}＞`);
  return bad;
}

for (const [num, list] of Object.entries(effs)) for (const e of list) {
  const raw = src[e.effectId]; if (!raw) { if (e.cost) out.push([e.effectId, '原文なし', '']); continue; }
  const t = z(raw), say = why => out.push([e.effectId, why, t.slice(0, 170)]);
  const cd = t.match(/[^。：」』]*(?:しか|かぎり)使用でき(?:ない|る)|使用条件】[^。]*/g);
  if (cd || e.condition) conds.push([e.effectId, (cd ?? []).join(' ／ '), JSON.stringify(e.condition ?? null)]);
  if (cd && !e.condition) say('使用条件の文があるのに条件データが無い');
  const head = t.match(/^(【[^】]*?(?:起|出)】)((?:(?!：|。).)*)：/);
  if (!head) { if (e.effectType === 'ACTIVATED' && /^【[^】]*起】/.test(t)) say('【起】の見出しが読めない'); continue; }
  checked++;
  let h = head[2]; const c = e.cost ?? {}, used = new Set(), en = {}; let coins = 0;
  const lim = h.match(/《(ターン1回|ゲーム1回|ターン2回)》/);
  if ((lim ? LIMIT[lim[1]] : undefined) !== (e.usageLimit?.replace('_on_success', ''))) say(`回数：原文=${lim?.[1] ?? 'なし'} データ=${e.usageLimit ?? 'なし'}`);
  h = h.replace(/《(?:ターン|ゲーム)\d回》/, '');
  if (head[1].includes('起')) {
    const want = [/《メインフェイズ/.test(h) && 'MAIN', /《アタックフェイズ/.test(h) && 'ATTACK_ARTS', /《スペルカットイン/.test(h) && 'SPELL_CUTIN'].filter(Boolean);
    const w = (want.length ? want : ['MAIN']).sort().join(), g = [...(e.timing ?? [])].sort().join();
    if (w !== g) say(`タイミング：原文=${w} データ=${g}`);
  }
  h = h.replace(/《(?:メインフェイズ|アタックフェイズ|スペルカットイン)(?:アイコン)?》/g, '').replace(/^(?:オーネスト|ドリームチーム|チーム|【[^】]*】)/, '');
  while (h) {
    h = h.replace(/^[、と]/, ''); if (!h) break;
    const r = RULES.map(([re, f]) => [h.match(re), f]).find(([m]) => m);
    if (!r) { const name = h.match(/^(?:[ァ-ヶー・]{3,}|英知=\d+)(?=《|$|手|ル|エ|こ)/); if (name) { h = h.slice(name[0].length); continue; }
      say(`読めない句「${h}」 データ=${JSON.stringify(c)}`); used.add('*'); break; }
    const [k, v, ph, other] = r[1](r[0]); h = h.slice(r[0][0].length);
    if (k === 'coin') { coins += v; used.add(k); continue; }
    if (k === 'energy') { en[v[0]] = (en[v[0]] ?? 0) + v[1]; used.add('energy'); continue; }
    used.add(k); const got = SAME[k](c);
    if (got !== v) { say(`${k}：原文=${v} データ=${got} ${JSON.stringify(c)}`); continue; }
    if (ph !== undefined) { const b = words(ph, node(k, c)); if (b.length) say(`${k}の絞り込み：${b.join('・')} ${JSON.stringify(node(k, c))}`); }
    if (other !== undefined && other !== !!c[k]?.excludeSelf) say(`${k}：「他の」 原文=${other} データ=${!!c[k]?.excludeSelf}`);
  }
  if (coins !== (c.coin ?? 0)) say(`coin：原文=${coins} データ=${c.coin ?? 0}`);
  const ge = {}; for (const x of c.energy ?? []) ge[[x.color].flat().join('|')] = (ge[[x.color].flat().join('|')] ?? 0) + x.count;
  const ks = o => Object.entries(o).filter(([, v]) => v > 0).map(([k, v]) => k.split(/[|/]/).sort().join('|') + v).sort().join();
  if (!used.has('*') && ks(en) !== ks(ge)) say(`エナ：原文=${ks(en) || 'なし'} データ=${ks(ge) || 'なし'}`);
  const alias = { handDiscardSigni: 'handDiscard', discard: 'handDiscard', discardFilter: 'handDiscard' };
  if (!used.has('*')) for (const k of Object.keys(c)) if (!used.has(alias[k] ?? k) && !(k === 'energy' && ks(ge) === '')) say(`データだけにあるコスト ${k}=${JSON.stringify(c[k])}`);
}
// カードの使用コスト（アーツ・スペル・ピース・キー）＝CSV の Cost と主効果の energy
for (const [num, list] of Object.entries(effs)) {
  const card = cards.get(num); if (!card || !/アーツ|スペル|ピース/.test(card.Type)) continue;
  const e = list.find(x => x.effectType === 'ACTIVATED' && x.cost?.energy); if (!e) continue;
  const a = {}; for (const m of z(card.Cost ?? '').matchAll(/《([^》×]+)(?:×(\d+))?》(?:×(\d+))?/g)) a[m[1]] = (a[m[1]] ?? 0) + N(m[3] ?? m[2] ?? 1);
  const g = {}; for (const x of e.cost.energy) g[[x.color].flat().join('|')] = (g[[x.color].flat().join('|')] ?? 0) + x.count;
  const f = o => Object.entries(o).filter(([k, v]) => v && !/コイン/.test(k)).map(([k, v]) => k.split(/[|/]/).sort().join('|') + v).sort().join();
  if (f(a) !== f(g)) out.push([e.effectId, `カードのコスト：CSV=${card.Cost} データ=${JSON.stringify(e.cost.energy)}`, '']);
}
fs.writeFileSync('docs/generated/_census_usecost.txt', out.map(x => x.join('\n   ')).join('\n') + '\n');
fs.writeFileSync('node_modules/.tmp/conds.txt', conds.map(x => x.join('\n   ')).join('\n') + '\n');
const g = {}; for (const [, w] of out) { const k = w.replace(/[：「].*/, '').replace(/=.*/, ''); g[k] = (g[k] ?? 0) + 1; }
console.log(`コスト見出しを読んだ効果 ${checked}・条件文か条件データを持つ効果 ${conds.length}・食い違い ${out.length}`); console.log(g);
