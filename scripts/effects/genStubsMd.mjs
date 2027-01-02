// docs/generated/STUBS.md を再生成する。
//   実行: node scripts/effects/genStubsMd.mjs
// effects JSON の全 STUB ノードを集計し、execStubPart1-3.ts のハンドラ実装状況・
// 直前コメント（説明）と突き合わせて Markdown 表を出力する。
import fs from 'fs';

// 1) effects JSON から全 STUB id を集計（件数 + 使用カード）
const sheets = ['misc', 'WX', 'WX24_26', 'WXDi', 'WXK'];
const count = {};
const cards = {};
for (const s of sheets) {
  const d = JSON.parse(fs.readFileSync(`public/data/effects_${s}.json`, 'utf8'));
  for (const [cardNum, effects] of Object.entries(d)) {
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach(walk); return; }
      if (o.type === 'STUB' && o.id) {
        count[o.id] = (count[o.id] || 0) + 1;
        (cards[o.id] = cards[o.id] || new Set()).add(cardNum);
      }
      for (const v of Object.values(o)) walk(v);
    };
    effects.forEach(walk);
  }
}

// 2) ハンドラ側（execStubPart1-3）から実装済み id + 直前コメントを抽出
const handlerFile = {};
const handlerComment = {};
for (const part of ['execStubPart1', 'execStubPart2', 'execStubPart3']) {
  const lines = fs.readFileSync(`src/engine/${part}.ts`, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ids = [...lines[i].matchAll(/stub\.id === '([A-Z0-9_]+)'/g)].map(m => m[1]);
    if (!ids.length) continue;
    const cmt = [];
    for (let j = i - 1; j >= 0; j--) {
      const t = lines[j].trim();
      if (!t.startsWith('//')) break;
      const c = t.replace(/^\/\/\s?/, '');
      // 「─── セクション名 ───」「=== バッチN: … ===」のような装飾区切りはここで打ち切る（説明に混入させない）
      if (/─{3,}|={3,}/.test(c)) break;
      cmt.unshift(c);
    }
    for (const id of ids) {
      if (!handlerFile[id]) { handlerFile[id] = part; handlerComment[id] = cmt; }
    }
  }
}

/**
 * ハンドラ直前コメントから「その id の説明文」だけを取り出す（§6.4 O-12・続き545）。
 *
 * 🔴**この整形が無いと逆翻訳に生の英語 ID が出る**＝コメントは慣例的に
 *   `// STUB_ID: 日本語の説明` の形で書かれており、そのまま説明欄へ入れると
 *   `[STUB:SIGNI_REPOSITION: シグニを別のゾーンに移動…]` のように**先頭がIDのまま**になる
 *   （`censusStubs.ts` はこれを「生ID露出」として数える）。実測 179種中 156種がこの形だった。
 *
 * 規則：
 *   ① その id のラベル行（`<id>: …`）があればそれだけを使う（他 id 宛ての行を混ぜない）。
 *   ② 無ければ**ブロック全体からラベルだけを外して**使う（1つの `if` が複数 id を捌く共有
 *      コメントは、ラベルの無い id にも当てはまる＝`SWAP_OPTIONAL` が実例）。
 */
function descriptionForId(lines, id, knownIds) {
  // 🆕🔴**`表示:` 行が最優先**（§5.5・2026-09-12）＝**実装コメントと表示ラベルを分離する規約**。
  //   なぜ要るか＝この関数はハンドラ直前コメントを**そのまま**説明欄に入れ、その説明欄が
  //   `decompileEffects.ts` 経由で逆翻訳の `[STUB:…]` ラベルになる。⇒ **実装メモ（engine 関数名・
  //   `lastProcessedCards[0]` のような内部変数名・snake_case の state キー・`§5.3 O-60 第58バッチ` の
  //   ような PLAN 参照）がそのままカードの逆翻訳に出る**＝原文照合が効かない（実測 56箇所/32 id）。
  //   ⚠コメントを書き換えて消すと**開発側の情報が失われる**ので、消さずに**表示用の1行を足す**。
  //   書き方＝ハンドラ直前に `// 表示: <カードが何をするかの日本語>` を1行足すだけ
  //   （複数 id を捌く共有コメントでは `// 表示: <ID>: <日本語>` と id を明示する）。
  //   ラチェット＝`censusStubs.ts` の F群（内部識別子を含むラベルが増えたら exit 1）。
  const shown = [];
  for (const line of lines) {
    const m = line.match(/^表示[:：]\s*(.+)$/);
    if (!m) continue;
    const body = m[1].trim();
    // `表示: <ID>: <日本語>` 形は、その id のときだけ採る。
    const at = body.search(/[:：]/);
    if (at > 0) {
      const head = body.slice(0, at).split(/[\s\/／、]+/).map(s => s.trim()).filter(Boolean);
      if (head.length > 0 && head.every(h => knownIds.has(h))) {
        if (head.includes(id)) shown.push(body.slice(at + 1).trim());
        continue;
      }
    }
    shown.push(body);
  }
  if (shown.length > 0) return shown.join(' ');
  // ラベル部（最初の `:` の前）が **既知 id だけ**で組まれているときにラベルとみなす。
  // ⚠実際の綴りは3通りある＝`ID: 説明` ／ `ID1 / ID2 / ID3: 説明` ／ `ID (STUB版): 説明`。
  //   固定の `^[A-Z][A-Z0-9_]*:` だけだと後ろ2つを取りこぼす（`OPP_DECLARE_CHOICE` `BANISH` が実例）。
  //   id 集合で照合するので、本文中のコロン（「注意：〜」等）を誤ってラベル扱いしない。
  const labelIdsOf = (line) => {
    const at = line.search(/[:：]/);
    if (at < 0 || at > 80) return null;
    const head = line.slice(0, at).replace(/[(（][^)）]*[)）]/g, '');
    const parts = head.split(/[\s\/／、]+/).map(s => s.trim()).filter(Boolean);
    const ids = parts.filter(p => knownIds.has(p));
    // 注記語（`CAST_FROM_OPP_TRASH AUTO:` の `AUTO` 等）は許すが、日本語が混ざったら本文のコロン。
    const ok = ids.length > 0 && parts.every(p => knownIds.has(p) || /^[A-Za-z0-9]{1,12}$/.test(p));
    if (!ok) return null;
    return { ids, rest: line.slice(at + 1).trim() };
  };
  const strip = (line) => labelIdsOf(line)?.rest ?? line;
  // ラベル行 → その後ろの無ラベル行（次のラベル行まで）を「続き」として持つ。
  // ⚠ラベル行が `ID（カード番号）：` だけで**本文が次行以降にある**綴りが実在するので、
  //   自己完結していないときだけ続きを足す（自己完結しているラベル行に実装メモを継ぎ足さない）。
  const own = [];
  let cur = null;
  for (const line of lines) {
    const lab = labelIdsOf(line);
    if (lab) { cur = { ids: lab.ids, text: lab.rest, cont: [] }; own.push(cur); }
    else if (cur) cur.cont.push(line);
  }
  const mine = own.filter(seg => seg.ids.includes(id));
  if (mine.length > 0) {
    return mine.map(seg => (seg.text || seg.cont.join(' ')).trim()).filter(Boolean).join(' ');
  }
  return lines.map(strip).join(' ');
}

