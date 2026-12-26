import type { PlayerState } from '../types';

/**
 * 🆕2026-12-26（§5.3 `O-619`・公式FAQ `WX21-003`）＝【トラップ】の下に残ったカードの後始末（ルール処理）。
 * 【トラップ】が場を離れていれば下のカードはトラッシュへ。同じゾーンでシグニになったのなら、そのシグニの下に残る。
 * 【トラップ】を動かす処理は多い（発動・コスト・置き換え・入れ替え）＝効果の出口（`done`）と盤面の書き込み（`reduceBattle`）の2か所だけで呼ぶ。
 */
export function settleTrapUnder<T extends PlayerState | undefined>(state: T): T {
  const map = state?.field?.trap_under;
  if (!state || !map) return state;
  const traps = state.field.signi_traps ?? [];
  const gone = Object.keys(map).filter(n => !traps.includes(n) || !map[n]?.length);
  if (gone.length === 0) return state;
  const rest = { ...map };
  const signi = [...state.field.signi] as (string[] | null)[];
  const lost: string[] = [];
  for (const n of gone) {
    delete rest[n];
    const zi = signi.findIndex(s => s?.at(-1) === n);
    if (zi >= 0) signi[zi] = [...map[n], ...signi[zi]!];
    else lost.push(...map[n]);
  }
  return {
    ...state,
    ...(lost.length ? { trash: [...state.trash, ...lost], rule_trashed_in_effect: [...(state.rule_trashed_in_effect ?? []), ...lost] } : {}),
    field: { ...state.field, signi, trap_under: Object.keys(rest).length ? rest : undefined },
  } as T;
}

/** 【トラップ】の下に残っているカード全部。 */
export const trapUnderCards = (field: PlayerState['field']): string[] => Object.values(field.trap_under ?? {}).flat();
