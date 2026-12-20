import type { CardData, Deck } from '../types';
import { effectiveDeckFormat, formatUsesAssistLrig } from './deckFormat';
import { normalizeDeckFormat } from './deckRow';

/**
 * 🆕**アシスト左右を使わないフォーマット（キー・キー＋レガシー・レガシー）のデッキから、アシストの指定を外す**
 * （2026-12-20 ユーザー報告 `a3c15151`＝「ルリグ左右を出せないし設定もできない」）。
 *
 * 🔑**読み込んだデッキを1度ここに通す**＝編成・一覧のサムネイル・対戦に出せるかの判定・対戦開始時の配置が
 *   全部「センターだけ」を見る（各所にフォーマットの条件を書かない）。カードはデッキから抜かない。
 * ⚠フォーマットは**実効フォーマット**（未設定のデッキは中身から推定）。
 */
export function dropAssistRolesByFormat<T extends Pick<Deck, 'format' | 'mainDeck' | 'lrigDeck' | 'assistLrigL' | 'assistLrigR'>>(
  deck: T, cardMap: Map<string, CardData>, variantNumIndex: Map<string, string[]>,
): T {
  if (!deck.assistLrigL && !deck.assistLrigR) return deck;
  if (formatUsesAssistLrig(effectiveDeckFormat(deck, cardMap, variantNumIndex))) return deck;
  return { ...deck, assistLrigL: null, assistLrigR: null };
}

/** 同じことを `decks` の行のまま行う（対戦画面は行を直接読む）。 */
export function dropAssistRolesOfRow<T extends {
  main_deck: string[]; lrig_deck: string[]; assist_lrig_l: string | null; assist_lrig_r: string | null; deck_format?: string | null;
}>(row: T, cardMap: Map<string, CardData>, variantNumIndex: Map<string, string[]>): T {
  const d = dropAssistRolesByFormat({
    format: normalizeDeckFormat(row.deck_format), mainDeck: row.main_deck, lrigDeck: row.lrig_deck,
    assistLrigL: row.assist_lrig_l, assistLrigR: row.assist_lrig_r,
  }, cardMap, variantNumIndex);
  return { ...row, assist_lrig_l: d.assistLrigL ?? null, assist_lrig_r: d.assistLrigR ?? null };
}
