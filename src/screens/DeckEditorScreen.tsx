import { MisprintBadge, MisprintText } from '../components/Misprint';
import { screenBottomPad } from '../utils/screenPadding';
import { shownCardNum } from '../utils/cardArtVariants';
import { CardFurigana, CardFlavor } from '../components/CardTextParts';
import { ExpandedCardFooter, closeOnBlank } from '../components/ExpandedCardFooter';
import { useState, useMemo, useEffect } from 'react';
import type { CardData, Deck } from '../types';
import {
  deckAddBlockReason, goesToLrigDeck, isExtraLrigCard, lrigColorClash, lrigSlotCount, pairedFaceOf, type DeckAddBlockReason,
  MAIN_MAX, LRIG_MAX, LRIG_EXTRA_MAX,
} from '../utils/deckBuildLimits';
import {
  assignLrigRole, autoAssignLrigRoles, deckLrigSetupProblem, isStartingLrig, lrigRoleBlockReason, lrigRoleOf, pruneLrigRoles,
  DECK_LRIG_SETUP_PROBLEM_JA, LRIG_ROLE_BLOCK_JA, LRIG_ROLE_JA, type LrigRole,
} from '../utils/deckLrigSetup';
import { buildVariantNumIndex } from '../utils/cardSearch';
import type { CardFavorites, FavoriteMark } from '../utils/cardFavorites';
import { splitCardTypes } from '../utils/cardFilterValues';
import { CardSearchPanel, FavoriteToggles, type CardFilterDefaults } from './deck/CardSearchPanel';
import { CardLayoutControls } from './deck/CardLayoutControls';
import { useCardLayout } from '../hooks/useCardLayout';
import { getCardBg, getGridImgUrl, getThumbUrl, isLandscapeCard, inputStyle, effectTextStyle, effectLabelStyle } from './deck/cardListStyles';
import { mayuRoomBlock, mayuRoomViolations } from '../utils/mayuRoom';
import { DECK_FORMAT_JA, effectiveDeckFormat, formatChecksLrigColor, formatUsesAssistLrig, outOfFormatCardNums, type DeckFormat } from '../utils/deckFormat';
import { dropAssistRolesByFormat } from '../utils/deckAssistFormat';
import { CpuDeckUploadModal } from './deck/CpuDeckUploadModal';
import { isCpuPlayable } from './battle/controller/cpuUploadTrial';
import { CardThumbnailPicker } from './deck/CardThumbnailPicker';
import { deckThumbnailChoices } from './deck/DeckThumbnail';
import { deckSummary, mainDeckSections, sortLrigEntries } from './deck/deckDisplayOrder';
import { DeckThumbnail, THUMB_SUB_NONE, autoAssistThumbs } from './deck/DeckThumbnail';
import { PackLimitLabel } from './deck/PackLimitLabel';
import { PackLimitModal } from './deck/PackLimitModal';
import { outOfPackLimitCardNums } from '../utils/packLimit';
import { DeckFormatModal } from './deck/DeckFormatModal';
import { CpuDeckPlanModal } from './deck/CpuDeckPlanModal';
import { buildDoubleFacedIndex, withTokenBackFaces } from '../utils/doubleFaced';
import { fetchListOrder, sortByListOrder } from '../data/listOrder';
import { artChoicesOf, buildArtVariantIndex, defaultArtNum, withArt } from '../utils/cardArtVariants';
import { ArtVariantStrip } from './deck/ArtVariantStrip';
import { TokenStrip } from './deck/TokenStrip';
import { deckTokensOf, tokensUsedBy } from '../utils/cardTokens';

interface Props {
  deck: Deck;
  cards: CardData[];
  variantCards?: CardData[];
  tkCards?: CardData[];
  onUpdate?: (deck: Deck) => void;
  onDelete?: (id: string) => void;
  /** 🆕このデッキを別の種類（自分のデッキ ⇄ CPU デッキ）へコピーする。 */
  onCopyToKind?: (kind: 'player' | 'cpu') => void;
  /**
   * 🆕2026-12-26（ユーザー要望）＝**見るだけ**（「CPUデッキDL」の確認ページ）。編集の操作（名前・カードの足し引き・ルリグの指定・
   * 絵柄・デッキ設定・削除）を出さず、代わりにダウンロードのボタンを出す。
   */
  preview?: {
    authorName: string; onDownload: () => Promise<void>;
    /** 公開の取り下げ（自分が公開したデッキのときだけ渡す）。 */
    onWithdraw?: () => Promise<void>;
  };
  onBack: () => void;
  /** 🆕カードのお気に入り（★／♡）＝App が持つ（「カード一覧」画面と共有）。 */
  favorites: CardFavorites;
  onToggleFavorite: (cardNum: string, mark: FavoriteMark) => void;
}


