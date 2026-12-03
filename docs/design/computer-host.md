# 把電腦交給 pi：電腦上的 pi-mobile

狀態：2026-10-23 起，這是 pi mobile 連到電腦的唯一方式；之前的 sandbox relay 和 SSH 機器都已移除。在這台 Mac mini（macOS、Tailscale 官網版 app）和 S24 上試過；Linux 還沒有實際裝過。為什麼選這條路，見 [research/connecting-computers.md](../research/connecting-computers.md)：電腦不必打開 SSH（port 22，會聽區域網路），手機上也不必存放金鑰或密碼。

## 使用者要做的事

1. 電腦上已經裝好 Tailscale，並且登入跟手機同一個帳號。
2. 在電腦的終端機執行一次：
   ```sh
   curl -fsSL https://github.com/geminixiang/pi-mobile/releases/latest/download/install.sh | sh
   ```
   它會下載對應平台的 `pi-mobile`，比對 checksum，設定成登入時自動啟動（macOS 用 launchd，Linux 用 `systemd --user`，Windows 用 `install.ps1` 建的排程工作），用 `pi-mobile status` 從這台電腦的 Tailscale 位址確認它有回應，最後印出要在手機上輸入的名稱和一組配對碼（15 分鐘內有效）。
   - 從**最新的 release** 下載（`releases/latest/download`）。每個 release 由 `.github/workflows/release.yml` 從同一個 commit 建出 APK 和電腦端：6 個平台的 `pi-mobile-<os>-<arch>`（Windows 是 `.exe`）、`pi-mobile.icns`、`install.sh`、`install.ps1`，以及涵蓋所有檔案的 `pi-mobile.sha256`。所以手機和電腦的版本永遠成對。
3. 手機：設定 › 電腦 › 輸入那個名稱和配對碼 › 加入。配對碼過期了，在電腦上執行 `pi-mobile pair` 拿一組新的。配對電腦不會自動改預設（預設維持手機，在設定 › 電腦裡自己選）；電腦上有容器引擎時，選「容器」會先在那裡建好 image（第一次要幾分鐘），之後就能用。每個 Bot 也可以在面板的「電腦」自己選。

移除：執行同一行指令，最後加上 `-s uninstall`。

## 名稱

電腦上的程式就叫 `pi-mobile`，跟 app 同名，用子指令表達角色：`pi-mobile serve`（登入時由 launchd 或 systemd 執行）、`pi-mobile status`、`pi-mobile version`。這是 Rex（`rex server`）、VS Code（`code tunnel`）、Happy（`happy daemon`）、Ollama（`ollama serve`）的做法：一個產品只有一個名字，使用者在電腦上看到的、macOS 問權限時顯示的，都是它。原本叫 pi-host，會被當成樹莓派的東西、看起來像 pi 官方的套件，也看不出它在做什麼。檔案在 `~/.pi/mobile/`，launchd 標籤是 `dev.pi-mobile`，systemd 單元是 `pi-mobile.service`。

## `pi-mobile serve`（`host/main.go`）

