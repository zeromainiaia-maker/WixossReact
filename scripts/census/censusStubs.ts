// STUB 仕分け計器（§6.4「生ID残存＝表示or実装の穴」・2026-08-10新設）
//   実行: npx tsx scripts/census/censusStubs.ts        （明細 docs/generated/_census_stubs.txt）
//         npx tsx scripts/census/censusStubs.ts --id X （1 id の完全内訳＝消費地点を全部出す）
//
// ねらい＝逆翻訳に出る `[STUB:...]` を **「表示だけの穴」と「実装の穴」に機械で仕分ける**。
// 「STUB＝未実装」ではない（実装済みハンドラの表示名でもある）ので、2軸で測る：
//   軸1 実装 ＝ live JSON の STUB id を engine の**どこか**が消費しているか
//              （execStubPart1-3 のハンドラ／CONTINUOUS 宣言型を読む effectEngine・BattleScreen 等）
//   軸2 表示 ＝ decompile_sheet に `[STUB:<生ID>` として英語 ID が露出しているか
// ⚠**生成側（parser / manualEffects）の言及は消費ではない**（STUB を作る側なので、そこにしか
//   出てこない id は「作られるが誰も読まない＝真 no-op」）＝producer は消費地点から除外する。
// ⚠id には日本語を含むものがある（`ENERGY_COLOR_SUBSTITUTE_赤_OR_青_TO_白`）＝`[A-Z0-9_]+` で
//   拾うと実装済みなのに「フォールバック」に化ける（genStubsMd.mjs の既知の誤検出）。
// ⚠**ゲート2本**＝A群の無言 no-op（2026-08-11 続き427〜）と、🆕C群＝逆翻訳の生ID露出
//   （2026-08-18 続き545・§6.4 O-12 完了時）。どちらも 0 が正で、増えたら exit 1 で止まる。
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { join, relative } from 'path';

const root = join(import.meta.dirname, '../..');
const argv = process.argv.slice(2);
const onlyId = (() => {
  const i = argv.indexOf('--id');
  return i >= 0 ? argv[i + 1] : null;
})();

// ── 1) live JSON から STUB id を全数収集（engine が実際に実行するのは live）──
const SHEETS = ['misc', 'WX', 'WX24_26', 'WXDi', 'WXK'];
const liveCount = new Map<string, number>();
const liveCards = new Map<string, Set<string>>();
// STUB ノードが持つ追加キー（id/type 以外）＝engine が id ではなく**このキー**を読んで実装している
// ことがある（`PREVENT_POWER_MODIFY_BY_OPP` は `powerModifyProtection` を effectEngine が読む）。
const livePayloadKeys = new Map<string, Set<string>>();
for (const s of SHEETS) {
  const data = JSON.parse(readFileSync(join(root, `public/data/effects_${s}.json`), 'utf-8')) as Record<string, unknown[]>;
  for (const [cardNum, effects] of Object.entries(data)) {
    const walk = (o: unknown): void => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach(walk); return; }
      const rec = o as Record<string, unknown>;
      if (rec.type === 'STUB' && typeof rec.id === 'string') {
        liveCount.set(rec.id, (liveCount.get(rec.id) ?? 0) + 1);
        if (!liveCards.has(rec.id)) liveCards.set(rec.id, new Set());
        liveCards.get(rec.id)!.add(cardNum);
        if (!livePayloadKeys.has(rec.id)) livePayloadKeys.set(rec.id, new Set());
        for (const k of Object.keys(rec)) {
          if (k !== 'type' && k !== 'id' && k !== 'rawText') livePayloadKeys.get(rec.id)!.add(k);
        }
      }
      for (const v of Object.values(rec)) walk(v);
    };
    (effects ?? []).forEach(walk);
  }
}

