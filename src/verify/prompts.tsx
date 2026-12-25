// 選択画面の検査（`npm run census:promptui` が verify.html?prompts で開く）。
// 台本（`scripts/behaviorAudit.ts --ui-json`）の選択データを**本物の `EffectInteractionModal`** に1件ずつ表示し、
// 実際に押して「答えを最後まで返せるか」「見えている文が盤面と合っているか」「ボタンが画面の中にあるか」を調べる。
// ⚠対戦画面（BattleScreen）は通らない＝エナ・アーツの支払い画面、盤面側の表示は対象外。
import '../index.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import Papa from 'papaparse';
import { EffectInteractionModal } from '../screens/battle/modals/EffectInteractionModal';
import type { BattleModalCtx } from '../screens/battle/modals/types';
import type { AbilitySource, BattleStateRow, CardData, PendingEffect, PendingInteractionDef, PlayerState } from '../types';
import { assignEnergyToSlots, enaCostColor, findValidConstrainedSelection, maxConstrainedSelectionSize, pendingRespondsOpponent } from '../engine/execUtils';
import { fetchCardCsvTexts } from '../data/cardDataFetch';

interface Rec { effectId: string; card: string; src?: AbilitySource; pending: PendingInteractionDef; own: PlayerState; opp: PlayerState }
export interface UiFinding { rule: string; note: string }
export interface UiResult { effectId: string; card: string; type: string; viewer: '自' | '相'; text: string; findings: UiFinding[] }

const cardMap = new Map<string, CardData>();
const OWNER = 'owner', OTHER = 'other';
let answered: unknown[] = [];

function Host({ rec, viewer }: { rec: Rec; viewer: string }) {
  const inter = rec.pending;
  const [effectSelectedNums, setEffectSelectedNums] = useState<string[]>([]);
  const [selectedOptCost, setSelectedOptCost] = useState<Set<number>>(new Set());
  const [selectedMultiChoiceIds, setSelectedMultiChoiceIds] = useState<Set<string>>(new Set());
  const [lookReorderOrder, setLookReorderOrder] = useState<string[]>(inter.type === 'LOOK_AND_REORDER' ? [...inter.cards] : []);
  const [lookReorderTrash, setLookReorderTrash] = useState<Set<string>>(new Set());
  const [lookReorderBottom, setLookReorderBottom] = useState<Set<string>>(new Set());
  const [rearrangeSlots, setRearrangeSlots] = useState<(string | null)[]>([null, null, null]);
  const my = viewer === OWNER ? rec.own : rec.opp, op = viewer === OWNER ? rec.opp : rec.own;
  const pe: PendingEffect = {
    sourcePlayerId: OWNER, sourceCardNum: rec.card, effectId: rec.effectId, interaction: inter,
    ...(rec.src ? { abilitySource: rec.src } : {}), ...(viewer === OTHER ? { respondPlayerId: OTHER } : {}),
  };
  const bs = { host_id: OWNER, guest_id: OTHER, host_state: rec.own, guest_state: rec.opp, active_user_id: OWNER, pending_effect: pe } as unknown as BattleStateRow;
  const ctx = {
    bs, user: { id: viewer }, my, op, loading: false, battleCardMap: cardMap,
    myEnergyPayPool: my.energy.map(cardNum => ({ cardNum, source: 'energy' })),
  } as unknown as BattleModalCtx;
  const answer = (...a: unknown[]) => { answered.push(a); };
  return <EffectInteractionModal {...{ ctx, effectSelectedNums, setEffectSelectedNums, selectedOptCost, setSelectedOptCost,
    selectedMultiChoiceIds, setSelectedMultiChoiceIds, lookReorderOrder, setLookReorderOrder, lookReorderTrash, setLookReorderTrash,
    lookReorderBottom, setLookReorderBottom, rearrangeSlots, setRearrangeSlots }}
    handleEffectInteraction={answer} handleSelectZoneForEffect={answer} handleSelectSigniZoneForEffect={answer}
    handleSelectVirusZoneForEffect={answer} handleRearrangeSigniConfirm={answer} handleAllocatePowerConfirm={answer} />;
}