- **只聽這台電腦的 Tailscale IPv4 位址**，port 4790，不聽 localhost 和區域網路。Tailscale 還沒連上時每 5 秒重試；位址消失就重新綁定。
- **誰能進來，分三層**，每層各管一件事（2026-10-27 整理）：
  1. **網路（Tailscale）**：連得到、加密、對方是哪台裝置。
  2. **來源（`anotherDeviceOfTheUser`）**：除了 `/version`，每個請求都要來自**這台電腦以外**、同一個 Tailscale 使用者的裝置。
     - 用 `tailscale whois --json <來源 IP>` 查出對方，跟 `tailscale status` 裡這台電腦的使用者比對。
     - tagged 裝置（沒有使用者身分）一律拒絕。
     - 來自這台電腦自己的 Tailscale 位址一律拒絕。手機永遠不會是這台電腦；擋的是電腦上的其他程式：它們能自己執行 `pi-mobile pair` 換到金鑰，再借 `/exec` 用到 pi-mobile 拿到的 macOS 權限（桌面、文件、輔助使用、錄製螢幕），也擋多人共用的 Linux 上的其他帳號。
  3. **配對（金鑰）**：除了 `/version` 和 `/pair`，還要帶配對過的金鑰，見下面。
  - `/version` 只回版本，誰連得到都回答：`pi-mobile status` 從這台電腦自己問它。
  - 帶了 `Origin` 標頭的請求，只接受 pi app 的 WebView（`http://localhost`），避免使用者自己裝置上的瀏覽器網頁來呼叫它。
  - **還要配對過的金鑰**（2026-10-25 起）。Tailscale 證明的是「哪台裝置」，不是「哪個 app」：手機上任何有網路權限的 app 都經由同一個 VPN 連得到這個 port。實測 S24 上的 adb shell（uid 2000，不是 pi）拿 `/info` 得到 200，`/exec` 用同一道檢查。所以除了 `/version` 和 `/pair`，每個請求都要帶 `key`，而且必須是這台電腦配對時發出去的：
    - `pi-mobile pair` 產生一組 6 位數配對碼，15 分鐘內有效，錯 5 次作廢；`~/.pi/mobile/pairing.json` 只存它的 SHA-256。
    - `POST /pair?code=` 用掉配對碼，回一把 32 bytes 的金鑰；`~/.pi/mobile/paired.json` 只存金鑰的 SHA-256 和配對的裝置名稱。配對碼錯回 422，沒有等待中的配對碼回 410。
    - 金鑰放在 query（`?key=`），因為 WebView 的 WebSocket 不能帶標頭；電腦端不記原始 query。
    - 手機把金鑰存在 Keystore（`host.<id>.key`），不放在 `settings.hosts`。
    - 保留的 session（見下面）綁定開它的那把金鑰（2026-10-26 起）：接回時金鑰不同就回 `no such session`，不透露它存在；另一把金鑰拿同一個 token 開新的 session 會被拒絕（`session token in use`），不會頂掉原本的。
    - **每條連線都屬於一個配對**（`host/connections.go`）：保留的 session 和一般的 `/exec` 都登記在開它的金鑰底下。配對一被刪掉，它開著的連線全部結束，指令的程序群組也一起結束。
    - 撤銷有兩條路，結果一樣：
      - 手機「移除」這台電腦時送 `DELETE /unpair`（帶自己的金鑰），電腦端刪掉那一把，立刻結束它的連線。連不到或電腦端太舊時手機照樣移除，並說明配對還留在電腦上。
      - 在電腦上：`pi-mobile devices` 列出配對過的裝置，`pi-mobile unpair <名稱>`（或 `--all`）刪掉。`pi-mobile serve` 每 5 秒比對一次 `paired.json`，不在上面的金鑰開著的連線就結束。手機遺失時用這條，或到 Tailscale 後台移除那支手機。
- **`~/.pi/mobile` 是 0700**：`pi-mobile serve` 啟動時設定。裡面的 log 有裝置名稱、路徑和 pi-env 的錯誤輸出，多人共用的 Linux 上別的帳號不該讀到。
- **端點**（完整定義見 `host/main.go`）：`/version`（不驗來源與金鑰，供 `status` 與找 peers 判斷有沒有裝）、`/pair`、`/info`、`/daemon/<sha256>`（驗證內容雜湊）、`/env`、`/exec`（跟 `/env` 相同權限，用於驅動容器引擎與 MCP）、`/unpair`、`/peers`（Android 不讓其他 app 讀 Tailscale 裝置清單，所以手機透過已加入的電腦查詢）。
- **Tailscale 只在 `host/tailnet.go`**：CLI 的位置和呼叫、`status` 的快取、聽哪個位址（`listen`）、來源是不是同一個使用者的裝置（`owner`、`mine`）、`/peers` 列出的電腦。「同一個使用者、沒有 tag」只由 `mine` 決定，來源檢查和 `/peers` 共用。之後要支援別的網路，換掉的是這一個檔。
- **兩邊共用的值只寫在 `host/protocol.json`**：電腦保留 session 的分鐘數、輸入結束的訊號、stdout／stderr 的標記、`heartbeat` 的參數值、pi-env 的 ping 封包。Go 用 `go:embed`（`host/protocol.go`），手機直接 import。手機放棄重接的時間（`RESUME_LIMIT_MS`）必須比電腦保留的短，`test/contracts/resume.ts` 檢查這件事。
- **daemon 由手機帶過去**：app 本來就附有 pi-env，版本永遠跟 app 一致，電腦上的 pi-mobile 不用跟著更新。
- **呼叫 Tailscale CLI**：在 PATH 上找 `tailscale`，找不到就用 macOS app 裡的執行檔。那個執行檔從 launchd 啟動時不會自己當 CLI 用，照 Tailscale 文件設 `TAILSCALE_BE_CLI=1`（`docs/research/tailscale.md`）。

