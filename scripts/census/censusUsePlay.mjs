// コストと使用条件の検査（2026-12-26新設）＝コスト・使用条件・回数制限を持つ**全効果**を、本物の対戦画面で1つずつ使う。
//   実行: npm run census:useplay                         （全効果・全種類の盤面・約7分）
//         … --only <effectId,…> [--v]               （1効果だけ・詳しく）
//         … --when                （使う時期だけ）／--deep（アタックの最中・相手のメインも通す）
//         … --route signi,lrig  --variant ok,short  （絞る）
// 盤面の種類＝ok（ちょうど払える）／short:<コスト>（1つだけ足りない）／nocond（使用条件を満たさない）／used（回数を使い切った）／extra（ベット・アンコールなどの追加と軽減）
// 見ること＝ok で使えて、減ったものがコストのデータどおりか。それ以外の盤面で使えてしまわないか。
import fs from 'fs';
import Papa from 'papaparse';
import { cardCsvPaths, readCsvText } from '../cards/cardDataFiles.mjs';
import { openUiHarness } from '../browser/uiHarness.mjs';

const args = process.argv.slice(2), argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const ONLY = argOf('--only', '').split(',').filter(Boolean), ROUTE = argOf('--route', '').split(',').filter(Boolean), VAR = argOf('--variant', '').split(',').filter(Boolean), WHEN = args.includes('--when'), DEEP = args.includes('--deep'), PAGES = Number(argOf('--pages', '12')), LIMIT = Number(argOf('--limit', '0')), XS = Number(argOf('--seeds', '10'));
const cards = new Map(cardCsvPaths().flatMap(p => Papa.parse(readCsvText(p), { header: true, skipEmptyLines: true }).data).map(c => [c.CardNum, c]));
const src = JSON.parse(fs.readFileSync('docs/generated/_effect_srctext.json', 'utf8'));
const live = Object.assign({}, ...fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'))));

const routeOf = (c, e) => {
  const t = c.Type;
  if (e.effectType === 'ACTIVATED') {
    if (e.trashActivated) return 'trash';
    if (e.energyActivated || e.cost?.energyTrashSelf) return 'energy';
    if (e.handActivated || e.cost?.discardSelfFromHand || e.cost?.handExileSelf) return 'hand';
    if (/^アーツ/.test(t)) return 'arts';
    if (/ピース/.test(t)) return 'piece';
    if (t === 'スペル') return 'spell';
    if (t === 'スペル/クラフト') return 'craftspell';
    if (t === 'ルリグ') return 'lrig';
    if (t === 'アシストルリグ') return 'assist';
    if (t === 'キー') return 'key';
    if (/シグニ|レゾナ/.test(t)) return e.action?.type === 'ATTACH_ACCE' && !e.action.fromHand && !e.action.fromEnergy && !e.action.fromLrigDeck ? 'energy' : t === 'シグニ' ? 'signi' : 'resona';
  }
  if (e.effectType === 'AUTO' && e.onPlayIcon && e.cost) return t === 'シグニ' ? 'summon' : t === 'ルリグ' ? 'grow' : t === 'アシストルリグ' ? 'assistgrow' : t === 'キー' ? 'keyset' : t === 'レゾナ' ? 'resonaout' : null;
  return null;
};
const EXTRA = ['betOptions', 'encoreCost', 'useTimeCost', 'costReplacement', 'additionalUseCost', 'costScaling', 'optionalDiscardCost', 'boostCost', 'conditionalEnergyReduction', 'costSubstitute'];
// 「以下の能力を得る」で付与される【起】（キー・アーツ・ピースがルリグやシグニに持たせる能力）も1つずつ使う
const nestedOf = (l) => { const out = [], walk = (o, by) => { if (!o || typeof o !== 'object') return; if (o.effectId && o.effectType === 'ACTIVATED' && !l.includes(o)) out.push({ e: o, by }); for (const v of Object.values(o)) walk(v, o.type && String(o.type).startsWith('GRANT') ? o.type : by); }; l.forEach(e => walk(e, '')); return out; };
const grantOf = (c, by) => by === 'GRANT_PLAYER_ABILITY' ? 'player' : by === 'GRANT_LRIG_ABILITY' ? (c.Type === 'キー' ? 'key' : 'lrig') : c.Type === 'シグニ' ? 'signi' : 'lrig';
const effs = Object.entries(live).flatMap(([num, l]) => [...l.map(e => ({ num, e, c: cards.get(num) })), ...nestedOf(l).map(({ e, by }) => ({ num, e, c: cards.get(num), grant: cards.get(num) && grantOf(cards.get(num), by) }))]).concat(Object.entries(live).flatMap(([num, l]) => { const a = l.find(e => e.appearanceCondition)?.appearanceCondition; return a ? [{ num, e: { effectId: `${num}-OUT`, effectType: 'ACTIVATED', timing: a.timings, cost: {} }, c: cards.get(num), out: true }] : []; })).filter(x => x.c)
  .map(x => ({ ...x, route: x.out ? 'resonaout' : x.grant ? (x.grant === 'signi' ? 'signi' : 'lrig') : routeOf(x.c, x.e) })).filter(x => x.route && (!ONLY.length || ONLY.includes(x.e.effectId)) && (!ROUTE.length || ROUTE.includes(x.route)));

// ── データから見た「減るはずのもの」 ──
const groups = (c) => [...(c.discard ? [c.discard] : []), ...(c.discardGroups ?? []).map(g => g.count), ...(c.handDiscardSigni ? [c.handDiscardSigni.count] : []), ...(c.discardVariable ? [`${c.discardVariable.min}+`] : [])];
function expected(c) {
  const m = {}, n = {}, add = (k, v) => { if (v) m[k] = (m[k] ?? 0) + v; };
  add('エナ→トラッシュ', (c.energy ?? []).reduce((s, e) => s + e.count, 0) + (c.energyTrash?.count ?? 0) + (c.energyTrashGroups ?? []).reduce((s, g) => s + g.count, 0) + (c.energyTrashAll ? 2 : 0) + (c.energyTrashColorAll ? 2 : 0));
  add('手札→トラッシュ', groups(c).reduce((s, g) => s + parseInt(g), 0) + (c.discardAll ? 2 : 0));
  add('手札→エナ', c.handToEnergy?.count); add('手札→下', c.handToUnderSelf?.count); add('手札→デッキ', c.handBottomDeck);
  add('ルリグ→ルリグトラッシュ', c.exceed); add('場→エナ', c.fieldBanish?.count); add('場→デッキ', c.fieldToDeckTop?.count);
  add('場→トラッシュ', (c.fieldTrash?.count ?? 0) + (c.fieldTrashGroups ?? []).reduce((s, g) => s + g.count, 0)); add('場→ルリグトラッシュ', c.fieldToLrigTrash?.count);
  add('下→トラッシュ', (c.underSelfTrash?.count ?? 0) + (c.underAnySigniTrash?.count ?? 0) + (c.attachedOrUnderTrash?.count ?? 0));
  add('チャーム→トラッシュ', c.charmTrash); add('アクセ→トラッシュ', c.acceTrash); add('トラップ→手札', c.trapToHand);
  add('トラッシュ→除外', c.trashExile?.self ? 0 : c.trashExile?.count ?? 0); add('トラッシュ→デッキ', c.trashToDeckBottom?.count); add('トラッシュ→ビート', c.beat_signi_from_trash?.count);
  add('場→ビート', typeof c.beat_signi === 'object' ? c.beat_signi.otherCount ?? c.beat_signi.count : c.beat_signi);
  add('ライフ→トラッシュ', c.lifeTrash); add('ライフ→手札', c.lifeToHand); add('ライフ→チェック', c.life_crash); add('デッキ→トラッシュ', c.deckTrash);
  add('ルリグデッキ→ルリグトラッシュ', c.trashArtsFromLrigDeck?.count); add('ルリグデッキ→除外', c.exileLrigFromLrigDeck?.count);
  if (c.coin) n['コイン'] = -c.coin; if (c.collab) n['ライバー'] = -c.collab; if (c.removeOppVirus) n['ウィルス'] = -c.removeOppVirus; if (c.chargeCounterRemove) n['貯菌'] = -c.chargeCounterRemove; if (c.selfPowerDown) n['パワー'] = -c.selfPowerDown;
  if (c.fieldDown) n['ダウン'] = c.fieldDown.count; if (c.lrigDown) n['ルリグダウン'] = c.lrigDown.count;
  return { m, n };
}
function judge(x, r) {
  const v = r.job.variant, c = r.job.when === 'opp' && x.e.altCostOppTurn ? { ...x.e.cost, energy: x.e.altCostOppTurn } : x.e.cost ?? {};
  if (r.errors.length) return `画面の例外 ${r.errors[0].slice(0, 160)}`;
  if (r.end === 'ERR') return `検査側の例外`;
  const shown = r.notes.find(n => /^(札が消えた|文が壊れている)/.test(n)); if (shown) return shown;
  if (v === 'many') return null;   // 並び方だけを見る（払えるかは ok で見ている）
  const used = r.end === 'PAID' || (r.end === 'OTHER' && !/^(summon|grow|assistgrow|keyset|resonaout)$/.test(x.route)); // 召喚・グロウは効果を使わなくても盤面が動く
  if (v === 'wrongtime') return used && !r.notes.includes('フェイズが進んだ') ? `使えない時期（${r.job.when}）に使えた` : null;
  if (r.job.when && r.notes.includes('条件=false')) return used && !/POWER/.test(JSON.stringify(x.e.condition ?? null)) ? '使用条件を満たさないのに使えた' : null;   // パワーの条件は検査側では計算できない
  if (v === 'nocond') return r.notes.includes('条件=true') ? null : used ? '使用条件を満たさないのに使えた' : null;
  if (v === 'used') return used ? '回数を使い切ったのに使えた' : null;
  if (v.startsWith('short:') && (r.notes.includes('作れない') || r.notes.some(n => n.startsWith('自分だけ')))) return null;
  if (/^(assistgrow|keyset)$/.test(x.route) && v.startsWith('short:')) return used && !r.notes.includes('支払っていない') ? `${v.slice(6)} が足りないのに使えた` : null;
  if (v.startsWith('short:')) return used ? `${v.slice(6)} が足りないのに使えた` : null;
  if (r.end === 'NOOFFER' && r.notes.includes('条件=false')) return '検査の盤面が条件を満たせていない';
  if (v === 'extra' && r.end !== 'NOOFFER') return null;   // まとめて見る（下の「追加と軽減」）
  if (r.end !== 'PAID' && !used) return r.notes.includes('条件=false') ? `検査の盤面が条件を満たせていない` : `払えるはずなのに使えない（${r.end}）`;
  if (v === 'extra') return null;
  if (x.route === 'resonaout') {   // 【出現条件】＝材料の枚数だけトラッシュ（ルリグトラッシュ）へ
    const need = r.notes.find(q => q.startsWith('need='))?.slice(5), cnt = Object.entries(r.moves).filter(([k]) => /→(ルリグ)?トラッシュ$/.test(k)).reduce((s, [, l]) => s + l.length, 0);
    return need === '?' ? (cnt ? null : '出現条件を払っていない') : cnt === Number(need) + (c.energy ?? []).reduce((s, e) => s + e.count, 0) - (r.job.variant === 'extra' ? 99 : 0) ? null : `出現条件＋コスト 予定${need} 実際${cnt}`;
  }
  const { m, n } = expected(c), bad = [], entering = /^(summon|grow|assistgrow|keyset)$/.test(x.route);
  if (EXTRA.some(k => c[k])) { delete m['エナ→トラッシュ']; }
  const want = c.trash_self || c.discardSelfFromHand || c.energyTrashSelf ? 'トラッシュ' : c.trash_key ? 'ルリグトラッシュ' : c.bounceSelf ? '手札' : c.selfToDeckBottom ? 'デッキ' : c.fieldExileSelf || c.handExileSelf || c.trashExile?.self ? '除外' : typeof c.beat_signi === 'object' && c.beat_signi.includeSelf ? 'ビート' : null;
  // 「シグニN体を場からトラッシュに置く」は自分自身を選んでもよい＝そのときは枚数に数える
  const selfPaid = k => !want && k.startsWith('場→') && m[k];
  const got = Object.fromEntries(Object.entries(r.moves).map(([k, l]) => [k, l.filter(q => !q.startsWith('★') || selfPaid(k)).length]).filter(([, l]) => l));
  if (/^(assistgrow|keyset)$/.test(x.route) && r.notes.includes('支払っていない')) return '払えるはずなのに使えない（支払わずに終わった）';
  for (const z of ['エナ', 'ライフ']) if (/^(assistgrow|keyset)$/.test(x.route)) { const k0 = Object.keys(m).find(q => q.startsWith(`${z}→`)); if (k0) got[k0] = Object.entries(got).filter(([q]) => q.startsWith(`${z}→`)).reduce((s, [, q]) => s + q, 0); if (z === 'ライフ' && c.life_crash) got[k0] = Math.max(got[k0], c.life_crash); }   // 効果が札を拾い直した分も「払った」に数える
  if (/^(assistgrow|keyset)$/.test(x.route)) { const lack = Object.entries(m).filter(([k, v2]) => (got[k] ?? 0) < v2).map(([k, v2]) => `${k} 予定${v2} 実際${got[k] ?? 0}`); return lack.length ? lack.join('／') : null; }
  if (EXTRA.some(k => c[k])) delete got['エナ→トラッシュ'];
  if (entering && r.nums['コイン'] > 0) delete r.nums['コイン'];   // 登場で得たコイン
  if (x.route === 'grow' || x.route === 'assistgrow' || x.route === 'keyset') delete got['エナ→トラッシュ'], delete m['エナ→トラッシュ'];
  // データの数とそのまま比べられないもの
  if (c.fieldTrash?.upToCount && got['場→トラッシュ'] >= 1) got['場→トラッシュ'] = m['場→トラッシュ'];
  if (c.multiZoneExile) for (const z of ['手札→除外', 'トラッシュ→除外', 'エナ→除外']) if (got[z] === 1) delete got[z];
  if (c.charmTrashVariable && got['チャーム→トラッシュ'] >= c.charmTrashVariable.min) delete got['チャーム→トラッシュ'];
  if (r.job.cut) for (const k of Object.keys(got)) if (/^無→|^デッキ→/.test(k) && !m[k]) delete got[k];   // 打ち消したスペルの行き先と、解決まで進んだ効果の動き
  if (/ライズ/.test(x.c.EffectText ?? '')) for (const k of ['場→下', 'トラッシュ→下']) if (!m[k]) delete got[k];
  if (c.useTimeCost?.source === 'life_cloth') delete got['ライフ→トラッシュ'];
  const exiledSelf = x.route === 'trash' && c.trashExile?.count && (r.moves['トラッシュ→除外'] ?? []).some(q => q.startsWith('★'));
  if (exiledSelf) got['トラッシュ→除外'] = (got['トラッシュ→除外'] ?? 0) + 1;
  for (const k of new Set([...Object.keys(m), ...Object.keys(got)])) if ((m[k] ?? 0) !== (got[k] ?? 0)) bad.push(`${k} 予定${m[k] ?? 0} 実際${got[k] ?? 0}`);
  const extraDown = c.down_self ? 1 : 0;
  for (const k of new Set([...Object.keys(n), ...Object.keys(r.nums)])) { let g = r.nums[k] ?? 0; if (k === 'ダウン' && /^(signi|resona|summon)$/.test(x.route)) g -= extraDown; if (k === 'ルリグダウン' && (x.route === 'lrig' || x.route === 'assist')) g -= extraDown; if (g !== (n[k] ?? 0)) bad.push(`${k} 予定${n[k] ?? 0} 実際${g}`); }
  if (c.down_self && !(/^(signi|resona|summon)$/.test(x.route) ? r.nums['ダウン'] > 0 : r.nums['ルリグダウン'] > 0)) bad.push('自身がダウンしていない');
  const selfGo = Object.entries(r.moves).filter(([k, l]) => l.some(q => q.startsWith('★')) && !selfPaid(k)).map(([k]) => k.split('→')[1])[0];
  if (exiledSelf) return bad.length ? bad.join('／') : null;
  if (want ? selfGo !== want : selfGo && ['signi', 'resona', 'lrig', 'assist', 'key', 'trash', 'energy', 'hand'].includes(x.route)) bad.push(`このカードの行き先 予定${want ?? 'そのまま'} 実際${selfGo ?? 'そのまま'}`);
  return bad.length ? bad.join('／') : null;
}

const { url, browser, close } = await openUiHarness(), results = [], t0 = Date.now();
const byId = new Map(effs.map(x => [x.e.effectId, x]));
try {
  const pages = await Promise.all(Array.from({ length: Math.min(PAGES, effs.length) }, async (_, i) => { await new Promise(r => setTimeout(r, i * 120)); const p = await (await browser.newContext({ viewport: { width: 400, height: 667 } })).newPage(); await p.goto(`${url}verify.html?use`); await p.waitForFunction(() => !!window.__runJob, undefined, { timeout: 90000 }); return p; }));
  const jobs = [], per = Math.ceil(effs.length / pages.length);
  const shorts = (await Promise.all(pages.map((p, i) => p.evaluate(l => window.__shortKeys(l), effs.slice(i * per, (i + 1) * per).map(x => [x.num, x.e.effectId]))))).flat();
  for (const [xi, x] of effs.entries()) {
    const base = { card: x.num, effectId: x.e.effectId, route: x.route, grant: x.grant, own: (src[x.e.effectId] ?? '').replace(/\n/g, '').replace(/【[^】]*:\{.*$/, '').slice(0, 45) /* 画面は【ランサー（パワーN以下のシグニ）】と直して出す＝内部表記の手前までで照合する */ }, c = x.e.cost ?? {}, cond = x.e.condition || x.e.resolveCondition;
    const vs = ['ok', ...(x.route === 'resonaout' ? ['short:appearance'] : []), ...shorts[xi].filter(k => !(k === 'down_self' && /summon|grow/.test(x.route))).map(k => `short:${k}`), ...(cond ? ['nocond'] : []), ...(x.e.usageLimit ? ['used'] : [])];
    const cut = x.e.timing?.includes('SPELL_CUTIN'), only = cut && !x.e.timing.some(t => /MAIN|ATTACK/.test(t));
    if (cut) { for (const v of vs) jobs.push({ ...base, variant: v, seed: 1, cut: true }); if (EXTRA.some(k => c[k])) for (let s = 1; s <= XS; s++) jobs.push({ ...base, variant: 'extra', seed: s, cut: true }); }
    if (only) continue;
    if (x.e.timing?.includes('ON_OPP_SIGNI_ATTACK')) continue;   // アタックへの応答＝別に確かめる
    for (const v of vs) jobs.push({ ...base, variant: v, seed: 1 });
    if (Object.keys(c).some(k => !/^(energy|coin|exceed|down_self|trash_self|costScaling|conditionalEnergyReduction|costReplacement)$/.test(k))) jobs.push({ ...base, variant: 'many', seed: 1 });
    if (EXTRA.some(k => c[k])) for (let s = 1; s <= XS; s++) jobs.push({ ...base, variant: 'extra', seed: s });
    // 使う時期＝自分のアタックフェイズ・相手のアタックフェイズでも使えるか、書いていない時期に使えてしまわないか
    if (/^(summon|grow|keyset)$/.test(x.route) || (x.route === 'resonaout' && !x.e.effectId.endsWith('-OUT'))) continue;
    const T = x.route === 'assistgrow' ? [...(/メイン/.test(x.c.Timing) ? ['MAIN'] : []), ...(/アタック/.test(x.c.Timing) ? ['ATTACK'] : [])] : x.e.timing ?? [];
    const atk = T.some(t => /^ATTACK/.test(t)), main = T.includes('MAIN');
    if (!atk && !main) continue;
    for (const when of ['opp', 'atk']) for (const v of atk ? vs.filter(q => q !== 'used' && (when === 'opp' || q === 'ok')) : ['wrongtime']) if (when === 'opp' || !atk || main) jobs.push({ ...base, variant: v, seed: 1, when });
    if (!main) jobs.push({ ...base, variant: 'wrongtime', seed: 1, when: 'main' });
    if (DEEP) for (const when of ['signi', 'lrig', 'oppmain', 'oppsigni', 'opplrig']) jobs.push({ ...base, variant: 'wrongtime', seed: 1, when });   // アタックの最中・相手のメイン
  }
  let list = jobs.filter(j => (!WHEN || j.when) && (!VAR.length || VAR.some(v => j.variant.startsWith(v))));
  if (LIMIT) list = list.filter((_, i) => i % Math.ceil(list.length / LIMIT) === 0);
  const queue = [...list]; let done = 0;
  await Promise.all(pages.map(async p => {
    for (;;) {
      const j = queue.shift(); if (!j) return;
      let r = await p.evaluate(q => window.__runJob(q), j);
      // 押し方は乱数＝使えなかった・途中で終わったときは種を変えてもう2回
      for (let s = 2; s <= 6 && j.variant === 'ok' && (r.end !== 'PAID' || r.notes.includes('支払っていない')) && r.end !== 'NOOFFER'; s++) r = await p.evaluate(q => window.__runJob(q), { ...j, seed: s });
      results.push(r); done += 1;
      if (done % 500 === 0) console.error(`${done}/${list.length}（${Math.round((Date.now() - t0) / 1000)}秒）`);
    }
  }));
} finally { await close(); }

const lines = [], kinds = {}, ends = {};
for (const r of results) {
  const x = byId.get(r.job.effectId), why = judge(x, r), v = r.job.variant.split(':')[0];
  ends[`${v}:${r.end}`] = (ends[`${v}:${r.end}`] ?? 0) + 1;
  r.why = why;
  if (!why) continue;
  const k = `${x.route}｜${why.replace(/予定.*?(?=／|$)/g, 'のちがい').slice(0, 60)}`; (kinds[k] ??= []).push(r.job.effectId);
  lines.push(`${r.job.effectId} [${r.job.cut ? 'カットイン・' : ''}${r.job.when ? `${r.job.when}・` : ''}${x.route} ${r.job.variant}] ${why}\n   原文: ${(src[r.job.effectId] ?? '').slice(0, 170).replace(/\n/g, '')}\n   コスト: ${JSON.stringify(x.e.cost ?? null).slice(0, 220)}\n   動き: ${JSON.stringify(r.moves)} ${JSON.stringify(r.nums)}\n   ボタン: ${r.offers.join('｜')} ／ 押した: ${r.clicks.slice(-8).join(' → ')}${r.text ? `\n   画面: ${r.text.slice(-200)}` : ''}${r.notes.length ? `\n   メモ: ${r.notes}` : ''}`);
}
// ── 追加と軽減（ベット・アンコール・使用時に払うもの）＝何通りの払い方を通せたか ──
const groupsX = {};
for (const r of results) if (r.job.variant === 'extra' || (r.job.variant === 'ok' && EXTRA.some(k => byId.get(r.job.effectId).e.cost?.[k]))) (groupsX[r.job.effectId] ??= []).push(r);
const xl = [];
for (const [id, l] of Object.entries(groupsX)) {
  const x = byId.get(id), c = x.e.cost, sig = {}, paid = l.filter(r => r.end === 'PAID');
  for (const r of paid) { const g = [...Object.entries(r.moves).map(([k, q]) => [k, q.filter(z => !z.startsWith('★')).length]).filter(([, n]) => n).map(([k, n]) => `${k}${n}`), ...Object.entries(r.nums).map(([k, n]) => `${k}${n}`)].sort().join(' ') || '何も減らない'; sig[`${r.job.variant === 'ok' ? '素' : '追加可'}: ${g}`] = 1 + (sig[`${r.job.variant === 'ok' ? '素' : '追加可'}: ${g}`] ?? 0); }
  const coins = new Set(paid.map(r => -(r.nums['コイン'] ?? 0))), miss = [];
  if (!paid.length) miss.push('一度も使えていない');
  for (const n of [0, ...(c.betOptions?.options ?? [])]) if (c.betOptions && !coins.has(n) && !(n > 0 && !l.some(r => r.job.variant === 'extra'))) miss.push(`ベット${n}`);
  if (['encoreCost', 'useTimeCost', 'boostCost', 'optionalDiscardCost'].some(k => c[k]) || (c.additionalUseCost && !c.additionalUseCost.mandatory)) if (new Set(Object.keys(sig).map(k => k.replace(/^.*?: /, ''))).size < 2) miss.push('追加で払う／払わないの両方を通せていない');
  xl.push(`${id}${miss.length ? ` 🔴${miss.join('・')}` : ''} ${(src[id] ?? '').slice(0, 200).replace(/\n/g, '')}\n   コスト: ${JSON.stringify(c).slice(0, 500)}\n   払い方: ${Object.entries(sig).map(([k, n]) => `${k}（${n}）`).join('｜')}`);
}
fs.mkdirSync('node_modules/.tmp', { recursive: true });
fs.writeFileSync('node_modules/.tmp/useplay_extra.txt', xl.join('\n'));
console.log(`追加と軽減 ${xl.length}効果・通せていない払い方あり ${xl.filter(q => q.includes('🔴')).length}`);
lines.sort();
fs.mkdirSync('node_modules/.tmp', { recursive: true });
fs.writeFileSync('node_modules/.tmp/useplay.json', JSON.stringify(results, null, 0));
if (!ONLY.length && !ROUTE.length && !VAR.length && !LIMIT) fs.writeFileSync('docs/generated/_census_useplay.txt', `コストと使用条件の検査（画面で使う） ${effs.length}効果・${results.length}盤面・所見${lines.length}\n\n${lines.join('\n\n')}\n`);
fs.writeFileSync('node_modules/.tmp/useplay.txt', lines.join('\n\n'));
console.log(`${effs.length}効果・${results.length}盤面・${Math.round((Date.now() - t0) / 1000)}秒 ${JSON.stringify(ends)}`);
for (const [k, l] of Object.entries(kinds).sort((a, b) => b[1].length - a[1].length).slice(0, 60)) console.log(`${l.length} ${k}: ${l.slice(0, 4).join(',')}`);
if (args.includes('--v')) console.log(lines.join('\n\n') + '\n' + JSON.stringify(results.map(r => ({ v: r.job.variant, end: r.end, moves: r.moves, nums: r.nums, clicks: r.clicks, notes: r.notes })), null, 1).slice(0, 6000));
process.exit(0);