const allIds = new Set([...Object.keys(count), ...Object.keys(handlerFile)]);
const rows = [...allIds].map(id => ({
  id,
  count: count[id] || 0,
  cardCount: cards[id] ? cards[id].size : 0,
  sample: cards[id] ? [...cards[id]].slice(0, 3).join(', ') : '',
  impl: handlerFile[id] || '',
  comment: descriptionForId(handlerComment[id] || [], id, allIds),
}));

const inJson = rows.filter(r => r.count > 0);
const fallback = inJson.filter(r => !r.impl);
const dead = rows.filter(r => r.count === 0 && r.impl);
const impl = inJson.filter(r => r.impl);
const total = inJson.reduce((a, r) => a + r.count, 0);

// 3) Markdown 生成
const esc = (s) => (s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
const clip = (s, n) => { s = esc(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const partName = { execStubPart1: 'execStubPart1.ts', execStubPart2: 'execStubPart2.ts', execStubPart3: 'execStubPart3.ts' };
function table(list) {
  const out = ['| STUB ID | 件数 | カード数 | 代表カード | 説明 |', '|---|---:|---:|---|---|'];
  for (const r of list.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))) {
    out.push(`| \`${r.id}\` | ${r.count} | ${r.cardCount} | ${esc(r.sample)} | ${clip(r.comment, 120)} |`);
  }
  return out.join('\n');
}

let md = `# STUB 一覧

effects JSON 内の \`{ type: 'STUB', id: '...' }\` ノードの全一覧と実装状況。
**このファイルは \`node scripts/effects/genStubsMd.mjs\` で再生成する**（手で編集しても次回再生成で消える）。

> **STUB とは:** カードテキストを DSL に落とし込む際、汎用アクションでは表現しきれない固有ロジックを
> 名前付きハンドラ（\`src/engine/execStub.ts\` → \`execStubPart1〜3.ts\`）に逃がす仕組み。
> \`execStub\` は Part1→2→3 の順に \`stub.id\` を照合し、どれにも一致しなければ \`[STUB: id]\` をログ出力する（フォールバック）。

## サマリー（最終生成: ${new Date().toISOString().slice(0, 10)}）

| 区分 | 値 |
|---|---:|
| JSON で使用中の STUB id 種類 | ${inJson.length} |
| 　└ ハンドラ実装あり | ${impl.length} |
| 　└ フォールバック（execStub 未処理） | ${fallback.length} |
| 総 STUB ノード件数 | ${total} |
| JSON 0 件・ハンドラのみ（内部/動的生成 STUB） | ${dead.length} |

- 「説明」列は \`execStubPart*.ts\` の各 \`stub.id ===\` 直前コメントから自動抽出（空欄＝コメント無し、要補完）。説明を充実させたい場合は該当ハンドラの直前にコメントを書いて再生成する。
- **STUB_LOG（ゲーム効果なしのログのみ）は 0 件達成済み**（v0.284）。現在残る STUB は何らかの実処理を持つ。

---

## ⚠ フォールバック（execStub で未処理）

execStub の if 分岐に無い id。ただし下記の一部は **CONTINUOUS 宣言型**で \`effectEngine\` 側が処理するため実害はない
（例: \`TREAT_AS_LEVEL1_IN_DECK_TRASH\`）。新規 STUB を足したのにここに出る場合は実装漏れの可能性。

${table(fallback)}

---

## 実装済み STUB（ハンドラ別）
`;

for (const part of ['execStubPart1', 'execStubPart2', 'execStubPart3']) {
  const list = impl.filter(r => r.impl === part);
  md += `\n### ${partName[part]}（${list.length} 種）\n\n${table(list)}\n`;
}

md += `

---

## 付録: 内部/動的生成 STUB（JSON 0 件・ハンドラのみ ${dead.length} 種）

他の STUB やパーサーが実行時に動的生成する \`INTERNAL_*\` 系などが大半。JSON には静的には現れない。

${table(dead)}
`;

fs.writeFileSync('docs/generated/STUBS.md', md);
console.log(`docs/generated/STUBS.md を生成（使用中 ${inJson.length} 種 / 実装 ${impl.length} / フォールバック ${fallback.length} / 内部 ${dead.length}）`);