- **手機斷線時，pi-env 和它跑的指令留著等手機回來**（2026-10-26 起）。`/env` 和帶 `session=<token>` 的 `/exec` 是「保留的 session」：
  - 電腦端自己每 5 秒對 pi-env 的 stdin 送一個 ping frame，pi-env 的存活不再依賴手機的 ping 送得到。手機沒網路時不會送 FIN，電腦以為還連著，但 pi-env 在 30 秒內沒收到資料就會退出。第一版因此中斷。
  - 電腦端每 10 秒對手機的 WebSocket 送 ping，10 秒沒 pong 就算斷線，開始 15 分鐘的寬限（2026-11-03 前是 5 分鐘）；寬限過了才照舊 SIGTERM 整個 process group。送給手機的每則訊息最多等 10 秒，寫不出去就當斷線（2026-10-26 起；之前網路掉時寫入會卡住，連帶 ping 和給 pi-env 的 heartbeat 一起停，pi-env 30 秒後自己結束）。
  - 手機**刻意**關掉連線時（runtime 重建、hello 不對、啟動逾時）送 normal closure（1000），電腦立刻結束 session 和它的 process group，不等寬限期；網路掉了沒有 close frame，手機因為 20 秒沒訊息而重接時也不帶 code，這兩種照舊保留。
  - 送給手機的每則訊息都編號、留在一個 8 MiB 的環裡；手機帶 `attach=<token>&received=<已收到幾則>` 回來，電腦先回 `{"received":N}` 說自己收到幾則，再補送手機沒收到的；手機也補送電腦沒收到的。兩邊的連線狀態、轉換和協定的模型檢查見 [resume-protocol.md](resume-protocol.md)。電腦把一則輸入計數和寫進 stdin 放在同一把鎖裡（2026-11-14 起），舊連線上已計數的輸入一定比新連線補送的先寫進去。pi-env `Connection` 的請求 id 不變，所以斷線前送出的 `exec` 在接上後直接拿到結果；斷線期間手機替 daemon 送 ping，pi-env 不會因為 30 秒沒收到東西而放棄（見 [architecture.md](../architecture.md) § 電腦）。
  - 手機端（`resumable-socket.ts`）以 1、2、4、8、15 秒退避重試，只算有網路卻連不上的 4.5 分鐘；沒網路時不重試、顯示「等網路中」，網路回來或 app 回到前景就立刻重接，每次接上後 20 秒內沒收到 `{"received":N}` 就放棄這次、照退避再試；撥號本身（第一次連線或接回）也以同一個 `quietSeconds` 為限：20 秒內 WebSocket 沒開也沒報錯，就中止它、算這次連不上（第一次連線以「沒有在 20 秒內接上」失敗；之後才開成的 socket，第一次連線的以 1000 關掉，接回的不帶代碼關掉，不結束電腦上保留的 session）；電腦回 `no such session`（寬限過了或 pi-env 已退出）或 `too far behind to resume`（環滿了）就放棄，工具回「結果不明」。手機 20 秒沒收到任何訊息（`protocol.json` 的 `quietSeconds`）也走同一條重接的路，不再直接 teardown。WebView 看不到 WebSocket 的 ping，所以電腦在連線安靜超過半個 ping 間隔（5 秒）時，送一則 `alive`（`{}`），它跟輸出一樣計數、會補送，手機只當成聽到了；舊版 app 會把它當成不認得的文字訊息略過。2026-11-14 之前沒有這則訊息，閒著的 egress bridge 和電腦上的 MCP 每 25 秒會斷一次再重接（本機 PoC 量到 20、45、70 秒各一次）。
  - Android 在第一條電腦連線建立時開始聽預設網路和下層網路的變化，最後一條結束就解除。這個監聽不跟 Activity 一起暫停，也不用輪詢。Wi-Fi 換成行動網路但仍有網路時，同樣會通知正在等重連的連線；已在撥號的連線等當次失敗再立即重試，不同時撥兩次，也不切斷仍正常運作的舊連線。
  - 主機記 `start`、`attach`、`detach`、`expire`、`refuse`，手機記 `host.resume`。同一條電腦連線以手機每次新建的 `link` 對回，不使用配對金鑰或 session token；舊手機沒有帶 ID 時，主機給已建立的 session 一個本機 ID。開發版用 adb 看 `host.resume`，含網路變化、撥號及重連結果。
  - 面板的電腦狀態在這段期間顯示「重新連線中」。
  - 2026-10-26 S24 實測：容器裡 240 秒的指令執行中，把手機的 Tailscale 強制停止 75 秒再啟動，電腦 19 秒後判定斷線，手機回來 1 秒內接上並補送 21 則訊息，24 行輸出一行不少地回到對話。
