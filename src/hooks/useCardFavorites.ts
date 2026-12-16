import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../supabaseClient';
import { emptyFavorites, favoritesFromRows, hasFavorite, withFavorite, type CardFavorites, type FavoriteMark } from '../utils/cardFavorites';

const EMPTY = emptyFavorites();

/**
 * 🆕2026-11-30＝カードのお気に入り（★／♡）の読み込みと付け外し（`card_favorites`）。
 * 付け外しは**先に画面へ反映**し、保存に失敗したら元に戻す（押した手応えを待たせない）。
 * ⚠値は「誰の分か」と一緒に持つ＝ログインし直した直後に前のユーザーの★／♡が見えない。
 */
export function useCardFavorites(user: User | null) {
  const userId = user?.id ?? null;
  const [state, setState] = useState<{ userId: string | null; favs: CardFavorites }>({ userId: null, favs: EMPTY });
  const favorites = state.userId === userId && userId ? state.favs : EMPTY;
  // 付け外しの向きは「押した時点の値」で決める（setState の更新関数は遅れて走るので、そこで決めてはいけない）。
  const favoritesRef = useRef(favorites);
  useEffect(() => { favoritesRef.current = favorites; }, [favorites]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    // 🔴1回の読み込みはサーバーの上限（1,000行）で黙って切れる＝ページに分けて全部読む
    //   （2026-12-16＝★6,208個のうち1,000個しか画面に出ていなかった）。
    (async () => {
      const PAGE = 1000;
      const rows: { card_num: string; mark: string }[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('card_favorites').select('card_num, mark')
          .order('card_num').order('mark').range(from, from + PAGE - 1);
        if (cancelled) return;
        if (error) { console.error('お気に入りの読み込みに失敗:', error.message); return; }
        rows.push(...(data ?? []));
        if (!data || data.length < PAGE) break;
      }
      setState({ userId, favs: favoritesFromRows(rows) });
    })();
    return () => { cancelled = true; };
  }, [userId]);

  const toggleFavorite = useCallback(async (cardNum: string, mark: FavoriteMark) => {
    if (!userId) return;
    const on = !hasFavorite(favoritesRef.current, cardNum, mark);
    favoritesRef.current = withFavorite(favoritesRef.current, cardNum, mark, on);
    const apply = (value: boolean) => setState(prev => ({
      userId, favs: withFavorite(prev.userId === userId ? prev.favs : EMPTY, cardNum, mark, value),
    }));
    apply(on);
    const { error } = on
      ? await supabase.from('card_favorites').insert({ user_id: userId, card_num: cardNum, mark })
      : await supabase.from('card_favorites').delete().eq('user_id', userId).eq('card_num', cardNum).eq('mark', mark);
    // 既に付いていた（別の端末で付けた等）なら成功扱いでよい。
    if (error && !(on && error.code === '23505')) {
      console.error('お気に入りの保存に失敗:', error.message);
      favoritesRef.current = withFavorite(favoritesRef.current, cardNum, mark, !on);
      apply(!on);
      alert('お気に入りを保存できませんでした');
    }
  }, [userId]);

  return { favorites, toggleFavorite };
}
