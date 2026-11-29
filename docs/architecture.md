# 架構


```
┌──────────────── 手機 (Capacitor WebView) ────────────────┐
│ React UI                                                  │
│ pi-durable harness ── IndexedDB（對話、執行狀態）           │
│   ├─ 模型、web_search ───── HTTPS ──▶ 模型供應商（pi-ai）   │
│   ├─ github_api、web_fetch ─ HTTPS ──▶ 網路                 │
│   ├─ code mode ──────────── Web Worker（QuickJS）           │
│   └─ coding tools ──── 手機上的 Bot 資料夾，或 WebSocket ─┐  │
│ AgentService（前景服務，背景執行）                          │  │
└────────────────────────────────────────────────────────────┼──┘
                                                 Tailscale │
┌──────────── 你的電腦（macOS、Linux、Windows）─────────────────────────┼──┐
│ pi-mobile serve：只聽 Tailscale 位址，只接受同一個使用者    ◀┘  │
│   ├─ 直接：pi-env serve，以你的帳號、從家目錄                    │
│   └─ 容器：docker exec ─▶ pim-main：pi-env serve，/workspace/<bot>│
│              bridge.py ◀── pi-mobile-egress（mitmproxy）          │
│              只攔 GitHub、Google、Cloudflare、Azure，               │
│              向手機要 token                                       │
└───────────────────────────────────────────────────────────────────┘
```

**為什麼 agent 跑在手機上？** 對話和金鑰都只在手機上，不需要一直開著的伺服器，換 sandbox 主機也不影響對話紀錄。

**為什麼用 Capacitor？** WebView 是 pi-ai 正式支援的瀏覽器環境，串流和 WASM 都能直接用。

### 手機上的 Linux（Android，原型：分支 `linux-env`）

Android 上，手機 Bot 的 `read`、`write`、`edit`、`bash` 跑在 pi-linux 的 Alpine Linux（aarch64）裡；工具和工具組都沒變，iOS 照舊是原生資料夾加 just-bash（iOS 不能執行下載的程式）。

- **一個接縫**：`PhoneApp`（`src/agent/platform.ts`）管手機資料夾的一切：工具用的 `folder`、檔案檢視的 `workspace`、提示的 `describe`、清掃的 `folders`、刪 Bot 的 `removeFolder`。`src/app/capacitor.ts` 有 `Linux` 外掛就給 `linuxPhone`（`src/agent/sandbox/linux.ts`），沒有就給 `builtinPhone`（`src/agent/files/phone.ts`）。Linux 開不起來時操作照實失敗，不改用 just-bash。
- **pi-env 在 guest 裡**：手機把 Linux 當成一台本機的容器：APK 本來就附的 `pi-env-linux-arm64` 在 guest 裡跑 `pi-env serve`，TS 這邊是電腦用的同一條路（`OpenDaemon` → `PhoneConnection` → `RemoteExecutionEnv`），檔案和指令的語意都是 pi-env 的。原生只搬位元組：`Linux.open`、`write`、`close` 和 `data`、`closed` 事件（`src/plugins/linux.ts`）。
- **前景在主程序，背景在 `:linux`**（2026-11-30，換掉前景時的當機隔離換速度；S24 上 top-app 比 `:linux` 快：go build −47%、Python −41%、bc −28%）：跑 Linux 的是 `linux/LinuxHost.kt`（instance、egress、跑著的 pi-env），它和程序無關；`:linux` 程序裡的 `LinuxService` 只是 Messenger 轉接，主程序裡的 `LinuxPlugin` 需要時自己開一個。每個 session 開的時候由 `LinuxPlugin` 決定在哪一邊（`linux/Hosting.kt`，唯一的選擇點）：有 session 還在某一邊跑就跟著那一邊，否則 pi 在前景（`TriggersPlugin.inFront`）就在主程序，不在就在 `:linux`；跑著的 session 不搬，pi 跑到一半被切到背景，那個指令留在主程序跑完。兩個程序用同一個 store（`filesDir/linux/store`），pi-linux 對它下 `flock`，第二個打開的人會失敗，第一次安裝又在鎖之外做，所以「同一時間只有一邊開著」由選擇規則保證：每一邊都先關 instance 再回報最後一個 session 結束（`EXITED`、`FAILED`），主程序看到某一邊沒有 session 時，那一邊的 store 已經關好。在 `:linux` 跑時：每個 session 傳一對 pipe，stderr 和核心記錄在 `:linux` 自己讀進 logcat；`:linux` 沒有自己的前景服務或 wake lock，靠主程序回合中的 `AgentService`；翻譯器出錯只帶走 `:linux`，那次工具回「pi-env connection lost … outcome unknown」。在主程序跑時：翻譯器出錯帶走整個 pi，重開後回合接著跑，那個工具回「Tool bash was interrupted」，要不要重跑由模型判斷（模擬器實測兩次），store 下次打開時由 journal 恢復。主程序死掉時 `:linux` 關掉 instance，guest 裡的工作一起結束（模擬器量到：同一秒內）。沒有 held session。
- **每個操作一個 session，做完就關**：一個操作和它開著的 reader、watcher 結束時關掉 pi-env、`:linux` 關掉 instance；同一個 task 裡接連的呼叫（`absolutePath` → `fileInfo` → 讀檔）在下一輪事件迴圈前接上同一個 session。`Connection.close` 是永久的，下一個操作開新的。量到（S24，經過外掛和 bridge，pi 在前景）：冷啟動（`:linux` 不在）中位數約 135 ms、熱約 75 ms、同一 session 的下一個指令 8 ms。回合之間什麼都不跑（模擬器：`:linux` 60 秒 0 tick、沒有 instance、wake lock 已放）。
- **資料放哪裡**：一個 store（`filesDir/linux/store`）給所有 Bot，Bot 的資料夾是 `/workspace/<資料夾>`，套件和 `/root` 底下的快取共用；`/tmp` 是記憶體裡的 TmpFs，操作結束後可能清空。指令溢出的完整輸出搬到 `/var/tmp/pi-output`，每天第一次用到 Linux 時刪掉超過一天的；同一次也刪掉 14 天沒動過的可重建快取（`/root/.cache/go-build`、`.cache/pip`、`.npm/_cacache`、`.cache/pnpm`），Go 的模組（`/root/go/pkg/mod`）和裝好的套件不動，刪掉多少寫一行 `linux.tidied`。既有 Bot 的舊手機資料夾在第一次用到時複製進來：先放 `/var/lib/pi-mobile/staging/`、逐檔比對 SHA-256、改名到 `/workspace`、寫 `imported/<資料夾>`；舊資料夾不動，之後也不覆蓋 Linux 裡的修改。以前的回答和檔案卡片裡的絕對路徑（`/report.html`）指的是舊的資料夾：檔案檢視（`Workspace.read`、`bytes`）找不到這種路徑、而且這個 Bot 的資料夾是搬進來的（`imported/` 標記不是「nothing imported」）時，改到 `/workspace/<資料夾>/` 底下找，其他 Bot 和存在的路徑照舊。刪 Bot 時 Linux 的資料夾、標記、staging 和舊資料夾一起刪；被中斷的 staging 和孤兒標記由 `folders()` 列給清掃。
- **提示**：`describe` 告訴模型它在 Alpine、`apk add` 自己裝、每個 bash 呼叫都是乾淨的開始（不能留伺服器或背景工作）、長指令不設 timeout、沒有 GitHub 登入（只能 clone 公開 repo）、以前的 `/notes.md` 現在在資料夾裡。
- **GitHub 用使用者的身分，token 不進 guest**：跟電腦上的容器同一個做法，只是 egress 在 `:linux` 裡（`linux/EgressProxy.kt`）。guest 的環境只有假的東西：`HTTPS_PROXY=http://pi:<密語>@127.0.0.1:<port>`、`GH_TOKEN=injected-by-pi-linux`、指向 `/etc/ssl/certs/ca-certificates.crt` 的 CA 變數（`linux/Egress.kt`）。proxy 沒有密語就回 407（手機上別的 app 也連得到 loopback）；`sandbox/egress/github-hosts.json` 列的 GitHub 主機在 proxy 解開 TLS，拿掉 guest 給的 `Authorization`、換上真的 token，其他主機原封不動轉過去。連不上的主機（例如手機的 DNS 壞了）先回 502 和原因，不先說「已連線」；`GET https://…` 這種不走 CONNECT 的請求（busybox `wget`）回 400，說要用 CONNECT（curl、git）。token 的主人還是 `Workplaces.network.githubToken`：Bot 的操作開 session 時帶著（`Linux.open({ token, github })`，沒有 token 是空字串、照匿名送、GitHub 的 401 自己說話），背景的操作不帶、不改；`:linux` 只放在記憶體、隨 instance 關掉。leaf 憑證由 pi Linux CA 簽，CA 的私鑰在 AndroidKeyStore 拿不出來，憑證本身（公開的）存 `filesDir/linux/ca.pem`、一個 instance 第一次有 GitHub 的 CONNECT 時才檢查並補進 guest 的 bundle（`/bin/sh` 跑一次，已經有就不改）。KeyStore 的 CA、根憑證和各主機的 leaf 一個 `:linux` 程序只載一次（`LeafCertificates`），開 instance 只多綁一個 loopback port。proxy 跟 instance 同生共死，沒有 Linux 工作時什麼都不聽。
- **量到的成本**：第一次安裝 rootfs 和 pi-env 0.57 s（S24）；`apk add go git` 約 29 s、下載約 123 MiB、磁碟多 361 MB；同一個 CPU 工作在背景比在前景慢 1.3 倍（S24，`:linux` 在背景時多半在小核）；冷的 `go test` 一個中型 Go repo 約 2 分鐘、`:linux` PSS 峰值 914 MB（模擬器，guest 記憶體上限 `MemTotal/8`）。
- **還沒量的**：S24 上螢幕關著的真實回合、Doze（有沒有電池豁免）、背景回合的 cpuset 和溫度、一次工作的耗電。
- **建置**：只有 `-PpiLinux=true` 時才帶 Linux，用 `android/pi-linux.json` 釘住的 pi-linux release（下載到快取、核對 SHA-256）；`PI_LINUX_DIR` 是開發時的本機成品。`android/app/pi-linux.gradle` 核對格式、ABI、JNI 類別和每個檔案的大小與 SHA-256，少一個、多一個或對不上都停下；沒打開時不下載、app 跟 main 一樣。原型和日常的 app 並存安裝：`scripts/build-linux-side.sh`（`dev.geminixiang.pimobile.linux`、「pi Linux」）。

