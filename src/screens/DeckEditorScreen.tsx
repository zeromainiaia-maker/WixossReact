import { useState, useMemo, useRef } from 'react';
import type { CardData, Deck } from '../types';
import {
  deckAddBlockReason, goesToLrigDeck, isExtraLrigCard, lrigColorClash, lrigSlotCount, pairedFaceOf, type DeckAddBlockReason,
  MAIN_MAX, LRIG_MAX, LRIG_EXTRA_MAX,
} from '../utils/deckBuildLimits';
import {
  assignLrigRole, deckLrigSetupProblem, isStartingLrig, lrigRoleBlockReason, lrigRoleOf, pruneLrigRoles,
  DECK_LRIG_SETUP_PROBLEM_JA, LRIG_ROLE_BLOCK_JA, LRIG_ROLE_JA, type LrigRole,
} from '../utils/deckLrigSetup';
import { buildVariantNumIndex, cardMatchesSearch, cardMatchesEffectSearch, matchedVariantNums, searchPage } from '../utils/cardSearch';
import { mayuRoomBlock, mayuRoomViolations } from '../utils/mayuRoom';
import { DECK_FORMAT_JA, cardAllowedInFormat, effectiveDeckFormat, outOfFormatCardNums, type DeckFormat } from '../utils/deckFormat';
import { CardThumbnailPicker } from './deck/CardThumbnailPicker';
import { DeckThumbnail, THUMB_SUB_NONE, autoAssistThumbs } from './deck/DeckThumbnail';
import { DeckFormatModal } from './deck/DeckFormatModal';
import { CpuDeckPlanModal } from './deck/CpuDeckPlanModal';
import { knownPrefixedClasses, splitCardClasses, splitCardTypes } from '../utils/cardFilterValues';
import { buildDoubleFacedIndex, withTokenBackFaces } from '../utils/doubleFaced';

// ImageKit URLにサムネイル変換パラメータを挿入する
// 例: https://ik.imagekit.io/xxxx/WX01-001.webp
//  → https://ik.imagekit.io/xxxx/tr:w-72,h-100,q-40/WX01-001.webp
const getThumbUrl = (imgUrl: string) =>
  imgUrl.replace(/(https:\/\/ik\.imagekit\.io\/[^/]+\/)/, '$1tr:w-72,h-100,q-40/');

interface Props {
  deck: Deck;
  cards: CardData[];
  variantCards?: CardData[];
  tkCards?: CardData[];
  onUpdate: (deck: Deck) => void;
  onDelete: (id: string) => void;
  /** 🆕このデッキを別の種類（自分のデッキ ⇄ CPU デッキ）へコピーする。 */
  onCopyToKind: (kind: 'player' | 'cpu') => void;
  onBack: () => void;
}

const COLOR_BG: Record<string, string> = {
  '赤': '#ffcccc',
  '青': '#cce0ff',
  '緑': '#ccf5d8',
  '黒': '#e8d0ff',
  '白': '#fffacc',
  '無色': '#f0f0f0',
  '多色': '#ffddb8',
};

const getCardBg = (color: string) => COLOR_BG[color] ?? '#f5f0fb';

const LRIG_TYPE_ORDER = ['ルリグ', 'アシストルリグ', 'アーツ', 'レゾナ', 'キー', 'ピース', 'リレーピース'];

