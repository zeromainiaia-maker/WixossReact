/**
 * 対戦設定（2026-12-21 ユーザー要望・スタート画面の右上のメニュー「対戦設定」）。
 * この端末の見た目だけを変える＝localStorage に置き、対戦のデータ（DB）には書かない＝相手の画面には影響しない。
 */
export interface BattleSettings {
  /** 閉じているときのログの行数。 */
  logLines: number;
  /** 相手の盤面のカードの画像を180度回す。 */
  flipOpponentCards: boolean;
}

export const LOG_LINES_MIN = 1;
export const LOG_LINES_MAX = 10;
export const DEFAULT_BATTLE_SETTINGS: BattleSettings = { logLines: 2, flipOpponentCards: false };
const STORAGE_KEY = 'battleSettings';

/** 保存値を読む。壊れた値・範囲外・知らない形は項目ごとに既定へ戻す。 */
export function parseBattleSettings(raw: string | null): BattleSettings {
  let v: Partial<Record<keyof BattleSettings, unknown>> | null = null;
  try { v = raw ? JSON.parse(raw) : null; } catch { /* 既定を使う */ }
  const n = v?.logLines;
  return {
    logLines: typeof n === 'number' && Number.isInteger(n) && n >= LOG_LINES_MIN && n <= LOG_LINES_MAX ? n : DEFAULT_BATTLE_SETTINGS.logLines,
    flipOpponentCards: typeof v?.flipOpponentCards === 'boolean' ? v.flipOpponentCards : DEFAULT_BATTLE_SETTINGS.flipOpponentCards,
  };
}

export function readBattleSettings(): BattleSettings {
  try { return parseBattleSettings(localStorage.getItem(STORAGE_KEY)); } catch { return DEFAULT_BATTLE_SETTINGS; }
}

export function writeBattleSettings(next: BattleSettings): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* 保存できない端末では既定のまま */ }
}

/** 盤面のカード画像の回転（ダウン＝90度・相手側の反転＝180度。両方なら足す＝向かい合って見た向き）。 */
export function boardCardTransform(down: boolean, flipped: boolean): string | undefined {
  const deg = (down ? 90 : 0) + (flipped ? 180 : 0);
  return deg ? `rotate(${deg}deg)` : undefined;
}
