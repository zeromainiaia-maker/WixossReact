import { useEffect, useRef, useState } from 'react';
import type { CardData, Deck } from '../../types';
import { uploadSharedCpuDeck } from '../../utils/sharedCpuDecks';
import { runUploadTrial, trialVerdict, UPLOAD_OPPONENT, TRIAL_GAMES, TRIAL_WINS, type TrialProgress, type TrialResult } from '../battle/controller/cpuUploadTrial';
import { DeckViewModal } from './DeckViewModal';

type Phase = 'ready' | 'running' | 'uploading' | 'done' | 'weak' | 'error';

const RESULT_JA: Record<TrialResult, string> = { win: '○ 勝ち', lose: '● 負け', none: '△ 決着なし' };
const RESULT_COLOR: Record<TrialResult, string> = { win: '#5ee08a', lose: '#ff8a8a', none: '#ccc' };

/** デッキ設定の「CPUデッキをアップロード」＝「テスト用タマ」との3戦 → 2勝したら公開する。 */
export function CpuDeckUploadModal({ deck, cards, problem, onClose }: {
  deck: Deck;
  /** トークン込みの全カード。 */
  cards: CardData[];
  /** 対戦に出せない理由（無ければ null）。 */
  problem: string | null;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [progress, setProgress] = useState<TrialProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewOpponent, setViewOpponent] = useState(false);
  const cancelRef = useRef(false);
  useEffect(() => { cancelRef.current = false; return () => { cancelRef.current = true; }; }, []);

  const passed = progress !== null && trialVerdict(progress.results) === 'pass';
  const results = progress?.results ?? [];
  const wins = results.filter(r => r === 'win').length;

  const upload = async () => {
    setPhase('uploading');
    try {
      await uploadSharedCpuDeck(deck);
      setPhase('done');
    } catch (e) {
      setError(`アップロードに失敗しました：${e instanceof Error ? e.message : String(e)}`);
      setPhase('error');
    }
  };

  const start = async () => {
    setError(null);
    setProgress(null);
    setPhase('running');
    try {
      const r = await runUploadTrial({ deck, opponent: UPLOAD_OPPONENT, cards, onProgress: setProgress, cancelled: () => cancelRef.current });
      if (!r || cancelRef.current) return;
      setProgress({ results: r, game: r.length, turn: 0 });
      if (trialVerdict(r) === 'pass') await upload();
      else setPhase('weak');
    } catch (e) {
      console.error('[CPUデッキのアップロード] テスト対戦に失敗', e);
      setError(`テスト対戦ができませんでした：${e instanceof Error ? e.message : String(e)}`);
      setPhase('error');
    }
  };

  const busy = phase === 'running' || phase === 'uploading';
  const btn = (bg: string): React.CSSProperties => ({
    flex: 1, padding: '12px', borderRadius: 8, border: bg === 'transparent' ? '1px solid #555' : 'none', backgroundColor: bg, color: '#fff', fontSize: 14, cursor: 'pointer',
  });

  return (
    <>
    {/* 計算中に外側を押しても閉じない（やり直しになるため） */}
    <div onClick={busy ? undefined : onClose} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300 }}>
      <div data-testid="cpu-upload-modal" data-phase={phase} onClick={e => e.stopPropagation()} style={{
        backgroundColor: '#1a1a2e', borderRadius: 12, padding: 20, width: 'min(88vw, 360px)', maxHeight: '85vh', overflowY: 'auto', boxSizing: 'border-box',
        display: 'flex', flexDirection: 'column', gap: 12, border: '1px solid #444', color: '#ddd', fontSize: 13, lineHeight: 1.6,
      }}>
        <h3 style={{ color: '#fff', fontSize: 15, margin: 0, textAlign: 'center' }}>CPUデッキをアップロード</h3>
        <p style={{ margin: 0, textAlign: 'center', color: '#fff', fontWeight: 'bold', overflowWrap: 'anywhere' }}>{deck.name}</p>

        {phase === 'ready' && (problem
          ? <p data-testid="cpu-upload-problem" style={{ margin: 0, color: '#ff8a8a' }}>⚠ {problem}</p>
          : <p style={{ margin: 0 }}>
              CPU 同士で「テスト用タマ」と{TRIAL_GAMES}回戦い、{TRIAL_WINS}回勝つとアップロードされます（勝敗が決まった時点で終わります）。
              ふつうは1分以内、端末によっては数分かかります。終わるまでこの画面を開いたままにしてください。
            </p>)}

        {progress && (
          <div data-testid="cpu-upload-results" style={{ display: 'flex', flexDirection: 'column', gap: 4, backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 8, padding: '10px 12px' }}>
            {results.map((r, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{i + 1}戦目</span><span style={{ color: RESULT_COLOR[r], fontWeight: 'bold' }}>{RESULT_JA[r]}</span></div>
            ))}
            {phase === 'running' && results.length < progress.game && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{progress.game}戦目</span><span>対戦中…（{progress.turn}ターン目）</span></div>
            )}
          </div>
        )}
        {phase === 'running' && !progress && <p style={{ margin: 0, textAlign: 'center' }}>準備中…</p>}
        {phase === 'uploading' && <p style={{ margin: 0, textAlign: 'center' }}>アップロード中…</p>}
        {phase === 'done' && <p style={{ margin: 0, color: '#5ee08a', textAlign: 'center', fontWeight: 'bold' }}>アップロードしました</p>}
        {phase === 'weak' && (
          <p style={{ margin: 0, color: '#ff8a8a' }}>強さ不足のため、アップロードできません（{results.length}戦{wins}勝・{TRIAL_WINS}勝が必要です）。</p>
        )}
        {phase === 'error' && <p style={{ margin: 0, color: '#ff8a8a', overflowWrap: 'anywhere' }}>{error}</p>}

        {phase !== 'done' && (
          <button data-testid="cpu-upload-view-opponent" onClick={() => setViewOpponent(true)} style={{ ...btn('#2e4a6e'), flex: 'none' }}>テスト用タマデッキを確認</button>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          {phase !== 'uploading' && (
            <button data-testid="cpu-upload-close" onClick={onClose} style={btn('transparent')}>{phase === 'running' ? '中止' : phase === 'done' ? '閉じる' : 'キャンセル'}</button>
          )}
          {phase === 'ready' && !problem && <button data-testid="cpu-upload-start" onClick={() => void start()} style={btn('#28a745')}>テスト開始</button>}
          {phase === 'weak' && <button onClick={() => void start()} style={btn('#28a745')}>もう一度挑戦</button>}
          {phase === 'error' && <button onClick={() => void (passed ? upload() : start())} style={btn('#28a745')}>{passed ? 'アップロードし直す' : 'やり直す'}</button>}
        </div>
      </div>
    </div>
    {viewOpponent && <DeckViewModal deck={UPLOAD_OPPONENT} cards={cards} onClose={() => setViewOpponent(false)} />}
    </>
  );
}
