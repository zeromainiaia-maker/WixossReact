import { DECK_FORMATS, type DeckFormat } from './deckFormat';

/**
 * ゲーム設定（2026-12-21 ユーザー要望・スタート画面の右上のメニュー「ゲーム設定」）。
 * この端末の見た目だけを変える＝localStorage に置き、対戦のデータ（DB）には書かない＝相手の画面には影響しない。
 */
export interface BattleSettings {
  /** 閉じているときのログの行数。 */
  logLines: number;
  /** 相手の盤面のカードの画像を180度回す。 */
  flipOpponentCards: boolean;
  /** 🆕2026-12-21（ユーザー要望）＝カードに付くアイコンの文字（`ICON_LABEL_OPTIONS` のどれか）。 */
  iconLabels: IconLabels;
  /** 🆕2026-12-24（ユーザー要望）＝盤面のカードに付くアイコンの文字の大きさ（px）。余白・丸印も同じ割合で変わる。 */
  iconSize: number;
  /** 🆕2026-12-30（ユーザー要望）＝対戦の召喚・アタック・【起】・発動などのボタンの文字の大きさ（px）。余白も同じ割合で変わる。 */
  actionButtonSize: number;
  /** 🆕2026-12-22（ユーザー要望）＝デッキフォルダの中のフォーマットの並び順（必ず全フォーマットを1回ずつ含む）。 */
  formatOrder: readonly DeckFormat[];
  /** 🆕2026-12-22（ユーザー要望）＝グロウ・場に出す・使用のログにフレーバーテキストを添える（`battle/log/logFlavor.ts`）。 */
  logFlavor: boolean;
  /** 🆕2026-12-27（ユーザー要望）＝使用デッキの選択に並べる「最近使用したデッキ」の数。 */
  recentDeckCount: number;
}

/**
 * 🆕2026-12-21（ユーザー要望）＝**カードに付くアイコンの文字**の選択肢。先頭が既定（ドライブは「乗」・空のゾーンはカタカナ＝同日ユーザー指定）。
 * `group`＝`signi`（シグニ・ルリグに付く印）／`zone`（シグニのいないゾーンの印）。`name` は設定画面の見出し。
 */
export const ICON_LABEL_OPTIONS = {
  frozen: { group: 'signi', name: '凍結', options: ['凍', '凍結'] },
  assassin: { group: 'signi', name: '【アサシン】', options: ['殺', 'アサシン'] },
  sLancer: { group: 'signi', name: '【Sランサー】', options: ['S槍', 'Sランサー'] },
  lancer: { group: 'signi', name: '【ランサー】', options: ['槍', 'ランサー'] },
  triple: { group: 'signi', name: '【トリプルクラッシュ】', options: ['T', '３C', 'トリプル'] },
  double: { group: 'signi', name: '【ダブルクラッシュ】', options: ['W', '２C', 'ダブル'] },
  shadow: { group: 'signi', name: '【シャドウ】', options: ['影', 'シャドウ'] },
  shoot: { group: 'signi', name: '【シュート】', options: ['射', 'シュート'] },
  gate: { group: 'signi', name: '【ゲート】', options: ['門', 'ゲート'] },
  trap: { group: 'signi', name: '【トラップ】', options: ['罠', 'トラップ'] },
  seed: { group: 'signi', name: '【シード】', options: ['種', 'シード'] },
  magicBox: { group: 'signi', name: '【マジックボックス】', options: ['MB', 'M.BOX', 'マジック', 'マジックボックス'] },
  drive: { group: 'signi', name: 'ドライブ', options: ['乗', 'ドライブ'] },
  zoneTrap: { group: 'zone', name: '【トラップ】', options: ['トラップ', 'TRAP', '罠'] },
  zoneMagicBox: { group: 'zone', name: '【マジックボックス】', options: ['マジックボックス', 'M.BOX', 'MB'] },
  zoneSeed: { group: 'zone', name: '【シード】', options: ['シード', 'SEED'] },
  zoneVirus: { group: 'zone', name: 'ウィルス', options: ['ウィルス', 'VIRUS'] },
  zoneGate: { group: 'zone', name: '【ゲート】', options: ['ゲート', 'GATE', '門'] },
} as const satisfies Record<string, { group: 'signi' | 'zone'; name: string; options: readonly string[] }>;
export type IconLabelKey = keyof typeof ICON_LABEL_OPTIONS;
export type IconLabels = Record<IconLabelKey, string>;
export const ICON_LABEL_KEYS = Object.keys(ICON_LABEL_OPTIONS) as IconLabelKey[];
export const DEFAULT_ICON_LABELS: IconLabels = Object.fromEntries(ICON_LABEL_KEYS.map(k => [k, ICON_LABEL_OPTIONS[k].options[0]])) as IconLabels;

