// 🆕2026-12-21（ユーザー要望）＝カードに付くアイコンの文字（対戦設定）。
//   部品が付いたときに1回だけ設定を読む（設定はスタート画面で変える＝対戦中には変わらない）。
//   `IconLabelsContext` を与えれば、それを使う（一覧の画像を作るとき・テスト）。
import { createContext, useContext, useState } from 'react';
import { readBattleSettings, type IconLabels } from '../utils/battleSettings';

export const IconLabelsContext = createContext<IconLabels | null>(null);

export function useIconLabels(): IconLabels {
  const ctx = useContext(IconLabelsContext);
  const [stored] = useState(() => readBattleSettings().iconLabels);
  return ctx ?? stored;
}