### 電腦

pi-env 的 `Connection` 只會用 `spawn` 啟動子行程，WebView 做不到。手機直接用 pi-env 的 `Connection` 和 `RemoteExecutionEnv`（2026-10-26 起，取代原本的移植版 `StreamConnection`）：`node:child_process` 換成 `src/shims/node-child-process.ts`，它的 `spawn` 交給 `src/agent/sandbox/phone-connection.ts` 開 WebSocket，回傳一個像子行程的物件。那個物件只把完整的 frame 交給 pi-env；連線斷掉、電腦還保留著 daemon 時，它每 5 秒替 daemon 送一個 ping，pi-env 才不會在 30 秒沒收到東西時把連線拆掉。連線看似正常卻 20 秒沒有任何訊息時（daemon 每 5 秒會 ping），由 `ResumableSocket` 主動重接。`PhoneConnection`（`Connection` 的子類別）只多做兩件事：驗證 hello（不對就結束這條連線），以及在連線中斷的錯誤上寫明請求是「送出前就斷了」還是「已送出、結果不明」。pi-env 的 `Connection` 會對 `setInterval` 的回傳值呼叫 `unref()`，WebView 的計時器沒有這個方法，`vite-plugins/pi-env.ts` 在打包時拿掉那一行，`test/pi-env-patches.ts` 確認 pi-env 升級後那一行還在。

Node 內建模組在 bundle 裡只有 `vite.config.ts` 的 alias 列出的那幾個有 shim（`src/shims/`）。其他的 Vite 會留在 bundle 外：build 照樣成功，只多一行警告，要到手機上第一次呼叫才出錯（2026-11-05，pi-env 開始用 `node:util`，電腦啟動失敗時看不到錯誤）。所以 `test/bundle.ts`（`npm run check`）每次都在記憶體裡打包一次（約 3 秒）：打包失敗，或有 builtin 被留在外面卻不在它的 `NEVER_RUN` 清單（每一項寫明為什麼 WebView 走不到）裡，就失敗。CI 只跑 `npm run check`，在這之前 main 可以是綠的卻打包不起來（2026-10-24 的 `styles.css`）。

**把電腦交給 pi**（設定 › 電腦）：
- 電腦上執行一次 `host/install.sh`，裝好常駐的 `pi-mobile serve`（`host/main.go`）。
- 它只聽這台電腦的 Tailscale 位址，用 `tailscale whois` 確認來的是同一個 Tailscale 使用者的另一台裝置，再比對配對時發的金鑰；不用 SSH。見 [design/computer-host.md](design/computer-host.md)。
- 手機只要輸入電腦名稱。第一次連線時，手機把對應平台的 pi-env 上傳過去。