- **連線結束，它開的程序也結束**：`/exec` 和 `/env` 的指令各自是一個程序群組（`Setpgid`）。手機的連線斷了，整個群組先收到 SIGTERM，2 秒後 SIGKILL。以前只殺掉 login shell，它底下的 npx、node 會變成孤兒一直留著（實測留了 7 個 computer-use-mcp）。`/exec` 的 shell 自己結束時，留在群組裡的也一起結束；還佔著輸出的程序最多等 5 秒（`WaitDelay`）。`host/main_test.go` 測這兩件事。
  - 一條連線不管怎麼斷（reset、沒有 close frame 的 FIN、手機重接時不帶代碼的關閉），電腦都會關掉自己那端的 socket，session 照樣保留（2026-11-26 起）。websocket 函式庫只在 close handshake 時關 socket，之前這些斷線的 socket 一直開著：一台跑了兩週的電腦留著 46 個 CLOSED 的 fd。
  - 保留的 session 結束時（寬限過了、手機刻意關閉、配對被刪），先關掉它的 stdin，2 秒後才結束程序群組（2026-10-27 起）。pi-env 把每個指令放在自己的 session 裡，不在 pi-env 的群組中；直接結束 pi-env 的群組，它跑的指令會變成孤兒留著（S24 實測：撤銷後 `sleep 49` 的父程序變成 launchd，一直在跑）。pi-env 看到 stdin 結束就會自己結束它啟動的指令（本機實測 8 ms）。改了之後 S24 上撤銷配對，指令 1～3 秒內結束，Bot 收到「the request had been sent, so its outcome is unknown」，沒有重試。

## 手機（`src/computer/`：配對 `pairing.ts`、指令與 MCP `commands.ts`；sandbox 在 `src/agent/sandbox/host.ts`）

