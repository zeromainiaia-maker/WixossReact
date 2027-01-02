import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PEEK_VIEW_ATTR, setPeekViewOnly } from './ui/peekViewOnly';

/**
 * 🆕2026-12-01（ユーザー要望）＝**選択画面を一時的に閉じて盤面を見る**。
 *
 * ■ なぜ要るか＝効果の発動・召喚などの選択画面（全画面のオーバーレイ）が出ている間は盤面が見えず、
 *   「どのシグニを対象にするか」を盤面を見ながら決められなかった。
 * ■ 決まり（ユーザー指定）＝
 *   ①閉じられる ②**閉じている間も、その選択を終えるまで他の操作はできない** ③**閉じていることがひと目で分かる**。
 * ■ やり方＝選択画面は約60個の部品に分かれているので、1つずつ直さず **DOM から一括で見つけて隠す**。
 *   対象＝`position: fixed; inset: 0` で `z-index` が {@link OVERLAY_MIN_Z} 以上の要素（選択・確認の画面は 3200〜9999）。
 *   ⚠カードの拡大表示（`CardModal` 等）は 2500〜3000＝対象外。
 *   閉じている間は window の capture 段でクリック・タッチを全部止める（帯の「選択に戻る」だけ通す）＝
 *   盤面のボタンもカードの操作も効かない。スクロール（wheel・touchmove）は止めない＝盤面を見て回れる。
 * ⚠**新しい選択画面が出たら自動で戻す**（相手の応答待ちが終わって自分の選択が来た、など）＝見落とさないため。
 */
export const OVERLAY_MIN_Z = 3200;
const HIDDEN_ATTR = 'data-choice-peek-hidden';
const UI_ATTR = 'data-choice-peek-ui';
/** 🆕2026-12-15＝選択画面として数えない全画面の要素に付ける印（デバッグ用の操作パネル）。 */
export const PEEK_UI_ATTR = UI_ATTR;
const BLOCKED_EVENTS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'contextmenu'] as const;

/** 選択画面（全画面のオーバーレイ）の要素。純関数ではないが DOM だけを読む。 */
export function findChoiceOverlays(root: ParentNode = document): HTMLElement[] {
  const out: HTMLElement[] = [];
  root.querySelectorAll<HTMLElement>('[style*="fixed"]').forEach(el => {
    // カードの拡大表示（選択画面の手前に出すもの＝`PickZoomHost`）は選択画面ではない。
    if (el.closest(`[${UI_ATTR}]`) || el.hasAttribute(PEEK_VIEW_ATTR)) return;
    const s = el.style;
    if (s.position !== 'fixed') return;
    const z = parseInt(s.zIndex, 10);
    if (!(z >= OVERLAY_MIN_Z)) return;
    const covers = s.inset === '0px' || s.inset === '0'
      || (s.top === '0px' && s.left === '0px' && s.right === '0px' && s.bottom === '0px');
    if (!covers) return;
    // 入れ子（選択画面の中の選択画面）は外側だけ数える。
    const parent = el.parentElement?.closest<HTMLElement>('[style*="fixed"]');
    if (parent && out.includes(parent)) return;
    out.push(el);
  });
  return out;
}

/** 🆕2026-12-01＝閉じている間も押してよい要素に付ける印（最前面の ↺・終了／バトルログ）。 */
export const PEEK_ALLOW_ATTR = 'data-choice-peek-allow';

/**
 * 閉じている間も押してよいか＝帯・↺・終了・バトルログ（開閉とカード名の拡大）・**操作ボタンの無い**カードの拡大表示。
 * 🆕2026-12-02＝**盤面のカード（拡大表示）とゾーンの一覧（ルリグデッキ・トラッシュ・エナ等）**も通す（印＝`PEEK_VIEW_ATTR`）。
 *   閉じている間は `setPeekViewOnly(true)` で拡大表示の操作ボタンが消えるので、そこから別の操作は始まらない。
 * ⚠拡大表示に「召喚」などのボタンが付いているものは止める（見るだけモードの外で開いたもの＝念のため）。
 */
function isAllowedWhilePeeking(t: Element): boolean {
  if (t.closest?.(`[${UI_ATTR}], [${PEEK_ALLOW_ATTR}]`)) return true;
  if (t.closest?.('[data-testid^="card-action-"]')) return false;
  if (t.closest?.(`[${PEEK_VIEW_ATTR}]`)) return true;
  const zoom = t.closest?.('[data-testid="card-detail-modal"]');
  return !!zoom && !zoom.querySelector('[data-testid^="card-action-"]');
}