// ── 2) src/ を全走査して id ごとの参照地点を集める ──
// 役割で3分類する：handler（execStubPart1-3 の分岐）／consumer（それ以外の実装コード）／producer（生成側）。
const PRODUCER_RE = /^src[\\/]data[\\/](manualEffects|effectParser|parserUtils|appearanceConditionParser)\.ts$|^src[\\/]data[\\/]parsers[\\/]/;
const HANDLER_RE = /^src[\\/]engine[\\/]execStub(Part[123])?\.ts$/;

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else if (/\.tsx?$/.test(ent.name)) out.push(p);
  }
  return out;
}

type Ref = { file: string; line: number; text: string; comment: boolean };
const handlerOf = new Map<string, string>();          // id -> 'execStubPart1' 等
const handlerComment = new Map<string, string>();     // id -> 直前コメント（説明用）
const consumers = new Map<string, Ref[]>();
const producers = new Map<string, Ref[]>();

// id は英数記号だけでなく日本語も含みうる。live に出た id を実際に検索キーにする（正規表現生成は
// 語彙表ではなく実データ駆動＝新しい id を足しても計器の対応表を直さなくてよい）。
const allIds = new Set<string>(liveCount.keys());
// ハンドラ側にしか無い id（内部/動的生成）も拾って「JSON 0件」の枠に出す。
{
  for (const part of ['execStubPart1', 'execStubPart2', 'execStubPart3']) {
    const lines = readFileSync(join(root, `src/engine/${part}.ts`), 'utf-8').split(/\r?\n/);
    for (const l of lines) {
      for (const m of l.matchAll(/stub\.id\s*===\s*'([^']+)'/g)) allIds.add(m[1]);
    }
  }
}

for (const abs of walkFiles(join(root, 'src'))) {
  const rel = relative(root, abs);
  const lines = readFileSync(abs, 'utf-8').split(/\r?\n/);
  const isHandlerFile = HANDLER_RE.test(rel);
  const isProducer = PRODUCER_RE.test(rel);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes('STUB') && !/['"`]/.test(line)) continue;
    for (const id of allIds) {
      if (!line.includes(id)) continue;
      const trimmed = line.trim();
      const comment = trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
      if (isHandlerFile) {
        // ハンドラ分岐だけを「実装」と数える（コメント言及は数えない）。
        if (!comment && new RegExp(`stub\\.id\\s*===\\s*'${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`).test(line)) {
          if (!handlerOf.has(id)) {
            handlerOf.set(id, rel.replace(/^src[\\/]engine[\\/]/, '').replace(/\.ts$/, ''));
            const cmt: string[] = [];
            for (let j = i - 1; j >= 0; j--) {
              const t = lines[j].trim();
              if (!t.startsWith('//')) break;
              const c = t.replace(/^\/\/\s?/, '');
              if (/─{3,}|={3,}/.test(c)) break;
              cmt.unshift(c);
            }
            handlerComment.set(id, cmt.join(' '));
          }
        }
        continue;
      }
      const ref: Ref = { file: rel, line: i + 1, text: trimmed.slice(0, 160), comment };
      const bucket = isProducer ? producers : consumers;
      if (!bucket.has(id)) bucket.set(id, []);
      bucket.get(id)!.push(ref);
    }
  }
}

// 実コード（非コメント）の消費だけを「実装あり」の根拠にする。
const codeConsumers = (id: string): Ref[] => (consumers.get(id) ?? []).filter(r => !r.comment);

