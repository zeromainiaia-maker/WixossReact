import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { CardData } from '../../types';
import { cardMatchesSearch, cardMatchesEffectSearch, matchedVariantNums, searchPage } from '../../utils/cardSearch';
import { DECK_FORMAT_JA, cardAllowedInFormat } from '../../utils/deckFormat';
import { knownPrefixedClasses, splitCardClasses, splitCardTypes } from '../../utils/cardFilterValues';
import {
  FAVORITE_MARKS, FAVORITE_MARK_COLOR, FAVORITE_MARK_OFF, FAVORITE_MARK_ON, hasFavorite, matchesFavoriteFilter,
  type CardFavorites, type FavoriteMark,
} from '../../utils/cardFavorites';
import { chevronStyle, effectLabelStyle, effectTextStyle, getCardBg, getGridImgUrl, getThumbUrl, inputStyle, selectStyle } from './cardListStyles';

/**
 * 🆕2026-11-30＝**カードの検索・絞り込み・一覧**（デッキ編成の「カード追加」と、メインページの「カード一覧」で共有）。
 * 行の右側（＋／−など）と、行に足す注記（入れられない理由など）は呼び出し側が渡す。
 * ★／♡（お気に入り）は行の名前の横で付け外しでき、絞り込みにも使える（`utils/cardFavorites.ts`）。
 * ⚠`data-testid` は旧 DeckEditorScreen と同じ名前（実機シナリオが使う）。
 */


/** ★／♡ の付け外しボタン（行・詳細表示で使う）。 */
export function FavoriteToggles({ cardNum, favorites, onToggle, size = 16 }: {
  cardNum: string; favorites: CardFavorites; onToggle: (cardNum: string, mark: FavoriteMark) => void; size?: number;
}) {
  return (
    <>
      {FAVORITE_MARKS.map(m => {
        const on = hasFavorite(favorites, cardNum, m);
        return (
          <button
            key={m}
            data-testid={`fav-${m}-${cardNum}`}
            aria-pressed={on}
            aria-label={m === 'star' ? '★を付ける／外す' : '♡を付ける／外す'}
            onClick={e => { e.stopPropagation(); onToggle(cardNum, m); }}
            style={{ background: 'none', border: 'none', padding: '0 2px', cursor: 'pointer', fontSize: `${size}px`, lineHeight: 1, color: on ? FAVORITE_MARK_COLOR[m] : '#b5aac8', flexShrink: 0 }}
          >
            {on ? FAVORITE_MARK_ON[m] : FAVORITE_MARK_OFF[m]}
          </button>
        );
      })}
    </>
  );
}

const favFilterBtnStyle = (mark: FavoriteMark, on: boolean): React.CSSProperties => ({
  ...selectStyle, cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '6px 12px', fontWeight: 'bold',
  color: on ? '#fff' : FAVORITE_MARK_COLOR[mark],
  backgroundColor: on ? FAVORITE_MARK_COLOR[mark] : '#fff',
  borderColor: on ? FAVORITE_MARK_COLOR[mark] : '#c8bce8',
});

interface Props {
  /** 一覧に並べるカード（並び順のまま）。 */
  listCards: CardData[];
  /** 絞り込みの選択肢（タイプ・色・レベル・クラス）を作るカード。 */
  optionCards: CardData[];
  variantNumIndex: Map<string, string[]>;
  favorites: CardFavorites;
  onToggleFavorite: (cardNum: string, mark: FavoriteMark) => void;
  onCardClick: (card: CardData) => void;
  /** 行に足す注記（入れられない理由など）。 */
  renderRowNotes?: (card: CardData) => ReactNode;
  /** 行の右側（＋／−など）。 */
  renderRowActions?: (card: CardData) => ReactNode;
  /** false のときは描かない（状態は保つ＝タブを切り替えても絞り込みが消えない）。 */
  visible?: boolean;
  /**
   * 🆕並べ方（リスト／画像だけ）の切り替えと画像の大きさ（＋／－）を出し、選んだ並べ方をこのキーで覚える（この端末の localStorage）。
   * 画面ごとに別のキーを渡す（カード一覧とカード追加で別々に覚える）。画像の大きさは全画面で共通。
   */
  layoutStorageKey?: string;
  /** 🆕画像表示のときに画像の下へ足すもの（デッキ編成の＋／−・入れられない理由など）。 */
  renderTileExtra?: (card: CardData) => ReactNode;
}