/** @param right 「盤面を見る」の右端の位置（右上のボタン群が増えたら左へずらす＝デバッグ対戦）。 */
export function ChoicePeek({ right = 104 }: { right?: number } = {}) {
  const [hasOverlay, setHasOverlay] = useState(false);
  const [peeking, setPeeking] = useState(false);
  const peekingRef = useRef(false);
  const seenAtPeek = useRef<Set<HTMLElement>>(new Set());
  useEffect(() => { peekingRef.current = peeking; }, [peeking]);

  // 選択画面が出ているかを見張る（描画のたびに走らないよう rAF でまとめる）。
  useEffect(() => {
    let raf = 0;
    const scan = () => {
      raf = 0;
      const overlays = findChoiceOverlays();
      setHasOverlay(overlays.length > 0);
      if (!peekingRef.current) return;
      if (overlays.length === 0) { setPeeking(false); return; }
      // 閉じている間に新しい選択画面が出たら戻す（見落とさないため）。
      if (overlays.some(el => !seenAtPeek.current.has(el))) { setPeeking(false); return; }
      overlays.forEach(el => el.setAttribute(HIDDEN_ATTR, ''));
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(scan); };
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    schedule();
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, []);

  // 閉じる／戻す。
  useEffect(() => {
    setPeekViewOnly(peeking);
    if (!peeking) {
      document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach(el => el.removeAttribute(HIDDEN_ATTR));
      return;
    }
    const overlays = findChoiceOverlays();
    seenAtPeek.current = new Set(overlays);
    overlays.forEach(el => el.setAttribute(HIDDEN_ATTR, ''));
    // 閉じている間は帯以外の操作を全部止める（capture 段＝React のハンドラより先）。
    const block = (e: Event) => {
      const t = e.target as Element | null;
      if (t && isAllowedWhilePeeking(t)) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.type === 'click' || e.type === 'contextmenu' || e.type === 'dblclick') e.preventDefault();
    };
    BLOCKED_EVENTS.forEach(t => window.addEventListener(t, block, true));
    return () => {
      setPeekViewOnly(false);
      BLOCKED_EVENTS.forEach(t => window.removeEventListener(t, block, true));
      document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach(el => el.removeAttribute(HIDDEN_ATTR));
    };
  }, [peeking]);

  if (!hasOverlay && !peeking) return null;
  return createPortal(
    <>
      <style>{`[${HIDDEN_ATTR}], [${HIDDEN_ATTR}] * { visibility: hidden !important; }
@keyframes choicePeekPulse { 0%,100% { box-shadow: inset 0 0 0 4px rgba(255,170,40,0.95); } 50% { box-shadow: inset 0 0 0 4px rgba(255,170,40,0.45); } }`}</style>
      {!peeking && (
        <button {...{ [UI_ATTR]: '' }} data-testid="choice-peek-open" type="button"
          onClick={() => setPeeking(true)}
          // ⚠右上の ↺・終了（`SystemOverlays`・top 6 / right 8）と被らないよう、その左に置く。
          style={{ position: 'fixed', top: 6, right, zIndex: 10001, padding: '4px 10px', borderRadius: 4,
            border: '1px solid rgba(255,255,255,0.5)', backgroundColor: 'rgba(30,30,40,0.92)', color: '#fff',
            fontSize: 11, fontWeight: 'bold', cursor: 'pointer' }}>
          盤面を見る
        </button>
      )}
      {peeking && (
        <>
          {/* 画面の縁を光らせる＝「選択の途中」だとひと目で分かるように（操作は下の帯だけ）。 */}
          <div {...{ [UI_ATTR]: '' }} style={{ position: 'fixed', inset: 0, zIndex: 10000, pointerEvents: 'none',
            animation: 'choicePeekPulse 1.6s ease-in-out infinite' }} />
          <div {...{ [UI_ATTR]: '' }} data-testid="choice-peek-banner"
            // ⚠上端はバトルログ・右上は ↺・終了＝どちらも見せるため画面の下端に置く。
            style={{ position: 'fixed', bottom: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 10001,
              display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px 6px 12px', borderRadius: 10,
              maxWidth: 'calc(100vw - 24px)', boxSizing: 'border-box', whiteSpace: 'nowrap',
              backgroundColor: 'rgba(40,24,0,0.95)', border: '2px solid rgba(255,170,40,0.95)', color: '#fff' }}>
            <b style={{ fontSize: 13, color: 'rgb(255,190,80)' }}>選択の途中です</b>
            <button data-testid="choice-peek-close" type="button" onClick={() => setPeeking(false)}
              style={{ flexShrink: 0, padding: '8px 14px', borderRadius: 8, border: 'none', cursor: 'pointer',
                backgroundColor: 'rgb(255,170,40)', color: '#000', fontSize: 14, fontWeight: 'bold' }}>
              選択に戻る
            </button>
          </div>
        </>
      )}
    </>,
    document.body,
  );
}