// ── 2b) id 文字列が出てこない消費の2形（初版の誤検出2件の原因）──
// (a) 前方一致／正規表現ディスパッチ＝`act.id.match(/^LIMIT_ALL_FIELD_(\d+)$/)` は id 全体を書かない。
// (b) ペイロードのキーで実装＝`PREVENT_POWER_MODIFY_BY_OPP` は effectEngine が `act.powerModifyProtection`
//     だけを読む（id は一度も比較されない）。
// この2つを見ないと「実装済みなのに実装の穴」と誤って報告する＝計器が過剰報告する典型。
const consumerCode: { file: string; line: number; text: string }[] = [];
for (const abs of walkFiles(join(root, 'src'))) {
  const rel = relative(root, abs);
  // `src/types/` は型宣言＝「消費」ではない（`powerModifyProtection?: {…}` は実装ではない）。
  if (HANDLER_RE.test(rel) || PRODUCER_RE.test(rel) || /^src[\\/]types[\\/]/.test(rel)) continue;
  const lines = readFileSync(abs, 'utf-8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue;
    consumerCode.push({ file: rel, line: i + 1, text: t });
  }
}
// (a) id に対する正規表現／前方一致ディスパッチ。⚠**「id の前方一致文字列を src から探す」実装は誤検出だらけになる**
//     （`ASSIST_LRIG_ATTACK_THIS_TURN` が `RETURN_ASSIST_LRIG_TO_DECK` に、`PREVENT_POWER_MODIFY_BY_OPP` が
//     `PREVENT_POWER_MINUS_BY_OPP` に当たる）。**コード側の matcher を集めて id を test する**のが正しい向き。
const idMatchers: { re: RegExp; file: string; line: number }[] = [];
const idPrefixes: { prefix: string; file: string; line: number }[] = [];
for (const c of consumerCode) {
  if (!/\.id\b/.test(c.text)) continue;
  for (const m of c.text.matchAll(/\.id(?:\s*\?\?\s*'')?\s*\.match\(\/([^/]+)\/[gimsuy]*\)/g)) {
    try { idMatchers.push({ re: new RegExp(m[1]), file: c.file, line: c.line }); } catch { /* 解釈できない正規表現は無視 */ }
  }
  for (const m of c.text.matchAll(/\.id\s*\.startsWith\(\s*'([^']+)'/g)) {
    idPrefixes.push({ prefix: m[1], file: c.file, line: c.line });
  }
}
function matcherConsumers(id: string): Ref[] {
  const hits: Ref[] = [];
  for (const m of idMatchers) if (m.re.test(id)) hits.push({ file: m.file, line: m.line, text: '', comment: false });
  for (const p of idPrefixes) if (id.startsWith(p.prefix)) hits.push({ file: p.file, line: p.line, text: '', comment: false });
  return hits;
}
// (b) ペイロードのキーで実装されている STUB（id は一度も比較されない）。⚠**汎用キー（`text`/`costText`/`count` 等）は
//     根拠にならない**＝そのキーを持つ STUB id が何種類あるかで「その STUB 専用のキーか」を判定する。
const keyToIds = new Map<string, Set<string>>();
for (const [id, keys] of livePayloadKeys) {
  for (const k of keys) {
    if (!keyToIds.has(k)) keyToIds.set(k, new Set());
    keyToIds.get(k)!.add(id);
  }
}
// ⚠**プロパティ名が一般語の場合は「専用キー」判定をすり抜ける**＝`text` は live で2 id しか使っていないが
//   コード側の `r.text()` に当たる。一般語は名前で除外し、さらに**行が STUB 文脈か**も要求する。
const GENERIC_KEYS = new Set(['text', 'raw', 'costText', 'value', 'count', 'label', 'name', 'note', 'comment',
  'description', 'target', 'filter', 'amount', 'source', 'level', 'power', 'color', 'options', 'effects',
  'condition', 'duration', 'zone', 'owner', 'keyword', 'cardClass']);
function payloadConsumers(id: string): Ref[] {
  const hits: Ref[] = [];
  for (const k of livePayloadKeys.get(id) ?? []) {
    if (GENERIC_KEYS.has(k)) continue;
    if ((keyToIds.get(k)?.size ?? 99) > 2) continue; // 専用キーだけを根拠にする
    for (const c of consumerCode) {
      if (!/\bstub\b|\bact\b|\baction\b|'STUB'/.test(c.text)) continue; // STUB 文脈の行だけ
      // ⚠`k` の直後のコロンを型宣言とみなして落とすと三項演算子（`? act.powerModifyProtection : undefined`）まで
      //   落ちる＝型宣言は `src/types/` を丸ごと除外して扱う（consumerCode 構築側）。
      if (new RegExp(`\\.${k}\\b`).test(c.text)) {
        hits.push({ file: c.file, line: c.line, text: c.text.slice(0, 160), comment: false });
      }
    }
  }
  return hits;
}

