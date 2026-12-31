# YamaPlan

登山仲間との車移動を前提に、Geminiで募集・共有用の登山計画文を作る個人向け静的PWAです。ルート、交通費、駐車場、山岳情報は推定であり、実際の計画には必ず最新情報の確認が必要です。

## 使い方

1. `index.html` などの静的ファイル一式を HTTPS 対応の静的ホスティング（Cloudflare Pages など）に配置します。ビルド工程はありません。
2. Gemini API キーを用意し、アプリの設定に入力します。キーはそのブラウザーの `localStorage` に保存されます。履歴、生成記事、ログには保存しませんが、ブラウザーからAPIを呼ぶ方式なので、端末利用者や開発者ツールからキーを確認できる点に注意してください。
3. Google AI Studio の無料枠利用を想定し、Google Cloud 側で Generative Language API のみに制限し、独自ドメインから使う場合はHTTPリファラー制限を設定してください。無料枠の条件・制限は変更されることがあります。請求先を紐づけないプロジェクトでの利用を検討し、現在のGoogleの案内を確認してください。
4. 集合駅、山名、登山日を入力して生成します。出力は編集でき、各サービス向けに個別コピーできます。履歴はこのブラウザーの `localStorage` に最大30件保存されます。

## Geminiモデルの選択

モデル名を固定値で決め打ちしないため、初期状態では未選択です。APIキーを設定して「候補を取得」を押すと、Gemini API の `GET /v1beta/models` からそのキーで利用可能なモデル一覧を取得し、`generateContent` 対応モデルだけを候補に表示します。候補から選択するか、モデルIDを直接入力してください。APIのリソース名 `models/{model}` を入力した場合は `models/` を取り除いて生成APIに渡します。生成APIが404本文で後継モデルを案内した場合、アプリは許可形式のモデルIDだけを抽出します。後継モデルが現在のキーの候補に含まれる場合は、失敗した候補を外し、明示的に選択できるボタンを表示します。候補にない場合は選択ボタンを出さず、一覧の再取得を案内します。APIの生エラー本文やヘッダーは表示・記録しません。モデルの提供状況は変わります。

Googleの現行案内では、`gemini-2.5-flash` は非推奨とされ、置き換えモデルが案内されています。新しい既定IDは埋め込まず、利用者のAPIキーから取得した現行一覧を使ってください。

## 非公開利用の設定

本人限定の利用には、独自ドメインを Cloudflare Pages に割り当て、そのホスト名を Cloudflare Access で保護してください。Access のアプリケーション／ポリシーで本人の Google アカウント、または許可したメールアドレスへのワンタイムPIN（メールOTP）だけを許可し、未認証アクセスを拒否します。Pages の既定公開URLなど、保護していない別ホスト名が残らないように確認してください。Access の対象ホスト名とアプリのホスト名を一致させます。

このアプリにはアカウント機能やサーバー側認証はありません。個人情報（氏名・電話番号・住所）は入力しないでください。共有端末ではAPIキーと履歴がブラウザーに残るため、端末ロックを使い、利用後に必要に応じてサイトデータを消去してください。

## 運用上の注意

- Googleマップのリンクは検索・経路確認用です。登山口、駐車場、道路状況、距離、所要時間、高速料金は確定情報ではありません。出発前に公式情報や最新の地図で確認してください。
- 生成記事の末尾には「Googleマップ等で要確認」が付加されます。AIの装備・天候・山岳安全情報を安全判断の代わりにしないでください。
- Safari のサイトデータ消去、プライベートブラウズ、ストレージの整理で設定・履歴が失われることがあります。履歴JSONのエクスポート／復元機能はありません。必要な記事は別途コピーして保管するなど、JSONバックアップの方法を検討してください。
- Cloudflare Access の認証は Safari のホーム画面アプリでも再度求められることがあります。認証画面が表示されたらAccessで再認証してください。
- `sw.js` の `CACHE_NAME` はキャッシュ対象の画面・スクリプトを更新したときにバージョンを上げます。変更後は新しいService Workerが有効になるまで再読み込みし、古い画面が残る場合はSafariのサイトデータを確認してください。
- Service Worker とホーム画面追加には HTTPS が必要です（localhostを除く）。
- iPhone の Safari で保護済みの独自ドメインを開き、共有メニューから「ホーム画面に追加」を選びます。ホーム画面から起動するとスタンドアロン表示になります。

## 開発・確認

依存パッケージ、ビルドツールは不要です。コアのテストは Node.js の組み込みテストランナーで実行できます。ブラウザー上の `tests/browser-tests.html` は、ストレージ、入力検証、生成・コピー、履歴のDOM安全性、APIキー秘匿、APIエラー、PWA登録などをモックAPIで確認します（実際のGemini API接続は行いません）。

```sh
node --test tests/core.test.mjs
```

静的ホスティングまたはローカルHTTPサーバーで配信し、`/tests/browser-tests.html` を開くとブラウザーテストが実行されます。

Gemini仕様の参考:
- [ListModels API](https://ai.google.dev/api/models) — 利用可能なモデル、`baseModelId`、`supportedGenerationMethods`
- [ListModels REST endpoint](https://ai.google.dev/api/models#v1beta.models.list) — `GET /v1beta/models`
- [GenerateContent API](https://ai.google.dev/api/generate-content) — `POST /v1beta/models/{model}:generateContent`
- [Gemini 2.5 Flash model status](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash) — 非推奨モデルと移行案内
