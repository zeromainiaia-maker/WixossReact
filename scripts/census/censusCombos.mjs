// 効果どうしの組み合わせセンサス（2026-12-26新設）＝全効果に同じ「もう片方の効果」を掛け、**結果を予測できる形**で比べる。
//   実行: npm run census:combos                                       （並列。明細 docs/generated/_census_combos.txt）
//         node scripts/census/censusCombos.mjs --reuse --show C1 20 [--offset N]  （標本を原文つきで出す）
//         node scripts/census/censusCombos.mjs --reuse --id <effectId,…>          （1効果の全部の組み合わせを出す）
//
// 🔑**なぜ要るか**＝ほかの検査は効果を1つずつ、耐性も個体番号も無い盤面で動かす。壊れるのは2つの効果が重なったところ
//   （耐性を見ない処理・表記のパワーやレベルで選ぶ処理・個体番号や同名のカードを取り違える処理）。
//   原文を読まなくても「相手のシグニが効果を受けないなら、どの効果でも変わらない」ように答えが決まる形だけを比べる。
// ⚠**候補出しであって判定ではない**＝1件ずつ原文と engine を読む。組み合わせの作り方は `behaviorAudit.ts` の `applyCombo`。
import fs from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';
import os from 'os';

const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = join('node_modules', '.tmp', 'combos');
const JOBS = Number(argOf('--jobs') ?? Math.max(4, Math.min(14, os.cpus().length - 2)));
if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  for (const f of fs.readdirSync(DIR)) fs.unlinkSync(join(DIR, f));
  const all = fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f)).flatMap(f => Object.keys(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8'))));
  await Promise.all(Array.from({ length: JOBS }, (_, i) => new Promise((ok, ng) => {
    const idsFile = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(idsFile, all.filter((_, j) => j % JOBS === i).join('\n'));
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--ids-file', idsFile,
      '--variants', argOf('--variants') ?? 'base,rich', '--combos', join(DIR, `r${i}.jsonl`), ...(argOf('--combo-only') ? ['--combo-only', argOf('--combo-only')] : [])], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`実行 ${i} が失敗（exit ${c}）`)));
  })));
}
const effects = fs.readdirSync(DIR).filter(f => /^r\d+\.jsonl$/.test(f)).flatMap(f => fs.readFileSync(join(DIR, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));

const half = (s) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const RULES = {
  C1: '「効果を受けない」相手のシグニが変わる',
  C2: '「バニッシュされない」相手のシグニがバニッシュされる',
  C3: '「手札に戻らない」相手のシグニが手札に戻る',
  C4: '「ダウンしない」相手のシグニがダウンする',
  C5: '実効パワーが範囲の外なのに選ばれる（表記のパワーで選んでいる）',
  C6: '実効レベルが範囲の外なのに選ばれる（表記のレベルで選んでいる）',
  C7: '能力を失った「効果を受けない」が残っている（素のシグニと結果が違う）',
  C8: '個体番号を付けると結果が変わる',
  C9: '同じカードが並ぶと結果が変わる（どの1枚かを取り違えている）',
  D1: '「パワーは増減しない」のに、パワーが変わる',
  D2: '「－されない」シグニのパワーが－される',
  D3: '「能力を失わない」シグニが能力を失う',
  D4: '「場から移動しない」シグニが場を離れる',
  D5: '「バニッシュ以外で場から移動しない」シグニが、バニッシュ以外で場を離れる',
  D6: '「場以外の領域のカードは移動しない」のに、相手の手札・エナ・デッキ・トラッシュ・ライフが動く',
  D7: '「ライフクロスは移動しない」のに、相手のライフクロスが動く',
  D8: '「引いたり手札に加えたりできない」のに、手札が増える',
  D9: '「デッキからエナゾーンに移動できない」のに、デッキからエナが増える',
  D10: '「手札以外から場に出せない」のに、手札以外からシグニが場に出る',
  D11: '【シャドウ】を持つシグニが対象になる',
  D12: '「バニッシュされる場合、代わりにトラッシュ」なのに、エナゾーンに置かれる',
  E1: '前半ができないと、続きの独立した効果まで消える（公式FAQ「後半の効果は発生します」）',
  C0: '止まる・例外・カードが消える／増える（組み合わせたときだけ）',
};
const hits = Object.fromEntries(Object.keys(RULES).map(k => [k, []]));
/** 相手の場のシグニを主語にした行だけ（パワーの行は組み合わせで足した増減が消えただけのものを含むので、移動と状態を見る）。 */
const V = /^(?:⚠側跨ぎ )?(相(?:S|チア)[^:]*): (.*)$/;
const onV = (r) => r.diff.flatMap(l => { const m = l.match(V); return m ? [{ who: m[1], what: m[2] }] : []; });
const moved = (r) => onV(r).filter(x => !/^パワー|^レベル/.test(x.what));
const NOISE = /状態 (ability_clock|entered_at|left_field_attrs|abilities_removed_info|ability_stamps)/;
const norm = (r) => r.diff.filter(l => !NOISE.test(l)).map(l => l.replace(/#\d+/g, '')).sort().join('\n');
for (const e of effects) {
  const raw = half(e.raw).replace(/（[^（）]*）|\([^()]*\)/g, '');
  const seen = new Set();
  for (const [key, at] of Object.entries(e.runs)) {
    const add = (k, ev) => { if (!seen.has(k)) { seen.add(k); hits[k].push({ id: e.id, key, ev, raw: e.raw }); } };
    const p = at.prod;
    for (const [c, r] of Object.entries(at)) {
      if (r.status !== 'OK' && p.status === 'OK' && !/宣言する名前が無い/.test(r.detail ?? '')) add('C0', `${c} ${r.status} ${r.detail ?? r.logs.join('/')}`);
      const lost = r.diff.find(l => /\(消滅\)|⚠二重存在/.test(l));
      if (lost && !p.diff.some(l => /\(消滅\)|⚠二重存在/.test(l))) add('C0', `${c} ${lost}`);
    }
    const im = at.immune ? onV(at.immune) : [];
    if (im.length) add('C1', im.map(x => `${x.who}: ${x.what}`).join(' ／ '));
    const line = (c, re) => at[c]?.diff.filter(l => re.test(l)) ?? [];
    const show = (k, ls) => { if (ls.length) add(k, ls.join(' ／ ')); };
    // 基本パワーの設定・能力を失ったことによる低下・《サーバント　ＺＥＲＯ》化は「＋－」の修正ではない（公式FAQ `WX05-024`）
    const notMod = (c) => at[c]?.logs.some(l => /能力を失|サーバント　ＺＥＲＯ|基本パワー/.test(l)) || at[c]?.diff.some(l => /abilities_removed|card_identity|abilityLoss|baseSet/.test(l));
    if (!notMod('noPower')) show('D1', line('noPower', /^実効パワー 相/));
    if (!notMod('noMinus')) show('D2', line('noMinus', /^実効パワー 相/).filter(l => { const m = l.match(/: (-?\d+)→(-?\d+)/); return m && +m[2] < +m[1]; }));
    // 守っている本人（相S丙）は能力を失う（公式FAQ `WX25-P2-053`）
    show('D3', line('noLoss', /^相状態 (?:abilities_removed|keyword_abilities_removed)\b/).filter(l => /相S(?!丙)/.test(l)));
    const LEFT = /^(?:⚠側跨ぎ )?相(?:S|チア)[^:]*: (?:相シグニ|相チア).* → (?!相シグニ|相チア|相裏向き|相トラップ|相チャーム)/;   // 裏向き・【トラップ】・【チャーム】は場の中
    show('D4', line('noMove', LEFT));
    show('D5', line('onlyBanish', LEFT).filter(l => !(/→ 相エナ/.test(l) && /バニッシュ/.test(raw))));
    show('D6', line('zoneLock', /: 相(?:手札|エナ|デッキ\[\d+\]|トラッシュ|ライフ\d*) → /).filter(l => !/相ライフ → 相(?:チェック|エナ)|デッキの一番下/.test(l)));   // クラッシュは止めない
    show('D7', line('lifeLock', /: 相ライフ\d* → /));
    show('D8', line('noDraw', / → 自手札/));
    show('D9', line('noDeckEna', /自デッキ\[\d+\] → 自エナ/));
    show('D10', line('noPlace', /: 自(?:デッキ\[\d+\]|トラッシュ|エナ|ライフ\d*) → 自(?:シグニ\d+\(上\)|チア)/));
    if (/シグニ[^。]*対象とし/.test(raw) && at.shadow) show('D11', moved(at.shadow).map(x => `${x.who}: ${x.what}`));
    if (/バニッシュ/.test(raw) && at.redirect) show('D12', line('redirect', /^相S[^:]*: 相シグニ.* → 相エナ/));
    // E1＝前半が防がれた・既にその状態・相手のシグニがいない。相手のシグニ以外に起きたこと（プレイヤーの制限も含む）が消えていないか
    if (!/そうした場合|この方法で|この効果で|代わりに|アップ状態の|クラフト|ルリグデッキに加える|シグニ(?:の下)?に置く|捨てないかぎり|それが[^。]*場合|それらが[^。]*場合|それ(?:ら)?のレベル|【(?:チャーム|アクセ|ウィルス)】が(?:付|あ|な)|凍結状態の|【ウィルス】/.test(raw)) {
      // 記録だけの項目・相手のシグニに付いている札が一緒に離れた行・何を付けたかの行は比べない（どれも前半の結果）
      const NOTE = /出弓|状態 (?:signi_banished|signi_replayed|signi_returned|signi_color|deck_shuffled|hand_trashed|self_de|ena_charge|hand_discarded|turn_|energy_placed|rule_trashed|negated_attacks|must_attack|declared_|temp_power|abilities_removed|keyword|field|signi_attack|card_identity|charms_leaving|attack_phase_level|signi_placed|moved_)|^実効|^相制限|チャーム|アクセ|付[自相][ca]\d|自S[^:]*:→\[ダウン|の下|並びが変わった|^自S[^:]*: *→?\[/;
      const rest = (r) => r.diff.filter(l => !V.test(l) && !NOISE.test(l) && !NOTE.test(l)).map(l => l.replace(/: .*?→/, ':→').replace(/\d+/g, '').replace(/^(自|相)(デッキ上|手札|エナ|トラッシュ|デッキ).*?:/, '$1$2:')).sort();
      const ban = (r) => [...r.diff.filter(l => /attack_bans/.test(l)).map(() => 'アタックの制限'),
        ...(r === at.marked || r === p ? onV(r).filter(x => !/ダウン|凍結|チャーム|アクセ|ウィルス/.test(x.what)).map(x => `相手のシグニ: ${x.what.replace(/相シグニ\d/, '').replace(/-?\d+/g, '')}`) : [])];
      for (const c of ['immune', 'noBanish', 'noBounce', 'noDown', 'noMove', 'marked', 'oppNone']) {
        if (!at[c]) continue;
        const B = (r) => ban(r).filter(l => c === 'marked' || l === 'アタックの制限');
        const left = c === 'oppNone' ? rest(at[c]) : [...rest(at[c]), ...B(at[c])];
        const gone = (c === 'oppNone' ? rest(p) : [...rest(p), ...B(p)]).filter(l => { const i = left.indexOf(l); if (i >= 0) left.splice(i, 1); return i < 0; });
        if (gone.length) add('E1', `${c}で消えた: ${gone.join(' ／ ')}`);
      }
    }
    if (!at.immune) continue;
    const both = (c, re) => onV(p).find(x => re.test(x.what) && onV(at[c]).some(y => y.who === x.who && re.test(y.what)));
    const b1 = /バニッシュ/.test(raw) && both('noBanish', /→ 相エナ/); if (b1) add('C2', `${b1.who}: ${b1.what}`);
    const b2 = /手札に戻/.test(raw) && both('noBounce', /→ 相手札/); if (b2) add('C3', `${b2.who}: ${b2.what}`);
    const b3 = both('noDown', /→\[[^\]]*ダウン/); if (b3) add('C4', `${b3.who}: ${b3.what}`);
    const again = (c) => moved(p).find(x => moved(at[c]).some(y => y.who === x.who && y.what === x.what));
    if (/パワー\d+以下/.test(raw)) { const x = again('big'); if (x) add('C5', `+60000 ${x.who}: ${x.what}`); }
    if (/パワー\d+以上/.test(raw)) { const x = again('small'); if (x) add('C5', `1000 ${x.who}: ${x.what}`); }
    if (/レベル\d(?:以下|の)/.test(raw)) { const x = again('lvUp'); if (x) add('C6', `レベル+3 ${x.who}: ${x.what}`); }
    const vs = (r) => onV(r).map(x => `${x.who}: ${x.what}`).sort().join(' ／ ');
    if (vs(p) !== vs(at.lost)) add('C7', `素＝[${vs(p)}] 喪失＝[${vs(at.lost)}]`);
    const dif = (a, b) => { const x = norm(a).split('\n'), y = norm(b).split('\n'); return `だけ: ${x.filter(l => !y.includes(l)).join(' ／ ').slice(0, 260)}\n      ↔ ${y.filter(l => !x.includes(l)).join(' ／ ').slice(0, 260)}`; };
    if (norm(p) !== norm(at.ids)) add('C8', `番号なし${dif(p, at.ids)}`);
    if (norm(at.clone).replaceAll('COMBO-001', e.card) !== norm(at.twin)) add('C9', `番号の違う写し${dif(at.clone, at.twin)}`);
  }
}
const ids = argOf('--id')?.split(',');
if (ids) {
  for (const e of effects.filter(x => ids.includes(x.id))) {
    console.log(`\n■ ${e.id}\n  原文: ${e.raw}`);
    for (const [k, at] of Object.entries(e.runs)) for (const [c, r] of Object.entries(at)) if (!args.includes('--only') || argOf('--only').split(',').includes(c)) console.log(`  [${k} ${c}] ${r.status}${r.detail ? ` ${r.detail}` : ''}\n     差分: ${r.diff.join(' ／ ') || 'なし'}\n     ログ: ${r.logs.join(' ／ ')}`);
  }
} else if (args.includes('--show')) {
  const k = argOf('--show'), n = parseInt(args[args.indexOf('--show') + 2]) || 20, o = parseInt(argOf('--offset') ?? '0');
  console.log(`${k} ${RULES[k]} 全${hits[k].length}件`);
  for (const h of hits[k].slice(o, o + n)) console.log(`■ ${h.id} [${h.key}]\n  原文: ${h.raw.slice(0, 330)}\n  ${h.ev.slice(0, 600)}`);
} else {
  const out = [`# 効果どうしの組み合わせセンサス（npm run census:combos）`, `# 対象 ${effects.length} 効果 ⚠候補出し＝1件ずつ原文と engine を読む`, ''];
  for (const [k, v] of Object.entries(RULES)) out.push(`${k} ${v}: ${hits[k].length}件`);
  for (const k of Object.keys(RULES)) out.push('', `## ${k} ${RULES[k]}`, ...hits[k].map(h => `${h.id}\t${h.key}\t${h.ev.replace(/\n\s*/g, ' ').slice(0, 200)}`));
  fs.writeFileSync('docs/generated/_census_combos.txt', out.join('\n') + '\n');
  console.log(out.slice(0, 4 + Object.keys(RULES).length).join('\n'));
}