// (c) カード番号で実装されている STUB（id も専用キーも読まず、engine/BattleScreen が **カード番号**で分岐する）。
//     `MAYU_ENCOUNTER_FLIP_AND_GROW` は `screens/battle/mayuEncounter.ts` が `'WXDi-P13-003A'` で判定する。
//     ⚠カード番号は**コメントにも大量に書かれている**（`types/effects.ts` の timing 注記等）＝非コメント行に限る。
function cardNumConsumers(id: string): Ref[] {
  const hits: Ref[] = [];
  for (const cardNum of liveCards.get(id) ?? []) {
    for (const c of consumerCode) {
      if (c.text.includes(`'${cardNum}'`) || c.text.includes(`"${cardNum}"`)) {
        hits.push({ file: c.file, line: c.line, text: c.text.slice(0, 160), comment: false });
      }
    }
  }
  return hits;
}

// ── 3) 逆翻訳シートでの「生ID露出」を実測 ──
// `[STUB:<生ID>` がそのまま出ているか＝表示語彙が無い（説明文が付いていれば日本語になる）。
const sheetText = (() => {
  const dir = join(root, 'docs/decompile');
  let all = '';
  for (const f of readdirSync(dir).filter(f => /^decompile_sheet\d*\.txt$/.test(f))) {
    all += readFileSync(join(dir, f), 'utf-8');
  }
  return all;
})();
const rawExposure = new Map<string, number>();
let totalStubTags = 0;
{
  for (const m of sheetText.matchAll(/\[STUB:([^\]]*)\]/g)) {
    totalStubTags++;
    const inner = m[1];
    // 「ID」そのもの、または「ID: 説明」形（ハンドラ直前コメントが id で始まる場合）＝生ID露出。
    const idm = inner.match(/^([A-Za-z0-9_\u3040-\u30ff\u4e00-\u9fa5]*[A-Z][A-Z0-9_\u3040-\u30ff\u4e00-\u9fa5]*)(?:$|[:：\s])/);
    if (!idm) continue;
    const cand = idm[1];
    if (!allIds.has(cand)) continue;
    rawExposure.set(cand, (rawExposure.get(cand) ?? 0) + 1);
  }
}

// 🆕E群（§5.5・2026-09-12）＝`[条件:<生英語ID>]` の露出。
// 🔴**なぜ別枠が要るか**＝上の C群の `raw` は `[STUB:` しか数えず、しかも候補を **live の STUB id 集合**
//   （`allIds`）で絞る。**条件型は別の名前空間**なので、`decompileEffects.ts` の `condJa` の `default` に
//   落ちた条件は**何箇所増えても C群に出ず `npm run gates` が緑のまま通っていた**（実測 9種/17箇所）。
// ⚠STUB と違い条件側に `STUB` の道は無い（`COND_STUB` は `execUtils` が `return true`＝無条件成立）＝
//   生 ID が出ている条件は通例「engine 未実装」ではなく**逆翻訳の表示だけ**の穴だが、
//   原文照合が主軸の検査なので**生 ID が出ると照合そのものが効かない**。
// 直し方＝`scripts/effects/decompileEffects.ts` の `condJa` に `case` を足して **`npm run regen`**
//   （この計器は逆翻訳シートの実出力を読むので、再生成しないと直らない）。
const condExposure = new Map<string, number>();
for (const m of sheetText.matchAll(/\[条件:([A-Za-z][A-Za-z0-9_]*)\]/g)) {
  condExposure.set(m[1], (condExposure.get(m[1]) ?? 0) + 1);
}
const condTotal = [...condExposure.values()].reduce((a, b) => a + b, 0);

