import type { CardData } from '../../../types';
import { shownCardText } from '../../../utils/cardTexts';
import { splitLogByCardNames, type LogCardMatcher } from './logCardLinks';

/**
 * **ログにフレーバーテキストを添える**（2026-12-22 ユーザー要望・ゲーム設定 `logFlavor`）。
 * 対象＝ルリグのグロウ／シグニ・レゾナ・キーを場に出した／スペル・アーツ・キー・ピースを使った行。
 *
 * 🔑**表示だけ**＝`game_logs` には書かず、行の下に添える（番号は振らない）。DB の行を増やすと行番号と「何手目に戻る」がずれ、
 *   相手の画面にも出てしまう。
 * 🔴**ログの文言が契約**＝文言を変えると黙って出なくなる（golden が下の `anchor` をソースから探す）。
 */
type Family = 'grow' | 'place' | 'use';

interface Form {
  family: Family;
  re: RegExp;
  /** 1回の行動に2行出るもの（CPU の予告の行と実行の行・スペルの宣言と解決）の組。同じ組の別の側が既に出ていれば添えない。 */
  twin?: 'notice' | 'result';
  /** 行を書いたのがカードを使った側とは限らない（打ち消した側の行）＝組は席を問わず探す。 */
  anySeat?: boolean;
  /** 文言を出しているソースの断片（golden が探す）。 */
  anchor: string;
}

const LV = '(?:（Lv\\.[^（）]*）)?';
const ZONE = '(?:（ゾーン\\d+）)?';
export const LOG_FLAVOR_FORMS: readonly Form[] = [
  { family: 'grow', twin: 'notice', re: new RegExp(`^グロウ(?:（効果）)?: (.+?)${LV}$`), anchor: '[CPU] グロウ: ' },
  { family: 'grow', twin: 'result', re: /^(?:グロウ条件成立（.*?）→)?(.+?)にグロウ(?:（.*）)?$/, anchor: '}にグロウ$' },
  { family: 'grow', re: new RegExp(`^アシストグロウ(?:（効果）)?: (.+?)${LV}$`), anchor: '[CPU] アシストグロウ: ' },
  { family: 'place', re: new RegExp(`^シグニ配置: (.+?)${ZONE}$`), anchor: '[CPU] シグニ配置: ' },
  { family: 'place', twin: 'notice', re: new RegExp(`^(?:レゾナ|ライズ|カットイン（レゾナ）): (.+?)${ZONE}$`), anchor: '[CPU] レゾナ: ' },
  { family: 'place', twin: 'result', re: /^(.+)を召喚$/, anchor: '}を召喚`' },
  // 効果で場に出した（「手札に加えるか場に出すか選択」「場に出せない」は当たらない）。
  { family: 'place', re: /^(.+?)を(?:ゾーン\d+に|正面のシグニゾーン\d+に|ライズして|傀儡状態で|レゾナとして|ルリグデッキから|フィールドに|アタックしているシグニとしてダウン状態で)*(?:場に)?出(?:す|した)(?:（.*）)?(?:：.*)?$/, anchor: '}をフィールドに出す`' },
  { family: 'use', re: /^キー: (.+)$/, anchor: '[CPU] キー: ' },
  { family: 'use', re: /^ピース: (.+)$/, anchor: '[CPU] ピース: ' },
  { family: 'use', twin: 'notice', re: /^(?:アーツを使用|スペルを発動|カットイン(?:（ピース）)?): (.+)$/, anchor: '[CPU] スペルを発動: ' },
  { family: 'use', twin: 'notice', re: /^(.+)を使用（スペルカットイン待ち）$/, anchor: '}を使用（スペルカットイン待ち）`' },
  { family: 'use', twin: 'result', re: /^(?:対戦相手の|相手の|自分の)?(?:ルリグトラッシュの)?(.+)を使用(?:（カットイン）)?$/, anchor: '}を使用（カットイン）`' },
  // 打ち消されたスペルは「を使用」の行が出ない＝使ったことが初めて分かるのがこの行。
  { family: 'use', twin: 'result', anySeat: true, re: /^\[スペル打ち消し\] (.+?)（コスト\d+）が打ち消された$/, anchor: '[スペル打ち消し] ' },
  { family: 'use', twin: 'result', anySeat: true, re: /^.+：「(.+)」を打ち消した$/, anchor: '」を打ち消した`' },
];

const TYPE_OK: Record<Family, RegExp> = {
  grow: /ルリグ/,
  place: /シグニ|レゾナ|キー|トークン/,
  use: /スペル|アーツ|ピース|キー/,
};

/** 名前の部分をカードに直す。名前のほかの文字が混ざっていたら違う文型とみなして捨てる。 */
function cardsIn(part: string, m: LogCardMatcher): CardData[] {
  const name = part.replace(/^《(.+)》$/, '$1');
  const exact = m.byName.get(name.trim());
  if (exact) return [exact];
  const segs = splitLogByCardNames(part, m);
  return segs.every(s => s.card || /^[《》・、\s]*$/.test(s.text)) ? segs.flatMap(s => (s.card ? [s.card] : [])) : [];
}

/**
 * 古い順の表示行から、行ごとに添えるフレーバーテキストを返す（無い行は空配列）。
 * `own`（自分だけに見える行）には添えない。
 */
export function logFlavors(rows: readonly { text: string; own?: boolean }[], m: LogCardMatcher): string[][] {
  // 組の片側だけ出ている行動（席＋種類＋カード名 → 出ているほう・回数）。ターンが変わったら捨てる。
  const open = new Map<string, { side: 'notice' | 'result'; n: number }>();
  return rows.map(({ text, own }) => {
    if (own || !text) return [];
    if (text.startsWith('──') || text.startsWith('━━')) { open.clear(); return []; }
    const seat = /^\[(自分|相手|あなた|CPU|A|B)\]/.exec(text)?.[1] ?? '';
    const body = text.replace(/^\[(?:自分|相手|あなた|CPU|A|B)\]\s*/, '').replace(/^\[カットイン\]\s*/, '').replace(/^デッキトップ公開：/, '');
    for (const f of LOG_FLAVOR_FORMS) {
      const hit = f.re.exec(body);
      if (!hit) continue;
      const cards = cardsIn(hit[1], m).filter(c => TYPE_OK[f.family].test(c.Type ?? ''));
      if (cards.length === 0) continue;
      return cards.flatMap(c => {
        if (f.twin) {
          const name = `${f.family}:${c.CardName}`;
          const key = `${seat}/${name}`;
          const o = open.get(key);
          // 観戦のログは実行の行に席が無い（`Xにグロウ`）＝席の無い側は名前だけで組にする。
          const pair = [...open].find(([k, v]) => (k === key || (k.endsWith(`/${name}`) && (f.anySeat || !seat || k.startsWith('/')))) && v.n > 0 && v.side !== f.twin)?.[1];
          if (pair) { pair.n--; return []; }
          open.set(key, { side: f.twin, n: (o?.side === f.twin ? o.n : 0) + 1 });
        }
        const flavor = shownCardText(c)?.flavor.trim();
        return flavor ? [flavor] : [];
      });
    }
    return [];
  });
}
