/**
 * **シグニのクラスを1つずつに分ける唯一の式**。クラスの数え方は「上位：下位」の組で1つ。
 *
 * 🔴2026-12-21（公式FAQ `WXDi-D01-004`／`WX25-P1-058`／`WXDi-D01-012`）＝**比べるときは左側も含める**＝
 *   ＜精像：悪魔＞と＜奏像：悪魔＞は違うクラス。旧（2026-10-23）は下位だけを取り、この2つを同じクラスと数えていた。
 * 🔑2026-10-23 のユーザー裁定（「精武はクラスではなくその上位の分類」＝`精武：アーム` を 精武・アーム の2つに数えない）は保つ。
 *   `精武：アーム/ウェポン` は ＜精武：アーム＞と＜精武：ウェポン＞の2つ（公式FAQ `WX09-041`）＝頭を省いた後ろ側に補う。
 *   ⚠`：` の無いクラス（`精元`・`解放派`・`世怜音女学院`）はそのまま1つ。
 * ⚠**「＜悪魔＞のシグニ」「＜精武＞のシグニ」のように名指しする照合はここを使わない**（`cardClassMatches`＝どちらの＜悪魔＞も当たる）。
 *   ここはクラスを**数える／共有を見る**ための式。
 */
const HEADLESS_CLASSES = new Set(['世怜音女学院', '精元', '奏元', '解放派', '闘争派', '防衛派']);
export function signiClassesOf(cardClass: string | undefined): string[] {
  const out: string[] = [];
  let head = '';
  for (const raw of (cardClass ?? '').replace(/[＜＞]/g, '').split(/[/／]/)) {
    const part = raw.trim().replace(':', '：');
    if (!part || part === '-') continue;
    const at = part.indexOf('：');
    if (at >= 0) head = part.slice(0, at);
    const cls = at >= 0 || !head || HEADLESS_CLASSES.has(part) ? part : `${head}：${part}`;
    if (!out.includes(cls)) out.push(cls);
  }
  return out;
}

/** 下位の名前だけ（「クラス１つを宣言する」で選ぶ単位＝公式FAQ `WXDi-P09-004`＝＜天使＞と宣言すれば精像・奏像の両方に当たる）。 */
export function signiClassNamesOf(cardClass: string | undefined): string[] {
  return [...new Set(signiClassesOf(cardClass).map(c => c.slice(c.indexOf('：') + 1)))];
}

/**
 * 「＜X＞のシグニ」の照合。`X` が「上位：下位」の形（クラスの共有から作った条件・選んだクラス）なら、分けたクラスと完全に一致するときだけ。
 * それ以外（＜悪魔＞・＜精武＞）は文字列の照合。
 */
export function cardClassMatches(cardClass: string | undefined, name: string): boolean {
  return /[：]/.test(name) ? signiClassesOf(cardClass).includes(name) : (cardClass ?? '').includes(name);
}