// 🆕F群（§5.5・2026-09-12）＝**STUB ラベルに内部実装の識別子が漏れている**箇所。
// 🔴**真因**＝`genStubsMd.mjs` はハンドラ直前コメントを**そのまま** `docs/generated/STUBS.md` の説明欄に入れ、
//   その説明欄が `decompileEffects.ts` 経由で逆翻訳の `[STUB:…]` ラベルになる。⇒ **実装メモ
//   （engine 関数名・`lastProcessedCards[0]` のような内部変数名・`keyword_grants` のような state キー・
//   `§5.3 O-60 第58バッチ` のような PLAN 参照）がそのままカードの逆翻訳に出る**（実測 56箇所/32 id）。
//   ⚠**engine は正しく動いている**＝無言バグではないが、**原文照合（このプロジェクトの主軸の検査）が
//   効かなくなる**。しかも2件は**別 id の説明が付く誤帰属**だった（`SET_STORED_BASE_LEVEL`／
//   `CHECK_ZONE_FLIP_FREE_GROW`＝共有コメントから隣の id のラベルを拾っていた）。
// 直し方＝**コメントを消さずに `// 表示: <カードが何をするかの日本語>` を1行足す**
//   （`genStubsMd.mjs` の `descriptionForId` が `表示:` を最優先で採る。複数 id を捌く共有コメントでは
//   `// 表示: <ID>: <日本語>` と id を明示）→ `node scripts/effects/genStubsMd.mjs` → **`npm run regen`**。
// ⚠**パターンを増やすときは原文に出る語を入れない**（「トラッシュ」等は正当なラベルに出る）。
const INTERNAL_IDENT = [
  /effectEngine\.|effectExecutor\.|execStub|triggerCollect|BattleScreen|execUtils/,  // engine 関数/ファイル名
  /lastProcessed|storedTarget|ctx\./,                                                // 内部変数名
  /§\d|BUGFIXES|続き\d|第\d+バッチ|O-\d+|🏁/,                                        // ドキュメント参照
  /[a-z]+_[a-z_]{2,}\b/,                                                             // snake_case の state キー
  /[a-zA-Z]+\.[a-z]+[A-Z][a-zA-Z]*/,                                                 // payload の `x.fooBar`
];
const identExposure = new Map<string, number>();
for (const m of sheetText.matchAll(/\[STUB:([^\]]*)\]/g)) {
  const lab = m[1];
  if (!INTERNAL_IDENT.some(re => re.test(lab))) continue;
  const key = lab.slice(0, 60);
  identExposure.set(key, (identExposure.get(key) ?? 0) + 1);
}
const identTotal = [...identExposure.values()].reduce((a, b) => a + b, 0);

// ── 4) 仕分け ──
type Row = {
  id: string; count: number; cards: string[];
  handler: string | null; consumers: Ref[]; producers: Ref[];
  via: '' | 'id正規表現' | 'ペイロードキー' | 'カード番号';
  raw: number; comment: string;
};
const rows: Row[] = [...allIds].map(id => {
  const handler = handlerOf.get(id) ?? null;
  let cons = codeConsumers(id);
  let via: Row['via'] = '';
  if (!handler && cons.length === 0) {
    const pre = matcherConsumers(id);
    if (pre.length) { cons = pre; via = 'id正規表現'; }
    else {
      const pay = payloadConsumers(id);
      if (pay.length) { cons = pay; via = 'ペイロードキー'; }
      else {
        const byCard = cardNumConsumers(id);
        if (byCard.length) { cons = byCard; via = 'カード番号'; }
      }
    }
  }
  return {
    id,
    count: liveCount.get(id) ?? 0,
    cards: [...(liveCards.get(id) ?? [])],
    handler,
    consumers: cons,
    producers: (producers.get(id) ?? []).filter(r => !r.comment),
    via,
    raw: rawExposure.get(id) ?? 0,
    comment: handlerComment.get(id) ?? '',
  };
});