export default function DeckEditorScreen({ deck, cards, variantCards = [], tkCards = [], onUpdate, onDelete, onCopyToKind, onBack }: Props) {
  const [current, setCurrent] = useState<Deck>(deck);
  const [search, setSearch] = useState('');
  const [effectSearch, setEffectSearch] = useState('');
  // 🆕2026-10-01（ユーザー要望）＝絞り込み条件のエリアを折り畳める（画面が狭いときにカード一覧を広く使う）。
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);   // 🆕2026-10-01 カード効果のテキストで絞り込む（部分一致）
  const [filterType, setFilterType] = useState('');
  const [filterColor, setFilterColor] = useState('');
  const [filterLevel, setFilterLevel] = useState('');
  const [filterClass, setFilterClass] = useState('');
  // 🆕2026-10-23（ユーザー要望）＝フォーマット（レガシー／ディーバ）で絞る。判定はデッキの適合チェックと同じ `cardAllowedInFormat`（再録も見る）。
  const [filterFormat, setFilterFormat] = useState<'' | 'legacy' | 'diva'>('');
  const [deckTab, setDeckTab] = useState<'main' | 'lrig'>('main');
  const [screenTab, setScreenTab] = useState<'deck' | 'search'>('deck');
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(deck.name);
  const [expandedCardNum, setExpandedCardNum] = useState<string | null>(null);
  const [expandedTokenCardNum, setExpandedTokenCardNum] = useState<string | null>(null);
  const [showThumbnailModal, setShowThumbnailModal] = useState(false);
  /** 🆕サムネイル設定で選んでいる枠（中央／左下／右下）。 */
  const [thumbSlot, setThumbSlot] = useState<'center' | 'l' | 'r'>('center');
  const [showDeckSettingsMenu, setShowDeckSettingsMenu] = useState(false);
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [showCpuPlanModal, setShowCpuPlanModal] = useState(false);
  const [showFormatModal, setShowFormatModal] = useState(false);
  const [variantPickerFor, setVariantPickerFor] = useState<{ cardNum: string; from: 'main' | 'lrig' | 'token' } | null>(null);

  const cardMap = useMemo(() => {
    const map = new Map<string, CardData>();
    // variantCards を先に登録し、通常cards・tkCardsで上書き（通常版を優先）
    [...variantCards, ...tkCards, ...cards].forEach(c => map.set(c.CardNum, c));
    return map;
  }, [cards, variantCards, tkCards]);

  // 🆕2026-11-30＝両面カード（`utils/doubleFaced.ts`）。`_TK.csv` にある裏面（ウトゥルスほか6枚）も
  //   カード一覧で検索できるよう、表のすぐ後ろへ差し込む。⚠裏面はデッキに入れない（ユーザー決定「見るだけ」）。
  const doubleFaced = useMemo(() => buildDoubleFacedIndex(cards, tkCards), [cards, tkCards]);
  const listCards = useMemo(() => withTokenBackFaces(cards, tkCards, doubleFaced), [cards, tkCards, doubleFaced]);

  // 同名カード（絵柄違い）のグループ: CardName → CardData[]（通常cards + variantCards + tkCards）
  const variantMap = useMemo(() => {
    const map = new Map<string, CardData[]>();
    [...cards, ...variantCards, ...tkCards].forEach(c => {
      const group = map.get(c.CardName) ?? [];
      group.push(c);
      map.set(c.CardName, group);
    });
    return map;
  }, [cards, variantCards, tkCards]);

  const extraLrigCount = useMemo(() =>
    current.lrigDeck.filter(n => { const c = cardMap.get(n); return c && isExtraLrigCard(c); }).length,
    [current.lrigDeck, cardMap]);

  const regularLrigCount = lrigSlotCount(current.lrigDeck, cardMap);   // 両面レゾナは表と裏で1枠

  // 🆕2026-10-23＝「/」で区切られたタイプ・クラスは1つずつの選択肢にする（`utils/cardFilterValues.ts`）。
  const types = useMemo(() => [...new Set(cards.flatMap(c => splitCardTypes(c.Type)))].sort(), [cards]);
  const colors = useMemo(() => {
    const COLOR_ORDER = ['無', '白', '緑', '赤', '青', '黒'];
    const all = [...new Set(cards.map(c => c.Color).filter(Boolean))];
    return all.sort((a, b) => {
      const ai = COLOR_ORDER.indexOf(a);
      const bi = COLOR_ORDER.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.localeCompare(b, 'ja');
    });
  }, [cards]);
  const levels = useMemo(() => {
    const all = [...new Set(cards.map(c => c.Level).filter(Boolean))];
    return all.sort((a, b) => {
      const an = Number(a), bn = Number(b);
      const aNum = !isNaN(an), bNum = !isNaN(bn);
      if (aNum && bNum) return an - bn;
      if (aNum) return -1;
      if (bNum) return 1;
      return a.localeCompare(b);
    });
  }, [cards]);
  const knownClasses = useMemo(() => knownPrefixedClasses(cards), [cards]);
  const classes = useMemo(() => [...new Set(cards.flatMap(c => splitCardClasses(c.CardClass, knownClasses)))].sort(), [cards, knownClasses]);

  // 番号検索を避難先（variant）の番号にも当てるための索引（`utils/cardSearch.ts`）。
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);

  // 🆕デッキフォーマット（`utils/deckFormat.ts`）＝明示設定が無ければ中身から推定した値。
  const deckFormat = useMemo(() => effectiveDeckFormat(current, cardMap, variantNumIndex), [current, cardMap, variantNumIndex]);
  const outOfFormat = useMemo(() => outOfFormatCardNums(current, cardMap, variantNumIndex), [current, cardMap, variantNumIndex]);
  // 🆕ディーバ＝色の異なるルリグの同時使用制限（`lrigColorClash`）。入れる操作は止めるが、
  //   既に入っているデッキ（フォーマットを後からディーバにした等）はフォーマット外と同じく警告だけ出す。
  // 🆕繭の部屋（禁止・制限・同時使用不可）＝入れる操作は止め、既に入っている分は警告だけ出す。
  const mayuViolations = useMemo(() => mayuRoomViolations([...current.mainDeck, ...current.lrigDeck], cardMap), [current.mainDeck, current.lrigDeck, cardMap]);
  const colorClash = useMemo(() => (deckFormat === 'diva' ? lrigColorClash(current.lrigDeck, cardMap) : null), [deckFormat, current.lrigDeck, cardMap]);

  const filteredCards = useMemo(() => listCards.filter(c => {
    if (!cardMatchesSearch(c, search, variantNumIndex)) return false;
    if (!cardMatchesEffectSearch(c, effectSearch)) return false;
    if (filterType && !splitCardTypes(c.Type).includes(filterType)) return false;
    if (filterColor && c.Color !== filterColor) return false;
    if (filterLevel && c.Level !== filterLevel) return false;
    if (filterClass && !splitCardClasses(c.CardClass, knownClasses).includes(filterClass)) return false;
    if (filterFormat && !cardAllowedInFormat(c, filterFormat, variantNumIndex)) return false;
    return true;
  }), [listCards, search, effectSearch, variantNumIndex, filterType, filterColor, filterLevel, filterClass, filterFormat, knownClasses]);

  // 🆕2026-10-01（ユーザー要望）＝検索結果を 200 件ずつページ送り（旧＝先頭200件だけ表示）。
  //   🔑**条件を変えたら1ページ目へ戻す**＝ページ番号は「どの条件の組で付けたか」のキーと一緒に持ち、キーが変われば 0 とみなす。
  const SEARCH_PAGE_SIZE = 200;
  const filterKey = [search, effectSearch, filterType, filterColor, filterLevel, filterClass, filterFormat].join('\u0001');
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: '', page: 0 });
  const pageInfo = searchPage(filteredCards.length, pageState.key === filterKey ? pageState.page : 0, SEARCH_PAGE_SIZE);
  const searchListRef = useRef<HTMLDivElement>(null);
  const goSearchPage = (next: number) => {
    setPageState({ key: filterKey, page: next });
    if (searchListRef.current) searchListRef.current.scrollTop = 0;
  };
  // 🆕絞込リセット＝検索語・タイプ・色・レベル・クラス・ページを初期値へ。
  const resetSearchFilters = () => {
    setSearch(''); setEffectSearch(''); setFilterType(''); setFilterColor(''); setFilterLevel(''); setFilterClass(''); setFilterFormat('');
    setPageState({ key: '', page: 0 });
    if (searchListRef.current) searchListRef.current.scrollTop = 0;
  };
  const filtersActive = !!(search || effectSearch || filterType || filterColor || filterLevel || filterClass || filterFormat);

  const countInMainByName = (cardName: string) =>
    current.mainDeck.filter(n => cardMap.get(n)?.CardName === cardName).length;

  const countInLrigByName = (cardName: string) =>
    current.lrigDeck.filter(n => cardMap.get(n)?.CardName === cardName).length;

  // 🆕§5.1 `V-204`（2026-09-12）＝**「入れられるか」の判定は `deckAddBlockReason` の1本だけ**。
  //   🔴以前は同じ規則が addCard／検索行の canAdd／デッキ行の canAdd の**3箇所**に写経されており、
  //     `O-317` のアーツ上限は addCard にしか無かった＝**＋ボタンは押せるのに無言 `return`**（V-205 と同型）。
  //   ⚠ここを列挙式のコピーに戻さない（ボタンの活殺と実際の可否が必ずズレる）。
  //   🆕2026-11-30＝`_TK.csv` にある両面カードの裏面は入れない（表のカードとしてデッキに入る）＝`BACK_FACE`。
  //     この判定は CSV の出所（`_TK.csv` か）が要るので `deckAddBlockReason` の外で先に見る。
  const addBlockReason = (card: CardData): DeckAddBlockReason | 'BACK_FACE' | null =>
    doubleFaced.tokenBackNums.has(card.CardNum) ? 'BACK_FACE' : deckAddBlockReason(card, current, cardMap, variantNumIndex);

  const addCard = (card: CardData) => {
    if (addBlockReason(card) !== null) return;
    // 🆕2026-11-30＝両面レゾナはどちらの面を押しても**表・裏の順で両方**入れる（`pairedFaceOf`）。
    const pairedNum = pairedFaceOf(card.CardNum);
    const lrigNums = pairedNum && cardMap.has(pairedNum)
      ? (/A$/.test(card.CardNum) ? [card.CardNum, pairedNum] : [pairedNum, card.CardNum])
      : [card.CardNum];
    const updated = goesToLrigDeck(card)
      ? { ...current, lrigDeck: [...current.lrigDeck, ...lrigNums] }
      : { ...current, mainDeck: [...current.mainDeck, card.CardNum] };
    setCurrent(updated);
    onUpdate(updated);
  };

  const removeCard = (cardNum: string, from: 'main' | 'lrig') => {
    const list = from === 'main' ? current.mainDeck : current.lrigDeck;
    const idx = list.lastIndexOf(cardNum);
    if (idx === -1) return;
    const next = [...list];
    next.splice(idx, 1);
    // 🆕2026-11-30＝両面レゾナは片方を外すともう片方も外す。
    const pairedNum = from === 'lrig' ? pairedFaceOf(cardNum) : undefined;
    const pairedIdx = pairedNum ? next.lastIndexOf(pairedNum) : -1;
    if (pairedIdx !== -1) next.splice(pairedIdx, 1);
    // ルリグデッキから抜けたカードは「最初に場に出すルリグ」の指定からも外す。
    const updated = from === 'main'
      ? { ...current, mainDeck: next }
      : pruneLrigRoles({ ...current, lrigDeck: next });
    setCurrent(updated);
    onUpdate(updated);
  };

  // 🆕2026-09-17＝**最初に場に出すルリグ（センター／アシスト左／右）はデッキ編成で指定する**（対戦開始時の選択画面は廃止）。
  //   可否は `lrigRoleBlockReason` の1本（`R-47` のタイプ重複もここ）。同じ役を押すと外す。
  const toggleLrigRole = (cardNum: string, role: LrigRole) => {
    const active = lrigRoleOf(current, cardNum) === role;
    if (!active && lrigRoleBlockReason(current, cardNum, role, cardMap) !== null) return;
    const updated = assignLrigRole(current, cardNum, active ? null : role);
    setCurrent(updated);
    onUpdate(updated);
  };
  const lrigSetupProblem = deckLrigSetupProblem(current, cardMap);

  const switchVariant = (canonicalCardNum: string, variantCardNum: string) => {
    const overrides = { ...(current.artOverrides ?? {}) };
    if (variantCardNum === canonicalCardNum) {
      delete overrides[canonicalCardNum]; // 正規版に戻す
    } else {
      overrides[canonicalCardNum] = variantCardNum;
    }
    const updated = { ...current, artOverrides: overrides };
    setCurrent(updated);
    onUpdate(updated);
  };

  const saveName = () => {
    const updated = { ...current, name: nameInput };
    setCurrent(updated);
    onUpdate(updated);
    setEditingName(false);
  };

  const deckSummary = (cardNums: string[]): [string, number][] => {
    const counts = new Map<string, number>();
    cardNums.forEach(n => counts.set(n, (counts.get(n) ?? 0) + 1));
    return [...counts.entries()];
  };

  const sortMainEntries = (entries: [string, number][]): [string, number][] =>
    [...entries].sort(([aNum], [bNum]) => {
      const a = cardMap.get(aNum);
      const b = cardMap.get(bNum);
      const aIsSpell = a?.Type === 'スペル';
      const bIsSpell = b?.Type === 'スペル';
      if (aIsSpell !== bIsSpell) return aIsSpell ? 1 : -1;
      return Number(b?.Level ?? 0) - Number(a?.Level ?? 0);
    });

  const sortLrigEntries = (entries: [string, number][]): [string, number][] =>
    [...entries].sort(([aNum], [bNum]) => {
      const a = cardMap.get(aNum);
      const b = cardMap.get(bNum);
      const ai = LRIG_TYPE_ORDER.indexOf(a?.Type ?? '');
      const bi = LRIG_TYPE_ORDER.indexOf(b?.Type ?? '');
      const aOrd = ai === -1 ? 999 : ai;
      const bOrd = bi === -1 ? 999 : bi;
      if (aOrd !== bOrd) return aOrd - bOrd;
      return Number(b?.Level ?? 0) - Number(a?.Level ?? 0);
    });

  const renderDeckRow = (cardNum: string, count: number, from: 'main' | 'lrig') => {
    const card = cardMap.get(cardNum);
    const bg = getCardBg(card?.Color ?? '');
    const hasLB = card?.LifeBurst === '1';
    const canAdd = card != null && addBlockReason(card) === null;
    const variants = card ? (variantMap.get(card.CardName) ?? []) : [];
    const hasVariants = variants.length > 1;
    // 表示用カード（artOverridesで絵柄が差し替えられている場合はそちらを使用）
    const displayCardNum = current.artOverrides?.[cardNum] ?? cardNum;
    const displayCard = cardMap.get(displayCardNum) ?? card;
    const hasOverride = !!current.artOverrides?.[cardNum];
    return (
      <div
        key={cardNum}
        onClick={() => setExpandedCardNum(cardNum)}
        style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderBottom: '1px solid rgba(0,0,0,0.07)', backgroundColor: bg, borderRadius: '6px', marginBottom: '3px', cursor: 'pointer' }}
      >
        <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '3px', width: '44px' }}>
          {displayCard && (
            <img
              src={getThumbUrl(displayCard.ImgURL)}
              alt={displayCard.CardName}
              style={{ width: '44px', height: '62px', objectFit: 'cover', borderRadius: '4px', display: 'block' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
            />
          )}
          {hasVariants && (
            <button
              onClick={e => { e.stopPropagation(); setVariantPickerFor({ cardNum, from }); }}
              style={{
                width: '100%', border: 'none', borderRadius: '3px',
                backgroundColor: hasOverride ? '#2266cc' : '#5533aa',
                color: '#fff', fontSize: '10px', padding: '3px 0', cursor: 'pointer', fontWeight: 'bold',
              }}
            >{hasOverride ? '絵柄★' : '絵柄'}</button>
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '2px' }}>
            <p style={{ fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#111', fontWeight: '500', margin: 0 }}>{card?.CardName ?? cardNum}</p>
            {hasLB && <span style={{ fontSize: '9px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '3px', padding: '1px 4px', flexShrink: 0, fontWeight: 'bold' }}>LB</span>}
          </div>
          <p style={{ fontSize: '10px', color: '#555', margin: 0 }}>{card?.CardNum} / {card?.Type}{card?.Level ? ` / Lv.${card.Level}` : ''} / {card?.Color}</p>
          {card?.CardClass && <p style={{ fontSize: '10px', color: '#666', margin: '0 0 2px' }}>{card.CardClass}</p>}
          {from === 'lrig' && isStartingLrig(card) && (
            <div style={{ display: 'flex', gap: '4px', margin: '2px 0 4px' }}>
              {(['center', 'assist_l', 'assist_r'] as const).map(role => {
                const active = lrigRoleOf(current, cardNum) === role;
                const block = active ? null : lrigRoleBlockReason(current, cardNum, role, cardMap);
                return (
                  <button
                    key={role}
                    data-testid={`lrig-role-${role}-${cardNum}`}
                    onClick={e => { e.stopPropagation(); toggleLrigRole(cardNum, role); }}
                    disabled={block !== null}
                    title={block ? LRIG_ROLE_BLOCK_JA[block] : undefined}
                    style={{
                      border: 'none', borderRadius: '4px', padding: '3px 8px', fontSize: '11px', fontWeight: 'bold',
                      cursor: block ? 'default' : 'pointer',
                      backgroundColor: active ? '#5533aa' : block ? '#ddd' : '#fff',
                      color: active ? '#fff' : block ? '#999' : '#5533aa',
                      boxShadow: active ? 'none' : 'inset 0 0 0 1px #b8a8e0',
                    }}
                  >{LRIG_ROLE_JA[role]}</button>
                );
              })}
            </div>
          )}
          {card?.EffectText && card.EffectText !== '-' && (
            <p style={effectTextStyle}><span style={effectLabelStyle}>通常</span>{card.EffectText}</p>
          )}
          {hasLB && card?.BurstText && card.BurstText !== '-' && (
            <p style={{ ...effectTextStyle, borderLeft: '2px solid #e05c00' }}><span style={{ ...effectLabelStyle, backgroundColor: '#e05c00' }}>LB</span>{card.BurstText}</p>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          <button
            onClick={e => { e.stopPropagation(); if (card) addCard(card); }}
            disabled={!canAdd}
            style={cardBtnStyle(canAdd ? 'add' : 'disabled')}
          >＋</button>
          <span style={{ fontSize: '12px', color: '#5533aa', fontWeight: 'bold', minWidth: '28px', textAlign: 'center' }}>×{count}</span>
          <button onClick={e => { e.stopPropagation(); removeCard(cardNum, from); }} style={cardBtnStyle('remove')}>−</button>
        </div>
      </div>
    );
  };

  const expandedCard = expandedCardNum ? cardMap.get(expandedCardNum) : null;
  // 拡大表示用の画像：artOverridesがあればvariant画像を使用
  const expandedDisplayImgUrl = expandedCardNum
    ? (cardMap.get(current.artOverrides?.[expandedCardNum] ?? '')?.ImgURL ?? expandedCard?.ImgURL)
    : null;

  const mainEntries = deckSummary(current.mainDeck);
  const mainLbYes = sortMainEntries(mainEntries.filter(([num]) => cardMap.get(num)?.LifeBurst === '1'));
  const mainLbNo = sortMainEntries(mainEntries.filter(([num]) => cardMap.get(num)?.LifeBurst !== '1'));
  const mainLbYesCount = mainLbYes.reduce((s, [, c]) => s + c, 0);
  const mainLbNoCount = mainLbNo.reduce((s, [, c]) => s + c, 0);
  const sortedLrigEntries = sortLrigEntries(deckSummary(current.lrigDeck));

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#000000', color: '#222' }}>

      {/* ヘッダー */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderBottom: '1px solid #e0e0e0', backgroundColor: '#ffffff', flexShrink: 0 }}>
        <button onClick={onBack} style={iconButtonStyle}>← 戻る</button>
        {editingName ? (
          <>
            <input value={nameInput} onChange={e => setNameInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && saveName()} style={{ ...inputStyle, width: '200px' }} autoFocus />
            <button onClick={saveName} style={smallButtonStyle}>保存</button>
          </>
        ) : (
          <h2 onClick={() => setEditingName(true)} style={{ fontSize: '16px', cursor: 'pointer', borderBottom: '1px dashed #999', margin: 0, color: '#333' }}>{current.name}</h2>
        )}
        <button onClick={() => setShowDeckSettingsMenu(true)} style={{ ...iconButtonStyle, marginLeft: 'auto' }}>⚙ デッキ設定</button>
        <button onClick={() => { if (confirm('このデッキを削除しますか？')) onDelete(current.id); }} style={{ ...iconButtonStyle, color: '#cc2222' }}>削除</button>
      </div>

      {/* スクリーンタブ（カード追加 → デッキ内容 の順） */}
      <div style={{ display: 'flex', borderBottom: '1px solid #e9e9e9', flexShrink: 0, backgroundColor: '#ecebeb' }}>
        <button onClick={() => setScreenTab('search')} style={screenTabStyle(screenTab === 'search')}>
          カード追加
        </button>
        <button onClick={() => setScreenTab('deck')} style={screenTabStyle(screenTab === 'deck')}>
          {/* 🆕2026-10-01（ユーザー要望）＝[LB有：LB無][ルリグデッキ] の枚数 */}
          デッキ内容（<span data-testid="deck-tab-counts">[{mainLbYesCount}：{mainLbNoCount}][{current.lrigDeck.length}]</span>）
        </button>
      </div>

      {/* デッキ内容タブ */}
      <div style={{ flex: 1, display: screenTab === 'deck' ? 'flex' : 'none', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ display: 'flex', borderBottom: '1px solid #c8bce8', flexShrink: 0, backgroundColor: '#ede8f5' }}>
            {(['main', 'lrig'] as const).map(tab => (
              <button key={tab} data-testid={`deck-subtab-${tab}`} onClick={() => setDeckTab(tab)} style={{
                flex: 1, padding: '10px', border: 'none',
                backgroundColor: deckTab === tab ? '#d5c8f0' : 'transparent',
                color: deckTab === tab ? '#5533aa' : '#888',
                fontSize: '13px', fontWeight: deckTab === tab ? 'bold' : 'normal',
              }}>
                {tab === 'main' ? `メイン ${current.mainDeck.length}/${MAIN_MAX}` : `${lrigSetupProblem ? '⚠' : ''}ルリグ ${regularLrigCount}/${LRIG_MAX} ＋${extraLrigCount}/${LRIG_EXTRA_MAX}`}
              </button>
            ))}
          </div>
          {outOfFormat.length > 0 && (
            <div data-testid="deck-format-warning" style={{ flexShrink: 0, padding: '6px 10px', backgroundColor: '#5a2020', color: '#ffcccc', fontSize: '11px' }}>
              ⚠ {DECK_FORMAT_JA[deckFormat]}フォーマット外のカードが {outOfFormat.length}枚 入っています（対戦には出せます。設定はデッキ設定 →「🎴 フォーマット」）
            </div>
          )}
          {mayuViolations.length > 0 && (
            <div data-testid="deck-mayu-room-warning" style={{ flexShrink: 0, padding: '6px 10px', backgroundColor: '#5a2020', color: '#ffcccc', fontSize: '11px' }}>
              ⚠ 繭の部屋：{mayuViolations.join('／')}
            </div>
          )}
          {colorClash && (
            <div data-testid="deck-lrig-color-warning" style={{ flexShrink: 0, padding: '6px 10px', backgroundColor: '#5a2020', color: '#ffcccc', fontSize: '11px' }}>
              ⚠ ディーバでは《{colorClash[0].CardName}》と《{colorClash[1].CardName}》を同時に使えません（同じルリグタイプで共通する色が無い）
            </div>
          )}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px' }}>
            {deckTab === 'main' ? (
              <>
                <div style={sectionHeaderStyle('#ddeeff', '#1a3a6a')}>LB有 ({mainLbYesCount}/20)</div>
                {mainLbYes.map(([num, count]) => renderDeckRow(num, count, 'main'))}
                <div style={{ ...sectionHeaderStyle('#eeeeee', '#444444'), marginTop: '6px' }}>LB無 ({mainLbNoCount}/20)</div>
                {mainLbNo.map(([num, count]) => renderDeckRow(num, count, 'main'))}
              </>
            ) : (
              <>
                <div data-testid="lrig-setup-summary" style={sectionHeaderStyle(lrigSetupProblem ? '#ffe3e3' : '#e3f5e8', lrigSetupProblem ? '#992222' : '#1a5a2a')}>
                  最初に場に出すルリグ：センター {cardMap.get(current.centerLrig ?? '')?.CardName ?? '未設定'}
                  ／左 {cardMap.get(current.assistLrigL ?? '')?.CardName ?? 'なし'}
                  ／右 {cardMap.get(current.assistLrigR ?? '')?.CardName ?? 'なし'}
                  {lrigSetupProblem && <div style={{ fontSize: '11px', fontWeight: 'normal', marginTop: '2px' }}>⚠ {DECK_LRIG_SETUP_PROBLEM_JA[lrigSetupProblem]}（対戦に出せません）</div>}
                </div>
                {sortedLrigEntries.map(([num, count]) => renderDeckRow(num, count, 'lrig'))}
              </>
            )}
          </div>
        </div>

      {/* カード追加タブ */}
      <div style={{ flex: 1, display: screenTab === 'search' ? 'flex' : 'none', flexDirection: 'column', overflow: 'hidden' }}>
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
            <button data-testid="search-reset" onClick={resetSearchFilters} disabled={!filtersActive}
              style={{ ...selectStyle, cursor: filtersActive ? 'pointer' : 'default', fontWeight: 'bold',
                color: filtersActive ? '#5a3fa0' : '#aaa' }}>
              絞込リセット
            </button>
            <button data-testid="search-filters-collapse" aria-label="絞り込み条件を畳む" onClick={() => setFiltersCollapsed(true)}
              style={{ ...chevronStyle, position: 'absolute', right: '10px', bottom: '1px' }}>∧</button>
          </div>
          )}
          <div ref={searchListRef} style={{ flex: 1, overflowY: 'auto', padding: '8px 12px' }}>
            {filteredCards.slice(pageInfo.start, pageInfo.end).map(card => {
              const lrig = goesToLrigDeck(card);
              const nameCount = lrig ? countInLrigByName(card.CardName) : countInMainByName(card.CardName);
              const blockReason = addBlockReason(card);
              const canAdd = blockReason === null;
              const bg = getCardBg(card.Color);
              const hasLB = card.LifeBurst === '1';
              // 検索語が「避難先の番号」に当たって出てきた行は、その番号を出さないと理由が分からない。
              const hitVariantNums = matchedVariantNums(card, search, variantNumIndex);
              return (
                <div
                  key={card.CardNum}
                  onClick={() => setExpandedCardNum(card.CardNum)}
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
                    </div>
                    <p style={{ fontSize: '10px', color: '#555', margin: 0 }}>{card.CardNum} / {card.Type}{card.Level ? ` / Lv.${card.Level}` : ''} / {card.Color}</p>
                    {blockReason === 'BACK_FACE' && (
                      <p data-testid={`search-back-face-${card.CardNum}`} style={{ fontSize: '10px', color: '#5533aa', margin: 0, fontWeight: 'bold' }}>
                        裏面（表：{cardMap.get(doubleFaced.otherFace.get(card.CardNum) ?? '')?.CardName ?? '?'}）・デッキには表で入れる
                      </p>
                    )}
                    {blockReason === 'FORMAT' && (
                      <p data-testid={`search-format-ng-${card.CardNum}`} style={{ fontSize: '10px', color: '#cc3333', margin: 0, fontWeight: 'bold' }}>
                        ✕ {DECK_FORMAT_JA[deckFormat]}フォーマット外
                      </p>
                    )}
                    {(blockReason === 'MAYU_BANNED' || blockReason === 'MAYU_LIMITED' || blockReason === 'MAYU_EXCLUSIVE') && (() => {
                      const b = mayuRoomBlock(card, [...current.mainDeck, ...current.lrigDeck], cardMap);
                      return (
                        <p data-testid={`search-mayu-room-${card.CardNum}`} style={{ fontSize: '10px', color: '#cc3333', margin: 0, fontWeight: 'bold' }}>
                          ✕ 繭の部屋：{b?.kind === 'BANNED' ? '禁止カード' : b?.kind === 'LIMITED' ? `制限カード（${b.max}枚まで）` : b?.kind === 'EXCLUSIVE' ? `《${b.withName}》と同時に使えない` : ''}
                        </p>
                      );
                    })()}
                    {blockReason === 'LRIG_COLOR_CLASH' && (
                      <p data-testid={`search-color-clash-${card.CardNum}`} style={{ fontSize: '10px', color: '#cc3333', margin: 0, fontWeight: 'bold' }}>
                        ✕ ディーバ：同じルリグタイプで共通する色が無いルリグが入っている
                      </p>
                    )}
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
                  {blockReason !== 'BACK_FACE' && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                    {/* §5.1 `V-204`＝実機シナリオが「押せるのに入らない」を観測できるよう安定セレクタを置く。 */}
                    <button
                      data-testid={`search-add-${card.CardNum}`}
                      onClick={e => { e.stopPropagation(); addCard(card); }}
                      disabled={!canAdd}
                      style={cardBtnStyle(canAdd ? 'add' : 'disabled')}
                    >＋</button>
                    {nameCount > 0 && <span style={{ fontSize: '12px', color: '#5533aa', fontWeight: 'bold', minWidth: '28px', textAlign: 'center' }}>×{nameCount}</span>}
                    <button
                      data-testid={`search-remove-${card.CardNum}`}
                      onClick={e => { e.stopPropagation(); removeCard(card.CardNum, lrig ? 'lrig' : 'main'); }}
                      disabled={nameCount === 0}
                      style={cardBtnStyle(nameCount > 0 ? 'remove' : 'disabled')}
                    >−</button>
                  </div>}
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

      {/* デッキ設定メニュー */}
      {showDeckSettingsMenu && (
        <div
          onClick={() => setShowDeckSettingsMenu(false)}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300 }}
        >
          <div onClick={e => e.stopPropagation()} style={{ backgroundColor: '#1a1a2e', borderRadius: '12px', padding: '20px', width: 'min(80vw, 280px)', display: 'flex', flexDirection: 'column', gap: '12px', border: '1px solid #444' }}>
            <h3 style={{ color: '#fff', fontSize: '15px', margin: 0, textAlign: 'center' }}>デッキ設定</h3>
            <button
              onClick={() => { setShowDeckSettingsMenu(false); setShowThumbnailModal(true); }}
              style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#3a3a5a', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
            >🖼 サムネイル設定</button>
            <button
              onClick={() => { setShowDeckSettingsMenu(false); setShowTokenModal(true); }}
              style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#3a3a5a', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
            >🃏 トークン設定</button>
            <button
              data-testid="deck-format-open"
              onClick={() => { setShowDeckSettingsMenu(false); setShowFormatModal(true); }}
              style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#3a3a5a', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
            >🎴 フォーマット：{DECK_FORMAT_JA[deckFormat]}{current.format === undefined ? '（自動）' : ''}</button>
            {current.kind === 'cpu' && (
              <button
                data-testid="cpu-plan-open"
                onClick={() => { setShowDeckSettingsMenu(false); setShowCpuPlanModal(true); }}
                style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#2e4a2e', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
              >🤖 CPU の作戦</button>
            )}
            {/* 🆕2026-10-02＝自分のデッキ ⇄ CPU デッキへコピー（名前は「<名前>コピー」・同名があれば「(1)」…）。 */}
            {(() => {
              const target = current.kind === 'cpu' ? 'player' : 'cpu';
              const label = target === 'cpu' ? 'CPUデッキにコピー' : '自分のデッキにコピー';
              return (
                <button
                  data-testid="deck-copy-to-kind"
                  onClick={() => { if (confirm(`このデッキを${label}しますか？`)) { setShowDeckSettingsMenu(false); onCopyToKind(target); } }}
                  style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#3a3a5a', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
                >📋 {label}</button>
              );
            })()}
          </div>
        </div>
      )}

      {/* 🆕デッキフォーマット（カードプール）＝`utils/deckFormat.ts` */}
      {showFormatModal && (
        <DeckFormatModal
          deck={current}
          cardMap={cardMap}
          variantNumIndex={variantNumIndex}
          onChange={(format: DeckFormat | undefined) => { const updated = { ...current, format }; setCurrent(updated); onUpdate(updated); }}
          onClose={() => setShowFormatModal(false)}
        />
      )}

      {/* §5.7 `S-2`＝CPU デッキの作戦（キーカード・優先して出す札・コンボ） */}
      {showCpuPlanModal && (
        <CpuDeckPlanModal
          deck={current}
          cardMap={cardMap}
          onChange={plan => { const updated = { ...current, cpuPlan: plan }; setCurrent(updated); onUpdate(updated); }}
          onClose={() => setShowCpuPlanModal(false)}
        />
      )}

      {/* トークン設定モーダル */}
      {showTokenModal && (() => {
        return (
          <div
            onClick={() => setShowTokenModal(false)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300 }}
          >
            <div onClick={e => e.stopPropagation()} style={{ backgroundColor: '#1a1a2e', borderRadius: '12px', padding: '20px', width: 'min(90vw, 480px)', maxHeight: '80vh', display: 'flex', flexDirection: 'column', border: '1px solid #444' }}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: '14px', flexShrink: 0 }}>
                <h3 style={{ color: '#fff', fontSize: '15px', margin: 0 }}>トークン設定</h3>
                <button onClick={() => setShowTokenModal(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#888', fontSize: '20px', cursor: 'pointer', lineHeight: 1 }}>×</button>
              </div>
              {tkCards.length === 0 ? (
                <p style={{ color: '#666', textAlign: 'center', padding: '24px' }}>トークンデータがありません</p>
              ) : (
                <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {tkCards.map(tk => {
                    const currentDisplayNum = current.artOverrides?.[tk.CardNum] ?? tk.CardNum;
                    const displayCard = cardMap.get(currentDisplayNum) ?? tk;
                    // CardNum でdedup（TKCSVとVariantsCSVに同じCardNumが重複する場合がある）
                    const group = [...new Map((variantMap.get(tk.CardName) ?? []).map(c => [c.CardNum, c])).values()];
                    const hasVariants = group.length > 1;
                    return (
                      <div key={tk.CardNum} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '8px' }}>
                        <img
                          src={getThumbUrl(displayCard.ImgURL)}
                          alt={tk.CardName}
                          onClick={() => setExpandedTokenCardNum(currentDisplayNum)}
                          style={{ width: '44px', height: '62px', objectFit: 'cover', borderRadius: '4px', flexShrink: 0, cursor: 'pointer' }}
                          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={{ color: '#fff', fontSize: '13px', margin: '0 0 2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tk.CardName}</p>
                          <p style={{ color: '#aaa', fontSize: '11px', margin: 0 }}>{hasVariants ? `${group.length}種類の絵柄` : '絵柄違いなし'}</p>
                        </div>
                        <button
                          onClick={() => { if (hasVariants) { setVariantPickerFor({ cardNum: tk.CardNum, from: 'token' }); } }}
                          disabled={!hasVariants}
                          style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', backgroundColor: hasVariants ? '#7755dd' : '#555', color: hasVariants ? '#fff' : '#999', fontSize: '12px', cursor: hasVariants ? 'pointer' : 'default', flexShrink: 0 }}
                        >絵柄変更</button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* サムネイル選択モーダル */}
      {/* 🆕2026-11-29＝中央＋左下＋右下の3枠（ユーザー要望「全部のデッキで3枚・アシストがあっても変えられる・1枚や2枚も」）。
          左下・右下は「自動」（アシストの最上位・無ければ出さない）／「なし」／カードを選ぶ。選ぶたびに保存し、画面は閉じない。 */}
      {showThumbnailModal && (() => {
        const subKey = thumbSlot === 'l' ? 'thumbnailSubL' : 'thumbnailSubR';
        const save = (patch: Partial<Deck>) => { const updated = { ...current, ...patch }; setCurrent(updated); onUpdate(updated); };
        const [autoL, autoR] = autoAssistThumbs(current, cardMap);
        const auto = thumbSlot === 'l' ? autoL : autoR;
        const subVal = thumbSlot === 'center' ? null : current[subKey];
        const slotBtn = (slot: 'center' | 'l' | 'r', label: string) => (
          <button key={slot} data-testid={`thumb-slot-${slot}`} onClick={() => setThumbSlot(slot)} style={{
            flex: 1, padding: '8px', borderRadius: 6, cursor: 'pointer', fontSize: 13,
            border: `1px solid ${thumbSlot === slot ? '#7755dd' : '#444'}`,
            backgroundColor: thumbSlot === slot ? '#2e2650' : 'transparent', color: thumbSlot === slot ? '#fff' : '#aaa',
            fontWeight: thumbSlot === slot ? 'bold' : 'normal',
          }}>{label}</button>
        );
        const subBtn = (testId: string, label: string, on: boolean, value: string | null) => (
          <button data-testid={testId} onClick={() => save({ [subKey]: value })} style={{
            padding: '6px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 12,
            border: `1px solid ${on ? '#7755dd' : '#444'}`, backgroundColor: on ? '#2e2650' : 'transparent', color: on ? '#fff' : '#aaa',
          }}>{label}</button>
        );
        return (
          <CardThumbnailPicker
            title="サムネイルを選択"
            cards={[...new Set([...current.mainDeck, ...current.lrigDeck])].map(n => cardMap.get(n)).filter((c): c is CardData => !!c)}
            selectedCardNum={thumbSlot === 'center' ? current.thumbnailCardNum : (subVal && subVal !== THUMB_SUB_NONE ? subVal : null)}
            testIdPrefix="deck-thumb-"
            onSelect={cardNum => save(thumbSlot === 'center' ? { thumbnailCardNum: cardNum } : { [subKey]: cardNum })}
            onClose={() => { setShowThumbnailModal(false); setThumbSlot('center'); }}
            headerExtra={
              <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 12 }}>
                <div style={{ width: 96, flexShrink: 0 }}><DeckThumbnail deck={current} cardMap={cardMap} marginBottom={0} /></div>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {slotBtn('l', '左下')}{slotBtn('center', '中央')}{slotBtn('r', '右下')}
                  </div>
                  {thumbSlot === 'center' ? (
                    <p style={{ margin: 0, fontSize: 11, color: '#888' }}>大きく出すカードを下から選んでください。</p>
                  ) : (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      {subBtn(`thumb-sub-auto`, auto ? `自動（${auto.CardName}）` : '自動（アシストなし＝出さない）', !subVal, null)}
                      {subBtn(`thumb-sub-none`, 'なし', subVal === THUMB_SUB_NONE, THUMB_SUB_NONE)}
                      <span style={{ fontSize: 11, color: '#888' }}>または下からカードを選ぶ</span>
                    </div>
                  )}
                </div>
              </div>
            }
          />
        );
      })()}

      {/* 絵柄変更モーダル */}
      {variantPickerFor && (() => {
        const { cardNum, from } = variantPickerFor;
        const card = cardMap.get(cardNum);
        if (!card) return null;
        const variants = [...new Map((variantMap.get(card.CardName) ?? []).map(c => [c.CardNum, c])).values()];
        const currentDisplayNum = current.artOverrides?.[cardNum] ?? cardNum;
        const pickerZIndex = from === 'token' ? 400 : 300;
        return (
          <div
            onClick={() => setVariantPickerFor(null)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: pickerZIndex }}
          >
            <div onClick={e => e.stopPropagation()} style={{ backgroundColor: '#1a1a2e', borderRadius: '12px', padding: '16px', width: 'min(92vw, 520px)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', border: '1px solid #555' }}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: '10px', flexShrink: 0 }}>
                <h3 style={{ color: '#fff', fontSize: '14px', margin: 0 }}>{card.CardName} — 絵柄を選択（{variants.length}種）</h3>
                <button onClick={() => setVariantPickerFor(null)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#888', fontSize: '20px', cursor: 'pointer', lineHeight: 1 }}>×</button>
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(44px, 1fr))', gap: '4px' }}>
                {variants.map(v => {
                  const isSelected = v.CardNum === currentDisplayNum;
                  const thumbUrl = v.ImgURL.replace(/(https:\/\/ik\.imagekit\.io\/[^/]+\/)/, '$1tr:w-44,h-62,q-30/');
                  return (
                    <div
                      key={v.CardNum}
                      onClick={() => { switchVariant(cardNum, v.CardNum); setVariantPickerFor(null); }}
                      style={{ cursor: 'pointer', borderRadius: '3px', overflow: 'hidden', border: isSelected ? '2px solid #7755dd' : '2px solid transparent', position: 'relative' }}
                    >
                      <img
                        src={thumbUrl}
                        alt={v.CardNum}
                        style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', display: 'block' }}
                        onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                      />
                      {isSelected && (
                        <div style={{ position: 'absolute', top: 2, right: 2, backgroundColor: '#7755dd', borderRadius: '50%', width: 12, height: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 8, color: '#fff', fontWeight: 'bold' }}>✓</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* カード画像拡大モーダル */}
      {expandedCardNum && expandedCard && (() => {
        const card = expandedCard;
        const hasLB = card.LifeBurst === '1';
        const otherFaceNum = doubleFaced.otherFace.get(card.CardNum);
        return (
          <div
            onClick={() => setExpandedCardNum(null)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 200, cursor: 'pointer', overflowY: 'auto', padding: '16px 0' }}
          >
            <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '16px', width: 'min(90vw, 360px)' }}>
              <img
                src={expandedDisplayImgUrl ?? card.ImgURL}
                alt={card.CardName}
                style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <p style={{ fontSize: '14px', fontWeight: 'bold', textAlign: 'center', color: '#fff', margin: 0 }}>{card.CardName}</p>
                {hasLB && <span style={{ fontSize: '10px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '4px', padding: '2px 6px', fontWeight: 'bold' }}>LB</span>}
              </div>
              <p style={{ fontSize: '11px', color: '#aaa', textAlign: 'center', margin: 0 }}>{card.CardNum} / {card.Type} / {card.Color}{card.Level ? ` / Lv.${card.Level}` : ''}</p>
              {card.CardClass && <p style={{ fontSize: '11px', color: '#888', textAlign: 'center', margin: 0 }}>{card.CardClass}</p>}
              {/* 🆕2026-11-30＝両面カードは表と裏を切り替えて見られる（`utils/doubleFaced.ts`）。 */}
              {otherFaceNum && (
                <button data-testid="expanded-flip-face" onClick={() => setExpandedCardNum(otherFaceNum)} style={{ padding: '6px 16px', border: '1px solid #7755dd', borderRadius: '6px', backgroundColor: '#2e2650', color: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                  {/\dA$/.test(card.CardNum) ? '裏面を見る' : '表面を見る'}：{cardMap.get(otherFaceNum)?.CardName}
                </button>
              )}
              {card.EffectText && card.EffectText !== '-' && (
                <div style={{ width: '100%', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #7755dd' }}>
                  <p style={{ fontSize: '10px', color: '#bb99ff', fontWeight: 'bold', margin: '0 0 4px' }}>通常効果</p>
                  <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{card.EffectText}</p>
                </div>
              )}
              {hasLB && card.BurstText && card.BurstText !== '-' && (
                <div style={{ width: '100%', backgroundColor: 'rgba(255,200,100,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #e05c00' }}>
                  <p style={{ fontSize: '10px', color: '#ff9955', fontWeight: 'bold', margin: '0 0 4px' }}>ライフバースト効果</p>
                  <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{card.BurstText}</p>
                </div>
              )}
              <button onClick={() => setExpandedCardNum(null)} style={{ marginTop: '4px', padding: '8px 24px', border: 'none', borderRadius: '6px', backgroundColor: 'rgba(255,255,255,0.15)', color: '#fff', fontSize: '13px', cursor: 'pointer' }}>閉じる</button>
            </div>
          </div>
        );
      })()}

      {/* トークンカード拡大モーダル */}
      {expandedTokenCardNum && (() => {
        const card = cardMap.get(expandedTokenCardNum);
        if (!card) return null;
        const hasLB = card.LifeBurst === '1';
        return (
          <div
            onClick={() => setExpandedTokenCardNum(null)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 400, cursor: 'pointer', overflowY: 'auto', padding: '16px 0' }}
          >
            <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '16px', width: 'min(90vw, 360px)' }}>
              <img
                src={card.ImgURL}
                alt={card.CardName}
                style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <p style={{ fontSize: '14px', fontWeight: 'bold', textAlign: 'center', color: '#fff', margin: 0 }}>{card.CardName}</p>
                {hasLB && <span style={{ fontSize: '10px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '4px', padding: '2px 6px', fontWeight: 'bold' }}>LB</span>}
              </div>
              <p style={{ fontSize: '11px', color: '#aaa', textAlign: 'center', margin: 0 }}>{card.CardNum} / {card.Type} / {card.Color}{card.Level ? ` / Lv.${card.Level}` : ''}</p>
              {card.CardClass && <p style={{ fontSize: '11px', color: '#888', textAlign: 'center', margin: 0 }}>{card.CardClass}</p>}
              {card.EffectText && card.EffectText !== '-' && (
                <div style={{ width: '100%', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #7755dd' }}>
                  <p style={{ fontSize: '10px', color: '#bb99ff', fontWeight: 'bold', margin: '0 0 4px' }}>通常効果</p>
                  <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{card.EffectText}</p>
                </div>
              )}
              {hasLB && card.BurstText && card.BurstText !== '-' && (
                <div style={{ width: '100%', backgroundColor: 'rgba(255,200,100,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #e05c00' }}>
                  <p style={{ fontSize: '10px', color: '#ff9955', fontWeight: 'bold', margin: '0 0 4px' }}>ライフバースト効果</p>
                  <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{card.BurstText}</p>
                </div>
              )}
              <button onClick={() => setExpandedTokenCardNum(null)} style={{ marginTop: '4px', padding: '8px 24px', border: 'none', borderRadius: '6px', backgroundColor: 'rgba(255,255,255,0.15)', color: '#fff', fontSize: '13px', cursor: 'pointer' }}>閉じる</button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

const sectionHeaderStyle = (bg: string, color: string): React.CSSProperties => ({
  padding: '4px 10px',
  backgroundColor: bg,
  color,
  fontSize: '11px',
  fontWeight: 'bold',
  borderRadius: '4px',
  marginBottom: '4px',
});

// 🆕2026-10-01＝**折り返さない**（ユーザー指摘＝選択中だけ太字になり「デッキ内容（[13：27][5]）」が2行になっていた）。
//   左右の余白を詰め、はみ出す幅なら省略記号で切る（狭い端末でもタブの高さを揃える）。
const screenTabStyle = (active: boolean): React.CSSProperties => ({
  flex: 1, padding: '12px 4px', border: 'none', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
  backgroundColor: active ? '#d5c8f0' : 'transparent',
  color: active ? '#5533aa' : '#888',
  fontSize: '14px', fontWeight: active ? 'bold' : 'normal',
});

const inputStyle: React.CSSProperties = {
  padding: '8px 10px', borderRadius: '6px', border: '1px solid #c8bce8',
  backgroundColor: '#fff', color: '#333', fontSize: '13px',
};
const selectStyle: React.CSSProperties = {
  padding: '8px 10px', borderRadius: '6px', border: '1px solid #c8bce8',
  backgroundColor: '#fff', color: '#333', fontSize: '13px',
};
// 🆕折り畳み／展開の記号ボタン（簡素・小さく＝ユーザー要望）
const chevronStyle: React.CSSProperties = { background: 'none', border: 'none', padding: '0 8px', lineHeight: '30px', fontSize: '24px', color: '#7a6aa8', cursor: 'pointer' };   // 2026-10-01＝当初の約2倍（ユーザー要望）
const iconButtonStyle: React.CSSProperties = {
  padding: '6px 12px', borderRadius: '6px', border: '1px solid #c8bce8',
  backgroundColor: 'transparent', color: '#555', fontSize: '13px',
};
const smallButtonStyle: React.CSSProperties = {
  padding: '6px 12px', borderRadius: '6px', border: 'none',
  backgroundColor: '#7755dd', color: '#fff', fontSize: '13px',
};

const cardBtnStyle = (variant: 'add' | 'remove' | 'disabled'): React.CSSProperties => ({
  width: '38px', height: '38px', borderRadius: '6px', border: 'none',
  fontSize: '18px', fontWeight: 'bold', flexShrink: 0, cursor: variant === 'disabled' ? 'default' : 'pointer',
  backgroundColor: variant === 'add' ? '#7755dd' : variant === 'remove' ? '#cc4444' : '#ddd',
  color: variant === 'disabled' ? '#aaa' : '#fff',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  lineHeight: 1,
});

const effectTextStyle: React.CSSProperties = {
  fontSize: '9px', color: '#444', margin: '3px 0 0',
  lineHeight: 1.5, borderLeft: '2px solid #7755dd',
  paddingLeft: '5px', display: '-webkit-box',
  WebkitLineClamp: 3, WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
} as React.CSSProperties;

const effectLabelStyle: React.CSSProperties = {
  display: 'inline-block', fontSize: '8px', fontWeight: 'bold',
  backgroundColor: '#7755dd', color: '#fff',
  borderRadius: '2px', padding: '0 3px', marginRight: '4px',
  verticalAlign: 'middle', flexShrink: 0,
};
