# Calibre Reader

Android 電子書閱讀 App，串接個人 Calibre-Web 書庫（OPDS），下載 EPUB 後離線閱讀。

主要特色：

- **直式排版**：預設繁體中文直式（由右至左翻頁），閱讀器工具列可切回橫式
- **音量鍵翻頁**：音量+ 上一頁、音量− 下一頁；工具列可反轉方向，離開閱讀器自動恢復音量功能
- 點按左右三分區翻頁、中央點按喚出工具列（目錄、字體、字級、紙色/米色/夜間主題）
- 使用 Google Fonts 繁體字型：LXGW WenKai TC（內文預設）、Noto Serif TC、Noto Sans TC
- 本機記住每本書的閱讀進度，離線可讀已下載書籍

## 系統需求

- 裝置：Android 8 以上（已在 Android 11 測試目標）
- 建置：Node.js 20+、**JDK 21**、Android SDK（compileSdk 37）

> Capacitor 9 需要以 JDK 21 啟動 Gradle（JDK 17 會建置失敗）。請將 `JAVA_HOME` 指向 JDK 21 再建置。

## 建置

```powershell
npm ci
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug
```

APK 產出於 `android/app/build/outputs/apk/debug/app-debug.apk`，複製到裝置後點選安裝（需允許「安裝未知來源應用程式」）。

### 正式版（release）

1. 準備簽章金鑰（只放本機，**不要提交**；遺失後就無法覆蓋更新已安裝的 App）：

   ```powershell
   keytool -genkeypair -v -keystore android/keystore/calibre-reader-release.p12 -storetype PKCS12 `
     -alias calibre-reader -keyalg RSA -keysize 2048 -validity 10000 `
     -dname "CN=Calibre Reader, C=TW"
   ```

2. 建立 `android/keystore.properties`（已 gitignore）：

   ```properties
   storeFile=keystore/calibre-reader-release.p12
   storePassword=<密碼>
   keyAlias=calibre-reader
   keyPassword=<密碼>
   ```

3. 建置：

   ```powershell
   npm run build
   npx cap sync android
   cd android
   .\gradlew.bat assembleRelease
   ```

   產出 `android/app/build/outputs/apk/release/app-release.apk`（R8 縮減、正式簽章）。
   版本號在 `android/app/build.gradle` 的 `versionName` / `versionCode`，兩者一起遞增；`package.json` 的 `version` 顯示在 App 設定頁。

> debug 版與 release 版簽章不同，無法互相覆蓋安裝；從 debug 版換到正式版需先解除安裝（App 內的設定與進度會清空）。

## 使用

1. 在「設定」填入 Calibre-Web 的 OPDS 網址（例如 `https://your-host.example/opds`）、使用者名稱與密碼，儲存後到書庫瀏覽下載。
2. 伺服器網址與憑證只存放在 App 本機，不會寫入程式碼或 Repo。
3. 下載完成的書籍會出現在書庫的「本機已下載」區，可離線開啟。

## 專案結構

```text
src/opds.ts       OPDS feed 解析與串接
src/download.ts   EPUB 下載與完整性驗證、快取
src/store.ts      設定與書籍索引（含閱讀進度）
src/reader.ts     foliate-js 閱讀器（直式注入 CSS、點按分頁、目錄）
src/volume.ts     音量鍵映射與原生外掛橋接
android/          Capacitor Android 專案與 VolumeKeys 原生外掛
tests/            單元測試（Vitest）
```

## 注意事項

- `testbook/`（本機驗證用 EPUB）已列入 `.gitignore`，不會進入 Repo。
- 需要裝置 WebView 具備現代瀏覽器核心（Chrome 97+ 對應的 JS 能力，foliate-js 使用 `findLastIndex` 等 API）；過舊且無法更新 WebView 的裝置可能無法啟動閱讀器。
- Google Fonts 需首次連網載入，離線時內文自動退回系統字型。

## License

MIT。閱讀器引擎 foliate-js 為 MIT License（含於 npm 依賴中）。