const inLive = rows.filter(r => r.count > 0);
// A＝実装の穴：live に居るのに engine のどこにも消費が無い＝実行しても何も起きない。
// うち `DEFERRED_*` は「機構が無いことを明示するために置いた honest defer」＝無言バグではない。
const holeImpl = inLive.filter(r => !r.handler && r.consumers.length === 0);
const isDeferred = (r: Row) => r.id.startsWith('DEFERRED_');
// B＝宣言型：ハンドラは無いが engine の別経路（CONTINUOUS 収集等）が読んでいる＝実害なしの見込み。
const declarative = inLive.filter(r => !r.handler && r.consumers.length > 0);
// C＝表示だけの穴：実装はあるのに逆翻訳に英語 ID が出ている。
const holeDisplay = inLive.filter(r => (r.handler || r.consumers.length > 0) && r.raw > 0);
const healthy = inLive.filter(r => (r.handler || r.consumers.length > 0) && r.raw === 0);
const deadIds = rows.filter(r => r.count === 0);

// ── 5) 出力 ──
const out: string[] = [];
const p = (s = '') => out.push(s);

if (onlyId) {
  const r = rows.find(x => x.id === onlyId);
  if (!r) { console.log(`[censusStubs] id が見つからない: ${onlyId}`); process.exit(0); }
  console.log(`===== ${r.id} =====`);
  console.log(`live 件数: ${r.count} / カード ${r.cards.length} 枚: ${r.cards.join(', ')}`);
  console.log(`ハンドラ: ${r.handler ?? '(無し)'}`);
  console.log(`逆翻訳の生ID露出: ${r.raw} 箇所`);
  console.log(`\n-- 消費地点（engine 実装コード。ここが 0 なら真 no-op）--`);
  for (const c of (consumers.get(r.id) ?? [])) console.log(`  ${c.comment ? '(コメント) ' : ''}${c.file}:${c.line}  ${c.text}`);
  console.log(`\n-- 生成地点（parser / manualEffects＝消費ではない）--`);
  for (const c of (producers.get(r.id) ?? [])) console.log(`  ${c.comment ? '(コメント) ' : ''}${c.file}:${c.line}  ${c.text.slice(0, 120)}`);
  process.exit(0);
}

const fmt = (r: Row) =>
  `  ${String(r.count).padStart(4)}件 ${String(r.cards.length).padStart(3)}枚  ${r.id}` +
  (r.raw ? `  [生ID露出 ${r.raw}]` : '') +
  (r.cards.length ? `\n        カード: ${r.cards.slice(0, 6).join(', ')}${r.cards.length > 6 ? ` …他${r.cards.length - 6}枚` : ''}` : '');

p('===== STUB 仕分け計器（§6.4「生ID残存＝表示or実装の穴」） =====');
p('生成: npx tsx scripts/census/censusStubs.ts   1件の内訳: --id <STUB_ID>');
p('');
p(`live JSON の STUB id 種類 : ${inLive.length}（総ノード ${[...liveCount.values()].reduce((a, b) => a + b, 0)} 件）`);
p(`逆翻訳シートの [STUB:…] 総数: ${totalStubTags}  うち生ID露出 ${[...rawExposure.values()].reduce((a, b) => a + b, 0)} 箇所（${rawExposure.size} 種）`);
p('');
p('■ 仕分け結果');
p(`  A 実装の穴（ハンドラ無し＋src に消費0＝真 no-op）      : ${holeImpl.length} 種 / ${holeImpl.reduce((a, r) => a + r.count, 0)} 件`);
p(`      └ うち明示 defer（DEFERRED_*＝機構不在の宣言）      : ${holeImpl.filter(isDeferred).length} 種 / ${holeImpl.filter(isDeferred).reduce((a, r) => a + r.count, 0)} 件`);
p(`      └ 無言の no-op（DEFERRED_ でない＝要対応）           : ${holeImpl.filter(r => !isDeferred(r)).length} 種 / ${holeImpl.filter(r => !isDeferred(r)).reduce((a, r) => a + r.count, 0)} 件`);
p(`  B 宣言型（ハンドラ無しだが engine 別経路が消費）        : ${declarative.length} 種 / ${declarative.reduce((a, r) => a + r.count, 0)} 件`);
p(`  C 表示だけの穴（実装あり＋逆翻訳に生ID露出）            : ${holeDisplay.length} 種 / ${holeDisplay.reduce((a, r) => a + r.raw, 0)} 箇所`);
p(`  D 健全（実装あり＋日本語表示）                          : ${healthy.length} 種`);
p(`  E 表示だけの穴（条件側 \`[条件:…]\` の生ID露出）          : ${condExposure.size} 種 / ${condTotal} 箇所`);
for (const [id, n] of [...condExposure].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
  p(`      露出${String(n).padStart(3)}箇所  ${id}`);
}
p(`  F 表示だけの穴（STUB ラベルに内部実装の識別子）          : ${identExposure.size} 種 / ${identTotal} 箇所`);
for (const [lab, n] of [...identExposure].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))) {
  p(`      露出${String(n).padStart(3)}箇所  ${lab}`);
}
p(`  （参考）JSON 0件・ハンドラのみ（内部/動的生成）         : ${deadIds.length} 種`);
p('');

