// 全カードの「effectId → 能力の原文」（`getAbilityBlockTexts`）を、いくつかのプロセスに分けて求める。
// `goldenTest.ts` の全件実行が使う＝1本だと約250秒かかり、golden の8割を占めていた。
// ⚠結果は保存しない＝毎回いまの parser で計算し直す（古い結果で緑になる事故を作らない）。
import fs from 'fs';
import { join } from 'path';
import { spawn } from 'child_process';
import { availableParallelism } from 'os';
import { fileURLToPath, pathToFileURL } from 'url';
import { deserialize, serialize } from 'v8';
import type { CardData } from '../src/types';
import { getAbilityBlockTexts } from '../src/data/effectParser';

type Entry = [string, [string, string][]];

export async function abilityBlockTextsInParts(cards: CardData[], parts = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)))): Promise<Entry[]> {
  const dir = join(process.cwd(), 'node_modules/.tmp');
  fs.mkdirSync(dir, { recursive: true });
  const tag = `${process.pid}`;
  const input = join(dir, `ability_blocks_${tag}_in.bin`);
  fs.writeFileSync(input, serialize(cards));
  try {
    const got = (await Promise.all(Array.from({ length: parts }, (_, k) => new Promise<Entry[]>((resolve, reject) => {
      const out = join(dir, `ability_blocks_${tag}_${k}.bin`);
      spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--part', `${k}/${parts}`, input, out], { stdio: ['ignore', 'ignore', 'inherit'] })
        .on('error', reject)
        .on('exit', code => {
          if (code !== 0) { reject(new Error(`原文の解析 ${k}/${parts} が失敗（exit ${code}）`)); return; }
          const r = deserialize(fs.readFileSync(out)) as Entry[];
          fs.rmSync(out, { force: true });
          resolve(r);
        });
    })))).flat();
    if (got.length !== cards.length) throw new Error(`原文の解析の枚数が合わない: ${got.length} / ${cards.length}`);
    return got;
  } finally { fs.rmSync(input, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [k, parts] = process.argv[3].split('/').map(Number);
  const cards = deserialize(fs.readFileSync(process.argv[4])) as CardData[];
  fs.writeFileSync(process.argv[5], serialize(cards.filter((_c, i) => i % parts === k).map((c): Entry => [c.CardNum, [...getAbilityBlockTexts(c)]])));
}
