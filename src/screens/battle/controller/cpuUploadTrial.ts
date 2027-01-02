import { currentRng, mulberry32, random, setRng } from '../../../engine/rng';
import uploadTestDeck from '../../../data/uploadTestDeck.json';
import type { CardData, Deck } from '../../../types';
import { deckFromRow } from '../../../utils/deckRow';
import { isDeckUsable } from '../../../utils/deckUsable';
import { CPU_PLAYER_ID } from '../battleUtils';
import { normalizeCpuDeckPlan, pruneCpuDeckPlan } from '../cpu/cpuDeckPlan';
import { cardsForMatch } from '../matchCards';
import { createHeadlessMatch } from './headlessMatch';
import { buildHeadlessRow, type HeadlessDeck } from './headlessSetup';

/**
 * **CPU デッキをアップロードする前の強さテスト**＝「テスト用タマ」と CPU 同士で3戦し、2勝すれば合格。
 * 対戦の中身は CPU観戦・自己対戦と同じ `createHeadlessMatch`。計算はメインスレッド＝1手ごとに譲って進み具合を描く。
 */
export const TRIAL_GAMES = 3;
export const TRIAL_WINS = 2;
/**
 * テストの相手＝**アップロード専用に保存した「テスト用タマ」**（`src/data/uploadTestDeck.json`＝2026-12-26 の写し・ユーザー指示）。
 * カルカドールのデッキとは切り離してある＝あちらを直しても消しても合格の条件は変わらない。条件を変えるときは JSON を直す。
 */
export const UPLOAD_OPPONENT: Deck = deckFromRow(uploadTestDeck);
/** 1戦の打ち切り（CPU観戦と同じ）。 */
const MAX_STEPS = 4000;

/** `none`＝決着がつかなかった（勝ちに数えない）。 */
export type TrialResult = 'win' | 'lose' | 'none';

/** ここまでの結果での判定。合否が決まったら残りは戦わない（3戦しても結論が変わらないため）。 */
export function trialVerdict(results: readonly TrialResult[]): 'pass' | 'fail' | 'continue' {
  const wins = results.filter(r => r === 'win').length;
  if (wins >= TRIAL_WINS) return 'pass';
  return wins + (TRIAL_GAMES - results.length) < TRIAL_WINS ? 'fail' : 'continue';
}

/** CPU に使わせられるデッキか（メイン40枚・最初に出すルリグの指定が正しい・フォーマット外のカードが無い）。 */
export const isCpuPlayable = (d: Deck, cardMap: Map<string, CardData>, variantNumIndex: Map<string, string[]>): boolean => isDeckUsable(d, cardMap, variantNumIndex);

export const toHeadlessDeck = (d: Deck): HeadlessDeck => ({
  lrigDeck: d.lrigDeck, mainDeck: d.mainDeck,
  roles: { centerLrig: d.centerLrig ?? null, assistLrigL: d.assistLrigL ?? null, assistLrigR: d.assistLrigR ?? null },
  plan: pruneCpuDeckPlan(normalizeCpuDeckPlan(d.cpuPlan), [...d.mainDeck, ...d.lrigDeck]),
});

export interface TrialProgress { results: TrialResult[]; game: number; turn: number }

/**
 * テストを最後まで回す。先攻は1戦目が乱数・以降は交互。中止したら null。
 * 🔑計算中だけ乱数をこのテスト用の列に差し替え、終わったら必ず戻す。
 */
export async function runUploadTrial(p: {
  deck: Deck;
  opponent: Deck;
  /** トークン込みの全カード。 */
  cards: CardData[];
  onProgress: (progress: TrialProgress) => void;
  cancelled: () => boolean;
}): Promise<TrialResult[] | null> {
  const HOST = 'trial-host';
  const me = toHeadlessDeck(p.deck), op = toHeadlessDeck(p.opponent);
  const cards = cardsForMatch(p.cards, [...me.mainDeck, ...me.lrigDeck, ...op.mainDeck, ...op.lrigDeck]);
  const cardMap = new Map(cards.map(c => [c.CardNum, c] as const));
  const prevRng = currentRng();
  setRng(mulberry32(Math.floor(random() * 2 ** 31)));
  try {
    const results: TrialResult[] = [];
    const firstGameMine = random() < 0.5;
    while (trialVerdict(results) === 'continue') {
      const game = results.length + 1;
      const mineFirst = (game % 2 === 1) === firstGameMine;
      p.onProgress({ results: [...results], game, turn: 1 });
      const setup = buildHeadlessRow({
        seats: { host: me, guest: op }, hostId: HOST, firstPlayerId: mineFirst ? HOST : CPU_PLAYER_ID, cardMap, roomId: 'upload-trial',
      });
      const m = createHeadlessMatch(setup.row, { cards, initialLogs: setup.logs, cpuPlans: { host: me.plan, guest: op.plan } });
      let result: TrialResult = 'none';
      for (let i = 0; i < MAX_STEPS; i++) {
        if (p.cancelled()) return null;
        const kind = await m.step();
        if (kind === 'finished') { result = m.row().winner_id === HOST ? 'win' : 'lose'; break; }
        if (kind === 'idle') break;
        p.onProgress({ results: [...results], game, turn: m.row().turn_count });
        await new Promise(res => setTimeout(res, 0));
      }
      results.push(result);
    }
    return results;
  } finally {
    setRng(prevRng);
  }
}