p('==============================================================================');
p('【A】実装の穴＝live に居るのに engine のどこにも消費が無い（実行しても何も起きない）');
p('  ⚠ これが本命の worklist。1件ずつ原文照合して「機構実装」か「そもそも parser が誤って STUB を吐いている」かを判定する。');
p('==============================================================================');
for (const group of [
  { label: '-- 無言の no-op（要対応）--', list: holeImpl.filter(r => !isDeferred(r)) },
  { label: '-- 明示 defer（DEFERRED_*＝機構が無いことを宣言済み。無言バグではない）--', list: holeImpl.filter(isDeferred) },
]) {
  p(group.label);
  for (const r of group.list.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))) {
    p(fmt(r));
    if (r.producers.length) p(`        生成: ${r.producers.slice(0, 2).map(x => `${x.file}:${x.line}`).join(' / ')}`);
  }
  p('');
}

p('==============================================================================');
p('【B】宣言型＝execStub ハンドラは無いが engine の別経路が id を読んでいる（実害なしの見込み・要目視）');
p('==============================================================================');
for (const r of declarative.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))) {
  p(fmt(r));
  p(`        消費${r.via ? `(${r.via})` : ''}: ${r.consumers.slice(0, 3).map(x => `${x.file}:${x.line}`).join(' / ')}${r.consumers.length > 3 ? ` …他${r.consumers.length - 3}箇所` : ''}`);
}
p('');

p('==============================================================================');
p('【C】表示だけの穴＝engine は動くが逆翻訳に英語 ID が出る（decompileEffects.ts に語彙を足す案件）');
p('  ※ 直し方＝`scripts/effects/decompileEffects.ts` の `miscStubMap` に日本語文を足す（単発）か、');
p('     ハンドラ直前コメントを日本語説明にして `node scripts/effects/genStubsMd.mjs` を回す（STUBS.md 経由で自動反映）。');
p('==============================================================================');
for (const r of holeDisplay.sort((a, b) => b.raw - a.raw || a.id.localeCompare(b.id))) {
  p(`  露出${String(r.raw).padStart(3)}箇所 (live ${r.count}件/${r.cards.length}枚)  ${r.id}  [${r.handler ?? 'engine別経路'}]`);
  p(`        カード: ${r.cards.slice(0, 6).join(', ')}${r.cards.length > 6 ? ` …他${r.cards.length - 6}枚` : ''}`);
  if (r.comment) p(`        既存コメント: ${r.comment.slice(0, 110)}`);
}
p('');

writeFileSync(join(root, 'docs/generated/_census_stubs.txt'), out.join('\n') + '\n');
console.log(out.slice(0, 22).join('\n'));
console.log(`\n明細 → docs/generated/_census_stubs.txt`);

