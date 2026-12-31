import { MisprintBadge, MisprintText } from '../../components/Misprint';
import { shownCardNum } from '../../utils/cardArtVariants';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CardData } from '../../types';
import { cardMatchesSearch, cardMatchesEffectSearch, matchedVariantNums, searchPage } from '../../utils/cardSearch';
import { DECK_FORMAT_JA, cardAllowedInFormat, type DeckFormat } from '../../utils/deckFormat';
import { DISONA_CLASS_FILTER, cardLrigTypes, knownPrefixedClasses, matchesRestrictionAndLrigType, matchesClassFilterForTypes, signiClassOptions, splitCardTypes } from '../../utils/cardFilterValues';
import {
  FAVORITE_MARKS, FAVORITE_MARK_COLOR, FAVORITE_MARK_OFF, FAVORITE_MARK_ON, hasFavorite, matchesFavoriteFilter,
  type CardFavorites, type FavoriteMark,
} from '../../utils/cardFavorites';
import type { CardLayout } from '../../hooks/useCardLayout';
import { COST_FILTER_VALUES, cardCostTotal, costFilterLabel, matchesCostFilter } from '../../utils/cardCostTotal';
import { compareDeckFolders } from '../../utils/deckFolders';
import { PACK_LIMITS, cardWithinPackLimit } from '../../utils/packLimit';
import { PinSelect } from './PinSelect';
import { chevronStyle, effectLabelStyle, effectTextStyle, getCardBg, getGridImgUrl, getThumbUrl, isLandscapeCard, inputStyle, selectStyle } from './cardListStyles';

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

// 🆕2026-12-02＝色の絞り込みボタン。地の色は一覧の行の背景（`getCardBg`）と同じ。選んでいないときは薄く、選ぶと濃い枠。
const colorFilterBtnStyle = (color: string, on: boolean): React.CSSProperties => ({
  ...selectStyle, cursor: 'pointer', minWidth: '36px', padding: '6px 8px', fontWeight: 'bold',
  backgroundColor: getCardBg(color),
  color: on ? '#2a1a55' : '#8a809c',
  border: on ? '2px solid #5a3fa0' : '1px solid #c8bce8',
  opacity: on ? 1 : 0.6,
  boxShadow: on ? '0 0 0 1px #fff inset' : 'none',
});

// 🆕2026-12-02＝レベルの絞り込みボタン。選ぶと紫の地。
const levelFilterBtnStyle = (on: boolean): React.CSSProperties => ({
  ...selectStyle, cursor: 'pointer', minWidth: '32px', padding: '6px 8px', fontWeight: 'bold',
  backgroundColor: on ? '#5a3fa0' : '#fff',
  color: on ? '#fff' : '#5a3fa0',
  border: on ? '1px solid #5a3fa0' : '1px solid #c8bce8',
});

// 🆕2026-12-02＝ライフバーストの絞り込みボタン（一覧の LB バッジと同じ橙）。
const burstFilterBtnStyle = (on: boolean): React.CSSProperties => ({
  ...selectStyle, cursor: 'pointer', padding: '6px 8px', fontWeight: 'bold',
  backgroundColor: on ? '#e05c00' : '#fff',
  color: on ? '#fff' : '#e05c00',
  border: on ? '1px solid #e05c00' : '1px solid #c8bce8',
});