export default function DeckEditorScreen({ deck, cards, variantCards = [], tkCards = [], onUpdate = () => {}, onDelete, onCopyToKind, preview, onBack, favorites, onToggleFavorite }: Props) {
  const [current, setCurrent] = useState<Deck>(deck);
  // 🆕2026-11-30＝カード追加の並べ方・画像の大きさ＝操作は絞り込み欄の中（ユーザー要望）。カード一覧とは別に覚える。
  const cardLayout = useCardLayout('deckAddLayout');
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
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [showFormatModal, setShowFormatModal] = useState(false);
  const [showPackLimitModal, setShowPackLimitModal] = useState(false);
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
  // 🆕2026-12-04（ユーザー要望）＝カード追加の一覧もカード一覧と同じ並び（`CardDatas/listOrder.txt`・`src/data/listOrder.ts`）。
  const [listOrder, setListOrder] = useState<string[]>([]);
  useEffect(() => { let alive = true; fetchListOrder().then(o => { if (alive) setListOrder(o); }); return () => { alive = false; }; }, []);
  const listCards = useMemo(() => withTokenBackFaces(sortByListOrder(cards, listOrder), tkCards, doubleFaced), [cards, listOrder, tkCards, doubleFaced]);

  /** アップロード前のテスト対戦に渡すカード（トークン込み）。 */
  const matchCards = useMemo(() => [...cards, ...tkCards], [cards, tkCards]);

  // 🆕2026-12-02＝絵柄の切り替え用（拡大表示・「絵柄」ボタン・トークン設定で共用。本体＋その名前の絵柄違いだけ＝同名の別カードを混ぜない）。
  const artVariantIndex = useMemo(() => buildArtVariantIndex(variantCards), [variantCards]);

  const extraLrigCount = useMemo(() =>
    current.lrigDeck.filter(n => { const c = cardMap.get(n); return c && isExtraLrigCard(c); }).length,
    [current.lrigDeck, cardMap]);

  const regularLrigCount = lrigSlotCount(current.lrigDeck, cardMap);   // 両面レゾナは表と裏で1枠

  // 番号検索を避難先（variant）の番号にも当てるための索引（`utils/cardSearch.ts`）。
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);

  // 🆕デッキフォーマット（`utils/deckFormat.ts`）＝明示設定が無ければ中身から推定した値。
  const deckFormat = useMemo(() => effectiveDeckFormat(current, cardMap, variantNumIndex), [current, cardMap, variantNumIndex]);
  // 🆕2026-12-20（ユーザー報告 `a3c15151`）＝キー／キー＋レガシー／レガシーはアシスト左右を使わない＝ボタンも表示も出さない。
  //   ⚠表示・判定は `roleDeck`（アシストの指定を除いた姿）で行い、保存してある指定は消さない＝フォーマットを戻せば元どおり。
  const usesAssist = formatUsesAssistLrig(deckFormat);
  const lrigRoles: readonly LrigRole[] = usesAssist ? ['center', 'assist_l', 'assist_r'] : ['center'];
  const roleDeck = useMemo(() => dropAssistRolesByFormat(current, cardMap, variantNumIndex), [current, cardMap, variantNumIndex]);
  const outOfFormat = useMemo(() => outOfFormatCardNums(current, cardMap, variantNumIndex), [current, cardMap, variantNumIndex]);
  const outOfPackLimit = useMemo(() => outOfPackLimitCardNums(current, cardMap), [current, cardMap]);
  // 🆕ディーバ＝色の異なるルリグの同時使用制限（`lrigColorClash`）。入れる操作は止めるが、
  //   既に入っているデッキ（フォーマットを後からディーバにした等）はフォーマット外と同じく警告だけ出す。
  // 🆕繭の部屋（禁止・制限・同時使用不可）＝入れる操作は止め、既に入っている分は警告だけ出す。
  const mayuViolations = useMemo(() => mayuRoomViolations([...current.mainDeck, ...current.lrigDeck], cardMap), [current.mainDeck, current.lrigDeck, cardMap]);
  const colorClash = useMemo(() => (formatChecksLrigColor(deckFormat) ? lrigColorClash(current.lrigDeck, cardMap) : null), [deckFormat, current.lrigDeck, cardMap]);

  // 🆕2026-12-20（ユーザー要望 `5d25e03e`）＝カード追加の絞り込みの初期設定＝このデッキのフォーマット・センタールリグのルリグタイプ・限定なし。
  //   オールスターは制限なし＝「フォーマット：すべて」。センター未設定は「ルリグタイプ：すべて」。
  const searchDefaults = useMemo((): CardFilterDefaults => {
    const center = current.centerLrig ? cardMap.get(current.centerLrig) : undefined;
    return {
      format: deckFormat === 'allstar' ? '' : deckFormat,
      lrigType: splitCardTypes(center?.CardClass)[0] ?? '',
      restriction: ['no'],
      packLimit: current.packLimit,
    };
  }, [deckFormat, current.centerLrig, current.packLimit, cardMap]);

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
    const added: Deck = { ...current, lrigDeck: [...current.lrigDeck, ...lrigNums] };
    const assigned = autoAssignLrigRoles(added, lrigNums, cardMap);
    const updated = goesToLrigDeck(card)
      // 🆕2026-12-15＝レベル0のルリグは空いている役（センター→アシスト右→アシスト左）へ自動で就ける。
      //   アシストを使わないフォーマットではセンターだけ。
      ? (formatUsesAssistLrig(effectiveDeckFormat(added, cardMap, variantNumIndex)) ? assigned
        : { ...assigned, assistLrigL: current.assistLrigL, assistLrigR: current.assistLrigR })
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
    if (!lrigRoles.includes(role)) return;
    const active = lrigRoleOf(roleDeck, cardNum) === role;
    if (!active && lrigRoleBlockReason(roleDeck, cardNum, role, cardMap) !== null) return;
    const updated = assignLrigRole(current, cardNum, active ? null : role);
    setCurrent(updated);
    onUpdate(updated);
  };
  const lrigSetupProblem = deckLrigSetupProblem(roleDeck, cardMap);

  const switchVariant = (canonicalCardNum: string, variantCardNum: string) => {
    const overrides = { ...(current.artOverrides ?? {}) };
    if (variantCardNum === defaultArtNum(canonicalCardNum)) {
      delete overrides[canonicalCardNum]; // 何も選んでいない絵柄（代表絵柄か本体）に戻す
    } else {
      overrides[canonicalCardNum] = variantCardNum;
    }
    const updated = { ...current, artOverrides: overrides };
    setCurrent(updated);
    onUpdate(updated);
  };

  const saveName = () => {
    // 🆕2026-12-15（ユーザー報告）＝空白だけの名前で保存すると見出しが幅0になり、押して直せなくなった＝空白なら「未設定」。
    const name = nameInput.trim() === '' ? '未設定' : nameInput;
    const updated = { ...current, name };
    setNameInput(name);
    setCurrent(updated);
    onUpdate(updated);
    setEditingName(false);
  };

  /** 並べるルリグの指定ボタン（見るだけのときは、いま就いている役だけ）。 */
  const shownRoles = (cardNum: string) => (preview ? lrigRoles.filter(r => lrigRoleOf(roleDeck, cardNum) === r) : lrigRoles);

  const renderDeckRow = (cardNum: string, count: number, from: 'main' | 'lrig') => {
    const card = cardMap.get(cardNum);
    const bg = getCardBg(card?.Color ?? '');
    const hasLB = card?.LifeBurst === '1';
    const canAdd = card != null && addBlockReason(card) === null;
    const variants = card ? artChoicesOf(card, artVariantIndex) : [];
    const hasVariants = variants.length > 1;
    // 表示用カード（artOverridesで絵柄が差し替えられている場合はそちらを使用）
    const displayCard = card ? withArt(card, current.artOverrides?.[cardNum]) : undefined;
    const hasOverride = !!current.artOverrides?.[cardNum];
    return (
      <div
        key={cardNum}
        onClick={() => setExpandedCardNum(cardNum)}
        style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderBottom: '1px solid rgba(0,0,0,0.07)', backgroundColor: bg, borderRadius: '6px', marginBottom: '3px', cursor: 'pointer' }}
      >
        <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '3px', width: '44px' }}>
          {displayCard && (
            <div style={{ position: 'relative', lineHeight: 0 }}>
              <img
                src={getThumbUrl(displayCard.ImgURL)}
                alt={displayCard.CardName}
                style={{ width: '44px', height: '62px', objectFit: 'cover', borderRadius: '4px', display: 'block' }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <MisprintBadge card={displayCard} size={13} />
            </div>
          )}
          {hasVariants && !preview && (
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
            {/* 🆕2026-12-18（ユーザー要望）＝行の並びでは★／♡を出す（カード追加の行と同じ） */}
            {card && <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} />}
          </div>
          <p style={{ fontSize: '10px', color: '#555', margin: 0 }}>{card ? shownCardNum(card.CardNum) : ''} / {card?.Type}{card?.Level ? ` / Lv.${card.Level}` : ''} / {card?.Color}</p>
          {card?.CardClass && <p style={{ fontSize: '10px', color: '#666', margin: '0 0 2px' }}>{card.CardClass}</p>}
          {from === 'lrig' && isStartingLrig(card) && (
            <div style={{ display: 'flex', gap: '4px', margin: '2px 0 4px' }}>
              {shownRoles(cardNum).map(role => {
                const active = lrigRoleOf(roleDeck, cardNum) === role;
                const block = active ? null : lrigRoleBlockReason(roleDeck, cardNum, role, cardMap);
                return (
                  <button
                    key={role}
                    data-testid={`lrig-role-${role}-${cardNum}`}
                    onClick={e => { e.stopPropagation(); toggleLrigRole(cardNum, role); }}
                    disabled={!!preview || block !== null}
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
            <p style={effectTextStyle}><span style={effectLabelStyle}>通常</span><MisprintText text={card.EffectText} card={displayCard} field="EffectText" /></p>
          )}
          {hasLB && card?.BurstText && card.BurstText !== '-' && (
            <p style={{ ...effectTextStyle, borderLeft: '2px solid #e05c00' }}><span style={{ ...effectLabelStyle, backgroundColor: '#e05c00' }}>LB</span><MisprintText text={card.BurstText} card={displayCard} field="BurstText" /></p>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {!preview && <button
            onClick={e => { e.stopPropagation(); if (card) addCard(card); }}
            disabled={!canAdd}
            style={cardBtnStyle(canAdd ? 'add' : 'disabled')}
          >＋</button>}
          <span style={{ fontSize: '12px', color: '#5533aa', fontWeight: 'bold', minWidth: '28px', textAlign: 'center' }}>×{count}</span>
          {!preview && <button onClick={e => { e.stopPropagation(); removeCard(cardNum, from); }} style={cardBtnStyle('remove')}>−</button>}
        </div>
      </div>
    );
  };

  // 🆕2026-11-30（ユーザー要望）＝デッキ内容も画像だけで並べられる。並べ方と大きさは**カード追加の操作と共用**
  //   （`cardLayout`＝`deckAddLayout`／`cardGridSize`）。画像の下に カード番号・最初に出すルリグの指定・− ×枚数 ＋ を置く。
  //   ⚠data-testid は行の表示と同じ（`lrig-role-*`）＝実機シナリオはどちらの並べ方でも押せる。
  const renderDeckTile = (cardNum: string, count: number, from: 'main' | 'lrig') => {
    const card = cardMap.get(cardNum);
    const canAdd = card != null && addBlockReason(card) === null;
    const displayCard = card ? withArt(card, current.artOverrides?.[cardNum]) : undefined;
    const tileBtn = (variant: 'add' | 'remove' | 'disabled'): React.CSSProperties => ({ ...cardBtnStyle(variant), width: '30px', height: '28px', fontSize: '16px' });
    return (
      <div key={cardNum} data-testid={`deck-tile-${cardNum}`} style={{ gridColumn: displayCard && isLandscapeCard(displayCard) ? 'span 2' : undefined, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', minWidth: 0 }}>
        {displayCard && (
          <div style={{ position: 'relative', width: '100%' }}>
            <img
              src={getGridImgUrl(displayCard.ImgURL, cardLayout.gridSize, isLandscapeCard(displayCard))}
              alt={displayCard.CardName}
              title={`${displayCard.CardName}（${cardNum}）`}
              loading="lazy"
              onClick={() => setExpandedCardNum(cardNum)}
              style={{ width: '100%', aspectRatio: isLandscapeCard(displayCard) ? '7 / 5' : '5 / 7', objectFit: 'cover', objectPosition: 'left center', borderRadius: '6px', cursor: 'pointer', backgroundColor: '#22202c', display: 'block' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
            />
            <MisprintBadge card={displayCard} size={16} />
          </div>
        )}
        {/* 🆕2026-12-18（ユーザー要望）＝「絵柄」ボタンの代わりにカード番号（カード追加の画像の並びと同じ表示）。
             絵柄の切り替えは拡大表示の絵柄の並びから行う。 */}
        {card && (
          <div data-testid="deck-tile-num" style={{ fontSize: shownCardNum(card.CardNum).length > 10 ? '9px' : '10px', color: '#888', lineHeight: 1.2, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownCardNum(card.CardNum)}</div>
        )}
        {from === 'lrig' && (
          <div style={{ height: '20px', display: 'flex', gap: '2px', alignItems: 'center', justifyContent: 'center' }}>
            {isStartingLrig(card) && shownRoles(cardNum).map(role => {
              const active = lrigRoleOf(roleDeck, cardNum) === role;
              const block = active ? null : lrigRoleBlockReason(roleDeck, cardNum, role, cardMap);
              return (
                <button key={role} data-testid={`lrig-role-${role}-${cardNum}`} onClick={() => toggleLrigRole(cardNum, role)}
                  disabled={!!preview || block !== null} title={block ? LRIG_ROLE_BLOCK_JA[block] : LRIG_ROLE_JA[role]}
                  style={{
                    border: 'none', borderRadius: '4px', padding: '2px 5px', fontSize: '10px', fontWeight: 'bold', cursor: block ? 'default' : 'pointer',
                    backgroundColor: active ? '#7755dd' : block ? '#444' : '#fff', color: active ? '#fff' : block ? '#888' : '#5533aa',
                  }}
                >{role === 'center' ? 'センター' : role === 'assist_l' ? '左' : '右'}</button>
              );
            })}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {!preview && <button onClick={() => removeCard(cardNum, from)} style={tileBtn('remove')}>−</button>}
          <span style={{ fontSize: '12px', color: '#e8dcff', fontWeight: 'bold', minWidth: '22px', textAlign: 'center' }}>×{count}</span>
          {!preview && <button onClick={() => { if (card) addCard(card); }} disabled={!canAdd} style={tileBtn(canAdd ? 'add' : 'disabled')}>＋</button>}
        </div>
      </div>
    );
  };
  /** デッキ内容の1区画（LB有／LB無／ルリグデッキ）を、いまの並べ方で描く。 */
  const renderDeckEntries = (entries: [string, number][], from: 'main' | 'lrig') =>
    cardLayout.layout === 'grid'
      ? (
        <div data-testid={`deck-grid-${from}`} style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${cardLayout.gridSize}px, 1fr))`, gap: '10px 8px', padding: '6px 4px' }}>
          {entries.map(([num, count]) => renderDeckTile(num, count, from))}
        </div>
      )
      : entries.map(([num, count]) => renderDeckRow(num, count, from));

  // 🆕2027-01-03（ユーザー要望）＝デッキのカードが使うトークン（ルリグデッキの下）。絵柄はカードと同じくこのデッキの絵柄。
  const deckTokens = deckTokensOf([...current.lrigDeck, ...current.mainDeck], n => cardMap.get(n));
  const tokenImage = (tk: CardData, width: string, height: string | undefined, size: number) => {
    const shown = withArt(tk, current.artOverrides?.[tk.CardNum]);
    const wide = isLandscapeCard(shown);
    return (
      <img src={getGridImgUrl(shown.ImgURL, size, wide)} alt={tk.CardName} title={`${tk.CardName}（${tk.CardNum}）`} loading="lazy"
        style={{ width, height, aspectRatio: height ? undefined : wide ? '7 / 5' : '5 / 7', objectFit: 'cover', borderRadius: height ? '4px' : '6px', display: 'block', backgroundColor: '#22202c' }}
        onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
    );
  };
  const renderDeckTokens = () => cardLayout.layout === 'grid'
    ? (
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${cardLayout.gridSize}px, 1fr))`, gap: '10px 8px', padding: '6px 4px' }}>
        {deckTokens.map(tk => (
          <div key={tk.CardNum} data-testid={`deck-token-${tk.CardNum}`} onClick={() => setExpandedTokenCardNum(tk.CardNum)}
            style={{ gridColumn: isLandscapeCard(withArt(tk, current.artOverrides?.[tk.CardNum])) ? 'span 2' : undefined, minWidth: 0, cursor: 'pointer' }}>
            {tokenImage(tk, '100%', undefined, cardLayout.gridSize)}
            <div style={{ fontSize: '9px', color: '#888', lineHeight: 1.2, marginTop: '3px', textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownCardNum(tk.CardNum)}</div>
          </div>
        ))}
      </div>
    )
    : deckTokens.map(tk => (
      <div key={tk.CardNum} data-testid={`deck-token-${tk.CardNum}`} onClick={() => setExpandedTokenCardNum(tk.CardNum)}
        style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderBottom: '1px solid rgba(0,0,0,0.07)', backgroundColor: getCardBg(tk.Color), borderRadius: '6px', marginBottom: '3px', cursor: 'pointer' }}>
        <div style={{ flexShrink: 0, width: '44px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
          {tokenImage(tk, '44px', '62px', 104)}
          {!preview && artChoicesOf(tk, artVariantIndex).length > 1 && (
            <button data-testid={`deck-token-art-${tk.CardNum}`} onClick={e => { e.stopPropagation(); setVariantPickerFor({ cardNum: tk.CardNum, from: 'token' }); }}
              style={{ width: '100%', border: 'none', borderRadius: '3px', backgroundColor: current.artOverrides?.[tk.CardNum] ? '#2266cc' : '#5533aa', color: '#fff', fontSize: '10px', padding: '3px 0', cursor: 'pointer', fontWeight: 'bold' }}
            >{current.artOverrides?.[tk.CardNum] ? '絵柄★' : '絵柄'}</button>
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: '13px', color: '#111', fontWeight: '500', margin: '0 0 2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tk.CardName}</p>
          <p style={{ fontSize: '10px', color: '#555', margin: 0 }}>{[shownCardNum(tk.CardNum), tk.Type, tk.Level && tk.Level !== '-' ? `Lv.${tk.Level}` : '', tk.Color].filter(x => x && x !== '-').join(' / ')}</p>
          {tk.EffectText && tk.EffectText !== '-' && <p style={effectTextStyle}><span style={effectLabelStyle}>通常</span>{tk.EffectText}</p>}
        </div>
      </div>
    ));

  const expandedCard = expandedCardNum ? cardMap.get(expandedCardNum) : null;
  // 拡大表示用の画像：artOverridesがあればvariant画像を使用
  const expandedDisplayImgUrl = expandedCardNum
    ? (expandedCard ? withArt(expandedCard, current.artOverrides?.[expandedCardNum]).ImgURL : null)
    : null;

  // 並びは `deck/deckDisplayOrder.ts`（サムネイルの選択と共有）。
  const { lbYes: mainLbYes, lbNo: mainLbNo } = mainDeckSections(current.mainDeck, cardMap);
  const mainLbYesCount = mainLbYes.reduce((s, [, c]) => s + c, 0);
  const mainLbNoCount = mainLbNo.reduce((s, [, c]) => s + c, 0);
  const sortedLrigEntries = sortLrigEntries(deckSummary(current.lrigDeck), cardMap);

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', backgroundColor: '#000000', color: '#222', ...screenBottomPad }}>

      {/* ヘッダー */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderBottom: '1px solid #e0e0e0', backgroundColor: '#ffffff', flexShrink: 0 }}>
        <button onClick={onBack} style={iconButtonStyle}>← 戻る</button>
        {preview ? (
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: '16px', margin: 0, color: '#333', overflowWrap: 'anywhere' }}>{current.name}</h2>
            <PackLimitLabel packLimit={current.packLimit} color="#8a5a00" />
            <p data-testid="preview-author" style={{ fontSize: '11px', margin: '2px 0 0', color: '#777', overflowWrap: 'anywhere' }}>製作者：{preview.authorName}</p>
          </div>
        ) : editingName ? (
          // 🆕2026-12-15（ユーザー決定）＝保存ボタンは置かない。Enter（変換の確定は除く）か欄の外を押すと保存する。
          <input
            data-testid="deck-name-input"
            value={nameInput}
            onChange={e => setNameInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
            onBlur={saveName}
            style={{ ...inputStyle, width: '200px' }}
            autoFocus
          />
        ) : (
          <div style={{ minWidth: 0 }}>
          <h2 onClick={() => setEditingName(true)} style={{ fontSize: '16px', cursor: 'pointer', borderBottom: '1px dashed #999', margin: 0, color: '#333', minWidth: 0, overflowWrap: 'anywhere' }}>{current.name.trim() === '' ? '未設定' : current.name}</h2>
          <PackLimitLabel packLimit={current.packLimit} color="#8a5a00" />
          </div>
        )}
        {preview ? (<>
          {preview.onWithdraw && (
            <button data-testid="preview-withdraw" disabled={downloading || withdrawing}
              onClick={async () => { setWithdrawing(true); try { await preview.onWithdraw?.(); } finally { setWithdrawing(false); } }}
              style={{ ...iconButtonStyle, marginLeft: 'auto', flexShrink: 0, color: '#cc2222' }}
            >取り下げ</button>
          )}
          <button data-testid="preview-download" disabled={downloading || withdrawing}
            onClick={async () => { setDownloading(true); try { await preview.onDownload(); } finally { setDownloading(false); } }}
            style={{ ...iconButtonStyle, marginLeft: preview.onWithdraw ? 0 : 'auto', flexShrink: 0, border: 'none', backgroundColor: '#28a745', color: '#fff', fontWeight: 'bold', opacity: downloading ? 0.5 : 1 }}
          >{downloading ? '追加中…' : '⬇ ダウンロード'}</button>
        </>) : (
          <>
            <button onClick={() => setShowDeckSettingsMenu(true)} style={{ ...iconButtonStyle, marginLeft: 'auto' }}>⚙ デッキ設定</button>
            <button onClick={() => { if (confirm('このデッキを削除しますか？')) onDelete?.(current.id); }} style={{ ...iconButtonStyle, color: '#cc2222' }}>削除</button>
          </>
        )}
      </div>

      {/* スクリーンタブ（カード追加 → デッキ内容 の順） */}
      <div style={{ display: 'flex', borderBottom: '1px solid #e9e9e9', flexShrink: 0, backgroundColor: '#ecebeb' }}>
        {!preview && <button onClick={() => setScreenTab('search')} style={screenTabStyle(screenTab === 'search')}>
          カード追加
        </button>}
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
          {outOfPackLimit.length > 0 && (
            <div data-testid="deck-pack-limit-warning" style={{ flexShrink: 0, padding: '6px 10px', backgroundColor: '#5a2020', color: '#ffcccc', fontSize: '11px' }}>
              ⚠ パック上限（{current.packLimit}）で使えないカードが {outOfPackLimit.length}枚 入っています（外すまで対戦に使えません。設定はデッキ設定 →「📦 パック上限」）
            </div>
          )}
          {mayuViolations.length > 0 && (
            <div data-testid="deck-mayu-room-warning" style={{ flexShrink: 0, padding: '6px 10px', backgroundColor: '#5a2020', color: '#ffcccc', fontSize: '11px' }}>
              ⚠ 繭の部屋：{mayuViolations.join('／')}
            </div>
          )}
          {colorClash && (
            <div data-testid="deck-lrig-color-warning" style={{ flexShrink: 0, padding: '6px 10px', backgroundColor: '#5a2020', color: '#ffcccc', fontSize: '11px' }}>
              ⚠ {DECK_FORMAT_JA[deckFormat]}では《{colorClash[0].CardName}》と《{colorClash[1].CardName}》を同時に使えません（同じルリグタイプで共通する色が無い）
            </div>
          )}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px' }}>
            {deckTab === 'main' ? (
              <>
                <div style={sectionHeaderStyle('#ddeeff', '#1a3a6a')}>LB有 ({mainLbYesCount}/20)</div>
                {renderDeckEntries(mainLbYes, 'main')}
                <div style={{ ...sectionHeaderStyle('#eeeeee', '#444444'), marginTop: '6px' }}>LB無 ({mainLbNoCount}/20)</div>
                {renderDeckEntries(mainLbNo, 'main')}
              </>
            ) : (
              <>
                <div data-testid="lrig-setup-summary" style={sectionHeaderStyle(lrigSetupProblem ? '#ffe3e3' : '#e3f5e8', lrigSetupProblem ? '#992222' : '#1a5a2a')}>
                  最初に場に出すルリグ：センター {cardMap.get(current.centerLrig ?? '')?.CardName ?? '未設定'}
                  {usesAssist && <>／左 {cardMap.get(current.assistLrigL ?? '')?.CardName ?? 'なし'}
                  ／右 {cardMap.get(current.assistLrigR ?? '')?.CardName ?? 'なし'}</>}
                  {lrigSetupProblem && <div style={{ fontSize: '11px', fontWeight: 'normal', marginTop: '2px' }}>⚠ {DECK_LRIG_SETUP_PROBLEM_JA[lrigSetupProblem]}（対戦に出せません）</div>}
                </div>
                {renderDeckEntries(sortedLrigEntries, 'lrig')}
                {deckTokens.length > 0 && (
                  <div data-testid="deck-tokens" style={{ marginTop: '10px' }}>
                    <div style={sectionHeaderStyle('#fff3d6', '#6a4a00')}>使うトークン ({deckTokens.length}種)</div>
                    {renderDeckTokens()}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

      {/* カード追加タブ（検索・絞り込み・一覧は `deck/CardSearchPanel.tsx` を「カード一覧」画面と共有） */}
      {!preview && <CardSearchPanel
        visible={screenTab === 'search'}
        listCards={listCards}
        optionCards={cards}
        variantNumIndex={variantNumIndex}
        favorites={favorites}
        onToggleFavorite={onToggleFavorite}
        onCardClick={card => setExpandedCardNum(card.CardNum)}
        renderRowNotes={card => {
          const blockReason = addBlockReason(card);
          return (
            <>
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
              {blockReason === 'PACK_LIMIT' && (
                <p data-testid={`search-pack-limit-ng-${card.CardNum}`} style={{ fontSize: '10px', color: '#cc3333', margin: 0, fontWeight: 'bold' }}>
                  ✕ パック上限外（{current.packLimit}）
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
              {blockReason === 'TEAM_PIECE_MAX' && (
                <p data-testid={`search-team-piece-${card.CardNum}`} style={{ fontSize: '10px', color: '#cc3333', margin: 0, fontWeight: 'bold' }}>
                  ✕ チームピースは1枚まで
                </p>
              )}
              {blockReason === 'LRIG_COLOR_CLASH' && (
                <p data-testid={`search-color-clash-${card.CardNum}`} style={{ fontSize: '10px', color: '#cc3333', margin: 0, fontWeight: 'bold' }}>
                  ✕ 色の制限：同じルリグタイプで共通する色が無いルリグが入っている
                </p>
              )}
            </>
          );
        }}
        renderRowActions={card => {
          const lrig = goesToLrigDeck(card);
          const nameCount = lrig ? countInLrigByName(card.CardName) : countInMainByName(card.CardName);
          const blockReason = addBlockReason(card);
          const canAdd = blockReason === null;
          return (
            <>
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
            </>
          );
        }}
        layout={cardLayout.layout}
        gridSize={cardLayout.gridSize}
        filterBarExtra={<CardLayoutControls state={cardLayout} />}
        defaultFilters={searchDefaults}
        renderTileExtra={card => {
          // 🆕2026-11-30＝画像表示のときの −／×枚数／＋ と、入れられない理由（短く）。
          //   ⚠data-testid は行の表示と同じ＝実機シナリオはどちらの並べ方でも同じセレクタで押せる。
          const lrig = goesToLrigDeck(card);
          const nameCount = lrig ? countInLrigByName(card.CardName) : countInMainByName(card.CardName);
          const blockReason = addBlockReason(card);
          if (blockReason === 'BACK_FACE') return <span style={{ fontSize: '10px', color: '#c9b8ff' }}>裏面</span>;
          const canAdd = blockReason === null;
          const short = blockReason === null ? null
            : blockReason === 'FORMAT' ? 'フォーマット外'
            : blockReason === 'PACK_LIMIT' ? 'パック上限外'
            : blockReason.startsWith('MAYU_') ? '繭の部屋'
            : blockReason === 'LRIG_COLOR_CLASH' ? '色の制限'
            : blockReason === 'TEAM_PIECE_MAX' ? 'チームピースは1枚まで'
            : '上限';
          const tileBtn = (variant: 'add' | 'remove' | 'disabled'): React.CSSProperties => ({ ...cardBtnStyle(variant), width: '30px', height: '28px', fontSize: '16px' });
          return (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                <button data-testid={`search-remove-${card.CardNum}`} onClick={() => removeCard(card.CardNum, lrig ? 'lrig' : 'main')}
                  disabled={nameCount === 0} style={tileBtn(nameCount > 0 ? 'remove' : 'disabled')}>−</button>
                <span style={{ fontSize: '12px', color: nameCount > 0 ? '#e8dcff' : '#777', fontWeight: 'bold', minWidth: '22px', textAlign: 'center' }}>×{nameCount}</span>
                <button data-testid={`search-add-${card.CardNum}`} onClick={() => addCard(card)}
                  disabled={!canAdd} style={tileBtn(canAdd ? 'add' : 'disabled')}>＋</button>
              </div>
              {short && <span data-testid={`search-tile-block-${card.CardNum}`} style={{ fontSize: '10px', color: '#ff8a8a', fontWeight: 'bold' }}>✕ {short}</span>}
            </>
          );
        }}
      />}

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
            <button
              data-testid="deck-pack-limit-open"
              onClick={() => { setShowDeckSettingsMenu(false); setShowPackLimitModal(true); }}
              style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#3a3a5a', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
            >📦 パック上限：{current.packLimit ?? 'なし'}</button>
            {current.kind === 'cpu' && (
              <button
                data-testid="cpu-plan-open"
                onClick={() => { setShowDeckSettingsMenu(false); setShowCpuPlanModal(true); }}
                style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#2e4a2e', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
              >🤖 CPU の作戦</button>
            )}
            {current.kind === 'cpu' && (
              <button
                data-testid="cpu-upload-open"
                onClick={() => { setShowDeckSettingsMenu(false); setShowUploadModal(true); }}
                style={{ padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#2e4a2e', color: '#fff', fontSize: '14px', cursor: 'pointer', textAlign: 'left' }}
              >⬆ CPUデッキをアップロード</button>
            )}
            {/* 🆕2026-10-02＝自分のデッキ ⇄ CPU デッキへコピー（名前は「<名前>コピー」）。 */}
            {(() => {
              const target = current.kind === 'cpu' ? 'player' : 'cpu';
              const label = target === 'cpu' ? 'CPUデッキにコピー' : '自分のデッキにコピー';
              return (
                <button
                  data-testid="deck-copy-to-kind"
                  onClick={() => { if (confirm(`このデッキを${label}しますか？`)) { setShowDeckSettingsMenu(false); onCopyToKind?.(target); } }}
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

      {showPackLimitModal && (
        <PackLimitModal
          deck={current}
          cardMap={cardMap}
          onChange={packLimit => { const updated = { ...current, packLimit }; setCurrent(updated); onUpdate(updated); }}
          onClose={() => setShowPackLimitModal(false)}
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

      {/* 🆕2026-12-26（ユーザー要望）＝「テスト用タマ」に3戦2勝したら公開する（「CPUデッキDL」に並ぶ） */}
      {showUploadModal && (
        <CpuDeckUploadModal
          deck={roleDeck}
          cards={matchCards}
          problem={isCpuPlayable(roleDeck, cardMap, variantNumIndex) ? null
            : lrigSetupProblem ? `${DECK_LRIG_SETUP_PROBLEM_JA[lrigSetupProblem]}（対戦に出せないデッキはアップロードできません）`
              : current.mainDeck.length !== MAIN_MAX ? `メインデッキが${current.mainDeck.length}枚です（${MAIN_MAX}枚にするとアップロードできます）`
                : outOfFormat.length === 0 ? `パック上限（${current.packLimit}）で使えないカードが${outOfPackLimit.length}枚入っています（外すとアップロードできます）`
                : `${DECK_FORMAT_JA[deckFormat]}で使えないカードが${outOfFormat.length}枚入っています（外すとアップロードできます）`}
          onClose={() => setShowUploadModal(false)}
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
                    const displayCard = withArt(tk, current.artOverrides?.[tk.CardNum]);
                    const group = artChoicesOf(tk, artVariantIndex);
                    const hasVariants = group.length > 1;
                    return (
                      <div key={tk.CardNum} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '8px' }}>
                        <img
                          src={getThumbUrl(displayCard.ImgURL)}
                          alt={tk.CardName}
                          onClick={() => setExpandedTokenCardNum(tk.CardNum)}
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
        const [autoL, autoR] = autoAssistThumbs(roleDeck, cardMap);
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
            cards={deckThumbnailChoices(current, cardMap, doubleFaced.otherFace)}
            selectedCardNum={thumbSlot === 'center' ? current.thumbnailCardNum : (subVal && subVal !== THUMB_SUB_NONE ? subVal : null)}
            testIdPrefix="deck-thumb-"
            onSelect={cardNum => save(thumbSlot === 'center' ? { thumbnailCardNum: cardNum } : { [subKey]: cardNum })}
            onClose={() => { setShowThumbnailModal(false); setThumbSlot('center'); }}
            headerExtra={
              <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 12 }}>
                <div style={{ width: 96, flexShrink: 0 }}><DeckThumbnail deck={roleDeck} cardMap={cardMap} marginBottom={0} /></div>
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
        const variants = artChoicesOf(card, artVariantIndex);
        const currentDisplayNum = current.artOverrides?.[cardNum] ?? defaultArtNum(cardNum);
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
                      <MisprintBadge card={v} size={12} />
                      {isSelected && (
                        <div style={{ position: 'absolute', top: 2, left: 2, backgroundColor: '#7755dd', borderRadius: '50%', width: 12, height: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 8, color: '#fff', fontWeight: 'bold' }}>✓</div>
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
        // 🆕2026-12-02（ユーザー要望）＝カード追加・デッキ内容のどちらから開いても、ここで選んだ絵柄が**このデッキの絵柄**になる
        //   （「絵柄」ボタンと同じ `switchVariant`＝まだデッキに入れていないカードでも、入れたときにその絵柄で出る）。
        const artChoices = artChoicesOf(card, artVariantIndex);
        const artNum = current.artOverrides?.[card.CardNum] ?? defaultArtNum(card.CardNum);
        return (
          <div
            onClick={() => setExpandedCardNum(null)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 200, cursor: 'pointer', overflowY: 'auto', padding: '56px 0 16px' }}
          >
            <div onClick={closeOnBlank(() => setExpandedCardNum(null))} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '16px', width: 'min(90vw, 360px)' }}>
              <div style={{ position: 'relative', lineHeight: 0 }}>
                <img
                  src={expandedDisplayImgUrl ?? card.ImgURL}
                  alt={card.CardName}
                  style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
                  onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                />
                <MisprintBadge card={{ ImgURL: expandedDisplayImgUrl ?? card.ImgURL }} size={30} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div><CardFurigana card={{ CardNum: card.CardNum, ImgURL: expandedDisplayImgUrl ?? card.ImgURL }} /><p style={{ fontSize: '14px', fontWeight: 'bold', textAlign: 'center', color: '#fff', margin: 0 }}>{card.CardName}</p></div>
                {hasLB && <span style={{ fontSize: '10px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '4px', padding: '2px 6px', fontWeight: 'bold' }}>LB</span>}
                <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} size={20} />
              </div>
              {!preview && <ArtVariantStrip choices={artChoices} selectedNum={artNum} onSelect={num => switchVariant(card.CardNum, num)} label="このデッキで使う絵柄" />}
              <TokenStrip tokens={tokensUsedBy(card)} />
              <p style={{ fontSize: '11px', color: '#aaa', textAlign: 'center', margin: 0 }}>{artNum !== shownCardNum(card.CardNum) ? `${artNum}（本体 ${shownCardNum(card.CardNum)}）` : shownCardNum(card.CardNum)} / {card.Type} / {card.Color}{card.Level ? ` / Lv.${card.Level}` : ''}</p>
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
                  <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}><MisprintText text={card.EffectText} card={{ ImgURL: expandedDisplayImgUrl ?? card.ImgURL }} field="EffectText" /></p>
                </div>
              )}
              {hasLB && card.BurstText && card.BurstText !== '-' && (
                <div style={{ width: '100%', backgroundColor: 'rgba(255,200,100,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #e05c00' }}>
                  <p style={{ fontSize: '10px', color: '#ff9955', fontWeight: 'bold', margin: '0 0 4px' }}>ライフバースト効果</p>
                  <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}><MisprintText text={card.BurstText} card={{ ImgURL: expandedDisplayImgUrl ?? card.ImgURL }} field="BurstText" /></p>
                </div>
              )}
              <CardFlavor card={{ CardNum: card.CardNum, ImgURL: expandedDisplayImgUrl ?? card.ImgURL }} />
            <ExpandedCardFooter cardNum={shownCardNum(card.CardNum)} onClose={() => setExpandedCardNum(null)} />
            </div>
          </div>
        );
      })()}

      {/* トークンカード拡大モーダル */}
      {expandedTokenCardNum && (() => {
        // 本体の番号で開き、絵柄はこのデッキで選んだもの
        const tkBase = cardMap.get(expandedTokenCardNum);
        if (!tkBase) return null;
        const card = withArt(tkBase, current.artOverrides?.[expandedTokenCardNum]);
        const hasLB = card.LifeBurst === '1';
        return (
          <div
            onClick={() => setExpandedTokenCardNum(null)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 400, cursor: 'pointer', overflowY: 'auto', padding: '56px 0 16px' }}
          >
            <div onClick={closeOnBlank(() => setExpandedTokenCardNum(null))} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '16px', width: 'min(90vw, 360px)' }}>
              <img
                src={card.ImgURL}
                alt={card.CardName}
                style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div><CardFurigana card={card} /><p style={{ fontSize: '14px', fontWeight: 'bold', textAlign: 'center', color: '#fff', margin: 0 }}>{card.CardName}</p></div>
                {hasLB && <span style={{ fontSize: '10px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '4px', padding: '2px 6px', fontWeight: 'bold' }}>LB</span>}
              </div>
              {!preview && <ArtVariantStrip choices={artChoicesOf(tkBase, artVariantIndex)} selectedNum={current.artOverrides?.[tkBase.CardNum] ?? defaultArtNum(tkBase.CardNum)} onSelect={num => switchVariant(tkBase.CardNum, num)} label="このデッキで使う絵柄" />}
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
              <CardFlavor card={card} />
            <ExpandedCardFooter cardNum={card.CardNum} onClose={() => setExpandedTokenCardNum(null)} />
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

const iconButtonStyle: React.CSSProperties = {
  padding: '6px 12px', borderRadius: '6px', border: '1px solid #c8bce8',
  backgroundColor: 'transparent', color: '#555', fontSize: '13px',
};

const cardBtnStyle = (variant: 'add' | 'remove' | 'disabled'): React.CSSProperties => ({
  width: '38px', height: '38px', borderRadius: '6px', border: 'none',
  fontSize: '18px', fontWeight: 'bold', flexShrink: 0, cursor: variant === 'disabled' ? 'default' : 'pointer',
  backgroundColor: variant === 'add' ? '#7755dd' : variant === 'remove' ? '#cc4444' : '#ddd',
  color: variant === 'disabled' ? '#aaa' : '#fff',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  lineHeight: 1,
});