type Layout = 'list' | 'grid';
/** 画像表示の1枚の幅（px）の段階。＋／－で1段ずつ動く。 */
const GRID_SIZES = [64, 80, 96, 112, 136, 168, 208] as const;
const GRID_SIZE_KEY = 'cardGridSize';
const DEFAULT_GRID_SIZE_IDX = 2;
const readStored = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const writeStored = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* 保存できなくても表示は変わる */ } };
const readGridSizeIdx = () => {
  // ⚠保存値が無いとき `Number(null)` は 0＝一番小さい段になる（初版で踏んだ）＝空なら既定へ。
  const raw = readStored(GRID_SIZE_KEY);
  const n = raw === null || raw === '' ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n < GRID_SIZES.length ? n : DEFAULT_GRID_SIZE_IDX;
};

const toolButtonStyle = (active: boolean, disabled = false): React.CSSProperties => ({
  padding: '4px 10px', border: 'none', fontSize: '13px', cursor: disabled ? 'default' : 'pointer', lineHeight: 1.4,
  backgroundColor: active ? '#7755dd' : '#fff', color: disabled ? '#bbb' : active ? '#fff' : '#555', fontWeight: active ? 'bold' : 'normal',
});

export function CardSearchPanel({
  listCards, optionCards, variantNumIndex, favorites, onToggleFavorite, onCardClick, renderRowNotes, renderRowActions, visible = true,
  layoutStorageKey, renderTileExtra,
}: Props) {
  // 🆕2026-11-30＝並べ方と画像の大きさ（次に開いたときも同じ）。
  const [layout, setLayoutState] = useState<Layout>(() => (layoutStorageKey && readStored(layoutStorageKey) === 'grid' ? 'grid' : 'list'));
  const setLayout = (next: Layout) => { setLayoutState(next); if (layoutStorageKey) writeStored(layoutStorageKey, next); };
  const [gridSizeIdx, setGridSizeIdxState] = useState(readGridSizeIdx);
  const setGridSizeIdx = (next: number) => {
    const v = Math.max(0, Math.min(GRID_SIZES.length - 1, next));
    setGridSizeIdxState(v); writeStored(GRID_SIZE_KEY, String(v));
  };
  const gridSize = GRID_SIZES[gridSizeIdx];
  const [search, setSearch] = useState('');
  const [effectSearch, setEffectSearch] = useState('');
  // 🆕2026-10-01（ユーザー要望）＝絞り込み条件のエリアを折り畳める（画面が狭いときにカード一覧を広く使う）。
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);
  const [filterType, setFilterType] = useState('');
  const [filterColor, setFilterColor] = useState('');
  const [filterLevel, setFilterLevel] = useState('');
  const [filterClass, setFilterClass] = useState('');
  // 🆕2026-10-23（ユーザー要望）＝フォーマット（レガシー／ディーバ）で絞る。判定はデッキの適合チェックと同じ `cardAllowedInFormat`（再録も見る）。
  const [filterFormat, setFilterFormat] = useState<'' | 'legacy' | 'diva'>('');
  // 🆕2026-11-30＝★／♡で絞る（選んだマークのどれかが付いているカード）。
  const [filterFavs, setFilterFavs] = useState<ReadonlySet<FavoriteMark>>(new Set());

  // 🆕2026-10-23＝「/」で区切られたタイプ・クラスは1つずつの選択肢にする（`utils/cardFilterValues.ts`）。
  const types = useMemo(() => [...new Set(optionCards.flatMap(c => splitCardTypes(c.Type)))].sort(), [optionCards]);
  const colors = useMemo(() => {
    const COLOR_ORDER = ['無', '白', '緑', '赤', '青', '黒'];
    const all = [...new Set(optionCards.map(c => c.Color).filter(Boolean))];
    return all.sort((a, b) => {
      const ai = COLOR_ORDER.indexOf(a);
      const bi = COLOR_ORDER.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.localeCompare(b, 'ja');
    });
  }, [optionCards]);
  const levels = useMemo(() => {
    const all = [...new Set(optionCards.map(c => c.Level).filter(Boolean))];
    return all.sort((a, b) => {
      const an = Number(a), bn = Number(b);
      const aNum = !isNaN(an), bNum = !isNaN(bn);
      if (aNum && bNum) return an - bn;
      if (aNum) return -1;
      if (bNum) return 1;
      return a.localeCompare(b);
    });
  }, [optionCards]);
  const knownClasses = useMemo(() => knownPrefixedClasses(optionCards), [optionCards]);
  const classes = useMemo(() => [...new Set(optionCards.flatMap(c => splitCardClasses(c.CardClass, knownClasses)))].sort(), [optionCards, knownClasses]);

  const filteredCards = useMemo(() => listCards.filter(c => {
    if (!cardMatchesSearch(c, search, variantNumIndex)) return false;
    if (!cardMatchesEffectSearch(c, effectSearch)) return false;
    if (filterType && !splitCardTypes(c.Type).includes(filterType)) return false;
    if (filterColor && c.Color !== filterColor) return false;
    if (filterLevel && c.Level !== filterLevel) return false;
    if (filterClass && !splitCardClasses(c.CardClass, knownClasses).includes(filterClass)) return false;
    if (filterFormat && !cardAllowedInFormat(c, filterFormat, variantNumIndex)) return false;
    if (!matchesFavoriteFilter(favorites, c.CardNum, filterFavs)) return false;
    return true;
  }), [listCards, search, effectSearch, variantNumIndex, filterType, filterColor, filterLevel, filterClass, filterFormat, knownClasses, favorites, filterFavs]);

  // 🆕2026-10-01（ユーザー要望）＝検索結果を 200 件ずつページ送り（旧＝先頭200件だけ表示）。
  //   🔑**条件を変えたら1ページ目へ戻す**＝ページ番号は「どの条件の組で付けたか」のキーと一緒に持ち、キーが変われば 0 とみなす。
  const SEARCH_PAGE_SIZE = 200;
  const filterKey = [search, effectSearch, filterType, filterColor, filterLevel, filterClass, filterFormat, [...filterFavs].sort().join(',')].join('\u0001');
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: '', page: 0 });
  const pageInfo = searchPage(filteredCards.length, pageState.key === filterKey ? pageState.page : 0, SEARCH_PAGE_SIZE);
  const searchListRef = useRef<HTMLDivElement>(null);
  const goSearchPage = (next: number) => {
    setPageState({ key: filterKey, page: next });
    if (searchListRef.current) searchListRef.current.scrollTop = 0;
  };
  // 🆕絞込リセット＝検索語・タイプ・色・レベル・クラス・フォーマット・★♡・ページを初期値へ。
  const resetSearchFilters = () => {
    setSearch(''); setEffectSearch(''); setFilterType(''); setFilterColor(''); setFilterLevel(''); setFilterClass(''); setFilterFormat('');
    setFilterFavs(new Set());
    setPageState({ key: '', page: 0 });
    if (searchListRef.current) searchListRef.current.scrollTop = 0;
  };
  const filtersActive = !!(search || effectSearch || filterType || filterColor || filterLevel || filterClass || filterFormat || filterFavs.size);
  const toggleFavFilter = (m: FavoriteMark) => setFilterFavs(prev => {
    const next = new Set(prev);
    if (next.has(m)) next.delete(m); else next.add(m);
    return next;
  });

  return (
    <div style={{ flex: 1, display: visible ? 'flex' : 'none', flexDirection: 'column', overflow: 'hidden' }}>
      {filtersCollapsed ? (
        // 折り畳み中＝細い帯と、元に戻す「∨」だけ（条件は保ったまま＝畳んでも絞り込みは効いている）
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '8px', padding: '0 10px', height: '32px',
          borderBottom: '1px solid #c8bce8', flexShrink: 0, backgroundColor: '#ede8f5' }}>
          {filtersActive && <span style={{ fontSize: '12px', color: '#7a6aa8' }}>絞込中</span>}
          <button data-testid="search-filters-expand" aria-label="絞り込み条件を表示" onClick={() => setFiltersCollapsed(false)} style={chevronStyle}>∨</button>
        </div>
      ) : (
      <div style={{ position: 'relative', padding: '10px 12px 32px', borderBottom: '1px solid #c8bce8', display: 'flex', gap: '8px', flexWrap: 'wrap', flexShrink: 0, backgroundColor: '#ede8f5' }}>
        <input data-testid="search-name" placeholder="カード名・番号で検索" value={search} onChange={e => setSearch(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: '150px' }} />
        <input data-testid="search-effect" placeholder="カード効果で検索（空白で複数語）" value={effectSearch} onChange={e => setEffectSearch(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: '150px' }} />
        <select data-testid="search-type" value={filterType} onChange={e => setFilterType(e.target.value)} style={selectStyle}>
          <option value="">タイプ：すべて</option>
          {types.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={filterColor} onChange={e => setFilterColor(e.target.value)} style={selectStyle}>
          <option value="">色：すべて</option>
          {colors.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filterLevel} onChange={e => setFilterLevel(e.target.value)} style={selectStyle}>
          <option value="">レベル：すべて</option>
          {levels.map(l => <option key={l} value={l}>Lv.{l}</option>)}
        </select>
        <select data-testid="search-class" value={filterClass} onChange={e => setFilterClass(e.target.value)} style={selectStyle}>
          <option value="">クラス：すべて</option>
          {classes.map(cl => <option key={cl} value={cl}>{cl}</option>)}
        </select>
        <select data-testid="search-format" value={filterFormat} onChange={e => setFilterFormat(e.target.value as '' | 'legacy' | 'diva')} style={selectStyle}>
          <option value="">フォーマット：すべて</option>
          <option value="legacy">{DECK_FORMAT_JA.legacy}</option>
          <option value="diva">{DECK_FORMAT_JA.diva}</option>
        </select>
        {FAVORITE_MARKS.map(m => (
          <button key={m} data-testid={`search-fav-${m}`} aria-pressed={filterFavs.has(m)} onClick={() => toggleFavFilter(m)}
            title={m === 'star' ? '★を付けたカードだけ' : '♡を付けたカードだけ'} style={favFilterBtnStyle(m, filterFavs.has(m))}>
            {filterFavs.has(m) ? FAVORITE_MARK_ON[m] : FAVORITE_MARK_OFF[m]}
          </button>
        ))}
        <button data-testid="search-reset" onClick={resetSearchFilters} disabled={!filtersActive}
          style={{ ...selectStyle, cursor: filtersActive ? 'pointer' : 'default', fontWeight: 'bold',
            color: filtersActive ? '#5a3fa0' : '#aaa' }}>
          絞込リセット
        </button>
        <button data-testid="search-filters-collapse" aria-label="絞り込み条件を畳む" onClick={() => setFiltersCollapsed(true)}
          style={{ ...chevronStyle, position: 'absolute', right: '10px', bottom: '1px' }}>∧</button>
      </div>
      )}
      {layoutStorageKey && (
        // 🆕2026-11-30（ユーザー要望）＝並べ方の切り替えと、画像表示のときの大きさ（＋／－）。
        <div data-testid="search-layout-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', padding: '6px 12px', flexShrink: 0, backgroundColor: '#f7f4fc', borderBottom: '1px solid #e2daf3' }}>
          {layout === 'grid' && (
            <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #c8bce8', borderRadius: '6px', overflow: 'hidden' }}>
              <button data-testid="search-grid-smaller" aria-label="画像を小さく" disabled={gridSizeIdx === 0} onClick={() => setGridSizeIdx(gridSizeIdx - 1)} style={toolButtonStyle(false, gridSizeIdx === 0)}>－</button>
              <span data-testid="search-grid-size" style={{ fontSize: '11px', color: '#7a6aa8', padding: '0 6px', minWidth: '44px', textAlign: 'center' }}>大きさ {gridSizeIdx + 1}/{GRID_SIZES.length}</span>
              <button data-testid="search-grid-larger" aria-label="画像を大きく" disabled={gridSizeIdx === GRID_SIZES.length - 1} onClick={() => setGridSizeIdx(gridSizeIdx + 1)} style={toolButtonStyle(false, gridSizeIdx === GRID_SIZES.length - 1)}>＋</button>
            </div>
          )}
          <div style={{ display: 'flex', border: '1px solid #c8bce8', borderRadius: '6px', overflow: 'hidden' }}>
            {(['list', 'grid'] as const).map(m => (
              <button key={m} data-testid={`search-layout-${m}`} aria-pressed={layout === m} onClick={() => setLayout(m)} style={toolButtonStyle(layout === m)}>
                {m === 'list' ? '☰ リスト' : '▦ 画像'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div ref={searchListRef} style={{ flex: 1, overflowY: 'auto', padding: '8px 12px' }}>
        {layout === 'grid' && (
          // 🆕2026-11-30（ユーザー要望）＝カード画像だけを並べる表示。押すと拡大（行と同じ onCardClick）、★／♡は画像の下。
          <div data-testid="search-grid" style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${gridSize}px, 1fr))`, gap: '10px 8px' }}>
            {filteredCards.slice(pageInfo.start, pageInfo.end).map(card => (
              <div key={card.CardNum} data-testid={`search-tile-${card.CardNum}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 0 }}>
                <img
                  src={getGridImgUrl(card.ImgURL, gridSize)}
                  alt={card.CardName}
                  title={`${card.CardName}（${card.CardNum}）`}
                  loading="lazy"
                  onClick={() => onCardClick(card)}
                  style={{ width: '100%', aspectRatio: '5 / 7', objectFit: 'cover', borderRadius: '6px', cursor: 'pointer', backgroundColor: '#22202c', display: 'block' }}
                  onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                />
                <div style={{ display: 'flex', gap: '6px', marginTop: '2px' }}>
                  <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} size={18} />
                </div>
                {renderTileExtra?.(card)}
              </div>
            ))}
          </div>
        )}
        {layout === 'list' && filteredCards.slice(pageInfo.start, pageInfo.end).map(card => {
          const bg = getCardBg(card.Color);
          const hasLB = card.LifeBurst === '1';
          // 検索語が「避難先の番号」に当たって出てきた行は、その番号を出さないと理由が分からない。
          const hitVariantNums = matchedVariantNums(card, search, variantNumIndex);
          return (
            <div
              key={card.CardNum}
              data-testid={`search-row-${card.CardNum}`}
              onClick={() => onCardClick(card)}
              style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '8px 10px', borderBottom: '1px solid rgba(0,0,0,0.07)', cursor: 'pointer', backgroundColor: bg, borderRadius: '6px', marginBottom: '3px' }}
            >
              <img
                src={getThumbUrl(card.ImgURL)}
                alt={card.CardName}
                style={{ width: '44px', height: '62px', objectFit: 'cover', borderRadius: '4px', flexShrink: 0 }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '2px' }}>
                  <p style={{ fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#111', fontWeight: '500', margin: 0 }}>{card.CardName}</p>
                  {hasLB && <span style={{ fontSize: '9px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '3px', padding: '1px 4px', flexShrink: 0, fontWeight: 'bold' }}>LB</span>}
                  <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} />
                </div>
                <p style={{ fontSize: '10px', color: '#555', margin: 0 }}>{card.CardNum} / {card.Type}{card.Level ? ` / Lv.${card.Level}` : ''} / {card.Color}</p>
                {renderRowNotes?.(card)}
                {hitVariantNums.length > 0 && (
                  <p style={{ fontSize: '10px', color: '#5533aa', margin: 0 }}>
                    別番号：{hitVariantNums.slice(0, 4).join(' / ')}{hitVariantNums.length > 4 ? ` ほか${hitVariantNums.length - 4}件` : ''}
                  </p>
                )}
                {card.CardClass && <p style={{ fontSize: '10px', color: '#666', margin: '0 0 2px' }}>{card.CardClass}</p>}
                {card.EffectText && card.EffectText !== '-' && (
                  <p style={effectTextStyle}><span style={effectLabelStyle}>通常</span>{card.EffectText}</p>
                )}
                {hasLB && card.BurstText && card.BurstText !== '-' && (
                  <p style={{ ...effectTextStyle, borderLeft: '2px solid #e05c00' }}><span style={{ ...effectLabelStyle, backgroundColor: '#e05c00' }}>LB</span>{card.BurstText}</p>
                )}
              </div>
              {renderRowActions?.(card)}
            </div>
          );
        })}
        {filteredCards.length === 0 ? (
          <p style={{ textAlign: 'center', color: '#888', fontSize: '12px', padding: '12px' }}>条件に合うカードがありません</p>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '12px 0 20px' }}>
            {pageInfo.pageCount > 1 && (
              <button data-testid="search-prev-page" onClick={() => goSearchPage(pageInfo.page - 1)} disabled={pageInfo.page === 0}
                style={{ ...selectStyle, cursor: pageInfo.page === 0 ? 'default' : 'pointer', color: pageInfo.page === 0 ? '#aaa' : '#333' }}>
                ◀ 前の{SEARCH_PAGE_SIZE}件
              </button>
            )}
            <span data-testid="search-page-range" style={{ color: '#666', fontSize: '12px' }}>
              {pageInfo.start + 1}〜{pageInfo.end}件 / 全{filteredCards.length}件
            </span>
            {pageInfo.pageCount > 1 && (
              <button data-testid="search-next-page" onClick={() => goSearchPage(pageInfo.page + 1)} disabled={pageInfo.page >= pageInfo.pageCount - 1}
                style={{ ...selectStyle, cursor: pageInfo.page >= pageInfo.pageCount - 1 ? 'default' : 'pointer', color: pageInfo.page >= pageInfo.pageCount - 1 ? '#aaa' : '#333' }}>
                次の{SEARCH_PAGE_SIZE}件 ▶
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
