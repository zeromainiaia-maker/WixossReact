import { createContext } from 'react';

/** いま効果が発動しているカードと、それが「自分側（下）」の盤面にあるか（`battle/activationGlow.ts`）。 */
export const ActivationGlowContext = createContext<{ id: string; isMe: boolean } | null>(null);

export const GLOW_BORDER = '2px solid #ffd700';
export const GLOW_SHADOW = '0 0 10px 3px rgba(255,215,0,0.95), inset 0 0 8px 2px rgba(255,215,0,0.75)';