/** 保存値のアイコンの文字＝選択肢に無い値・無いキーは既定へ戻す。 */
function parseIconLabels(v: unknown): IconLabels {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return Object.fromEntries(ICON_LABEL_KEYS.map(k => {
    const x = o[k];
    return [k, typeof x === 'string' && (ICON_LABEL_OPTIONS[k].options as readonly string[]).includes(x) ? x : DEFAULT_ICON_LABELS[k]];
  })) as IconLabels;
}

export const LOG_LINES_MIN = 1;
export const LOG_LINES_MAX = 10;
export const ICON_SIZE_MIN = 5;
export const ICON_SIZE_MAX = 16;
export const DEFAULT_ICON_SIZE = 7;
/** 既定で `base` px のものを、設定の大きさに合わせる。 */
export const scaleIcon = (base: number, iconSize: number): number => Math.round(base * iconSize / DEFAULT_ICON_SIZE);
const emOf = (text: string) => [...text].reduce((n, ch) => n + (/[ -~×]/.test(ch) ? 0.65 : 1), 0) + 0.9;   // 0.9＝左右の余白
/** 印1つの高さ（下の印との間の1pxを含む）。 */
export const iconRowHeight = (size: number): number => size + scaleIcon(1, size) * 2 + 1;
/**
 * 左上・右上から縦に並べる印が、`width` × `height` の中で互いに隠れない大きさ（`iconSize` 以下で一番大きいもの）。
 * 列が高さを超えると内側へ折り返す（描く側の `flexWrap` と同じ数え方）。既定の大きさより小さくは縮めない。
 */
export function fitIconColumns(iconSize: number, left: readonly string[], right: readonly string[], width: number, heightOf: (size: number) => number): number {
  for (let size = iconSize; size > DEFAULT_ICON_SIZE; size--) {
    const rows = Math.max(1, Math.floor((heightOf(size) + 1) / iconRowHeight(size)));
    const widthOf = (texts: readonly string[]) => {
      let w = 0;
      for (let i = 0; i < texts.length; i += rows) w += Math.ceil(Math.max(...texts.slice(i, i + rows).map(t => emOf(t) * fitIconSize(size, t, width)))) + 1;
      return w;
    };
    if (widthOf(left) + widthOf(right) <= width - 4) return size;
  }
  return Math.min(iconSize, DEFAULT_ICON_SIZE);
}
/** 幅 `width` に収まる文字の大きさ。長い文字だけ小さくする（既定の大きさより小さくは縮めない）。 */
export function fitIconSize(iconSize: number, text: string, width: number): number {
  return Math.max(Math.min(iconSize, DEFAULT_ICON_SIZE), Math.min(iconSize, Math.floor((width - 4) / emOf(text))));
}
export const ACTION_BUTTON_SIZE_MIN = 10;
export const ACTION_BUTTON_SIZE_MAX = 28;
export const DEFAULT_ACTION_BUTTON_SIZE = 14;
export const RECENT_DECK_COUNT_MIN = 1;
export const RECENT_DECK_COUNT_MAX = 10;
export const DEFAULT_BATTLE_SETTINGS: BattleSettings = { logLines: 2, flipOpponentCards: false, iconLabels: DEFAULT_ICON_LABELS, iconSize: DEFAULT_ICON_SIZE, actionButtonSize: DEFAULT_ACTION_BUTTON_SIZE, formatOrder: DECK_FORMATS, logFlavor: false, recentDeckCount: 3 };
const STORAGE_KEY = 'battleSettings';