// 🆕2026-12-02＝限定（ルリグタイプ限定）の絞り込みボタン。
const restrictionFilterBtnStyle = (on: boolean): React.CSSProperties => ({
  ...selectStyle, cursor: 'pointer', padding: '6px 8px', fontWeight: 'bold',
  backgroundColor: on ? '#2f7d4f' : '#fff',
  color: on ? '#fff' : '#2f7d4f',
  border: on ? '1px solid #2f7d4f' : '1px solid #c8bce8',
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
   * 🆕並べ方＝`list`（名前・効果文つきの行）／`grid`（カード画像だけ）。既定は `list`。
   * 切り替えと大きさの操作は各画面のヘッダー（`CardLayoutControls`＋`useCardLayout`）が持つ。
   */
  layout?: CardLayout;
  /** 🆕画像表示の1枚の幅（px）。 */
  gridSize?: number;
  /** 🆕画像表示のときに画像の下へ足すもの（デッキ編成の＋／−・入れられない理由など）。 */
  renderTileExtra?: (card: CardData) => ReactNode;
  /** 🆕絞り込み欄の中（絞込リセットの後ろ）に足すもの。 */
  filterBarExtra?: ReactNode;
  /**
   * 🆕2026-12-20（ユーザー要望 `5d25e03e`）＝**絞り込みの初期設定**（デッキ編成＝そのデッキのフォーマット・センタールリグのルリグタイプ・限定なし）。
   * 開いたときに選ばれており、「絞込リセット」はこの設定へ戻す。省略＝何も選んでいない（カード一覧）。
   */
  defaultFilters?: CardFilterDefaults;
}

export interface CardFilterDefaults { format: '' | DeckFormat; lrigType: string; restriction: readonly ('yes' | 'no')[]; /** デッキのパック上限（`WX05まで`）＝絞り込みの初期値。 */ packLimit?: string }
const FORMAT_FILTERS: readonly DeckFormat[] = ['diva', 'divakey', 'key', 'keylegacy', 'legacy'];
const sameLabel = (v: string) => ({ value: v, label: v });
const NO_FILTER_DEFAULTS: CardFilterDefaults = { format: '', lrigType: '', restriction: [] };

// 高さは固定＝空のときと日本語を入れたときで欄の高さが変わらない。
const searchInputStyle: React.CSSProperties = { ...inputStyle, flex: 1, minWidth: '150px', height: '38px', boxSizing: 'border-box' };

/** 入力が止まってから（0.25秒）変わる文字列。空にしたときはすぐ変わる。 */
function useSettledText(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return text === '' ? '' : settled;
}

export function CardSearchPanel({
  listCards, optionCards, variantNumIndex, favorites, onToggleFavorite, onCardClick, renderRowNotes, renderRowActions, visible = true,
  layout = 'list', gridSize = 96, renderTileExtra, filterBarExtra, defaultFilters = NO_FILTER_DEFAULTS,
}: Props) {
  const [search, setSearch] = useState('');
  const [effectSearch, setEffectSearch] = useState('');
  // 一覧の絞り込みは入力が止まってから行う＝1文字ごとに一覧が入れ替わって画面ががたつくのを防ぐ。
  const searchText = useSettledText(search);
  const effectText = useSettledText(effectSearch);
  // 🆕2026-10-01（ユーザー要望）＝絞り込み条件のエリアを折り畳める（画面が狭いときにカード一覧を広く使う）。
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);
  // 🆕2026-12-02（ユーザー要望）＝タイプも複数選べるボタン（OR＝どれかのタイプ）。
  const [filterTypes, setFilterTypes] = useState<ReadonlySet<string>>(new Set());
  // 🆕2026-12-02（ユーザー要望）＝色は複数選べるボタン（OR＝選んだ色のどれかを含むカード。多色カードは含む色のどれかが選ばれていれば出る）。
  const [filterColors, setFilterColors] = useState<ReadonlySet<string>>(new Set());
  // 🆕2026-12-02（ユーザー要望）＝レベルも複数選べるボタン（OR）。
  const [filterLevels, setFilterLevels] = useState<ReadonlySet<string>>(new Set());
  // 🆕2026-12-02（ユーザー要望）＝ライフバーストの有無で絞る（「あり」「なし」のボタン・両方選ぶと全部）。
  // 🆕2026-12-18（ユーザー要望）＝コストで絞る（0〜4・5以上＝複数選ぶとどれか）。コストの数え方は utils/cardCostTotal.ts。
  const [filterCosts, setFilterCosts] = useState<ReadonlySet<string>>(new Set());
  const [filterBurst, setFilterBurst] = useState<ReadonlySet<'yes' | 'no'>>(new Set());
  // 🆕2026-12-02（ユーザー要望）＝限定（「ウリス限定」など）の有無で絞る（「あり」「なし」のボタン・両方選ぶと全部）。
  const [filterRestriction, setFilterRestriction] = useState<ReadonlySet<'yes' | 'no'>>(() => new Set(defaultFilters.restriction));
  // 🆕2026-12-02（ユーザー要望）＝クラスを「ルリグタイプ」（ルリグ・アシストルリグ）と「種族」（シグニ・レゾナ・クラフト）に分けて別々に絞る。
  const [filterLrigType, setFilterLrigType] = useState(defaultFilters.lrigType);
  const [filterClass, setFilterClass] = useState('');
  // 🆕2026-10-23（ユーザー要望）＝フォーマット（レガシー／ディーバ／キー）で絞る。判定はデッキの適合チェックと同じ `cardAllowedInFormat`（再録も見る）。
  const [filterFormat, setFilterFormat] = useState<'' | DeckFormat>(defaultFilters.format);
  // 🆕2026-12-31（ユーザー要望）＝パック上限（「WX05まで」など）で絞る・ピン止めつき。
  //   `packLimitPick` が null の間は初期値（ピン止め → デッキの制限）に従う＝編成中にデッキの制限を変えてもそのまま追従する。
  const [packLimitPick, setPackLimitPick] = useState<string | null>(null);
  const [packLimitPin, setPackLimitPin] = useState<string | null>(null);
  const packLimitReset = packLimitPin ?? defaultFilters.packLimit ?? '';
  const filterPackLimit = packLimitPick ?? packLimitReset;
  // 🆕2026-12-24（ユーザー要望）＝ピン止めした値（null＝なし）。「絞込リセット」はピン止めした値へ戻す。
  const [pins, setPins] = useState<{ lrigType: string | null; class: string | null; format: '' | DeckFormat | null }>({ lrigType: null, class: null, format: null });
  const resetTo = { lrigType: pins.lrigType ?? defaultFilters.lrigType, class: pins.class ?? '', format: pins.format ?? defaultFilters.format };
  // 🆕2026-11-30＝★／♡で絞る（選んだマークのどれかが付いているカード）。
  const [filterFavs, setFilterFavs] = useState<ReadonlySet<FavoriteMark>>(new Set());

  // 🆕2026-10-23＝「/」で区切られたタイプ・クラスは1つずつの選択肢にする（`utils/cardFilterValues.ts`）。
  // 🆕2026-12-04（ユーザー要望）＝タイプの並びは固定の順。知らないタイプ（トークンのクラフト等）は後ろに名前順。
  const types = useMemo(() => {
    const TYPE_ORDER = ['ルリグ', 'アーツ', 'レゾナ', 'キー', 'アシストルリグ', 'ピース', 'チームピース', 'シグニ', 'スペル'];
    const rank = (t: string) => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? TYPE_ORDER.length : i; };
    return [...new Set(optionCards.flatMap(c => splitCardTypes(c.Type)))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'ja'));
  }, [optionCards]);
  // 色の選択肢＝1文字ずつ（「白黒」は白と黒）。並びは固定の順、知らない色は後ろ。
  const colors = useMemo(() => {
    const COLOR_ORDER = ['白', '赤', '青', '緑', '黒', '無'];
    const all = new Set(optionCards.flatMap(c => [...(c.Color ?? '')]).filter(ch => ch.trim() && ch !== '-'));
    const known = COLOR_ORDER.filter(c => all.has(c));
    return [...known, ...[...all].filter(c => !COLOR_ORDER.includes(c)).sort((a, b) => a.localeCompare(b, 'ja'))];
  }, [optionCards]);
  const levels = useMemo(() => {
    const all = [...new Set(optionCards.map(c => c.Level).filter(l => l && l !== '-'))];   // 「-」＝レベルなし（スペル等）はボタンにしない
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
  // 🆕2026-12-02（ユーザー指定）＝並びはデッキフォルダ（CPU デッキのルリグ）と同じ `compareDeckFolders`、「?」は一番後ろ。
  const lrigTypes = useMemo(() => [...new Set(optionCards.flatMap(c => cardLrigTypes(c, knownClasses)))]
    .sort((a, b) => Number(a === '?') - Number(b === '?') || compareDeckFolders(a, b)), [optionCards, knownClasses]);
  // 🆕2026-12-02＝種族は「：」の前（精像・奏武 …）と後ろ（天使・アーム …）を別々の選択肢に（同じ名前は1つ）。
  const classOptions = useMemo(() => signiClassOptions(optionCards, knownClasses), [optionCards, knownClasses]);

  const filteredCards = useMemo(() => listCards.filter(c => {
    if (!cardMatchesSearch(c, searchText, variantNumIndex)) return false;
    if (!cardMatchesEffectSearch(c, effectText)) return false;
    if (filterTypes.size && !splitCardTypes(c.Type).some(t => filterTypes.has(t))) return false;
    if (filterColors.size && ![...(c.Color ?? '')].some(ch => filterColors.has(ch))) return false;
    if (filterLevels.size && !filterLevels.has(c.Level)) return false;
    if (!matchesCostFilter(c, filterCosts, filterTypes.size > 0)) return false;
    if (filterBurst.size && !filterBurst.has(c.LifeBurst === '1' ? 'yes' : 'no')) return false;
    // 🆕2026-12-02（ユーザー要望）＝ルリグ以外はそのルリグタイプ限定のカードで絞る。
    // 🆕2026-12-06＝「限定なし」＋ルリグタイプ＝限定なしとそのルリグタイプ限定の両方（`matchesRestrictionAndLrigType`）。
    if (!matchesRestrictionAndLrigType(c, filterRestriction, filterLrigType, knownClasses)) return false;
    if (!matchesClassFilterForTypes(c, filterClass, knownClasses, filterTypes)) return false;
    if (filterFormat && !cardAllowedInFormat(c, filterFormat, variantNumIndex)) return false;
    if (!cardWithinPackLimit(c, filterPackLimit)) return false;
    if (!matchesFavoriteFilter(favorites, c.CardNum, filterFavs)) return false;
    return true;
  }), [listCards, searchText, effectText, variantNumIndex, filterTypes, filterColors, filterLevels, filterCosts, filterBurst, filterRestriction, filterLrigType, filterClass, filterFormat, filterPackLimit, knownClasses, favorites, filterFavs]);

  // 🆕2026-10-01（ユーザー要望）＝検索結果を 200 件ずつページ送り（旧＝先頭200件だけ表示）。
  //   🔑**条件を変えたら1ページ目へ戻す**＝ページ番号は「どの条件の組で付けたか」のキーと一緒に持ち、キーが変われば 0 とみなす。
  const SEARCH_PAGE_SIZE = 200;
  const filterKey = [searchText, effectText, [...filterTypes].sort().join(','), [...filterColors].sort().join(','), [...filterLevels].sort().join(','), [...filterCosts].sort().join(','), [...filterBurst].sort().join(','), [...filterRestriction].sort().join(','), filterLrigType, filterClass, filterFormat, filterPackLimit, [...filterFavs].sort().join(',')].join('\u0001');
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: '', page: 0 });
  const pageInfo = searchPage(filteredCards.length, pageState.key === filterKey ? pageState.page : 0, SEARCH_PAGE_SIZE);
  const searchListRef = useRef<HTMLDivElement>(null);
  // 条件が変わったら一覧の先頭から見せる（件数が減ったときに途中の位置へ飛ばない）。
  useLayoutEffect(() => { if (searchListRef.current) searchListRef.current.scrollTop = 0; }, [filterKey]);
  const goSearchPage = (next: number) => {
    setPageState({ key: filterKey, page: next });
    if (searchListRef.current) searchListRef.current.scrollTop = 0;
  };
  // 🆕絞込リセット＝検索語・タイプ・色・レベル・クラス・フォーマット・★♡・ページを初期値へ（デッキ編成では `defaultFilters` へ・ピン止めした値は残す）。
  const resetSearchFilters = () => {
    setSearch(''); setEffectSearch(''); setFilterTypes(new Set()); setFilterColors(new Set()); setFilterLevels(new Set()); setFilterCosts(new Set()); setFilterLrigType(resetTo.lrigType); setFilterClass(resetTo.class); setFilterFormat(resetTo.format);
    setPackLimitPick(null);
    setFilterFavs(new Set()); setFilterBurst(new Set()); setFilterRestriction(new Set(defaultFilters.restriction));
    setPageState({ key: '', page: 0 });
    if (searchListRef.current) searchListRef.current.scrollTop = 0;
  };
  const filtersActive = !!(search || effectSearch || filterTypes.size || filterColors.size || filterLevels.size || filterCosts.size || filterBurst.size || filterClass !== resetTo.class || filterFavs.size
    || filterRestriction.size !== defaultFilters.restriction.length || defaultFilters.restriction.some(v => !filterRestriction.has(v))
    || filterLrigType !== resetTo.lrigType || filterFormat !== resetTo.format || filterPackLimit !== packLimitReset);
  const toggleIn = (value: string) => (prev: ReadonlySet<string>) => {
    const next = new Set(prev);
    if (next.has(value)) next.delete(value); else next.add(value);
    return next;
  };
  const toggleColorFilter = (color: string) => setFilterColors(toggleIn(color));
  const toggleLevelFilter = (level: string) => setFilterLevels(toggleIn(level));
  const toggleCostFilter = (cost: string) => setFilterCosts(toggleIn(cost));
  const toggleTypeFilter = (type: string) => setFilterTypes(toggleIn(type));
  const toggleBurstFilter = (v: 'yes' | 'no') => setFilterBurst(prev => toggleIn(v)(prev) as ReadonlySet<'yes' | 'no'>);
  const toggleRestrictionFilter = (v: 'yes' | 'no') => setFilterRestriction(prev => toggleIn(v)(prev) as ReadonlySet<'yes' | 'no'>);
  const toggleFavFilter = (m: FavoriteMark) => setFilterFavs(prev => {
    const next = new Set(prev);
    if (next.has(m)) next.delete(m); else next.add(m);
    return next;
  });

  // 並んだカードは、結果が変わったときだけ描き直す（入力中の1文字ごとに200枚を描き直さない）。
  const { start: pageStart, end: pageEnd } = pageInfo;
  const results = useMemo(() => (
      <>
        {layout === 'grid' && (
          // 🆕2026-11-30（ユーザー要望）＝カード画像だけを並べる表示。押すと拡大（行と同じ onCardClick）。★／♡は出さない（2026-12-04）。
          <div data-testid="search-grid" style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${gridSize}px, 1fr))`, gap: '10px 8px' }}>
            {filteredCards.slice(pageStart, pageEnd).map(card => (
              <div key={card.CardNum} data-testid={`search-tile-${card.CardNum}`} style={{ gridColumn: isLandscapeCard(card) ? 'span 2' : undefined, display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 0 }}>
                <div style={{ position: 'relative', width: '100%' }}>
                  <img
                    src={getGridImgUrl(card.ImgURL, gridSize, isLandscapeCard(card))}
                    alt={card.CardName}
                    title={`${card.CardName}（${shownCardNum(card.CardNum)}）`}
                    loading="lazy"
                    onClick={() => onCardClick(card)}
                    style={{ width: '100%', aspectRatio: isLandscapeCard(card) ? '7 / 5' : '5 / 7', objectFit: 'cover', objectPosition: 'left center', borderRadius: '6px', cursor: 'pointer', backgroundColor: '#22202c', display: 'block' }}
                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                  />
                  <MisprintBadge card={card} size={16} />
                </div>
                {/* 🆕2026-12-03（ユーザー要望）＝画像の並びでもカード番号が分かるように、画像の下に小さく */}
                <div data-testid="search-tile-num" style={{ fontSize: shownCardNum(card.CardNum).length > 10 ? '9px' : '10px', color: '#888', marginTop: '2px', lineHeight: 1.2, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownCardNum(card.CardNum)}</div>
                {/* 🆕2026-12-04（ユーザー要望）＝画像の並びには★／♡を出さない（付け外しは拡大表示・行の並びで） */}
                {renderTileExtra?.(card)}
              </div>
            ))}
          </div>
        )}
        {layout === 'list' && filteredCards.slice(pageStart, pageEnd).map(card => {
          const bg = getCardBg(card.Color);
          const hasLB = card.LifeBurst === '1';
          // 検索語が「避難先の番号」に当たって出てきた行は、その番号を出さないと理由が分からない。
          const hitVariantNums = matchedVariantNums(card, searchText, variantNumIndex);
          return (
            <div
              key={card.CardNum}
              data-testid={`search-row-${card.CardNum}`}
              onClick={() => onCardClick(card)}
              style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '8px 10px', borderBottom: '1px solid rgba(0,0,0,0.07)', cursor: 'pointer', backgroundColor: bg, borderRadius: '6px', marginBottom: '3px' }}
            >
              <div style={{ position: 'relative', flexShrink: 0, lineHeight: 0 }}>
                <img
                  src={getThumbUrl(card.ImgURL)}
                  alt={card.CardName}
                  style={{ width: '44px', height: '62px', objectFit: 'cover', borderRadius: '4px', flexShrink: 0 }}
                  onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                />
                <MisprintBadge card={card} size={13} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '2px' }}>
                  <p style={{ fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#111', fontWeight: '500', margin: 0 }}>{card.CardName}</p>
                  {hasLB && <span style={{ fontSize: '9px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '3px', padding: '1px 4px', flexShrink: 0, fontWeight: 'bold' }}>LB</span>}
                  <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} />
                </div>
                <p style={{ fontSize: '10px', color: '#555', margin: 0 }}>{shownCardNum(card.CardNum)} / {card.Type}{card.Level ? ` / Lv.${card.Level}` : ''}{cardCostTotal(card) !== null ? ` / コスト${cardCostTotal(card)}` : ''} / {card.Color}</p>
                {renderRowNotes?.(card)}
                {hitVariantNums.length > 0 && (
                  <p style={{ fontSize: '10px', color: '#5533aa', margin: 0 }}>
                    別番号：{hitVariantNums.slice(0, 4).join(' / ')}{hitVariantNums.length > 4 ? ` ほか${hitVariantNums.length - 4}件` : ''}
                  </p>
                )}
                {card.CardClass && <p style={{ fontSize: '10px', color: '#666', margin: '0 0 2px' }}>{card.CardClass}</p>}
                {card.EffectText && card.EffectText !== '-' && (
                  <p style={effectTextStyle}><span style={effectLabelStyle}>通常</span><MisprintText text={card.EffectText} card={card} field="EffectText" /></p>
                )}
                {hasLB && card.BurstText && card.BurstText !== '-' && (
                  <p style={{ ...effectTextStyle, borderLeft: '2px solid #e05c00' }}><span style={{ ...effectLabelStyle, backgroundColor: '#e05c00' }}>LB</span><MisprintText text={card.BurstText} card={card} field="BurstText" /></p>
                )}
              </div>
              {renderRowActions?.(card)}
            </div>
          );
        })}
      </>
  ), [filteredCards, pageStart, pageEnd, layout, gridSize, searchText, variantNumIndex, favorites, onToggleFavorite, onCardClick, renderRowNotes, renderRowActions, renderTileExtra]);

  return (
    <div style={{ flex: 1, display: visible ? 'flex' : 'none', flexDirection: 'column', overflow: 'hidden' }}>
      {filtersCollapsed ? (
        // 折り畳み中＝細い帯と、元に戻す「∨」だけ（条件は保ったまま＝畳んでも絞り込みは効いている）
        // 🆕2026-12-02（ユーザー要望）＝細い帯のどこを押しても開く（「∨」だけだと押しにくい）。
        <div data-testid="search-filters-collapsed-bar" onClick={() => setFiltersCollapsed(false)}
          style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '8px', padding: '0 10px', height: '32px',
          borderBottom: '1px solid #c8bce8', flexShrink: 0, backgroundColor: '#ede8f5', cursor: 'pointer' }}>
          {filtersActive && <span style={{ fontSize: '12px', color: '#7a6aa8' }}>絞込中</span>}
          <button data-testid="search-filters-expand" aria-label="絞り込み条件を表示" onClick={e => { e.stopPropagation(); setFiltersCollapsed(false); }} style={chevronStyle}>∨</button>
        </div>
      ) : (
      <div style={{ position: 'relative', padding: '10px 12px 32px', borderBottom: '1px solid #c8bce8', display: 'flex', gap: '8px', flexWrap: 'wrap', flexShrink: 0, backgroundColor: '#ede8f5' }}>
        <input data-testid="search-name" placeholder="カード名・よみがな・番号で検索" value={search} onChange={e => setSearch(e.target.value)} style={searchInputStyle} />
        <input data-testid="search-effect" placeholder="カード効果で検索（空白で複数語）" value={effectSearch} onChange={e => setEffectSearch(e.target.value)} style={searchInputStyle} />
        <div role="group" aria-label="タイプで絞る（複数選択＝どれかのタイプ）" style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
          {types.map(t => {
            const on = filterTypes.has(t);
            return (
              <button key={t} data-testid={`search-type-${t}`} aria-pressed={on} onClick={() => toggleTypeFilter(t)}
                title={on ? `${t}の絞り込みを外す` : `${t}を表示（複数選ぶとどれかのタイプ）`} style={levelFilterBtnStyle(on)}>
                {t}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label="色で絞る（複数選択＝どれかの色）" style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          {colors.map(c => {
            const on = filterColors.has(c);
            return (
              <button key={c} data-testid={`search-color-${c}`} aria-pressed={on} onClick={() => toggleColorFilter(c)}
                title={on ? `${c}の絞り込みを外す` : `${c}を含むカードを表示（複数選ぶとどれかの色）`} style={colorFilterBtnStyle(c, on)}>
                {c}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label="レベルで絞る（複数選択＝どれかのレベル）" style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#5a3fa0' }}>Lv</span>
          {levels.map(l => {
            const on = filterLevels.has(l);
            return (
              <button key={l} data-testid={`search-level-${l}`} aria-pressed={on} onClick={() => toggleLevelFilter(l)}
                title={on ? `Lv.${l}の絞り込みを外す` : `Lv.${l}のカードを表示（複数選ぶとどれかのレベル）`} style={levelFilterBtnStyle(on)}>
                {l}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label="コストで絞る（複数選択＝どれかのコスト）" style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#5a3fa0' }}>コスト</span>
          {COST_FILTER_VALUES.map(v => {
            const on = filterCosts.has(v);
            return (
              <button key={v} data-testid={`search-cost-${v}`} aria-pressed={on} onClick={() => toggleCostFilter(v)}
                title={on ? `コスト${costFilterLabel(v)}の絞り込みを外す` : `コスト${costFilterLabel(v)}のカードを表示（複数選ぶとどれかのコスト。シグニとレゾナは能力で払うエナの個数）`} style={levelFilterBtnStyle(on)}>
                {costFilterLabel(v)}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label="ライフバーストの有無で絞る" style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#e05c00' }}>LB</span>
          {(['yes', 'no'] as const).map(v => {
            const on = filterBurst.has(v);
            const label = v === 'yes' ? 'あり' : 'なし';
            return (
              <button key={v} data-testid={`search-burst-${v}`} aria-pressed={on} onClick={() => toggleBurstFilter(v)}
                title={on ? `ライフバースト${label}の絞り込みを外す` : `ライフバースト${label}のカードを表示`} style={burstFilterBtnStyle(on)}>
                {label}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label="限定の有無で絞る" style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#2f7d4f' }}>限定</span>
          {(['yes', 'no'] as const).map(v => {
            const on = filterRestriction.has(v);
            const label = v === 'yes' ? 'あり' : 'なし';
            return (
              <button key={v} data-testid={`search-restriction-${v}`} aria-pressed={on} onClick={() => toggleRestrictionFilter(v)}
                title={on ? `限定${label}の絞り込みを外す` : `限定${label}のカードを表示`} style={restrictionFilterBtnStyle(on)}>
                {label}
              </button>
            );
          })}
        </div>
        <PinSelect testId="search-lrig-type" name="ルリグタイプ" groups={[{ options: lrigTypes.map(sameLabel) }]}
          value={filterLrigType} pinned={pins.lrigType} onChange={setFilterLrigType} onPin={v => setPins(p => ({ ...p, lrigType: v }))} />
        <PinSelect testId="search-class" name="種族" groups={[
          { label: '種族', options: [...classOptions.names.map(sameLabel), { value: DISONA_CLASS_FILTER, label: 'ディソナ' }] },
          { label: '分類（：の前）', options: classOptions.categories.map(sameLabel) },
        ]} value={filterClass} pinned={pins.class} onChange={setFilterClass} onPin={v => setPins(p => ({ ...p, class: v }))} />
        <PinSelect testId="search-format" name="フォーマット" groups={[{ options: FORMAT_FILTERS.map(f => ({ value: f, label: DECK_FORMAT_JA[f] })) }]}
          value={filterFormat} pinned={pins.format} onChange={v => setFilterFormat(v as '' | DeckFormat)} onPin={v => setPins(p => ({ ...p, format: v as '' | DeckFormat | null }))} />
        <PinSelect testId="search-pack-limit" name="パック上限" groups={[{ options: PACK_LIMITS.map(sameLabel) }]}
          value={filterPackLimit} pinned={packLimitPin} onChange={setPackLimitPick} onPin={v => { setPackLimitPick(filterPackLimit); setPackLimitPin(v); }} />
        {FAVORITE_MARKS.map(m => (
          <button key={m} data-testid={`search-fav-${m}`} aria-pressed={filterFavs.has(m)} onClick={() => toggleFavFilter(m)}
            title={m === 'star' ? '★を付けたカードだけ' : '♡を付けたカードだけ'} style={favFilterBtnStyle(m, filterFavs.has(m))}>
            {filterFavs.has(m) ? FAVORITE_MARK_ON[m] : FAVORITE_MARK_OFF[m]}
          </button>
        ))}
        <button data-testid="search-reset" onClick={resetSearchFilters} disabled={!filtersActive}
          // 🆕2026-12-04（ユーザー要望）＝押せるときはレベルの選択中と同じ濃い紫（levelFilterBtnStyle(true)）。
          style={{ ...selectStyle, cursor: filtersActive ? 'pointer' : 'default', fontWeight: 'bold',
            ...(filtersActive ? { backgroundColor: '#5a3fa0', color: '#fff', border: '1px solid #5a3fa0' } : { color: '#aaa' }) }}>
          絞込リセット
        </button>
        {/* 🆕2026-11-30＝呼び出し側が絞り込み欄に足すもの（カード追加の並べ方・画像の大きさ）。 */}
        {filterBarExtra}
        <button data-testid="search-filters-collapse" aria-label="絞り込み条件を畳む" onClick={() => setFiltersCollapsed(true)}
          style={{ ...chevronStyle, position: 'absolute', right: '10px', bottom: '1px' }}>∧</button>
      </div>
      )}
      <div ref={searchListRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', scrollbarGutter: 'stable', padding: '8px 12px' }}>
        {results}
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