- `settings.hosts`：電腦清單（JSON），每台記著 id、名稱、MagicDNS 名稱、os、arch、帳號、家目錄、容器引擎。id 就是它的 MagicDNS 名稱，所以移除後再加入，Bot 原本的選擇還在。
- 設定 › 電腦：
  - **第一台**：輸入名稱和配對碼，按「加入」：先 `pairHost` 換到金鑰，再 `probeHost`（`GET /info`）。只輸入短名稱也行，因為 Tailscale 的 DNS 會補上 tailnet 網域。
  - **只連 tailnet 裡的位址**（2026-10-27 起）：所有對電腦的請求都經過 `base()`，它只接受 `*.ts.net`、`100.64.0.0/10`、`fd7a:115c:a1e0::/48` 和不含點的 MagicDNS 短名稱（跟供應商金鑰用同一個規則，`src/net/cleartext.ts`）。別的位址（區網 IP、`mac.local`）在送出前就拒絕：配對碼、金鑰和指令都是明文，加密和「對方就是那台電腦」都靠 tailnet。
  - **之後**：手機向已加入的電腦要 `/peers`，再逐台問 `/version`。有裝的列成一行，輸入那台的配對碼按「加入」；沒回應的列出名稱，下面附安裝指令。輸入名稱的欄位收進「手動輸入」。2026-10-23 實測列出 8 台、逐台確認，共 2.9 秒。
  - 連不到：顯示安裝指令。
  - 回 403：告訴使用者手機和電腦要登入同一個 Tailscale 帳號。
  - 回 401（沒有金鑰或金鑰不對）：告訴使用者在那台電腦執行 `pi-mobile pair`。在這次改版之前加入的電腦沒有金鑰，列表上直接顯示配對碼欄位。
  - 打開設定 › 電腦時，每台有金鑰的電腦問一次 `/info`；回 401（例如在電腦上執行過 `pi-mobile unpair`）就在那台下面顯示配對碼欄位，輸入新的配對碼就換上新金鑰（`stillPaired`）。
  - WebView 的 WebSocket 握手失敗時看不到 HTTP 狀態，所以 `/exec`、`/env` 連不上時一律再問一次 `/info`（`explained`），配對被刪的話錯誤會說「沒有跟這支手機配對」，而不是「連不到」。
- 配對電腦不會改新 Bot 的預設（預設維持手機，要在設定 › 電腦手動選擇「直接」或「容器」，見 [architecture.md](../architecture.md) § 電腦）。有容器引擎的電腦，在設定或 Bot 面板選「容器」都可以：第一次使用時會先建 image（`prepareContainers`，同一次 app 執行裡只做一次，設定、Bot 面板、Bot 本身共用同一個準備動作），建置時顯示進度。準備只由三件事啟動：使用者在設定或面板選了容器、Bot 第一次用到它、面板上的重試；打開面板或冷啟動只會顯示已經在進行的準備，不會自己開始（2026-10-26 之前面板一掛載就準備，冷啟動時手機還沒做任何事就先對電腦跑了 12 個 `/exec`）。egress 的 bridge 也一樣，在 Bot 第一次用到容器時才開。設定頁在選中的方式下面寫一句它代表什麼：「直接」用使用者的身分操作，「容器」的憑證留在手機上。安裝指令可以複製，也可以分享到電腦上（聊天、郵件）。
- `HostSandbox` 有兩種模式：
  - **直接**：每次 app 執行時第一次連線，先 `/info`，沒有對應的 daemon 就 `PUT` 上去，再開 `/env` 的 WebSocket，接到 pi-env 的 `Connection`（`PhoneConnection`）上。工作目錄是家目錄，提示是 `directDescription`。刪 Bot 不會刪電腦上的任何檔案。
  - **容器**：`ContainerHost`（`container.ts`）透過 `/exec` 驅動容器引擎，跟以前透過 SSH 時一樣：所有 Bot 共用 `pim-main`，各自在 `/workspace/<Bot 資料夾>`；egress proxy 的 `bridge.py` 也跑在一條 `/exec` 上，向手機要 token。