每個 Bot 在面板裡選一台電腦，以及它在那裡的工作方式：
- **直接**：從家目錄直接操作這台電腦，不另開資料夾；刪 Bot 不會刪電腦上的檔案。
- **容器**：電腦上有 docker、podman 或 nerdctl 時才有。手機透過電腦上的 pi-mobile 的 `/exec` 驅動容器引擎：建好 image，所有 Bot 共用 `pim-main`，各自一個資料夾。egress proxy 透過另一條 `/exec` 通道上的 `bridge.py` 向手機要 token，所以憑證只在手機上。

沒選過電腦的 Bot 跟著設定 › 電腦的預設，預設是手機；配對電腦不會改預設，要在設定裡自己選。配對後自動改成電腦的直接模式時，新 Bot 一建好就能在電腦帳號下讀寫整個家目錄（2026-10-29 測 qwen3.6 時，它在家目錄寫檔、跑 `find /`、grep 整個家目錄）。選過的電腦後來從設定移除（或那台電腦不再有容器），Bot 不會改到別台電腦或手機：它沒有執行環境，`read`、`write`、`edit`、`bash` 回錯誤，提示裡也告訴模型原因，其他工具照常；面板顯示「已移除的電腦」（就算一台電腦都不剩也會顯示選單），直到重新選一台。不同電腦的權限範圍不同，原本在容器裡的指令不能默默改在電腦帳號下執行。

設計見 [design/computer-host.md](design/computer-host.md)。

### 憑證與 egress proxy

每個 sandbox 的 HTTP(S) 流量都經過 `pi-mobile-egress`（mitmproxy + `sandbox/egress/credentials.py`）。它只攔下表裡的主機，其他網站（pip、npm、apt）直接放行、不解密。Proxy 的 CA 在容器第一次連線時裝進去。

| | GitHub | Google Cloud | Cloudflare | Azure |
|---|---|---|---|---|
| 攔截的主機 | `github.com`、`api.github.com`、`uploads.github.com`、`raw.githubusercontent.com` | `*.googleapis.com` | `api.cloudflare.com` | `management.azure.com`、`graph.microsoft.com`、`*.vault.azure.net`、Storage |
| 容器裡的佔位 | `GH_TOKEN` | `gcloud` 的 `auth/access_token_file` | `CLOUDFLARE_API_TOKEN`（`cf`、`wrangler` 都用它） | `az login --identity`：bridge 扮演 managed identity 端點，發格式正確、沒有效力的 JWT |
| 登入方式 | 貼 fine-grained token | App 內 Google 登入，或貼 service account 金鑰 | App 內 Cloudflare 登入（`cf` 的 device flow），或貼 API token | App 內 Microsoft device code（az 的公開 client），代碼自動複製 |
| 真的憑證在哪 | 手機 Keystore；proxy 每次需要時透過 bridge 向手機要，不留在電腦上 | 長期憑證**只在手機上**；proxy 需要時請手機換一個短效 access token | 同 Google Cloud；refresh token 每次換新都會寫回 Keystore | 同 Cloudflare；每個 Azure 資源（ARM、Graph、Key Vault、Storage）各換一個 token |

Sandbox 裡設了 `NODE_USE_ENV_PROXY=1`：Node 26 內建的 `fetch` 預設不走 `HTTPS_PROXY`，不設的話 `cf` 這類工具會繞過 proxy。

讀取和寫入都直接帶上憑證，不會先問。手機沒連上時，GitHub 的請求不帶憑證送出，其他服務回 `pi mobile: 手機沒有連上…`。

**登入用的 OAuth client**：Google、Cloudflare、Azure 的 app 內登入，借用的是各家官方 CLI 公開發布的 client（`gcloud auth application-default login`、`cf auth login`、`az login` 用的同一組），所以同意頁上顯示的是那些 CLI 的名稱。這讓你不用自己去各家註冊 OAuth app；代價是哪天供應商限制這些 client，登入就可能失效。

### 網路會一直換

手機的網路一直在換：Wi‑Fi、行動網路、換 SIM、Tailscale 斷線。做法照 Android 和 iOS 的標準公式，不自己發明規則：

