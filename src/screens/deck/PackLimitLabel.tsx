/** デッキ名の下に出す「上限:WX05」（上限が無いデッキでは何も出さない）。 */
export function PackLimitLabel({ packLimit, color = '#e0b050', size = 11 }: { packLimit?: string; color?: string; size?: number }) {
  if (!packLimit) return null;
  return <p data-testid="deck-pack-limit" style={{ fontSize: size, color, margin: '2px 0 0', overflowWrap: 'anywhere' }}>上限:{packLimit.replace(/まで$/, '')}</p>;
}