- Bot 面板的「電腦」區塊顯示這台電腦的連線狀態（連線中、已連線、幾點幾分連線中斷：原因），由 `PhoneConnection` 的傳輸層事件導出，不輪詢；保留的 session 到期不等於電腦失聯。手機有網路，且 pi 在前景或有對話正在執行時，先用新 daemon 的 `hello` 確認一次，不重送已送出的命令。打開連線圖或對話時，舊的斷線也會重新確認：查證時顯示「確認中」，只有新連線失敗才顯示繁中原因與「重試」。
- 指令送到電腦之後連線才斷，工具回的錯誤會寫明「the request had been sent, so its outcome is unknown: check before retrying」；還沒送出就斷的寫「before the request was sent」。模型據此決定要不要重跑有副作用的指令（push、開 PR）。
- `Workplaces` 裡的 key 是 `<電腦 id>:direct` 或 `<電腦 id>:container`；`settings.computer` 是沒有自己選的 Bot 用的預設，空的就是手機。

## 畫面操控（`pi-mobile mcp computer`，`host/computer/`）

- 一個 stdio 的 MCP 服務，手機透過 `/exec` 啟動 `pi-mobile mcp computer`。`/exec` 的 PATH 最前面是 pi-mobile 自己的資料夾，所以不用寫完整路徑。
- 兩個工具：`screenshot`（唯讀）和 `act`（一次多個步驟）。2026-11-11 起皆以無障礙樹的元件文字清單為主（附前景 app、視窗標題、焦點與游標位置），需要時才以 `image: true` 附截圖；支援依元件 `id`／`name` 操作與背景視窗寫入。
- **有電腦就有這組工具**：手機上是內建的工具組「電腦畫面」（`src/computer-screen/tool.ts`，`computer_read_as_user`、`computer_act_as_user`），需要時載入，每台電腦一個連線。Bot 在手機上時這組不可用，也不會列在需要時載入的清單裡。不用另外加 MCP 服務。
- macOS 用 `screencapture` 截圖，用 purego 呼叫 Quartz 事件和輔助使用 API，不用 cgo。權限算在 `pi-mobile serve` 頭上，不用另外授權。
- **macOS 的 `type` 用貼上**（`clipboard_darwin.go`）：逐字送按鍵時，app 的自動大寫、智慧引號、`--` 轉破折號會改掉模型打的字，1280 寬的截圖上又看不出 `P` 和 `p`。所以含有文字、引號或 `-` 的內容，先透過 NSPasteboard 存下剪貼簿裡每個項目的每種格式（圖片、RTF、檔案都算），放上這段文字按 `cmd+v`，等 250 毫秒再原樣放回。只有數字和運算符號的內容（計算機的算式）照樣逐鍵送，因為計算機這類 app 不吃貼上。換行一律是真的 Enter。
- **Linux（`computer_linux.go` 依環境挑一個）**：systemd 的 user 服務在登入前就啟動，拿不到 `DISPLAY`，所以每次啟動 MCP 時先看自己的環境，沒有就從 `systemctl --user show-environment` 補上桌面的變數；兩個都沒有就回「沒有登入桌面」。
  - **X11**（`computer_x11.go`，純 Go 的 jezek/xgb）：`GetImage` 截主螢幕（RandR 找主螢幕的位置），XTEST 送滑鼠鍵盤，每次送完做一次 round-trip（不做的話短連線上的按鍵會掉）。不在鍵盤配置裡的字（中文、☃）借一個空的 keycode 暫時對到那個字，打完等 50 毫秒再還原（太早還原，app 查表時已經查不到）。前景 app 和標題讀 `_NET_ACTIVE_WINDOW`、`_NET_WM_NAME`、`_NET_WM_PID`。
  - **Wayland**（`computer_portal.go`，godbus）：GNOME、KDE 不讓一般程式看畫面或送輸入，只能走 xdg-desktop-portal：`Screenshot` 截圖，`RemoteDesktop`（連 ScreenCast 選一個螢幕，只拿它的 id 和大小，不接 PipeWire）送滑鼠鍵盤。第一次會在電腦上跳出授權框，之後用存在 `~/.pi/mobile/remote-desktop-token` 的 restore token，不再問。portal 只認目前鍵盤配置裡的字，所以 ASCII 以外的字經 portal 的剪貼簿貼上（`ctrl+v`；會換掉使用者的剪貼簿）。拿不到前景 app 和視窗標題，也不收掉它開的 app。