1. **直接送，不預檢**：有網路就送，不先「試連一下」。Apple 的建議是讓連線自己判斷，因為它也處理 VPN 和代理（[Apple Developer Forums](https://developer.apple.com/forums/thread/832216)）。
2. **系統說沒網路，就等它回來**：像 iOS 的 `waitsForConnectivity`。模型請求經過 `waitingForNetwork`，沒網路時不送、不花重試次數；網路一回來就送。進行中的回答在網路斷掉時當場失敗（系統的 HTTP 也是這樣，iOS 回 `NSURLErrorNetworkConnectionLost`），交給重試，重試又會先等網路。電腦連線（`resumable-socket.ts`）沒網路時不重試，顯示「等網路中」。等待時不跑計時器，所以不耗電。
3. **閒置逾時**：開始出字後 60 秒沒有任何東西就放棄這次連線，跟 iOS `timeoutIntervalForRequest` 的預設一樣。第一個字之前不計時，因為模型可以想很久。
4. **手機有網路、模型那頭連不上，也是等**：請求在收到任何東西之前就失敗，錯誤又是連線類的（`Connection error.`、`Failed to fetch`、`Load failed`、`fetch failed`），就把這個 provider 記成連不上（`src/net/reach.ts`），不花重試次數，等它回來再送同一個請求。連不上時對 provider 的網址送 `HEAD`，2、4、8 秒後，之後每 15 秒一次，網路一變就馬上試；有任何回應就算連得上。探測說連得上、請求卻連續 4 次沒送到，就照常報錯，不會無限等。2026-11-13 的案例：模型 provider 在 Tailscale 裡，Tailscale 關了 11 分鐘，舊的做法重試 5 次後放棄，要使用者打 Continue。畫面上，標題列的模型名稱換成「連不上模型 · 14:02 起」，點開是右側欄的連線圖，顯示 pi 到模型和電腦的連線，對話裡一行「連不上模型，連回來會自動繼續」，接回後變成「已接回」（`src/app/bots/Links.tsx`）。
5. 連線圖的動畫和速率使用 `src/net/traffic.ts`，每條連線一個 `Traffic`（模型以 provider、電腦以位址為鍵），記最近一秒的位元組，回報每秒的速率。模型的量在 `network.ts` 包住 provider 串流的地方，算每個 delta（文字、思考、工具參數）的 UTF-8 位元組，不是線上的位元組：SSE 的框和 HTTP 標頭看不到，送出的請求也看不到，所以模型只有 ↓。電腦的量在 `ResumableSocket` 打開的每條 WebSocket 上，收和送都算，重新接上後補送的也算，所以同一台電腦上的 pi-env、指令和 MCP 加在一起。有位元組時每半秒重算一次，最後一個位元組過了一秒就歸零、停掉計時器；側欄關著時不訂閱，流動的動畫也停。
6. **有網路卻失敗，才退避重試**：模型 `MODEL_RETRY` 5 次、每次最多等 30 秒（`src/agent/retry.ts`）；電腦連線 1–15 秒退避，只算有網路的時間，4.5 分鐘放棄。網路回來或回到前景時，退避歸零、立刻再試。

為什麼要這些，以及它們在哪：

- 網路狀態只讀 `src/net/network.ts` 的 `deviceNetwork`。它聽 `@capacitor/network`、瀏覽器的 `online`／`offline` 和回到前景（`visibilitychange`）。
- **VPN 不等於有網路**：開著 Tailscale 時，預設網路是 VPN。Wi‑Fi 和行動數據都關了，`@capacitor/network` 仍說有網路；進行中的連線也不會被系統切斷，只會靜靜卡住，`fetch` 不報錯（2026-11-04 在 S24 上量到：Wi‑Fi 回來 5 分鐘了，回答還是沒動）。所以 Android 上收到它的通知後，改問 `System.network`（`SystemPlugin.kt`）：VPN 以外還有沒有通過驗證、能上網的網路。iOS 照舊用外掛的狀態。
- **重試留下的失敗嘗試**：pi-durable 把每次失敗的嘗試存成一則回答。後面有重試接著的，對話裡只顯示一行「網路斷了，重新回答」（不是網路造成的，就寫「重新回答：錯誤訊息」），半截的字不顯示；重試用完仍失敗的那一則照常顯示錯誤。
- **送給自訂端點的請求用 gzip 壓縮**：每一步都要重送整段對話（2026-11-26 在 S24 量到一個排程 Bot 每次約 235k tokens，行動數據上傳 43.7 MB／1 h 48 min，電量 84% 花在行動網路）。所以 `src/net/gzip.ts` 對每個網址先送兩個未知模型名稱的小請求（一個壓縮、一個不壓縮），兩個回的錯誤都提到這個名稱且狀態碼相同，才算這個端點讀得懂 gzip，之後才壓縮；讀不懂、或擋下 `Content-Encoding` 的端點照舊不壓縮。這個判斷只存在記憶體裡，因為同一個位址上的閘道可能換版本；app 重開後再問一次。CLIProxyAPI 8.1.3 讀得懂，文字約壓到 1/3（2026-11-26 實測）。
- **電腦說了算**：電腦握住斷線的 session 15 分鐘（`host/held.go` 的 `holdFor`），或輸出超過 8 MB 才放手；手機接回時電腦若已放手，會回 `no such session`，手機照實告訴使用者，不靜靜結束。
- **手機送到電腦的指令，電腦都做完**：`HostCommands.exec` 一律帶 session（`/exec?session=…`），電腦把指令握在 `held.go` 裡。斷線時指令照跑，手機接回後拿到後續的輸出和結束碼。沒有 session 的 `/exec` 一斷線就殺掉整個 process group：如果請 agent 貼上後按 Enter，它會停在貼上，電腦畫面的一串步驟會停在一半，模型看到失敗再做一次就重複了（2026-11-10 在 Mac 上用真的 Rex、pi 和 TextEdit 量到）。只有 pi-env 的 session 帶 heartbeat，因為那是寫進 stdin 的，一般指令和電腦上的 MCP 讀到會出錯。
- **還沒處理的**：手機上的 MCP 工具呼叫和一般網路工具（天氣、搜尋）斷線就失敗，不重試。指令剛結束、電腦以為手機還連著時斷線，電腦已經放手，手機接回會拿不到結束碼；`tell_agent` 和 `answer_agent` 這時說「不確定有沒有送到，先 `read_agent`」。

## 程式碼看不出來的原因

程式碼不寫註解（見 AGENTS.md）；唯一的例外是一兩行的 `// why: …`，寫程式表達不出、讀的人也猜不到的限制。超過一兩行、或牽涉幾個檔案的外部原因，記在這裡。

**儲存**
- 對話存在 WebView 的 IndexedDB。2026-10-22 在模擬器量過 SQLite（`@capacitor-community/sqlite`）：啟動要 73 次 bridge 呼叫，約 2 秒（2.1–6.2 秒）才看到對話；IndexedDB 是 0.6 秒。
- `IndexedDbStorage` 只能有一個擁有者，所以用 Web Lock 擋住第二個 WebView（數位助理以前會開一個）。reload 時舊頁面走了才放鎖，新頁面最多等 5 秒。

**診斷**
- `pi-mobile-base/log` 除了寫 console，還留最近 2000 行在記憶體（含時間、已遮蔽 token 樣式的字串）。Android 上每行也交給原生端追加到 `device.log`（`DeviceLog`，上限 1 MB），所以頁面卡死或渲染程序被重開時，之前的紀錄還在；看門狗重開時也會寫一筆。工具開始和結束各記一行，卡住時看得出在哪個工具。設定頁最下面「分享診斷記錄」把它存成 `.jsonl` 走分享表。正式版關閉 WebView 偵錯，這是正式版唯一拿得到 JS 端證據的路。主執行緒每 250 ms 心跳一次，前景時間隔超過 500 ms 記一筆 `ui.stall`；頁面在背景被 Chromium 凍結的那一段不算。

**Runtime 的生命週期**
- 改設定先問 `AgentRuntime.apply(next)`。runtime 邊跑邊讀的設定（預設模型、思考程度、壓縮門檻、電腦清單、配對金鑰、預設電腦、搜尋引擎）就地生效：沒變的電腦連線留著，進行中的回合不受影響；壓縮門檻換掉的是 `Harness` 每次請求時讀的 `models`。其他設定（供應商與金鑰、雲端憑證、GitHub token、行事曆範圍）在開 `Harness` 時就裝進了 extension，`apply` 回 `needs_restart`，`src/app/session.ts` 才關掉整個 `AgentRuntime` 再開一個新的；這會停下正在跑的工作（2026-10-26 在 S24 重現：改壓縮門檻時容器裡的指令回 `Tool bash was interrupted`）。`close()` 先關 `Harness`，再關 MCP 和電腦連線；前一步失敗也照樣關後面的。
- MCP 的每條連線有一個 generation：重新連線、登出、關閉都會讓它加一，舊的連線不管在哪一步完成，都只關掉自己，不改狀態、不安裝工具。關閉後的連線不會再被 `refresh` 或登入的回呼打開。新增和移除服務排成一列；移除中的服務已經不在清單上，不能再開給 Bot。
- **第三方網頁不和 pi 同一個渲染程序**：同一個程序裡、同一個 profile 的 WebView 共用一個渲染程序和它的主執行緒，網頁的 JS 空轉，pi 就一起停擺（2026-11-05 在 S24 上卡了 54 分鐘，見 [research/webview-hang.md](research/webview-hang.md)）。WebView 只能由 `WebPages.create(context, profile)` 建立：`web_fetch` 的 `Page.check`、`Page.render` 用 profile `web-pages`，每個 Bot 的瀏覽器用 `bot-<id>`，各有自己的渲染程序，空轉時 pi 不受影響。頁面不回應時由 `terminate()` 結束渲染程序，光銷毀 WebView 停不了空轉。Bot 的分頁 20 秒沒回應時，它的分頁全部關掉，也不再還原。iOS 上同一條規則是 `WebPages.swift`：WKWebView 本來就不和 pi 同一個 process，分開的是 cookie 和網站資料（每個 Bot 一個 `WKWebsiteDataStore`），卡死時只關那個分頁（[design/browser.md](design/browser.md)〈iOS〉）。
- **看門狗**：頁面在前面或有回合在跑時，`RendererWatchdog` 每 10 秒問一次 pi 的頁面，30 秒沒回就結束渲染程序。`onRenderProcessGone` 這時重建 Activity，回合靠 `harness.resume()` 接著跑。沒有在跑時交給系統，和以前一樣結束 App。
- 刪除 Bot（`src/runtime/removal.ts`）先在 `BotIndex` 標成刪除中（清單上不再出現，不再收輸入，排程也不會再送），再停下它的工作、清資料夾和附件，全部清完才把它從 `BotIndex` 拿掉，並刪掉每個 Bot 各存一份的文件（記憶、技能、表單、結果卡、外部內容的紀錄）；`test/code-rules.ts` 檢查每個 `scope: "conversation"` 的文件都在這裡 `retireDoc`。電腦連不上、容器資料夾沒刪掉，或刪到一半 app 被關掉，下次打開時接著做。pi-durable 不能刪除一條對話，所以對話紀錄留在 IndexedDB。
- Code mode 的 QuickJS Worker 和手機資料夾的 bash Worker 跟著 app，不跟著 runtime，一個 app 各一個：它們不帶 runtime 的狀態，跟著 runtime 開關的話，每改一次設定就多留一個 Worker。

**不做背景任務（2026-10-24 的決定）**
- 評估過兩種：pi-durable example 22 的 subagent（助手是另一條對話，另一個模型在想）和 example 23 的 child task（純程式的 durable task，沒有模型）。前者做完了、也在模擬器上跑過（分支 `helpers`，含 `docs/design/helpers.md` 和 contracts），後者寫了 demo（example 23 的骨架換成四條真的 shell 指令）。
- 都不上：手機上的工作是幾秒到半分鐘一件，code mode 一輪裡 `Promise.all` 已經是「一次做很多事」，排程已經是「晚點做、做完叫我」。subagent 對十秒的任務是純協調成本（三件事 300 秒、多一份上下文、還錯一題），只在要跑幾分鐘、要反覆試的電腦任務上划算；child task 要配一整套卡片、取消、中斷標記的 UI，換到的只有「幾分鐘以上的指令不卡回合」。
- 哪天要回來做：subagent 從 `helpers` 分支撿，先加門檻（只派幾分鐘以上、不需要你參與的事）、做成預設關的工具組、處理兩個助手搶螢幕；child task 照 demo 的形狀，把報告以 follow-up 送回對話。

**背景執行（Android）**
- WebView 的 JavaScript 跑在 Chromium 的 renderer 程序，不在前景服務保護的 app 程序裡。WebView 看不見時 Chromium 會降低 renderer 的重要性，所以 `KeepAlivePlugin` 在 agent 工作時把它拉高。
- Blink 會凍結隱藏超過一分鐘的頁面（計時器、plugin callback 都停），`PiWebView` 讓它在背景時仍算可見。
- Samsung 會讓 app 睡著，所以設定裡可以申請不受電池最佳化限制。
- 精確鬧鐘靠 `USE_EXACT_ALARM`，安裝時就給，使用者不用打開也收不回去。
- 鬧鐘觸發後的短暫豁免期內才能啟動前景服務，所以 `TriggerReceiver` 一收到就先啟動服務。
- 返回鍵用 `@capacitor/app` 的 backButton 事件，不用瀏覽器 history：Chromium 會跳過頁面自己推的 history。UI 不直接聽它：`capacitorUi`（`src/app/capacitor.ts`）聽，再問 UI 有沒有哪一層接手（下面的 `UiPlatform`）。

**效能（S24，`test/device/jank.sh`；2026-10 起用 `test/perf/run.ts`，見 [development.md](development.md)）**
- 對話的每一則訊息都 memo：Chat 每個按鍵、每個串流 token 都會重繪，全部重算 Markdown 時打字每鍵要 30–40 ms（2026-10-23）。
- `EntryView` 的 memo 只比對這則訊息自己的工具呼叫狀態，不比對整個 `calls`：送出和回答完成時對話紀錄會變，`calls` 每次都是新的 Map，原本會讓每一則訊息重新解析 Markdown，一次約 230 ms（2026-10-24）。
- 串流中只解析正在寫的段落（以程式碼區塊外的空行切開），已完成的段落 memo；每幀全文解析會掉 3% 的幀。文字一陣一陣到（約 150 ms 一批），`useSmoothText` 每幀補一點，在一批的間隔內追上。串流的字不做淡入：每個字一個 `<span>` 加 opacity 動畫，在 120 Hz 下串流時有 61% 的幀超時，拿掉後 9%（2026-10-24）。
- 頂欄、輸入框、佇列和「最新」按鈕都是實色，不用 `backdrop-filter`：底下的文字每動一幀，模糊就要在 GPU 上重算一次。串流中來回捲，超時的幀從 19% 降到 12%（2026-10-24）。
- 對話的頂欄是兩顆浮在對話上的膠囊，底色 82% 不透明、不模糊。2026-11-03 試了 iOS 26 樣式的毛玻璃。串流中來回捲時，超時的幀從 11.8% 升到 18.5%（模糊 16px）或 19.8%（6px）。降低模糊半徑沒有改善，只用半透明是 14.2%。
- Mermaid 圖：inline SVG、SVG `<img>`、畫一次的 PNG 都只掉 0–2 幀（每次約 260 幀，2026-10-23），跟藏起來一樣，所以用最簡單的 inline。
- Mermaid 用 pele 畫（beautiful-mermaid 的 chunk 是它的兩倍）：它照容器寬度排版（`maxWidth`），橫的流程圖改成直的、圖表縮到螢幕寬，字不會變小，所以要掛上去量到寬度才畫。它跟 Mermaid 一樣嚴格，中文標籤沒加引號的 xychart 會畫不出來，系統提示要模型加引號。

**原生外掛自己寫，不用現成的**（2026-11-03 盤點；「未查證」是憑既有知識判斷，換之前要先查）
| 外掛 | 現成的 | 為什麼不用 |
|---|---|---|
| Health | `@capgo/capacitor-health` 8.11.14 | 實際裝過：manifest 會多出 47 個健康權限（含 23 種寫入），要逐一 `tools:node="remove"`；2,056 行的相依只取代我們 268 行；它的 `build.gradle` 寫給 AGP 8，自己套用 `org.jetbrains.kotlin.android`，在 AGP 9 跟內建 Kotlin 衝突，編譯不過。授權 MPL-2.0 |
| StreamFetch | `CapacitorHttp` | 回應整個收完才交出，不能串流（見上方「外部服務」） |
| Database | `@capacitor-community/sqlite` | 啟動量過太慢（見「儲存」）；`sql` 工具還要 authorizer 和一次只跑一個 statement |
| Scanner | `@capacitor-mlkit/document-scanner` | 只負責掃描，中文 OCR 還是要自己做，換了會變成兩條路 |
| Voice | `@capacitor-community/speech-recognition` | iOS 的 SFSpeechRecognizer 在 iPad 上回錯誤 201（`docs/design/platforms.md`） |
| BotFiles | `@capacitor/filesystem` | 未查證：沒有把路徑限制在 Bot 的資料夾內，也沒有 chmod |
| Photos | `@capacitor/camera` | 未查證：只能挑照片，不能依條件查相簿 |
| Contacts、Calendar | `@capacitor-community/contacts`、`@ebarooni/capacitor-calendar` | 未查證：介面是為模型自訂的，換掉等於改寫 |
| System、Apps、Phone | `@capacitor/haptics`、`app-launcher`、`share`、`geolocation`、`device` 等 | 各自只取代幾十行，`share` 收檔案 URI 不收 base64，`installUpdate`、鬧鐘、氣壓計、地名查座標沒有對應；不值得多掛相依 |
| Notifications、Records、Usage、PhoneState、PhoneScreen、Browser、Page、Triggers、KeepAlive、Loopback | 沒有維護中的套件 | 讀其他 App 的通知、通話簡訊紀錄、使用量、無障礙服務、agent 瀏覽器、背景時讓 WebView 繼續跑、本機 OAuth 回呼 |

**依賴已有、但刻意自己寫的部分**（2026-11-16 對照 `@earendil-works/*` 1.5.2 盤點，避免之後誤替換）
- **OAuth、MCP 登入與命名**：`pi-ai` 的 ChatGPT OAuth／PKCE 是 Node-only（`node:http`/`node:crypto`）且未從 `exports` 匯出；`pi-mcp` 的 `startMcpSignIn` 寫死 `globalThis.fetch`（WebView 會被 CORS 擋，需走 `mcpFetch`）、`naming.js` 用 `node:crypto`、1.5.2 尚無 2026-07-28 無狀態 MRTR（`mcp-stateless.ts`）。
- **codemode 簽名段落、編碼、token 估算、縮圖與 schema**：`pi-durable` 的 `codemodeSection` 63 個工具預設 11,882 字元（不限長 48,081），自己列簽名 2,167 字元（Node 實測，省約 5 倍）；`buffer` 6.0.3 沒有 `base64url` 且 4 MiB 解碼慢 6 倍（25.1 vs 4.1 ms）；`pi-ai` 的 `estimateTextTokens` 一律 `/3.5`（100 漢字估 29）；`createPhotonImages` 要帶 1.9 MB wasm 且卡呼叫執行緒（用 canvas）；`pi-schema` 的 `obj` 預設 `additionalProperties: false` 會破壞 505 處開放 TypeBox schema（特別是原生外掛回傳），所以 schema 仍用 TypeBox `Type.*`。
- **斷線續傳與儲存**：`chord` 的 `keepConnected` 只重連不補送且常數寫死，對不齊 `host/protocol.json`；`pi-durable` 的 `IndexedDbStorage` 不重試 WebKit 暫停中止的交易（留 `surviveSuspension`），文件也只存 JSON（附件 `Blob` 留 `src/idb.ts`）。

**外部服務**
- **模型寫進回答的 `<thinking>` 不送回去**：Claude 偶爾把 `<thinking>…</thinking>` 寫進看得見的回答（2026-11-29 模擬器上 88 則回答有 1 則）；這段字一旦留在對話紀錄裡，之後每次請求都被 Anthropic 以 `reasoning_extraction` 拒絕，整段對話卡死（2026-11-29 對 CLIProxyAPI 重現：兩條路都 3/3 被拒、拿掉標籤 0 次）。所以 runtime 交給 `Harness` 的 models（`spokenHistory`，`src/agent/spoken.ts`）在每次請求前，把助手文字裡的 `<thinking>`／`<thinking_mode>` 標籤和零散的工具呼叫標記拿掉，一般回答和壓縮摘要都走這裡；已經卡住的對話下一次請求就恢復。標籤沒關上時（`<thinking_mode>` 換行後直接寫想法、接著就是回答；2026-11-29 在 Mac 上對 CLIProxyAPI 重放同一個請求 906 次，43 次把想法寫進回答，其中 27 次沒關）找不到想法在哪裡結束，所以整個文字區塊不送回去，同一則回答裡的工具呼叫照樣保留；單獨一個 `</invoke>` 也拿掉。排程跑完的報告（`finalWord`，`src/triggers/runs.ts`）讀的是拿掉之後的字，不會把標記當成標題。
- **寫成文字的工具呼叫會重問一次**：模型偶爾把整個工具呼叫寫成回答的文字（`<invoke name="mcp__…_bash">…`，2026-11-29 S24 上 claude-opus-5-5 經 CLIProxyAPI 出現一次），或停在 `toolUse` 卻沒有任何呼叫，這時什麼都沒執行、回合就結束了。同一個請求在 Mac 上對 CLIProxyAPI 重放 899 次，有 5 次沒有真的呼叫（兩條路線都有），下一次就正常，所以 `spokenHistory` 把這種回答換成可重試的錯誤：拿掉寫進回答的想法之後，文字只剩工具呼叫的標記、又沒有真的呼叫。pi-durable 照 `MODEL_RETRY` 再問，對話裡折成一行「重新回答：…」。錯誤訊息結尾的英文 `ended without` 是 pi-ai `isRetryableAssistantError` 認得的字，少了它就不會重試。名字裡的 `mcp__…__` 前綴是 CLIProxyAPI 替 Claude 登入憑證取的工具別名，只在真的工具呼叫上還原，我們的工具名稱沒有變。認不出來的壞回答（亂碼、照抄一段提示）不在這個規則裡。對話畫面則另在 `src/app/chat/Message.tsx` 以 `BROKEN_TEXT` 藏起已完成的 `<thinking_mode>` 與工具呼叫標記（不共用 `spokenText`，也不從畫面剝除內文裡的 `<thinking>`）。供應商擋下請求時（`refusal`、`incomplete.content_filter`），錯誤寫「模型的供應商擋下了這次請求」，有理由就接在後面（`src/net/network.ts`）。
- 現在時間不放系統提示：pi-durable 每次請求都重算區段，變了就把整段再送一次，放分鐘會每一輪重送 preamble。`assistant.ts` 的 `beforeRequest` 在送出前，給每一則使用者訊息加上它自己的送出時間（只在這次請求，對話紀錄不變）；時間取自訊息的 timestamp，舊訊息每次都一樣，快取照常命中。模型不用再先呼叫 `device_info` 讀時間。
- pi-durable 在請求超過 contextWindow 減掉保留量（預設 16k）時壓縮。把使用者的門檻加上保留量回報成 window，就會在門檻壓縮，而不是接近模型上限才壓。
- Cloudflare 每次 refresh 都換新的 refresh token、作廢舊的，Microsoft 有時也會；新的要在下一次 refresh 之前寫回 Keystore。
- Google 的 installed-app client secret 是公開的（寫在每一份 Cloud SDK 裡），不是秘密。
- Nominatim 的使用規範要求 app 表明身分；WebView 不能設 User-Agent，所以走原生 HTTP。
- 原生 HTTP 不受 WebView 的 CORS 限制：沒有 CORS 標頭的 API（ChatGPT 登入後的 OpenAI）走 `StreamFetchPlugin`，因為 CapacitorHttp 會把串流回應整個收完才交出來。
- 通話紀錄和簡訊的權限 Google Play 只給預設電話和簡訊 app；pi 是自己安裝的，在這裡是一般的執行時權限。
- **CLI Proxy API Server 走它的官方路線**（`src/agent/providers/cliproxyapi/adapter.ts`）：一般的路線每次請求都把整段對話上傳（235k token 的 Bot 約 1 MB，2026-11-26 量到 pi 的耗電 84% 是行動網路在上傳）。CLIProxyAPI 官方的 pi 擴充把所有模型（Claude 也是）送到 `{root}/backend-api/` 的 codex Responses WebSocket，同一條連線上的下一次請求只送 `previous_response_id` 和新的輸入（2026-11-26 在 Mac 上量到：約 6.8 KB 的請求，第二次 393 B）。自訂端點的第一次請求照舊走一般路線，同時在背景檢查一次：`GET /` 回 `CLI Proxy API Server`，再用這個模型在一條連線上打兩次很小的請求，第二次只送 delta，答得出第一次的暗號才算過（擋掉默默丟掉 `previous_response_id`、沒有歷史就回答的 gateway）。結果記在記憶體，每個端點和金鑰一份，App 重開再檢查。官方路線在出字前失敗，就用一般路線重答這一次，並忘掉結果、下次再檢查。WebView 的 WebSocket 不能帶標頭，所以金鑰放在 `?key=`（CLIProxyAPI 收 `key` 和 `auth_token`）；pi-ai 的 codex 模組在 build 時改兩處（`vite-plugins/pi-ai-codex.ts`）。pi-ai 在連線閒置 5 分鐘後關掉它，所以隔一小時的排程每次都從整段開始，只有同一次執行裡的工具迴圈和 5 分鐘內的對話省到。

**電腦（macOS）**
- `screencapture` 取圖（macOS 15 起 CoreGraphics 的擷取已移除），Quartz 事件送滑鼠和鍵盤。
- 控制其他 app 時 macOS 每個 app 各問一次權限，沒辦法事先問完；安裝時只問最常用的 System Events。

**電腦（Linux、Windows）**
- Linux 的 Wayland 桌面（GNOME、KDE）不讓程式直接看畫面或送輸入，只能走 xdg-desktop-portal，第一次要使用者在電腦上按允許，中文要經剪貼簿貼上；X11 沒有這些限制。
- Windows 的服務跑在 session 0，看不到畫面，所以 `pi-mobile serve` 是登入時啟動的排程工作；鎖定畫面和 UAC 視窗任何程式都操作不了。

## 分層

`src/` 分四層，底下是 `packages/` 的 workspace package；import 只能往下，一條往上的都不行。每個資料夾屬於哪一層寫在 `test/code-rules.ts` 的 `LAYER_OF`，由 `npm run check` 檢查；新資料夾沒列進去也會被擋下。

```
外殼 shell    app/、workbench/、runtime/、main.tsx          認得所有功能，負責組裝
功能 feature  browser/、triggers/、calendar/、weather/ 等   一個功能一個資料夾：工具、原生 contract、畫面、設定區塊、樣式
核心 core     agent/、computer/、settings.ts                不認得任何功能
基礎 base     plugins/、net/、shims/、根目錄的小工具        不認得上面任何一層
套件 package  packages/pi-mobile-ui（共用的 UI）、pi-mobile-base（時間、記錄、Promise）   不認得 App：只有原始碼、不編譯，App 用名稱引入
```

**為什麼？** 改一個功能時，只需要讀它自己的資料夾和它下面的層；加功能不會動到核心和基礎。

- 外殼的 `src/runtime/` 是組裝：`catalog.ts` 是內建工具的唯一清單，`runtime.ts` 是 `AgentRuntime`。
- 核心的 `src/agent/` 只放每個功能都可能用到的東西：怎麼定義工具（`src/agent/tools/common.ts`）、Bot 和工具組、問使用者和要權限、模型、Bot 在哪裡工作（手機資料夾、sandbox）。
- 功能資料夾裡，工具叫 `tool.ts`，原生 contract 叫 `plugin.ts`（一個功能有兩個 contract 時用各自的名字）。功能在設定頁的區塊也在這裡（`src/calendar/CalendarGroup.tsx`、`src/clouds/AccountsPage.tsx`、`src/mcp/McpGroup.tsx`），它拿到的是自己的把手（`McpHub`、`Memories`、`TriggerRuns`），不是整個 `AgentRuntime`；`src/app/settings/Settings.tsx` 只留目錄、換頁，和橫跨好幾個功能的區塊。
- 外殼和功能都用的小元件（按鈕、列、對話框、markdown）在 `packages/pi-mobile-ui`，從它的公開入口引入（`pi-mobile-ui/elements`、`/shell`、`/message`、`/store`、`/platform`、`/gesture`）。
- `src/app/` 是外殼：最外層放排版、session、側欄和平台接線，底下四區各管一塊畫面：`chat/`（對話、訊息、輸入框）、`bots/`（Bot 列表和面板）、`settings/`（設定目錄、模型供應商、電腦）、`files/`（資料夾和檔案檢視）。
- 樣式跟著元件走：有畫面的資料夾有一個同名的樣式檔（`src/browser/browser.css`、`src/app/chat/chat.css`）。顏色和間距（`tokens.css`）、元素的預設（`base.css`）、好幾個資料夾共用的樣式（`looks.css`）和字型（`fonts.ts`）在 `packages/pi-mobile-ui/src/styles/`；`src/app/styles.css` 只留外殼自己的樣式。`src/app/index.css` 先引入 package 的樣式入口，再依層的順序引入其他樣式檔（`.pi/skills/css/SKILL.md` § 0）。

2026-11-17 這條規則取代了原本數循環的 `TANGLED_IMPORTS`：那個數字在把檔案搬到正確位置時反而變大（模擬：403 變 532），會把程式碼推進最大的資料夾。

還沒做的有兩件：
- 功能之間互相 import 還沒有規則（排程是事項、背景工作、電腦上的 agent 的樞紐）。
- 設定（`src/settings.ts`）認得每個功能的設定形狀，所以日曆的存取設定（`src/agent/calendar-access.ts`）還留在核心。

### 自訂端點的轉接（adapter）

自訂供應商（`customProvider`）本身只認得通用的 API；某一種 gateway 的特別路線是一個 adapter（`EndpointAdapter`，`src/agent/providers/route.ts`），跟 pi 桌面版把 CLIProxyAPI 放在擴充裡一樣。

- **核心**（`withAdapters`）管共用的部分：每個端點和金鑰在記憶體裡決定一次，決定前走一般路線；照 `ADAPTERS` 的順序，第一個 `recognize`（不呼叫模型）又 `verify` 過的 adapter 勝出；轉接過的請求在出字前失敗，就用一般路線重答這一次，忘掉結果、下次再檢查。
- **清單**只有一份：`src/agent/providers/adapters.ts` 的 `ADAPTERS`。
- **adapter** 一個資料夾（`src/agent/providers/<adapter>/`），只有它知道那個 gateway：怎麼認出來、模型改走哪個 API 和網址、傳輸選項、怎麼證明可用。現在只有 `cliproxyapi/`。

`test/code-rules.ts` 的 `adapterRule` 擋兩件事：gateway 專屬的字串（`GATEWAY_MARKERS`，現在是 `CLI Proxy API Server` 和 `/backend-api`）只能出現在 adapter 的資料夾裡；adapter 只能經由 `adapters.ts` 被引入。在 0.20.0 的 main 上跑會擋下 `models.ts` 和 `proxy-route.ts` 各一處。新增 gateway 時，把它的特徵字串加進 `GATEWAY_MARKERS`。

### Workspace package

根目錄仍是 App（`"workspaces": ["packages/*"]`），`android/`、`ios/`、`vite.config.ts`、`capacitor.config.ts` 都不動；package 只有原始碼，由根目錄的 `tsc` 和 Vite 直接編譯，沒有自己的 build。設計和剩餘步驟見 [design/ui-package.md](design/ui-package.md)。

「底層不認得上層」在這裡是四條檢查（`test/code-rules.ts` 的 `workspaceRule`、`manifestRule`），每一條都用一個故意寫錯的檔案證明過會失敗：

- **只能用名稱、從公開入口引入**：`"pi-mobile-ui/…"` 要在那個 package 的 `package.json` `exports` 裡。`pi-mobile-ui` 一個資料夾一個入口，入口是那個資料夾的 `index.ts`，只列 App 真的用到的名稱：列了卻沒有 package 外面的檔案在用，也會被擋下。`exports` 以外的檔案從外面引不到（`tsc` 回 `TS2307`），也不能用相對路徑繞進去。入口指向的檔案不存在、或 App 沒有任何檔案引到的 package 檔案，都會被擋下：公開入口不算「有人用」。
- **package 不往外引**：package 的檔案不能用相對路徑引到自己外面（`src/`、別的 package）。它需要的東西由 App 以 props、參數或 App 安裝的介面傳進去。
- **引入的都要列在自己的 `package.json`**：npm 把所有 workspace 的相依放在同一個 `node_modules`，沒列的也解析得到，所以要靠檢查；根目錄的 App 也一樣。
- **不准列的相依**：`pi-mobile-ui` 不列 `@capacitor/*` 和 `@earendil-works/*`（Capacitor 只從 App 的 `package.json` 找外掛）；`pi-mobile-base` 另外不列 React 和 `pi-mobile-ui`。清單在 `NEVER_LISTED`。

原本只看 `src/` 的檢查（effect 和計時器、`let` 和檔案長度、沒用到的 export 和 class、樣式檔要被載入、`Evidence:`、功能地圖、UI 裡的工具名稱）現在都看 `src/` 和 `packages/*/src/`（`test/no-comments.ts` 的 `inSource`）；Stylelint 也是。測試留在根目錄的 `test/`，可以用相對路徑引 package 裡不公開的檔案，就像它一直可以引任何一層的 `src/`。

## 專案結構

各資料夾分層見 `test/code-rules.ts` 的 `LAYER_OF`，畫面元件見 [feature-map.md](feature-map.md)，工具見 [tools.md](tools.md)。這裡只記程式碼目錄看不出來的接線與約定：

- **兩個平台接縫**：`Platform`（`src/agent/platform.ts`）是 `AgentRuntime` 向手機要的介面，`UiPlatform`（`packages/pi-mobile-ui/src/platform/platform.ts`）是 UI package 向手機要的五個動作（`haptic`、`onBack`、`onResume`、`copy`、`pasted`）。真機實作都在 `src/app/capacitor.ts`，測試給記憶體實作。
- **`pi-mobile-ui/gesture` 獨立入口**：手勢數學與收合動畫（`sideGesture.ts`）單獨開一個入口，因為 Node 測試讀不了 `.tsx`。
- **原生外掛合約**：只屬於一個功能的 `plugin.ts` 放該功能資料夾，跨層共用的放 `src/plugins/`，各自對應 Android `*Plugin.kt` 與 iOS `*Plugin.swift`（`test/plugins-node.ts` 對照兩端）。
- **`android/app/src/oss/` 與 `android/agentscreen/`**：`store` 和 `oss` 是兩個 product flavor（`scripts/build-android.sh` 預設 `store`，`PI_MOBILE_EDITION=oss` 切換）；兩版同一個 `applicationId`，可互相覆蓋安裝。背景螢幕只在 `oss`（[design/background-screen.md](design/background-screen.md)）。
- **其餘頂層目錄**：`host/`（電腦端 Go binary、`host/computer/` 電腦操作）、`sandbox/`（容器與 egress proxy image）、`scripts/`（建置與發版）、`test/`（檢查、合約測試、`device/` 真機腳本、`perf/` S24 效能量測）。
