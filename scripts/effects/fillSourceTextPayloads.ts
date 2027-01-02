/**
 * §5.3 `O-356`（2026-09-13）＝`src/data/sourceTextPayloads.ts` の payload を **live（public/data）へ刻む**後段ステップ。
 *
 * 🔑`buildEffectsJson.ts` も fresh へ同じ関数を当てるが、**収穫マージが温存した live 側の MANUAL/PARTIAL 効果**には届かない
 *   ＝ここで live を直接書く（`fixLrigColorFilters.mjs` と同じ形・冪等）。
 * ⚠`manualEffects.ts` の定義は `mergeManualEffects` が実行時に live を上書きするので、**manual 側にも同じ payload が要る**
 *   ＝`--manual` で `src/data/manualEffects.ts` の該当行へ刻む（新しい manual 効果にこの STUB を書いたら1回回す）。
 *
 * 実行: `tsx scripts/effects/fillSourceTextPayloads.ts`（build:effects が自動で呼ぶ）／`--manual` で manual 側も書く。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { spawn } from 'child_process';
import { availableParallelism } from 'os';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import Papa from 'papaparse';
import { fillSourceTextPayloads, sourceTextPayloadFor, SOURCE_TEXT_PAYLOAD_KEYS } from '../../src/data/sourceTextPayloads';
import type { CardData } from '../../src/types';
import { cardCsvPaths } from '../cards/cardDataFiles.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const EFFECT_FILES = ['effects_WX.json', 'effects_WXDi.json', 'effects_WX24_26.json', 'effects_WXK.json', 'effects_misc.json'];

// ── カード原文（build:effects と同じ読み方・先勝ち）──
const cards = new Map<string, CardData>();
const csvPaths: string[] = cardCsvPaths();   // パック別 CSV＋トークン（public/data/CardDatas/）
for (const p of csvPaths) {
  const { data } = Papa.parse<Record<string, string>>(readFileSync(p, 'utf-8').replace(/^﻿/, ''), { header: true, skipEmptyLines: true });
  for (const r of data) {
    if (!r.CardNum || cards.has(r.CardNum)) continue;
    cards.set(r.CardNum, { ...(r as unknown as CardData), effects: [] });
  }
}

type EffectDb = Record<string, { effectId: string }[]>;
type PartResult = { stats: Record<string, number>; missingCards: number; filled: EffectDb[] };
const readDb = (f: string): EffectDb => {
  const p = join(root, 'public/data', f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) as EffectDb : {};
};

// カードごとに独立なので子プロセスに分ける（1本だと約2分）。`--part i/N <出力先>` が子の側＝live は書かず結果だけ渡す。
const partArg = process.argv.indexOf('--part');
if (partArg >= 0) {
  const [part, parts] = process.argv[partArg + 1].split('/').map(Number);
  const res: PartResult = { stats: {}, missingCards: 0, filled: [] };
  let k = 0;
  for (const f of EFFECT_FILES) {
    const out: EffectDb = {};
    for (const [cardNum, effs] of Object.entries(readDb(f))) {
      if (k++ % parts !== part) continue;
      const card = cards.get(cardNum);
      if (card) fillSourceTextPayloads(card, effs, res.stats); else res.missingCards++;
      out[cardNum] = effs;
    }
    res.filled.push(out);
  }
  writeFileSync(process.argv[partArg + 2], JSON.stringify(res), 'utf-8');
  process.exit(0);
}
const PARTS = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
const partDir = join(root, 'node_modules/.tmp');
mkdirSync(partDir, { recursive: true });
const partResults = await Promise.all(Array.from({ length: PARTS }, (_, k) => new Promise<PartResult>((resolve, reject) => {
  const out = join(partDir, `fill_payloads_part${k}.json`);
  spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--part', `${k}/${PARTS}`, out], { stdio: ['ignore', 'ignore', 'inherit'] })
    .on('error', reject)
    .on('exit', code => code === 0 ? resolve(JSON.parse(readFileSync(out, 'utf-8')) as PartResult) : reject(new Error(`子プロセス ${k}/${PARTS} が失敗（exit ${code}）`)));
})));
const stats: Record<string, number> = {};
let missingCards = 0;
for (const r of partResults) {
  missingCards += r.missingCards;
  for (const [k, v] of Object.entries(r.stats)) stats[k] = (stats[k] ?? 0) + v;
}
EFFECT_FILES.forEach((f, fi) => {
  const p = join(root, 'public/data', f);
  if (!existsSync(p)) return;
  const filled: EffectDb = Object.assign({}, ...partResults.map(r => r.filled[fi]));
  const db: EffectDb = {};
  for (const cardNum of Object.keys(readDb(f))) {   // 並びは元のファイルのまま
    if (!filled[cardNum]) throw new Error(`payload を刻んだ結果に無いカード: ${cardNum}`);
    db[cardNum] = filled[cardNum];
  }
  writeFileSync(p, JSON.stringify(db), 'utf-8');
});
console.log(`[fillSourceTextPayloads] live: ${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join(' / ') || '0'}（CSV に無いカード ${missingCards}）`);

// ── manual 側（`--manual`）──
if (process.argv.includes('--manual')) {
  const manualPath = join(root, 'src/data/manualEffects.ts');
  const lines = readFileSync(manualPath, 'utf-8').split('\n');
  let currentCard = '';
  // ⚠効果定義は複数行に割れていることがある＝STUB の行に effectId が無い（`WX25-P1-103-E1` ほか）。直近の effectId を持ち回る。
  let currentEffectId = '';
  let touched = 0;
  const ids = Object.keys(SOURCE_TEXT_PAYLOAD_KEYS);
  for (let i = 0; i < lines.length; i++) {
    const keyM = lines[i].match(/^\s*["']([A-Za-z0-9-]+)["']\s*:\s*\[/);
    if (keyM) currentCard = keyM[1];
    const effM = lines[i].match(/"effectId":"([^"]+)"/);
    if (effM) currentEffectId = effM[1];
    if (!ids.some(id => lines[i].includes(`"id":"${id}"`))) continue;
    const card = cards.get(currentCard);
    if (!currentEffectId || !card) { console.log(`  ⚠manual ${i + 1}: effectId/カードを特定できない（${currentCard}）`); continue; }
    for (const id of ids) {
      const payload = JSON.stringify(sourceTextPayloadFor(id, card, currentEffectId)).slice(1, -1);
      if (!payload) continue;
      const before = lines[i];
      lines[i] = lines[i].replace(new RegExp(`"id":"${id}"(?!,"(?:${SOURCE_TEXT_PAYLOAD_KEYS[id].join('|')})")`, 'g'), `"id":"${id}",${payload}`);
      if (lines[i] !== before) { touched++; console.log(`  manual ${currentEffectId}: ${id} ← {${payload}}`); }
    }
  }
  writeFileSync(manualPath, lines.join('\n'), 'utf-8');
  console.log(`[fillSourceTextPayloads] manual: ${touched} 行`);
}
