/**
 * censusBanishProtection.ts — 「バニッシュされない」センサス（2026-12-28 新設・`npm run census:banish`）。
 *
 * 表（`banishProtectionCases.ts`）の全カードを、実際の進行で8通りの原因（バトル・相手のシグニ／ルリグ／アーツの効果・自分の効果・
 * パワー0以下）に当て、防ぐはずのものだけを防ぐかを見る。表に無い札（新しいカード）も出す。どちらも0が正。
 * 1枚のログ＝`npm run census:banish -- --card WX05-017`。
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBattleCards } from '../selfplay/battleCards';
import { banishProtectionCases, missingFromTable, CAUSES } from '../test/banishProtectionCases';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i < 0 ? undefined : process.argv[i + 1]; };
const card = arg('--card'), shard = arg('--shard'), N = 4;

async function run(): Promise<void> {
  const cards = loadBattleCards(), effects = new Map(cards.map(c => [c.CardNum, c.effects ?? []]));
  const t = banishProtectionCases(cards, n => effects.get(n));
  let bad = 0;
  if (!shard || shard === '0') {
    const miss = missingFromTable(cards, t.cases);
    if (miss.length) { bad++; console.log(`✗ 表に無い札: ${miss.join(' ')}`); }
  }
  for (const [i, c] of t.cases.entries()) {
    if (card ? c.card !== card : shard && i % N !== Number(shard)) continue;
    for (const [k, bd] of [c.on, ...(c.off ?? [])].entries()) {
      const label = `${c.card}${c.note ?? ''} [${c.kind}] ${k ? `条件なし${k}` : '守られる盤面'}`;
      const r = await t.probe(bd), diff = t.diffOf(c, k === 0, bd, r.bits);
      if (diff) { bad++; console.log(`✗ ${label} ${diff}`); }
      if (card) console.log(`${label} ${[...r.bits].map((x, j) => `${CAUSES[j]}=${x === '-' ? '－' : x === '1' ? '残る' : '倒れる'}`).join(' ')}\n${r.logs.join('\n')}\n`);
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
