# gsi-dem-ts

国土地理院のPNG標高タイル（DEM）をデコードし、任意座標の標高および2点間の標高プロファイルを取得するゼロ依存TypeScriptライブラリです。

## インストール

```bash
npm install gsi-dem-ts
```

## 対応環境

- **Node.js**: 18 以上（グローバル `fetch` / `AbortController` 搭載環境、PNGデコーダは `decodePng` で注入）
- **ブラウザ**: モダンブラウザ（`fetch`, `createImageBitmap`, `OffscreenCanvas` または `HTMLCanvasElement` 対応）

## 特徴・デフォルト仕様

- **ランタイム依存ゼロ**: ブラウザ標準APIのみで動作（既定ブラウザデコーダ `decodePngInBrowser` は不透明な地理院PNGタイルを対象とし、`premultiplyAlpha: "none"`, `colorSpaceConversion: "none"` で読み取ります）
- **自動フォールバック**: デフォルトで最大4ソースを順次照会（`dem5a_png` z15 → `dem5b_png` z15 → `dem5c_png` z15 → `dem_png` z14）
- **キャッシュ・並列制御（クライアント単位）**:
  - `maxCacheEntries: 128`（LRUメモリキャッシュ、`404` 結果もキャッシュ）
  - `maxConcurrency: 4`（同時fetch数上限）
  - `timeoutMs: 15000`（個別タイルfetchの上限時間）
  - 同一タイルの進行中リクエストを重複排除
  - `clearCache()` はキャッシュと進行中マップをクリアしますが、すでに開始された通信自体は中断しません（旧通信の完了結果がクリア後のキャッシュへ混入しないよう世代管理します）
- **標高プロファイル仕様**:
  - サンプル数上限は `MAX_PROFILE_SAMPLES = 4096`（両端の始点・終点を含む点数）
  - 単位はすべてメートル（`m`）
  - `ascent` / `descent` は欠測（`null`）をスキップし、直前の有効標高との差分で積算します

## 使い方（ブラウザ）

```ts
import { createGsiDemClient } from "gsi-dem-ts";

const client = createGsiDemClient();

// 単一点の標高取得
const point = await client.getElevation([139.767125, 35.681236]);
console.log(point.elevation, point.source);

// 2点間の標高プロファイル取得
const profile = await client.getElevationProfile(
  [139.767125, 35.681236],
  [139.7705, 35.6828],
  { samples: 16 },
);
console.log(profile.totalDistance, profile.stats);
```

## 使い方（Node.js での `decodePng` 注入例）

Node.js 環境ではブラウザの `createImageBitmap` が存在しないため、`pngjs` などのPNGデコーダを `decodePng` として渡します（同期・非同期いずれの関数にも対応し、`Uint8Array` / `Buffer` もそのまま返却できます）。

```ts
import { PNG } from "pngjs";
import { createGsiDemClient, type PngDecoder } from "gsi-dem-ts";

const decodePng: PngDecoder = (buffer) => {
  const png = PNG.sync.read(Buffer.from(buffer));
  return {
    width: png.width,
    height: png.height,
    data: png.data,
  };
};

const client = createGsiDemClient({ decodePng });
const result = await client.getElevation([138.727363, 35.360626]);
console.log(result);
```

## オプション・API一覧

### `createGsiDemClient(options?)`

| オプション | 型 | デフォルト | 説明 |
| --- | --- | --- | --- |
| `sources` | `readonly DemSource[]` | `DEFAULT_DEM_SOURCES` | 照会する DEM データセットとズームレベルの優先順配列 |
| `baseUrl` | `string` | `"https://cyberjapandata.gsi.go.jp/xyz"` | 標高タイルのベース URL |
| `fetch` | `FetchLike` | `globalThis.fetch` | カスタム `fetch` 実装（ヘッダー付与やテスト用モック） |
| `decodePng` | `PngDecoder` | `decodePngInBrowser` | PNG バイナリを RGBA ピクセル配列へ変換するデコーダ |
| `maxCacheEntries` | `number` | `128` | LRU キャッシュの最大保持タイル数（`0` で無効化） |
| `maxConcurrency` | `number` | `4` | 同時に実行するタイル取得数の上限 |
| `timeoutMs` | `number` | `15000` | 1 タイルあたりの取得タイムアウト（ミリ秒） |

### クライアントメソッド

- `client.getElevation([lng, lat], options?)`: 単一点の標高を取得します（`options.signal` で `AbortSignal` 指定可）。
- `client.getElevationProfile(start, end, options?)`: 2点間の等間隔断面プロファイルを取得します（`options.samples`: デフォルト `32`・上限 `4096`、`options.signal`: `AbortSignal`）。
- `client.clearCache()`: クライアント内のキャッシュおよび進行中インデックスをクリアします。

### 純粋関数エクスポート

`decodeGsiDemRgb`、`readElevationFromTilePixels`、`lngLatToTilePixel`、`haversineDistance`、`sampleLinePoints`、`calculateProfileStats` も個別に関数としてエクスポートしています。

## カスタムヘッダー付与・Cloudflare Workers 利用時の注意

`fetch` オプションをラップすることで `User-Agent` やプロキシ認証ヘッダー等を付与できます。

```ts
const client = createGsiDemClient({
  decodePng,
  fetch: (url, init) =>
    fetch(url, {
      ...init,
      headers: { "User-Agent": "my-app/1.0" },
    }),
});
```

> **Cloudflare Workers 等での注意**: Workers 環境ではリクエストを跨いだ I/O オブジェクトや進行中 Promise の共有が禁止されているため、グローバルスコープでクライアントを使いまわさず、**リクエストハンドラ内でリクエスト単位に `createGsiDemClient()` を生成**してください。

## 国土地理院タイルの利用規約・出典表記について

本ライブラリはデフォルトで国土地理院が配信する地理院タイル（標高タイル）にアクセスします。利用にあたっては[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)および[地理院タイル一覧](https://maps.gsi.go.jp/development/ichiran.html)を遵守してください。

- **出典の記載例（データURL付き）**:
  - 「出典：国土地理院 地理院タイル（標高タイル）（https://maps.gsi.go.jp/development/ichiran.html#dem）」
- **標高プロファイル等を加工・公開する際の記載例**:
  - 「国土地理院の地理院タイル（標高タイル：https://maps.gsi.go.jp/development/ichiran.html#dem）を加工して作成」
- **過度なアクセスの禁止**: 短時間に大量のリクエストを送信しないよう、キャッシュや同時接続数制限（`maxConcurrency`）を適切に設定してご利用ください。

## 開発ステータス・メンテナンス方針

- 本パッケージは現在 `v0.x` の初期段階であり、`v1.0.0` 到達までは破壊的変更が入る可能性があります。
- [そらとち（Soratochi）](https://soratochi.com/) による個人メンテナンス・ベストエフォートでの運用です。
- バグ報告・改善提案は GitHub Issues、セキュリティに関する報告は GitHub Security Advisories（Private vulnerability reporting）をご利用ください。

## License

MIT License (c) 2026 soratochi
