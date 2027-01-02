/**
 * battleCards.ts — 対戦を動かす検査が使うカードデータの読み込み（1か所に集約）。
 *
 * 🔴**アプリ（`App.tsx`）と同じく、事前生成した効果（`effects_*.json`）を `effects` に載せる。**
 * 2026-12-25 まで `selfplay:inv`・`selfplay:ab`・`cpu:drift`・`cpuTurnEval` は CSV だけを読んでいた＝`buildEffectsMap` が
 * 原文から効果を**作り直して**使い、`build:effects` の後段が刻む値（クラス・枚数・対象の宣言など）が無いまま戦っていた。
 */
import fs from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import type { CardData } from '../../src/types';
import { cardCsvRelPaths } from '../cards/cardDataFiles.mjs';

export function loadBattleCards(): CardData[] {
  const dir = join(process.cwd(), 'public/data');
  const effects: Record<string, CardData['effects']> = {};
  for (const f of fs.readdirSync(dir).filter(x => /^effects_.*\.json$/.test(x))) Object.assign(effects, JSON.parse(fs.readFileSync(join(dir, f), 'utf-8')));
  const out: CardData[] = [];
  for (const f of cardCsvRelPaths()) {
    const p = join(dir, f);
    if (!fs.existsSync(p)) continue;
    const { data } = Papa.parse<Record<string, string>>(fs.readFileSync(p, 'utf-8').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
    for (const r of data) if (r.CardNum?.trim()) out.push({ ...(r as unknown as CardData), effects: effects[r.CardNum] ?? [] });
  }
  return out;
}
