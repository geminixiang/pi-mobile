<p align="center"><img src="assets/icon.svg" width="96" alt="pi mobile"></p>

<h1 align="center">pi mobile</h1>

<p align="center"><b>非官方的社群專案</b>：不是 <a href="https://pi.dev">pi</a> 官方產品，與 Earendil 沒有關聯，也沒有經過他們背書。</p>

<p align="center">AI agent 直接跑在你的手機上：<br>用你自己的模型 key，資料留在手機，程式碼在你自己的電腦上執行。</p>

<p align="center"><a href="https://github.com/geminixiang/pi-mobile/releases/latest/download/pi-mobile.apk"><img src="https://img.shields.io/badge/Android-%E4%B8%8B%E8%BC%89%E6%9C%80%E6%96%B0%20APK-3DDC84?style=for-the-badge&logo=android&logoColor=white" alt="Android：下載最新 APK"></a> <a href="https://testflight.apple.com/join/K8zP12T6"><img src="https://img.shields.io/badge/iOS-TestFlight%20%E5%8A%A0%E5%85%A5%E6%B8%AC%E8%A9%A6-0D96F6?style=for-the-badge&logo=apple&logoColor=white" alt="iOS：TestFlight 加入測試"></a></p>

<p align="center">
<img src="docs/screenshots/bots.png" width="200" alt="Bot 列表：每個 Bot 有自己的工作和自動化">
<img src="docs/screenshots/stock.png" width="200" alt="台股：分析台積電的走勢和籌碼">
<img src="docs/screenshots/automations.png" width="200" alt="自動化：定時、戴上耳機、收到通知、上車、拍了照片">
<img src="docs/screenshots/phone.png" width="200" alt="手機控制：睡前調暗螢幕、開勿擾、設鬧鐘，早上再關掉並查天氣">
</p>

- **幾個長期的 Bot**：每個 Bot 有自己的名字、工作說明、記憶、自動化，和一條一直延續的對話，太長時自動壓縮。
- **Agent 在手機上跑**：對話和執行狀態存在手機上。鎖屏、切到背景都會繼續跑，app 被系統清掉後也會接著跑。
- **模型用你自己的 key**：透過 pi-ai 接 OpenAI、Anthropic、Gemini、OpenRouter、xAI、DeepSeek 等供應商，也能接任何 OpenAI 或 Anthropic 相容的端點（自架 gateway、Ollama）；可以同時用好幾家。OpenAI 也可以直接用 ChatGPT 訂閱登入。
- **手機的能力**：天氣、附近的店家、行事曆、通知、鬧鐘、語音、記帳用的 SQLite 資料庫……都是工具，每個 Bot 可以分別開關。
- **連接服務（MCP）**：從精選清單一鍵連接 Notion、Linear、Todoist、Stripe、Sentry 等服務，登入在瀏覽器完成。
- **交給你的電腦**：在 tailnet 上的 Mac、Linux 或 Windows 跑一行指令，Bot 就能直接操作它，或在它的容器裡工作。
- **憑證只在手機上**：GitHub、雲端的憑證不進 sandbox，也不存在電腦上。Bot 做事不會先問你，請只給它你放心讓它用的權限。

> 這是個人專案，還在早期。它會用你的帳號做事，請先讀[安全模型](docs/security.md)。

## 開始使用

1. **安裝**：點上面的 Android 徽章下載 `pi-mobile.apk`（永遠指向最新版），或從[最新的 release](https://github.com/geminixiang/pi-mobile/releases/latest) 下載 `pi-mobile-<版本>.apk` 安裝。需要 Android 16 以上的 arm64 手機。之後有新版時，設定頁最下面會出現「更新到 <版本>」，按一下就會下載並交給 Android 安裝；第一次 Android 會要你允許 Pi 安裝應用程式，允許後回來再按一次。iPhone（iOS 26 以上）先裝 TestFlight，再點[公開測試連結](https://testflight.apple.com/join/K8zP12T6)加入，名額 100 人；新版由 TestFlight 更新。
2. **加入模型供應商**：第一次打開時，選一家供應商填上 API key，或填自訂端點的網址。到這一步就能聊天。
   - 自訂端點在自己的電腦上（例如 CLIProxyAPI）時，在那台電腦用 Tailscale Serve 給它一個 https 網址，手機填 `https://<電腦>.<tailnet>.ts.net:8318`：
     ```sh
     tailscale serve --bg --https=8318 http://127.0.0.1:8317
     ```
     tailnet 後台要開 MagicDNS 和 HTTPS 憑證。直接填 `http://` 也能用，但 iPhone、iPad 上只能填 Tailscale 名稱，不能填 IP。
3. **（選用）把你的電腦交給 pi**：在 Mac 或 Linux 上（要裝好 Tailscale，手機也登入同一個帳號）執行下面這行，再到手機的設定 › 電腦輸入它印出的名稱和配對碼。之後更新也是同一行。
   ```sh
   curl -fsSL https://github.com/geminixiang/pi-mobile/releases/latest/download/install.sh | sh
   ```
   Windows 在 PowerShell 執行：
   ```powershell
   iex ([Text.Encoding]::UTF8.GetString((iwr -useb https://github.com/geminixiang/pi-mobile/releases/latest/download/install.ps1).Content))
   ```
4. **（選用）** 在設定裡連接 GitHub、雲端帳號、MCP 服務。
5. **背景執行**：在設定 › 手機 › 背景執行允許通知，並讓 app 不受電池最佳化限制。

## 文件

- [功能細節](docs/features.md)：Bot、記憶、自動化、工具、工作區、操作手勢
- [工具與 context](docs/tools.md)：工具怎麼交給模型（程式模式為主）、MCP 服務市集、新工具上線前的量測
- [架構](docs/architecture.md)：手機與 sandbox 怎麼連、憑證與 egress proxy、專案結構
- [開發](docs/development.md)：從原始碼建置、安裝 sandbox 主機、測試
- [安全模型與已知限制](docs/security.md)
- 設計文件：[自動化](docs/design/triggers.md)、[把電腦交給 pi](docs/design/computer-host.md)

## 關於這個專案

pi mobile 是非官方的社群專案，與 [pi](https://pi.dev) 的開發者 Earendil 沒有任何關聯。它使用 npm 上公開發布的 pi 套件（`@earendil-works/pi-durable`、`pi-ai`、`pi-env`、`pi-mcp`、`pi-codemode`、`chord`）。問題和建議請開在這個 repo，不要回報給 pi 官方。App 圖示沿用 pi 標誌的像素形狀，改用 pi.dev 網站的配色，以示致敬。

## 授權

[MIT](LICENSE)。
