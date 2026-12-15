# igo3d

Go (igo / baduk) on a 3D board, played against KataGo running entirely in your browser.
19×19, 13×13 and 9×9 boards. [日本語の説明は下にあります](#日本語)

![igo3d screenshot](docs/screenshot.png)

**Play online:** https://harukaappscreate.github.io/igo3d/

## Features

- **Strong AI in the browser.** KataGo's neural networks run on your GPU with WebGPU (ONNX Runtime Web), with a CPU fallback. No server, no install.
- **Human-like levels.** KataGo's Human SL network imitates players from 20 kyu to 9 dan, so beginners get a fair game.
- **Full-strength levels.** Pro (instant), Superhuman (1 s search) and Strongest (search for 1–30 s).
- **Japanese or Chinese rules**, komi, and 2–9 handicap stones.
- **Analysis mode.** Candidate moves with win rate and score, a territory estimate, and a win-rate graph across the game.
- **Hints, undo, pass, resign**, and end-of-game scoring with automatic dead-stone detection that you can correct by clicking.
- **Game records.** Open and save SGF. Opening a record evaluates every position to draw the graph.
- **A real-looking board.** Kaya-grain goban on gardenia legs, slate and shell stones, bowls with captured stones in the lids, a tatami room, and stone sounds. Every texture and sound is generated in code.
- **Japanese and English interface.**

## Requirements

- For GPU speed: Chrome or Edge 113+, Safari 26+, or Firefox 141+ (WebGPU). Other browsers fall back to the CPU, where the stronger levels are slow.
- First visit downloads about 110 MB of networks (the main network about 55 MB; the Human SL network about 55 MB, loaded only when a human-like level is chosen).

## Run it locally

You need [Node.js](https://nodejs.org/) 20 or newer.

```sh
npm install
npm run setup:model   # downloads the KataGo networks (~200 MB) and converts them for the browser
npm run dev           # then open http://localhost:5173
```

`npm test` runs the rules and record tests. `npm run build` writes a static site to `dist/`, and `npm run preview` serves it.

## AI levels

| Level | Network | How it plays |
|---|---|---|
| 20 kyu … 9 dan | Human SL (b18c384nbt-humanv0) | Picks a move the way a human of that rank tends to. The ranks are approximate. |
| Pro | kata1 b18c384nbt | Network policy only, no search. Already professional strength. |
| Superhuman | kata1 b18c384nbt | Tree search for 1 second. |
| Strongest | kata1 b18c384nbt | Tree search for the time set in Settings (1–30 s). |

## Rules and scoring

- **Japanese:** territory plus captures, komi 6.5 (0.5 with handicap). **Chinese:** stones plus territory, komi 7.5, and White receives one point per handicap stone.
- The game ends when both players pass. The AI then marks the stones it believes are dead. Click a group to toggle it, then accept the result.
- Ko is the simple ko rule; suicide is not allowed.

## How it works

```
src/
  core/      board (rules engine), game record, scoring, SGF, coordinates
  ai/        engine (main-thread API), worker (search + inference), mcts, levels
  ai/katago/ features (network inputs), model (ONNX Runtime), state (history for the network)
  render/    scene, board, stones, bowls, overlays, camera, picking, procedural textures
  audio/     synthesized stone sounds
  ui/        side panel, graph, dialogs, settings, translations (ja / en)
scripts/     model download and KataGo → ONNX conversion (no dependencies)
tools/       compare-with-katago.mjs: checks this app's outputs against the real KataGo
```

- `scripts/setup-models.mjs` downloads the networks and converts KataGo's `.bin.gz` format into ONNX with a small, dependency-free converter. Weights are stored as float16 to halve the download.
- The network inputs (stones, liberties, ko, history, ladders, pass-alive areas, komi and rules) are a JavaScript port of KataGo's own code. They were checked against a native KataGo build on random positions, including handicap games and both rule sets. Outputs matched to about 1e-6 with float32 weights and about 3e-4 with the shipped float16 weights.
- The search is a batched PUCT tree search with KataGo's default exploration and score-utility settings. It runs in a Web Worker so the 3D view never stalls.

## Publishing on GitHub Pages

The networks are not stored in the repository. The workflow in `.github/workflows/deploy.yml` downloads and converts them, then builds and publishes the site on every push to `main`.

## License and credits

igo3d is released under the [MIT License](LICENSE), © 2026 haruka_apps.

- **KataGo** by David J Wu ("lightvector") and contributors. Its neural networks are distributed under the [KataGo Neural Network License](https://katagotraining.org/network_license/); its source code, parts of which are ported here, is under the MIT License.
- **three.js** (MIT) and **ONNX Runtime Web** (MIT, by Microsoft).
- No external images, models or sounds are used.

Full texts are in [`public/licenses/`](public/licenses/) and in the app under *Credits*. See also [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## 日本語

ブラウザの中で KataGo と対局できる、3D の囲碁です。19路・13路・9路に対応しています。

**オンラインで遊ぶ：** https://harukaappscreate.github.io/igo3d/

### できること

- **ブラウザだけで強いAI。** KataGo のニューラルネットワークを WebGPU（ONNX Runtime Web）で GPU 上で動かします。GPU が使えない環境では CPU で動きます。サーバーもインストールも不要です。
- **人間らしい強さ。** KataGo の Human SL ネットワークで、20級から九段までの打ち方を再現します。初心者でも対局を楽しめます。
- **AI本来の強さ。** プロ級（即答）、超人級（1秒の読み）、最強（設定した秒数の読み）から選べます。
- **日本ルール・中国ルール**、コミ、置き石（2〜9子）。
- **検討モード。** 候補手と勝率・目数、地合いの推定、形勢グラフを表示します。
- **ヒント、待った、パス、投了。** 終局時は死に石を自動で判定し、クリックで修正できます。
- **棋譜（SGF）の読み書き。** 読み込んだ棋譜は全局面を評価してグラフにします。
- **本物らしい道具。** 榧（かや）風の足付き碁盤、那智黒・蛤風の碁石、アゲハマが入る碁笥のふた、畳の部屋、石音。質感も音もすべてプログラムで生成しています。
- **日本語・英語の切り替え。**

### 動作環境

- GPU で高速に動かすには Chrome / Edge 113 以降、Safari 26 以降、Firefox 141 以降（WebGPU）が必要です。それ以外のブラウザでは CPU で動き、強いレベルは時間がかかります。
- 初回はネットワークを約 110 MB ダウンロードします（メイン約 55 MB、人間らしいAI用 約 55 MB。後者は該当レベルを選んだときだけ読み込みます）。

### 手元で動かす

[Node.js](https://nodejs.org/) 20 以降が必要です。

```sh
npm install
npm run setup:model   # KataGo のネットワーク（約200MB）をダウンロードし、ブラウザ用に変換します
npm run dev           # ブラウザで http://localhost:5173 を開きます
```

### AI の強さ

| レベル | ネットワーク | 打ち方 |
|---|---|---|
| 20級〜九段 | Human SL（b18c384nbt-humanv0） | その段級位の人が打ちそうな手を選びます。段級位は目安です。 |
| プロ級 | kata1 b18c384nbt | 読みなしで、ネットワークの第一感で打ちます。それでもプロ級です。 |
| 超人級 | kata1 b18c384nbt | 1秒間の探索をして打ちます。 |
| 最強 | kata1 b18c384nbt | 設定した秒数（1〜30秒）の探索をして打ちます。 |

### ルールと終局

- **日本ルール：** 地とアゲハマで数えます。コミ6目半（置き碁は半目）。**中国ルール：** 石と地で数えます。コミ7目半。置き石1子ごとに白に1目加わります。
- 双方がパスすると終局です。AI が死に石を推定するので、違っていれば石をクリックして修正し、結果を確定してください。
- コウは通常のコウ（同形反復の禁止）で、自殺手は禁止です。

### GitHub Pages での公開

ネットワークはリポジトリに入れません。`main` に push するたびに GitHub Actions がネットワークのダウンロード・変換・ビルド・公開を行います。

### ライセンスとクレジット

igo3d は [MIT ライセンス](LICENSE)で公開しています。© 2026 haruka_apps

- **KataGo**（David J Wu 氏ほか）。ニューラルネットワークは [KataGo Neural Network License](https://katagotraining.org/network_license/) で配布されています。一部を JavaScript に移植したソースコードは MIT ライセンスです。
- **three.js**（MIT）、**ONNX Runtime Web**（MIT、Microsoft）。
- 外部の画像・3Dモデル・音声素材は使っていません。

ライセンス全文は [`public/licenses/`](public/licenses/) とアプリ内の「クレジット」にあります。