/** 保存値の並び順＝知らない値・重複は捨て、足りないフォーマット（後から増えた分も）は既定の順で後ろに足す。 */
function parseFormatOrder(v: unknown): DeckFormat[] {
  const saved = (Array.isArray(v) ? v : []).filter((f): f is DeckFormat => DECK_FORMATS.includes(f));
  return [...new Set([...saved, ...DECK_FORMATS])];
}

/** `index` 番目を1つ上（-1）／下（+1）と入れ替える。端では変えない。 */
export function moveFormat(order: readonly DeckFormat[], index: number, delta: -1 | 1): DeckFormat[] {
  const next = [...order];
  const to = index + delta;
  if (index in next && to in next) [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** 保存値を読む。壊れた値・範囲外・知らない形は項目ごとに既定へ戻す。 */
export function parseBattleSettings(raw: string | null): BattleSettings {
  let v: Partial<Record<keyof BattleSettings, unknown>> | null = null;
  try { v = raw ? JSON.parse(raw) : null; } catch { /* 既定を使う */ }
  const n = v?.logLines;
  const px = v?.iconSize;
  const ab = v?.actionButtonSize;
  const rd = v?.recentDeckCount;
  return {
    logLines: typeof n === 'number' && Number.isInteger(n) && n >= LOG_LINES_MIN && n <= LOG_LINES_MAX ? n : DEFAULT_BATTLE_SETTINGS.logLines,
    flipOpponentCards: typeof v?.flipOpponentCards === 'boolean' ? v.flipOpponentCards : DEFAULT_BATTLE_SETTINGS.flipOpponentCards,
    iconLabels: parseIconLabels(v?.iconLabels),
    iconSize: typeof px === 'number' && Number.isInteger(px) && px >= ICON_SIZE_MIN && px <= ICON_SIZE_MAX ? px : DEFAULT_ICON_SIZE,
    actionButtonSize: typeof ab === 'number' && Number.isInteger(ab) && ab >= ACTION_BUTTON_SIZE_MIN && ab <= ACTION_BUTTON_SIZE_MAX ? ab : DEFAULT_ACTION_BUTTON_SIZE,
    formatOrder: parseFormatOrder(v?.formatOrder),
    logFlavor: typeof v?.logFlavor === 'boolean' ? v.logFlavor : DEFAULT_BATTLE_SETTINGS.logFlavor,
    recentDeckCount: typeof rd === 'number' && Number.isInteger(rd) && rd >= RECENT_DECK_COUNT_MIN && rd <= RECENT_DECK_COUNT_MAX ? rd : DEFAULT_BATTLE_SETTINGS.recentDeckCount,
  };
}

export function readBattleSettings(): BattleSettings {
  try { return parseBattleSettings(localStorage.getItem(STORAGE_KEY)); } catch { return DEFAULT_BATTLE_SETTINGS; }
}

/**
 * 対戦の操作ボタンの大きさを画面全体へ配る（CSS 変数 `--battle-btn`＝既定に対する倍率）。起動時と設定を変えたときに呼ぶ。
 * 使う側は `btnPx` で書くだけ＝窓が `document.body` に描かれていても届く。
 */
export function applyActionButtonSize({ actionButtonSize }: BattleSettings): void {
  document.documentElement.style.setProperty('--battle-btn', String(actionButtonSize / DEFAULT_ACTION_BUTTON_SIZE));
}
/** 既定で `base` px のものを、操作ボタンの大きさの設定に合わせる。 */
export const btnPx = (base: number): string => `calc(${base}px * var(--battle-btn, 1))`;
/** 拡大表示の画像の高さ＝大きくしたボタン `count` 個ぶん縮めて、ボタンを画面の中に残す（既定の大きさ以下では縮めない）。 */
export const zoomImageHeight = (vh: number, count: number): string =>
  `max(${Math.min(vh, 30)}vh, min(${vh}vh, calc(${vh}vh - ${37 * count}px * (var(--battle-btn, 1) - 1))))`;

export function writeBattleSettings(next: BattleSettings): void {
  applyActionButtonSize(next);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* 保存できない端末では既定のまま */ }
}
