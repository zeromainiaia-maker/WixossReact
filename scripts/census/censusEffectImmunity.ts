/**
 * censusEffectImmunity.ts — 「〜の効果を受けない」センサス（2026-12-28 新設・`npm run census:immune`）。
 *
 * 表（`effectImmunityCases.ts`）の全カードを、実際の進行で20種類の発生源の効果とバトル・パワー0以下に当て、
 * 原文で防ぐはずのものだけを防ぐかを見る。表に無い札（新しいカード）も出す。どちらも0が正。
 * 1枚のログ＝`npm run census:immune -- --card WX09-016 [--source アーツ1]`。
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBattleCards } from '../selfplay/battleCards';
import { effectImmunityCases, immunityMissing } from '../test/effectImmunityCases';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i < 0 ? undefined : process.argv[i + 1]; };
const card = arg('--card'), shard = arg('--shard'), N = 6;

async function run(): Promise<void> {
  const cards = loadBattleCards(), effects = new Map(cards.map(c => [c.CardNum, c.effects ?? []]));
  const t = effectImmunityCases(cards, n => effects.get(n));
  let bad = 0;
  if (!shard || shard === '0') {
    const miss = immunityMissing(cards, t.cases);
    if (miss.length) { bad++; console.log(`✗ 表に無い札: ${miss.join(' ')}`); }
  }
  for (const [i, c] of t.cases.entries()) {
    if (card ? c.card !== card : shard && i % N !== Number(shard)) continue;
    for (const [k, bd] of [c.on, ...c.off].entries()) {
      const label = `${c.card}${c.note ? `（${c.note}）` : ''} ${k ? `条件なし${k}` : '守られる盤面'}`;
      try {
        const r = await t.diffOf(c, k === 0, bd, arg('--source'));
        if (r.diff) { bad++; console.log(`✗ ${label} → ${r.diff}`); }
        if (card) console.log(`${label}\n${r.logs.join('\n')}\n`);
      } catch (e) { bad++; console.log(`✗ ${label} 例外 ${(e as Error).message}`); }
    }
  }
  if (bad) process.exitCode = 1;
}
if (card || shard) void run();
else {
  const jobs = Array.from({ length: N }, (_, i) => new Promise<number>(res =>
    fork(fileURLToPath(import.meta.url), ['--shard', String(i)], { execArgv: process.execArgv }).on('exit', code => res(code ?? 1))));
  void Promise.all(jobs).then(codes => { const ng = codes.some(c => c !== 0); console.log(ng ? '不一致あり' : '全部一致（0件）'); process.exitCode = ng ? 1 : 0; });
}