- **Windows（`computer_windows.go`，golang.org/x/sys）**：啟動時宣告 per-monitor V2 DPI，之後全部是實體像素；GDI `BitBlt` 截主螢幕，`SendInput` 送滑鼠鍵盤（文字用 `KEYEVENTF_UNICODE`，換行送真的 Enter），檢查 `SendInput` 送進去的數量，少了就是被擋（前景是系統管理員權限的視窗，或鎖定畫面）。鎖定畫面、UAC、session 0（以服務身分執行，沒有畫面）都回明確的錯誤。收 app 時先送 `WM_CLOSE`，1.5 秒後還在才結束程序，不碰 explorer。
- **實測涵蓋**：macOS 實機、X11（docker 裡的 Xvfb＋openbox＋zenity）、Wayland（docker 無頭 GNOME 48，見 `test/device/wayland/run.sh` 與 [development.md](../development.md)）和 Windows 11 實機（見 [research/computer-use.md](../research/computer-use.md)，2026-11-11）都已實際跑過畫面操作；Linux 實體桌面的 `pi-mobile serve` 安裝尚待真機實測。
- **它開的 app 由它收掉，不靠模型**：第一次呼叫時記下正在跑的 app（`lsappinfo list` 裡的 Foreground，約 35 毫秒），每次呼叫後記下新出現的。session 結束時，用 SIGTERM 結束這些 app（不問要不要存檔），1.5 秒後還在的就強制結束。原本就開著的 app 不動，即使 Bot 在裡面開了新視窗。session 在三種情況結束：最後一次呼叫後 2 分鐘、手機斷線（stdin 結束）、收到 SIGTERM（serve 結束整個程序群組時）。三種都在 Mac mini 上實測過。
- 為什麼這樣設計、和替代方案的量測比較，見 [research/computer-use.md](../research/computer-use.md)。

## macOS 的隱私權限

macOS 在程式讀「桌面」「文件」「下載項目」、用 osascript 控制別的 app、或錄製螢幕之前，會在 Mac 的螢幕上問使用者。它把手機下的指令算在 `pi-mobile serve` 頭上（launchd 啟動的程式），所以那個指令會卡在詢問上，直到逾時，而這時通常沒有人在電腦前。

所以權限在安裝的那一次全部問完：

