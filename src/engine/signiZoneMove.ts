import type { PlayerState } from '../types';

type Field = PlayerState['field'];

/**
 * **場のシグニを別のシグニゾーンへ動かす唯一の式**（配置し直す・入れ替える・他のシグニゾーンに置く）。
 * `from[新ゾーン]`＝そこへ来るシグニの元のゾーン（`-1`＝空になる）。
 *
 * 🔑動くのは**シグニの下のカード・シグニに付いているカード・シグニの状態**（ダウン／凍結／血晶武装）だけ。
 * 🔴2026-12-21（公式用語集「感染状態」「付けられるカード」）＝**【ウィルス】【トラップ】【シード】【マジックボックス】・裏向きで置かれたカードは
 *   シグニゾーンにあるもの**＝その場に残る（別のゾーンへ移動したシグニは感染状態でなくなる）。旧＝3つの経路がばらばらで、
 *   「配置し直す」はゾーンのものまで運び、「他のゾーンに配置する」は逆にダウン・凍結・チャーム・アクセ・下のカードを元のゾーンに置き去りにしていた。
 */
export function moveSigniZones(field: Field, from: number[]): Field {
  const permute = <T,>(arr: T[] | undefined, empty: T): T[] | undefined =>
    arr && [0, 1, 2].map(ni => (from[ni] >= 0 ? arr[from[ni]] ?? empty : empty));
  return {
    ...field,
    signi: permute(field.signi, null)!,
    signi_down: permute(field.signi_down, false),
    signi_frozen: permute(field.signi_frozen, false),
    signi_charms: permute(field.signi_charms, null),
    signi_facedown_attached: permute(field.signi_facedown_attached, null),
    signi_acce: permute(field.signi_acce, null),
    signi_soul: permute(field.signi_soul, null),
    signi_chokkin: permute(field.signi_chokkin, 0),
    signi_armor: permute(field.signi_armor, false),
    cross_state: permute(field.cross_state, false),
    heaven_state: permute(field.heaven_state, false),
  };
}

/** ゾーン a のシグニを b へ動かす（b にシグニがいれば入れ替える）。 */
export function swapSigniZones(field: Field, a: number, b: number): Field {
  const from = [0, 1, 2];
  [from[a], from[b]] = [from[b], from[a]];
  return moveSigniZones(field, from);
}

/**
 * **シグニが場を離れた（別のシグニの下に置かれた）ゾーンから、そのシグニの印を落とす**＝血晶武装状態・【貯菌】。
 * 🔴2026-12-21（公式用語集「血晶武装」＝場を離れるまで／公式FAQ `WX17-034`＝場から離れたら【貯菌】は取り除かれる）＝
 *   旧＝血晶武装は効果で離れたときだけ落ち、**バトルのバニッシュ・ライズ・レゾナの出現条件・リムーブ・リミット超過では残り**、
 *   次にそのゾーンへ出たシグニが血晶武装状態で始まっていた。【貯菌】はどの経路でも残っていた。
 */
export function clearSigniMarks(field: Field, ...zones: number[]): Field {
  const clear = <T,>(arr: T[] | undefined, empty: T) => arr?.map((v, i) => (zones.includes(i) ? empty : v));
  return { ...field, signi_armor: clear(field.signi_armor, false), signi_chokkin: clear(field.signi_chokkin, 0) };
}