/** 見ている人から見た、カードの置き場（「自分の／相手の」と置き場の名前） */
function whereIs(id: string, my: PlayerState, op: PlayerState, oppFirst = false): { mine: boolean; zone: string } | null {
  // ⚠台本の盤面は両者に同じ番号のルリグを置くことがある＝範囲が相手側なら相手から探す
  for (const [mine, s] of oppFirst ? [[false, op], [true, my]] as const : [[true, my], [false, op]] as const) {
    const f = s.field;
    if (f.cheer === id) return { mine, zone: 'チア' };
    for (const st of f.signi) if (st?.includes(id)) return { mine, zone: st.at(-1) === id ? 'シグニ' : 'シグニの下' };
    for (const l of [f.lrig, f.assist_lrig_l, f.assist_lrig_r]) if (l?.includes(id)) return { mine, zone: l.at(-1) === id ? 'ルリグ' : 'ルリグの下' };
    for (const [z, l] of [['手札', s.hand], ['エナ', s.energy], ['トラッシュ', s.trash], ['デッキ', s.deck], ['ライフ', s.life_cloth],
      ['ルリグデッキ', s.lrig_deck], ['ルリグトラッシュ', s.lrig_trash]] as const) if (l?.includes(id)) return { mine, zone: z };
    if (JSON.stringify(f).includes(`"${id}"`)) return { mine, zone: 'その他の場' };
  }
  return null;
}
/** 見出しの「〜から」が指している置き場 */
const LABEL_ZONES: [RegExp, string[]][] = [
  [/か(?!ら)[^か]*から/, ['シグニ', 'チア', 'エナ', '手札', 'トラッシュ', 'ルリグ', 'デッキ', 'その他の場']], [/手札とエナから/, ['手札', 'エナ']], [/デッキから/, ['デッキ', 'ルリグデッキ']], [/シグニの下から/, ['シグニの下']], [/チェックゾーンから|シグニに付いているカードから/, ['その他の場']], [/チアゾーンから/, ['チア']],
  [/ルリグデッキから/, ['ルリグデッキ']], [/ルリグトラッシュから/, ['ルリグトラッシュ']], [/ルリグの下から/, ['ルリグの下']], [/ルリグから/, ['ルリグ']],
  [/シグニゾーンから|シグニから/, ['シグニ', 'チア']], [/手札から/, ['手札']], [/エナゾーンから/, ['エナ']], [/トラッシュから/, ['トラッシュ']],
  [/ライフクロスから/, ['ライフ']], [/キーから|【トラップ】から|【シード】から/, ['その他の場']],
];

/** 文字と背景の明るさの比（1＝同じ色で見えない）。背景は色の付いた一番近い親 */
function contrast(el: HTMLElement): number {
  const rgb = (s: string) => (/rgba?\(([^)]+)\)/.exec(s)?.[1] ?? '0,0,0,0').split(',').map(Number);
  const lum = (c: number[]) => c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  let bg = [0, 0, 0];
  for (let e: HTMLElement | null = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] ?? 1) > 0.5) { bg = c; break; } }
  const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** 選ぶだけで、続きの処理が使う形（宣言）＝見出しは「対象にする」でよい */
const declares = (a: { type: string; id?: string; steps?: unknown[] }) => a.id === 'INTERNAL_NOOP' || a.id === 'RULE_REMINDER_TEXT' || (a.type === 'SEQUENCE' && !a.steps?.length);

const click = (el: Element | null | undefined) => { if (el) flushSync(() => (el as HTMLElement).click()); };

