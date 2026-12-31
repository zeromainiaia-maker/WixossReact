import type { CardData, Deck } from '../types';
import { MAIN_MAX } from './deckBuildLimits';
import { DECK_FORMAT_JA, effectiveDeckFormat, outOfFormatCardNums } from './deckFormat';
import { outOfPackLimitCardNums } from './packLimit';
import { DECK_LRIG_SETUP_PROBLEM_JA, deckLrigSetupProblem } from './deckLrigSetup';

type UsableDeck = Pick<Deck, 'format' | 'packLimit' | 'mainDeck' | 'lrigDeck' | 'centerLrig' | 'assistLrigL' | 'assistLrigR'>;

/**
 * 対戦に使用できない理由（空なら使用できる）。デッキ一覧・対戦のデッキ選択の「使用不可」の表示と、選べるかの判定はこの1本。
 * 🆕2026-12-28（ユーザー要望）＝フォーマット外のカードが入っているデッキも使用できない（フォーマットが「自動」のデッキは中身に合わせるので当たらない）。
 * ⚠繭の部屋（禁止・制限）・ライフバーストの枚数は見ない＝デッキ編集で警告するだけで、対戦には出せる。
 */
export function deckUnusableReasons(deck: UsableDeck, cardMap: Map<string, CardData>, variantNumIndex: Map<string, string[]>): string[] {
  const reasons: string[] = [];
  const n = deck.mainDeck.length;
  if (n !== MAIN_MAX) reasons.push(`メインデッキが${n}枚（${n < MAIN_MAX ? `${MAIN_MAX - n}枚不足` : `${n - MAIN_MAX}枚超過`}）`);
  const lrig = deckLrigSetupProblem(deck, cardMap);
  if (lrig) reasons.push(DECK_LRIG_SETUP_PROBLEM_JA[lrig]);
  const out = outOfFormatCardNums(deck, cardMap, variantNumIndex).length;
  if (out > 0) reasons.push(`${DECK_FORMAT_JA[effectiveDeckFormat(deck, cardMap, variantNumIndex)]}で使えないカードが${out}枚`);
  const outLimit = outOfPackLimitCardNums(deck, cardMap).length;
  if (outLimit > 0) reasons.push(`パック上限（${deck.packLimit}）で使えないカードが${outLimit}枚`);
  return reasons;
}

export const isDeckUsable = (deck: UsableDeck, cardMap: Map<string, CardData>, variantNumIndex: Map<string, string[]>): boolean =>
  deckUnusableReasons(deck, cardMap, variantNumIndex).length === 0;