- **它是一個 app**：`~/Applications/pi-mobile.app`（bundle id `dev.pi-mobile`，有 Pi 的圖示、`LSUIElement` 不出現在 Dock）。launchd 執行 app 裡的程式，plist 填了 `AssociatedBundleIdentifiers`，所以權限詢問和系統設定的列表都顯示 pi-mobile 的名稱和圖示。`~/.pi/mobile/bin/pi-mobile` 是指向它的連結。圖示由 `scripts/make-icons.py` 產生（`host/macos/pi-mobile.icns`），隨 binary 放在 release。
- **固定的簽章**：安裝腳本第一次執行時，在 `~/.pi/mobile/signing/` 建一個自己的鑰匙圈和一張自簽的程式碼簽章憑證「pi-mobile (local)」，密碼存在旁邊，所以簽章不會跳出詢問；不碰登入鑰匙圈，也不加進鑰匙圈的搜尋清單。之後每次更新都用同一張憑證簽，DR 是 `identifier "dev.pi-mobile" and certificate leaf = H"…"`，macOS 就把新版認成同一個 app（[research/macos-automation.md](../research/macos-automation.md)）。移除時連同憑證一起刪掉。
- `pi-mobile serve` 一啟動，就依序碰一次：讀桌面、文件、下載項目，用 osascript 問 System Events，**向系統要輔助使用**（`AXIsProcessTrustedWithOptions` 加上詢問，最多等 3 分鐘），**要錄製螢幕**（`CGRequestScreenCaptureAccess`）再截一張螢幕。主動要，pi-mobile 才會出現在設定的列表裡，不用使用者按「+」。macOS 一個接一個問；已經允許的直接通過，不會再問。
- 每一項的結果寫進 `~/.pi/mobile/permissions.json`，`pi-mobile status` 會列出 granted、denied 或 waiting。
- `pi-mobile permissions`（`host/permissions.go`，安裝腳本在 macOS 上呼叫它）跟著 serve 一項一項走，權限的清單、名稱、設定頁位置只在 `host/permissions_darwin.go`：等到每一項有結果就印一行 ✓，等太久的印出要做什麼；輔助使用等 20 秒還沒開就直接打開那一頁設定。最後列出沒拿到的項目和設定的位置。`pi-mobile status` 在服務剛重啟、還沒開始聽時，會等它最多 15 秒。
- 模型的提示也寫了：遇到 `Operation not permitted` 或逾時，就請使用者到 Mac 上允許，不要一直重試。
- 錄製螢幕跟其他項目不同：要在系統設定裡打開，而且要重新啟動的程式才看得到。所以沒拿到時，安裝腳本會直接打開那一頁設定，等使用者按 Enter，再重新啟動 `pi-mobile serve` 確認一次。
- 打開之後，macOS 還會另外問一次「pi-mobile 正在要求略過系統私密視窗選擇器並直接取用你的畫面和音訊」，要再按一次「允許」。這是 macOS Sequoia 之後所有直接截取螢幕的程式都會遇到的確認，**每個月會再問一次**（[TechSmith 的說明](https://support.techsmith.com/hc/en-us/articles/30302332343693)），一般 app 無法略過。`pi-mobile serve` 每次啟動（通常是登入時）都會截圖檢查，所以到期後的詢問多半在使用者剛登入、人在電腦前時出現。允許後重新啟動 serve，不會再問。
- 控制其他 app（Finder、Safari、音樂）是每個 app 各問一次，沒辦法事先問完；安裝時只問最常用的 System Events。

## 網路與資安：跟 Rex 一樣交給 Tailscale

2026-10-27 決定：連線、加密和來源身分都交給 Tailscale，跟 Rex 現在的選擇一樣（[research/references.md](../research/references.md)）。pi-mobile 不自己做 TLS，也不支援其他網路，加密靠 Tailscale 底下的 WireGuard。比 Rex 多一層的只有配對金鑰，原因見上面的「還要配對過的金鑰」。

- 自架 Headscale 的人用的也是 Tailscale client，`tailscale whois` 和 `status` 照樣能用，不必另外處理。
- 不考慮直接用 WireGuard：Tailscale 多做的交換金鑰、跨 NAT、`whois`、MagicDNS 正是 pi-mobile 依賴的部分，換成 WireGuard 等於叫使用者自己做這些事。
- 什麼時候重新考慮：有人實際需要非 Tailscale 的網路（區域網路直連、其他 VPN），或 Rex 推出自己的驗證機制時。到時第一步是 TLS 加配對時交出的憑證指紋，讓安全不依賴網路層；`whois` 和 `/peers` 改成有 Tailscale 時才用。

## 已知限制與還沒做

- Linux 尚未在真機安裝測試；Windows 沒有容器模式，且 `install.ps1` 用登入排程工作加 `conhost --headless` 啟動（Windows 服務跑在 session 0 看不到畫面）。換另一個 Tailscale 帳號（回 403）也尚未實機驗證。
- 一台電腦接多支手機時，直接模式互不影響；容器模式的 egress bridge 一次只接一支手機，誰拿到 bridge 就是誰的憑證生效，待改成每支手機各自一條。
- 排程在電腦上執行時，手機連不到電腦的錯誤訊息尚未調整。
- App 被系統殺掉時，保留的 session 等不到手機回來（新 App 行程會開新 session），寬限期（15 分鐘）後收掉；pi-durable 的 bash 沒有宣告 replay-safe，重開後不會重跑。要接回同一個指令，須先讓 bash 結果能以 request 對回，另開題。
