import type { RefObject } from 'react';
import type { CardData } from '../../types';
import { splitLogByCardNames, type LogCardMatcher } from './logCardLinks';
import { foldCountLogs, logDisplayGroups } from './logFold';

/**
 * 🆕**対戦ログの枠**（2026-12-06 ユーザー要望＝「CPU観戦のログ枠を普通の対戦のと合わせて」）。
 * 🔑**対戦画面と観戦画面が同じこの部品で描く**＝見た目（畳んだ2行／押すと広がる／行番号／増減の薄い注記／カード名の拡大）が割れない。
 * 行の組み立て（視点の入れ替え・自分だけに見える行の合流）は呼び出し側の仕事＝ここは**古い順の行**を受けて描くだけ。
 */
export interface BattleLogPanelRow {
  /** 表示する本文（視点の入れ替えは済ませておく）。 */
  text: string;
  /** 行頭の通し番号（`null`＝番号なし）。 */
  no: number | null;
  /** 自分だけに見える行（🔒・色違い）。 */
  own?: boolean;
  /** 直後に畳んだ増減ログの注記。 */
  notes: string[];
}

/**
 * 番号つきの表示行を組む（古い順の本文 → 増減ログを畳み、表示の行番号を振る）。
 * `noBase` は表示の行番号の起点（画面に載っていない古い行のぶん）。
 */
export function numberedLogRows(texts: readonly string[], noBase = 0): BattleLogPanelRow[] {
  const rowNo: number[] = [];
  logDisplayGroups(texts).forEach((g, gi) => { for (let k = g.start; k <= g.end; k++) rowNo[k] = noBase + gi + 1; });
  return foldCountLogs(texts.map((text, i) => ({ item: i, text })))
    .map(({ item, text, notes }) => ({ text, no: rowNo[item] ?? null, notes }));
}

export function BattleLogPanel({ rows, expanded, onToggle, matcher, onZoom, scrollRef, testId = 'battle-log' }: {
  /** 古い順の表示行。 */
  rows: BattleLogPanelRow[];
  expanded: boolean;
  onToggle: () => void;
  matcher: LogCardMatcher;
  onZoom: (card: CardData) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
  testId?: string;
}) {
  return (
    <div
      ref={scrollRef}
      data-testid={testId}
      data-choice-peek-allow=""
      onClick={onToggle}
      style={{
        flexShrink: 0,
        backgroundColor: 'rgba(0,0,0,0.6)',
        borderRadius: 5,
        // 🆕2026-12-15（ユーザー要望）＝長い行は枠の端で折り返す（旧＝1行で切って「…」）。右は ▼ のぶん空ける。
        //   畳んだ状態の高さは据え置き（盤面が動かない）＝長い行で2行ぶんが埋まれば2行目の行は押して広げて読む。
        padding: '3px 18px 3px 8px',
        cursor: 'pointer',
        overflow: 'hidden',
        maxHeight: expanded ? 200 : 38,
        overflowY: expanded ? 'auto' : 'hidden',
        border: '1px solid rgba(255,255,255,0.09)',
        transition: 'max-height 0.2s ease',
        position: 'relative',
      }}
    >
      {[...rows].reverse().slice(0, expanded ? undefined : 2).map(({ text, no, own, notes }, i) => (
        <div key={i} data-testid={own ? 'private-log-line' : undefined}
          style={{ fontSize: 10, color: own ? '#d0bd6a' : i === 0 ? '#b8d4d4' : '#7a9a9a', lineHeight: '1.6', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
          {no !== null && <span style={{ color: '#5a6f6f', marginRight: 4 }}>{no}.</span>}
          {own && '🔒 '}
          {splitLogByCardNames(text, matcher).map((seg, j) => seg.card
            ? <span key={j} data-testid="log-card-link"
                onClick={e => { e.stopPropagation(); onZoom(seg.card!); }}
                style={{ color: '#ffd27a', textDecoration: 'underline dotted', cursor: 'zoom-in' }}>{seg.text}</span>
            : seg.text)}
          {notes.length > 0 && <span data-testid="log-count-note" style={{ color: '#56706f', marginLeft: 6, fontSize: 9 }}>{notes.join('　')}</span>}
        </div>
      ))}
      <div style={{
        position: 'absolute', right: 6, top: '50%', transform: expanded ? 'translateY(-50%) rotate(180deg)' : 'translateY(-50%)',
        fontSize: 8, color: 'rgba(255,255,255,0.3)', pointerEvents: 'none', transition: 'transform 0.2s',
      }}>▼</div>
    </div>
  );
}
