# WixossReact

カードゲーム「WIXOSS」をブラウザで遊ぶための React アプリ（対人戦・CPU 戦・デッキ作成・観戦）。

- 起動：`npm install` → `npm run dev`
- 検査を全部回す：`npm run gates`
- 作業のルール：[CLAUDE.md](./CLAUDE.md)／計画：[docs/PLAN.md](./docs/PLAN.md)／文書の案内：[docs/README.md](./docs/README.md)

## フォルダ

| 場所 | 中身 |
|---|---|
| `src/screens/` | 画面。`deck/`＝デッキ作成の部品・`battle/`＝対戦（下の表） |
| `src/engine/` | カード効果を実行する本体 |
| `src/data/` | カードの文を効果データに変える処理・手書きの効果・設定用のデータ |
| `src/components/`・`hooks/`・`utils/`・`types/`・`config/` | 共通の部品・関数・型・設定 |
| `src/verify/` | 検査用の画面（`verify.html` から開く） |
| `public/data/` | カード CSV（`CardDatas/`）と効果データ（`effects_*.json`） |
| `scripts/` | 開発用の道具（下の表） |
| `docs/` | 文書 |
| `incoming-cards/` | 追加カードの CSV を置く場所 |
| `scratch/` | 作業用ファイル（git に入らない）。`decks/`＝書き出したデッキ・`reports/`＝バグ報告・`verify/`＝画面の画像・`faq/`＝公式FAQ・`synth*/` `swap/` `cpudecks*/`＝試作デッキ・`old/`＝古い一時ファイル |

### `src/screens/battle/`

| フォルダ | 中身 |
|---|---|
| `controller/` | 対戦の進行 |
| `cpu/` | CPU の判断 |
| `cost/` | コストの計算と支払い |
| `gate/` | 「使えるか・出せるか・アタックできるか」の判定 |
| `attack/` | アタック・ダメージ・ガード・ライフクラッシュ・ライフバースト |
| `phase/` | フェイズとターンの進み方 |
| `play/` | グロウ・レゾナ・ライズ・カットインなどカードを出す／使う処理 |
| `effects/` | 効果の待ち行列・遅れて発動する効果・続いている効果 |
| `rules/` | リミット超過・パワー0など、ルールによる処理 |
| `log/` | 対戦ログ |
| `ui/`・`modals/`・`hooks/` | 表示用の計算・窓・React の hook |

直下には、対戦全体にまたがるものと画面の部品（`.tsx`）だけを置く。

### `scripts/`

| フォルダ | 中身 |
|---|---|
| `test/` | `gates`・`golden`・`smoke`・`fuzz` |
| `census/` | `census:*` の計器 |
| `effects/` | 効果データの作成・逆翻訳・手修正の反映 |
| `cards/` | カード CSV・画像・FAQ の取り込み、並び順の生成 |
| `decks/` | デッキの書き出し・取り込み・自動作成 |
| `selfplay/` | CPU 同士の自己対戦と強さの計測 |
| `reports/` | バグ報告の取得と再現 |
| `browser/` | 実際の画面を動かす検証 |
| `audit/` | 効果の監査 |
| `archive/` | 使い終わったスクリプトの保管庫 |