// ── ゲート化（2026-08-11 続き427）──
// **A群の「無言の no-op」が 0 になった**ので、以後は**増えたら止める**（従来は常に exit 0 の索引だった）。
// ⚠止めるのは 🔴 側だけ＝`DEFERRED_*`（機構が無いことを宣言済み）は理由つきの保留なので数えない。
// 新しい STUB を足して engine に消費地点を書き忘れると、ここで落ちる。
//   - 実装するなら execStub ハンドラ／engine 別経路／ペイロードキー／カード番号のどれかで消費する
//   - 保留するなら id を `DEFERRED_` で始める（＝機構不在の明示宣言）
const silentNoOps = holeImpl.filter(r => !isDeferred(r));
if (silentNoOps.length > 0) {
  console.error(`\n❌ 無言の no-op（engine に消費が無く DEFERRED_ でもない STUB）が ${silentNoOps.length} 種 / ${silentNoOps.reduce((a, r) => a + r.count, 0)} 件`);
  for (const r of silentNoOps) console.error(`   - ${r.id}（${r.cards.slice(0, 4).join(', ')}）`);
  console.error('   実装するか、id を DEFERRED_* にして保留理由を PLAN §6.4 に書く。');
  process.exit(1);
}

// ── C群もゲート化（§6.4 O-12 完了・続き545）──
// **C群（逆翻訳に英語 ID が出るだけの穴）が 0 になった**ので、以後は**増えたら止める**。
// 新しい STUB を足して**日本語の表示語彙を書き忘れる**と、ここで落ちる。直し方は2つ：
//   - ハンドラ直前に `// <ID>: 日本語の説明` を書いて `node scripts/effects/genStubsMd.mjs`（STUBS.md 経由で自動反映）
//   - ハンドラを持たない宣言型は `scripts/effects/decompileEffects.ts` の `miscStubMap` に日本語文を足す
// ⚠**日本語を書いたら `npm run regen`**（この計器は逆翻訳シートの実出力を読むので、再生成しないと直らない）。
if (holeDisplay.length > 0) {
  console.error(`\n❌ 逆翻訳に生の英語 ID が出る STUB が ${holeDisplay.length} 種 / ${holeDisplay.reduce((a, r) => a + r.raw, 0)} 箇所`);
  for (const r of holeDisplay.slice(0, 10)) console.error(`   - ${r.id}（${r.cards.slice(0, 4).join(', ')}）`);
  console.error('   ハンドラ直前コメントに日本語説明を書く（→ genStubsMd.mjs）か miscStubMap に足して、npm run regen。');
  process.exit(1);
}

// ── 🆕E群もゲート化（§5.5・2026-09-12）＝`[条件:<生英語ID>]` の露出 ──
// **9種/17箇所を日本語化して 0 にした**ので、以後は**増えたら止める**。
// ⚠C群と違って `live の id 集合` で絞らない＝`condJa` の `default` に落ちた条件型がそのまま出る。
if (condExposure.size > 0) {
  console.error(`\n❌ 逆翻訳に生の英語 ID が出る条件が ${condExposure.size} 種 / ${condTotal} 箇所`);
  for (const [id, n] of [...condExposure].slice(0, 10)) console.error(`   - ${id}（${n} 箇所）`);
  console.error('   scripts/effects/decompileEffects.ts の condJa に case を足して、npm run regen。');
  process.exit(1);
}

// ── 🆕F群もゲート化（§5.5・2026-09-12）＝STUB ラベルへの内部実装の識別子の漏れ ──
// **56箇所/32 id を `表示:` 規約で 0 にした**ので、以後は**増えたら止める**。
// ⚠新しい STUB ハンドラを足して**実装メモだけを書く**と、その実装メモがカードの逆翻訳に出るのでここで落ちる。
if (identExposure.size > 0) {
  console.error(`
❌ STUB ラベルに内部実装の識別子が漏れている箇所が ${identExposure.size} 種 / ${identTotal} 箇所`);
  for (const [lab, n] of [...identExposure].slice(0, 10)) console.error(`   - ${lab}（${n} 箇所）`);
  console.error('   ハンドラ直前に `// 表示: <日本語>` を足して node scripts/effects/genStubsMd.mjs → npm run regen。');
  process.exit(1);
}
