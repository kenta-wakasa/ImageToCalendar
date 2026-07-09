# Snap2Cal (imageToCalendar)

ポスターや紙の書類を撮影すると、日時・タイトル・場所をローカルで読み取り、
Google カレンダーに予定として追加できるアプリ。

**iOS ネイティブ版**(`ImageToCalendar/`)と **Web 版**(`docs/`)の 2 実装がある。

## Web 版(サーバー不要)

**公開ページ: https://kenta-wakasa.github.io/ImageToCalendar/** (GitHub Pages / main ブランチの `/docs`)

静的ファイル 3 つ(`docs/index.html` + `app.js` + `styles.css`)だけで完結する Web アプリ。

- **OCR はブラウザ内で完結**: Tesseract.js(WASM)を日本語+英語モデルで実行。画像・テキストがアプリのサーバーに送信されることはない(そもそもサーバーが存在しない)。Tesseract.js 本体と言語データは初回に CDN から読み込まれる
- **カメラ**: `getUserMedia`(背面カメラ優先)。カメラ不可の環境ではファイル選択にフォールバック
- **カレンダー連携**: iOS 版と同じ `calendar.google.com/calendar/render?action=TEMPLATE` URL を新しいタブで開く

### 実行

カメラ利用には secure context(https または localhost)が必要。ローカルで試すには:

```bash
python3 -m http.server 8420 --directory docs
# → http://localhost:8420 をスマホまたは PC のブラウザで開く
```

スマホで使うには GitHub Pages / Netlify 等の静的ホスティングに `docs/` を置くだけでよい。

## iOS ネイティブ版

### ユーザー体験(iOS 版・Web 版 共通)

1. アプリを起動するとカメラが立ち上がる
2. ポスターや書類を撮影(またはフォトライブラリから選択)
3. 読み取った予定(タイトル・日時・場所)を確認・編集
4. 「Google カレンダーに追加」をタップ → 内容が入力済みの予定作成画面が開く

### 実装方針

- **OCR はローカル完結**: Apple の Vision framework(`VNRecognizeTextRequest`、日本語+英語)を使用。画像や文字情報が外部サーバーに送信されることはない
- **日時パースもローカル**: 「2026年7月20日」「7/25」「18:00〜20:30」「18時30分」などの日本語表記を正規表現で解析し、英語表記は `NSDataDetector` でフォールバック。年の記載がない場合は直近の未来日と解釈
- **カレンダー連携はディープリンク**: `https://calendar.google.com/calendar/render?action=TEMPLATE&...` を開くだけ。OAuth や API キーは不要で、Google カレンダーアプリがあればアプリが、なければブラウザが予定作成画面を開く

## プロジェクト構成

```
ImageToCalendar/
├── ImageToCalendarApp.swift        # エントリポイント
├── Models/
│   └── ExtractedEvent.swift        # イベントモデル + Google カレンダー URL 生成
├── Services/
│   ├── CameraService.swift         # AVFoundation カメラ制御
│   ├── OCRService.swift            # Vision OCR
│   └── EventParser.swift           # テキスト → イベント情報の抽出
└── Views/
    ├── ContentView.swift           # カメラ画面(メイン)
    ├── CameraPreview.swift         # カメラプレビュー
    └── EventEditView.swift         # 予定の確認・編集シート
```

## ビルド・実行

```bash
open ImageToCalendar.xcodeproj
```

Xcode で実機またはシミュレータを選んで Run(⌘R)。
シミュレータにはカメラがないため、左下のボタンからフォトライブラリの画像で試せる。
実機で動かす場合は Signing & Capabilities で開発チームを設定すること。

## 注意点

- 端末の暦設定が和暦でも Google カレンダー URL はグレゴリオ暦で生成される(対応済み)
- 予定作成画面での最終確定はユーザー操作(Google アカウントへのログインが必要)