function check(rec: Rec, root: HTMLElement, my: PlayerState, op: PlayerState, viewerIsOwner: boolean): { text: string; findings: UiFinding[] } {
  const inter = rec.pending;
  const f: UiFinding[] = [];
  const add = (rule: string, note: string) => { f.push({ rule, note }); };
  const modal = [...document.body.children].filter(e => e !== root && e.tagName === 'DIV').at(-1) as HTMLElement | undefined ?? root;
  const src = modal.querySelector('[data-testid="effect-source-header"]');
  const abilityText = modal.querySelector('[data-testid="effect-source-text"]')?.textContent ?? '';
  const all = () => [...modal.querySelectorAll<HTMLButtonElement>('button')].filter(b => !b.closest('[data-testid="effect-source-header"]') && !/zoom/.test(b.dataset.testid ?? ''));
  const q = (sel: string) => modal.querySelector<HTMLButtonElement>(sel);
  const byText = (re: RegExp) => all().find(b => re.test(b.textContent ?? ''));
  if (!modal.textContent) { add('U1', '何も表示されない'); return { text: '', findings: f }; }
  // 見えている文（見出し＝カード名・原文は除く）
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n === src) return;
    if (n.nodeType === 3) { if (n.textContent?.trim()) parts.push(n.textContent.trim()); return; }
    if (n instanceof HTMLImageElement) return;
    n.childNodes.forEach(walk);
  };
  walk(modal);
  const text = parts.join(' ');

  if (!src) add('U5', 'どのカードの効果か（見出し）が出ていない');
  else if (!abilityText) add('U5b', '能力の文が出ていない');
  const raw = /undefined|NaN|\[object|\bnull\b|[A-Z]{3,}_[A-Z_]{2,}|(?<![A-Za-z])(?:WX|WD|SP|PR|LC)[A-Za-z0-9]*-[A-Za-z0-9-]+|STUB/.exec(text);
  if (raw) add('U3', `内部の文字が見えている「${raw[0]}」`);

  // ボタンが画面の中にあるか（巻いても届かないものだけ）
  const pickEls = [...modal.querySelectorAll<HTMLElement>('[data-testid^="pick-"]')];
  for (const b of new Set([...all(), ...pickEls.slice(0, 1), ...pickEls.slice(-1)])) {
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    if (r.top < -1 || r.left < -1 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1) { add('U4', `「${(b.textContent || b.dataset.testid || '').slice(0, 20)}」が画面の外（上${Math.round(r.top)}・下${Math.round(r.bottom)}／画面${innerHeight}）`); break; }
  }
  for (const el of modal.querySelectorAll<HTMLElement>('button, p, span')) {
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())) continue;
    const c = contrast(el);
    if (c < 1.6) { add('U17', `「${el.textContent!.trim().slice(0, 24)}」（明るさの比 ${c.toFixed(2)}）`); break; }
  }
  // 文字のないボタン・同じ文のボタン
  const enabled = all().filter(b => !b.disabled);
  if (all().some(b => !b.textContent?.trim() && !b.querySelector('img') && !b.getAttribute('aria-label'))) add('U6', '文字のないボタンがある');

  const answeredOnce = () => { const n = answered.length; answered = []; return n > 0; };
  switch (inter.type) {
    case 'SELECT_TARGET': case 'SEARCH': {
      const cands = inter.type === 'SELECT_TARGET' ? inter.candidates : inter.visibleCards;
      const label = modal.querySelector('p')?.textContent ?? '';
      if (inter.type === 'SELECT_TARGET') {
        const act = (inter.thenAction as { type: string; id?: string }) ?? { type: '?' };
        if (/から(?:\d+枚)?カードを|対象にする/.test(label) && !declares(act)) add('U7', `何をするか書いていない（${act.type}${act.id ? `:${act.id}` : ''}）「${label}」`);
        if (/パワーを?[+＋±]?0/.test(label)) add('U8', `パワーの増減が0と出る「${label}」`);
        const locs = cands.map(c => whereIs(c, my, op, inter.targetScope.startsWith('opp_') === viewerIsOwner));
        const sides = new Set(locs.filter(Boolean).map(l => l!.mine));
        const said = /^相手の/.test(label) ? false : /^(?:自分の|あなたの)(?!.*相手)/.test(label) ? true : /^(?:手札|エナゾーン|トラッシュ|ルリグデッキ|ルリグトラッシュ)/.test(label) ? true : undefined;
        if (said !== undefined && sides.size && [...sides].some(s => s !== said)) add('U2', `「${label}」と出るが、候補は${[...sides].map(s => s ? '自分' : '相手').join('と')}のカード`);
        const zones = LABEL_ZONES.find(([re]) => re.test(label))?.[1];
        const bad = locs.find(l => l && zones && !zones.includes(l.zone));
        if (bad) add('U2b', `「${label}」と出るが、候補の置き場は${bad.zone}`);
        if (!zones) add('U2c', `どこから選ぶか書いていない「${label}」（${locs[0]?.zone ?? '?'}）`);
        if (locs.some(l => l?.zone === 'シグニ') && !/のゾーン|チアゾーン/.test(text)) add('U9', '場のシグニなのに、どのゾーンか出ていない');
      }
      const skip = byText(/^(スキップ|該当なし)$/);
      const confirm = q('[data-testid="effect-pick-confirm"]');
      if (inter.optional && !skip && inter.type === 'SELECT_TARGET' && !inter.selectionConstraint) add('U10', '断れる選択なのに断るボタンがない');
      const picks = [...modal.querySelectorAll<HTMLElement>('[data-testid^="pick-"]')].filter(e => !/confirm/.test(e.dataset.testid!));
      if (picks.length !== cands.length) add('U11', `候補${cands.length}枚のうち${picks.length}枚しか選べない`);
      const max = inter.type === 'SELECT_TARGET' ? inter.count : inter.maxPick;
      const size = inter.selectionConstraint ? maxConstrainedSelectionSize(cands, max, inter.selectionConstraint, cardMap) : max;
      const want = inter.selectionConstraint ? findValidConstrainedSelection(cands, size, size, inter.selectionConstraint, cardMap) : null;
      const chosen = want ? new Set(want) : null;
      for (const p of picks) if (!chosen || (chosen.has(p.dataset.cardNum!) && chosen.delete(p.dataset.cardNum!))) click(p);
      const sel = Number(/\((\d+)\//.exec(confirm?.textContent ?? '')?.[1] ?? NaN);
      if (confirm && !confirm.disabled) { click(confirm); if (!answeredOnce()) add('U12', '決定を押しても進まない'); }
      else if (skip) { if (picks.length && size > 0) add('U13', `候補があるのに選んで決定できない（${confirm?.textContent}）`); }
      else add('U12', `決定が押せず、断ることもできない（選択${sel}）`);
      break;
    }
    case 'CHOOSE': {
      if (inter.numberInput || inter.namePool || inter.nameDeclare) break;
      const paid = inter.options.filter(o => o.costColors?.length);
      const labels = enabled.map(b => b.textContent?.trim() ?? '').filter(t => t && !/^[−×✓]/.test(t) && !/のゾーン/.test(t));
      const dup = labels.find((t, i) => labels.indexOf(t) !== i);
      if (dup && !paid.length) add('U14', `同じ文のボタンが2つ以上ある「${dup.slice(0, 40)}」`);
      const generic = labels.find(t => /^選択肢\d$/.test(t));
      if (generic) add('U15', `選択肢の中身が書いていない「${labels.join(' / ').slice(0, 60)}」`);
      if (paid.length) {
        const o = paid[0];
        if (paid.length > 1 || o.id !== 'pay') click(q(`[data-testid="optcost-choice-${o.id}"]`));
        const pay = () => q('[data-testid="optcost-pay"]');
        if (o.available) {
          const need = o.costColors!.length, pool = my.energy;
          const pick = (at: number, sel: number[]): number[] | null => sel.length === need
            ? (assignEnergyToSlots(sel.map(i => enaCostColor(cardMap.get(pool[i]))), o.costColors!) ? sel : null)
            : pool.slice(at).reduce<number[] | null>((r, _, k) => r ?? pick(at + k + 1, [...sel, at + k]), null);
          const sel = pick(0, []);
          if (!sel) add('U16', `払えると出しているのに、エナでは払えない（${o.costColors!.join('')}）`);
          else { for (const i of sel) click(q(`[data-testid="optcost-energy-${i}"]`)); if (!pay() || pay()!.disabled) add('U12', '正しいエナを選んでも支払えない'); else { click(pay()); if (!answeredOnce()) add('U12', '支払いを押しても進まない'); } }
        }
        if (!inter.options.some(x => x.id === 'skip')) add('U10', '断る選択肢がデータに無いのに「スキップ」が出る');
        break;
      }
      if (!enabled.length) { add('U12', '押せるボタンが1つもない'); break; }
      if (inter.allowRepeat || inter.multiSelect) {
        for (let n = 0; n < inter.count; n++) click(all().filter(b => !b.disabled && /^(repeat-choice-(?!minus|confirm)|choose-multi-)/.test(b.dataset.testid ?? '') && !b.dataset.order)[0]);
        const ok = byText(/^決定/);
        if (!ok || ok.disabled) add('U12', `選んでも決定できない（${inter.count}個・押せる選択肢${inter.options.filter(o => o.available).length}）`);
        else { click(ok); if (!answeredOnce()) add('U12', '決定を押しても進まない'); }
      } else { click(enabled[0]); if (!answeredOnce()) add('U12', '選択肢を押しても進まない'); }
      break;
    }
    case 'LOOK_AND_REORDER': {
      for (let n = 0; n < (inter.trashUpTo ? 0 : inter.trashCount ?? 0); n++) click(all().find(b => b.textContent === 'トラッシュ' && !b.disabled));
      const ok = byText(/^決定/);
      if (!ok || ok.disabled) add('U12', '決定が押せない'); else { click(ok); if (!answeredOnce()) add('U12', '決定を押しても進まない'); }
      break;
    }
    case 'ALLOCATE_POWER': {
      for (let n = 0; n < 60; n++) click(q('[data-testid^="alloc-plus-"]:not([disabled])'));
      const ok = q('[data-testid="alloc-confirm"]');
      if (!ok || ok.disabled) add('U12', '割り振りを決定できない'); else { click(ok); if (!answeredOnce()) add('U12', '決定を押しても進まない'); }
      break;
    }
    case 'REARRANGE_SIGNI': {
      const mine = (inter.owner === 'self') === viewerIsOwner;
      if (inter.mode === 'swap') { click(enabled[0]); if (!answeredOnce()) add('U12', '選んでも進まない'); break; }
      if (inter.mode === 'swap_pair') { click(enabled[0]); click(enabled[1]); }
      else inter.signiNums.forEach((_, i) => click([...modal.querySelectorAll('[data-testid^="rearrange-zone-"]')].filter(b => b.getAttribute('data-testid') === `rearrange-zone-${i}`)[i]));
      const ok = byText(/確定$/);
      if (!ok || ok.disabled) add('U12', '確定が押せない'); else { click(ok); if (!answeredOnce()) add('U12', '確定を押しても進まない'); }
      if (inter.mode !== 'traps' && !text.includes(mine ? '自分の' : '相手の')) add('U2', '誰のシグニか書いていない');
      break;
    }
    case 'SELECT_ZONE': case 'SELECT_SIGNI_ZONE': case 'SELECT_VIRUS_ZONE': {
      const mine = (inter.owner === 'self') === viewerIsOwner;
      if (/相手のゾーンを/.test(text) === mine) add('U2', `誰のゾーンかの表示が逆（正しくは${mine ? '自分' : '相手'}）`);
      const b = enabled.find(x => !/終了/.test(x.textContent ?? ''));
      if (!b) add('U12', '選べるゾーンが1つもない'); else { click(b); if (!answeredOnce()) add('U12', 'ゾーンを押しても進まない'); }
      break;
    }
    case 'REVEAL_CARDS': click(byText(/^確認$/)); if (!answeredOnce()) add('U12', '確認を押しても進まない'); break;
  }
  return { text: text.slice(0, 400), findings: f };
}

export async function runPrompts() {
  const { packs, tokens } = await fetchCardCsvTexts();
  for (const csv of [...packs, tokens]) for (const r of csv ? Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data : []) {
    const id = r.CardNum?.trim();
    if (id && !cardMap.has(id)) cardMap.set(id, r as unknown as CardData);
  }
  document.body.innerHTML = '<div id="host"></div>';
  document.body.style.padding = '0';
  const host = document.getElementById('host')!;
  let last: { rec: Rec; viewer: string } | null = null;
  const render = (rec: Rec): UiResult => {
    const viewer = pendingRespondsOpponent(rec.pending) ? OTHER : OWNER;
    last = { rec, viewer };
    answered = [];
    const root = createRoot(host);
    const base = { effectId: rec.effectId, card: rec.card, type: rec.pending.type, viewer: viewer === OWNER ? '自' as const : '相' as const };
    try {
      flushSync(() => root.render(<Host rec={rec} viewer={viewer} />));
      const my = viewer === OWNER ? rec.own : rec.opp, op = viewer === OWNER ? rec.opp : rec.own;
      return { ...base, ...check(rec, host, my, op, viewer === OWNER) };
    } catch (e) {
      return { ...base, text: '', findings: [{ rule: 'U1', note: `表示中に例外：${(e as Error).message}` }] };
    } finally { flushSync(() => root.unmount()); }
  };
  Object.assign(window, {
    __promptUi: (lines: string[]) => lines.map(l => render(JSON.parse(l) as Rec)),
    /** 1件を出したままにする（スクリーンショット用） */
    __promptShow: (line: string) => { render(JSON.parse(line) as Rec); flushSync(() => createRoot(host).render(<Host rec={last!.rec} viewer={last!.viewer} />)); },
  });
}
