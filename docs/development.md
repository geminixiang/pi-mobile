# 開發

## 從原始碼建置 app

需要：
- Node 26
- JDK 21：Capacitor 8 要求，腳本預設用 Homebrew 的 `openjdk@21`。
- Android SDK（platform 37、build-tools 36），裝在 `~/Library/Android/sdk`。
- 開了 USB 或無線偵錯的 Android 手機。

```sh
npm ci --ignore-scripts
./scripts/build-android.sh            # 產生 pi-mobile.apk（release、R8 壓縮，只含 arm64）
./scripts/run-android.sh <adb serial> # 安裝、重開 app、轉發 WebView DevTools
```

`build-android.sh` 建的開發版會開啟 WebView 遠端除錯，可以用 `test/device/ui.sh` 在手機上操作測試。有發布金鑰（`~/.config/pi-mobile/release.env`）時，它用發布金鑰簽章、版本號跟 `package.json` 一樣（名稱加 `-dev`），所以開發版和正式版可以互相覆蓋安裝，不刪手機上的資料；沒有金鑰時用本機的 debug keystore，這樣的開發版和正式版不能互相覆蓋，換的時候要先移除，資料會一起清掉。

**手機上的 Linux（原型，分支 `linux-env`）**：預設不帶 Linux，建置也不下載任何東西，app 跟 main 一樣（不註冊 `Linux` 外掛，手機 Bot 用 just-bash）。`-PpiLinux=true`（或 `ORG_GRADLE_PROJECT_piLinux=true`）時帶 pi-linux，Android 手機上的 Bot 用它跑檔案工具和 bash（`android/app/pi-linux.gradle`、`LinuxPlugin.kt`、`linux/LinuxService.kt` 在 `:linux` 程序）。用的是 `android/pi-linux.json` 釘住的 pi-linux release：第一次下載到 `~/.cache/pi-mobile/pi-linux/<SHA-256>/`、核對 tarball 的 SHA-256 再解開，之後用快取。開發 pi-linux 時用 `PI_LINUX_DIR` 指向本機的 embed 成品，它優先於釘住的版本（只設 `PI_LINUX_DIR` 也算打開；`-PpiLinux=false` 一律關掉）。不論來源，建置都核對成品的格式、ABI、JNI 類別名稱和每個檔案的大小與 SHA-256，少檔、多檔、對不上都會停下來。

```sh
ORG_GRADLE_PROJECT_piLinux=true ./scripts/build-android.sh
PI_LINUX_DIR=~/github/pi-linux/build/embed-artifact ./scripts/build-android.sh
```

原型要和日常的 app 並存安裝時（另一個套件名 `dev.geminixiang.pimobile.linux`、名稱「pi Linux」，不會遷移日常 app 的 Bot），用 `./scripts/build-linux-side.sh [輸出路徑]`：用釘住的版本（或 `PI_LINUX_DIR`），輸出 `/tmp/pi-mobile-linux-side.apk`，最後印出 pi-mobile 和 pi-linux 的版本與 APK 的 SHA-256。

發布用的版本：

```sh
./scripts/release-android.sh   # 產生 pi-mobile-<package.json 版本>.apk，印出 SHA-256
```

它用 `~/.config/pi-mobile/release.env` 指定的私鑰簽章（金鑰不在 repo 裡），**關閉遠端除錯**，並從 `package.json` 帶入版本號。不同金鑰簽的 APK 不能互相覆蓋安裝，要先移除舊的（手機上的對話會一起刪掉）。

App 內的更新（設定頁最下面的「更新到 <版本>」）讀 GitHub 上最新的 release：tag 比裝著的版本新（`-dev` 不算），而且有 `pi-mobile-<版本>.apk` 和 GitHub 給的 SHA-256 時才出現。按下去由原生端下載到 app 的快取、核對 SHA-256、確認是同一個套件、同一把金鑰簽的，再交給 Android 的安裝畫面；第一次 Android 會要你允許 Pi 安裝應用程式，允許後 Android 16 不會自己接著安裝，要回到 pi mobile 再按一次。在模擬器從 0.8.99 更新到 0.9.0 時，資料有保留。所以 release 的 APK 檔名不要改；用 debug keystore 建的開發版會被擋下（「用不同的金鑰簽章」），要先移除。

## 把電腦交給 pi

電腦（macOS、有 systemd 的 Linux，或 Windows）要裝好 Tailscale，並登入跟手機同一個帳號。在電腦上執行一次：

```sh
curl -fsSL https://github.com/geminixiang/pi-mobile/releases/latest/download/install.sh | sh
```

Windows 在 PowerShell 執行（`bash` 工具走 Git Bash，要先裝 Git for Windows）：

```powershell
iex ([Text.Encoding]::UTF8.GetString((iwr -useb https://github.com/geminixiang/pi-mobile/releases/latest/download/install.ps1).Content))
```

它會安裝 `pi-mobile`，並設定成登入時自動執行 `pi-mobile serve`。之後可以用 `~/.pi/mobile/bin/pi-mobile status` 確認它有沒有在跑。最後印出一個名稱，到手機的設定 › 電腦輸入它。

- **直接**：Bot 以你的帳號、從家目錄操作這台電腦。
- **容器**：電腦上有 docker、podman 或 nerdctl 時才會出現。第一次按下時會在電腦上建好兩個 image：
  - `pi-mobile/sandbox`：Debian 13、Node 26（npm、pnpm）、Python 3.13 + uv、git、gh、gcloud、cf、wrangler、az、build-essential、sqlite3、ImageMagick、ffmpeg、pandoc、poppler-utils、Noto CJK 字型。
  - `pi-mobile/egress`：mitmproxy 加上 `credentials.py`。

  所有 Bot 共用 `pim-main` 這個容器。憑證只留在手機上。

設計見 [design/computer-host.md](design/computer-host.md)。開發電腦上的 pi-mobile：

```sh
cd host && go build -o /tmp/pi-mobile-darwin-arm64 . && PI_MOBILE_URL=file:///tmp/pi-mobile-darwin-arm64 sh install.sh
```

移除：`sh host/install.sh uninstall`；Windows 下載 `install.ps1` 後執行 `.\install.ps1 uninstall`。

## 測試

```sh
npm run check                                   # 型別檢查、規則、合約，最後是 host/ 的 go vet 和 go test（要裝 Go，版本見 host/go.mod）

# 手機上的 UI（先跑 run-android.sh 轉發 DevTools）
CDP_PORT=9333 ./test/device/ui.sh 'async () => { return (await window.piRuntime.bots()).map((bot) => bot.name); }'
```

push 到 main 和開 PR 時，CI 會跑一次 `npm run check`（`.github/workflows/check.yml`）。

改到打開系統設定的外掛方法（`open…Settings`、`openAppInfo`）時，跑 `./test/device/settings-shortcuts.sh <serial> <DevTools port>`：每個都呼叫一次，pi 的程序換了就算失敗。系統只給系統 app 的頁面（例如 `ACCESSIBILITY_DETAILS_SETTINGS`，要 `OPEN_ACCESSIBILITY_DETAILS_SETTINGS`）`resolveActivity` 照樣找得到，開下去才丟 `SecurityException`，讓 pi 整個崩掉。

改到 host 的電腦操作（`host/computer/`）時，跑 `./test/device/wayland/run.sh`（要 Docker 和 Go，約 2 分鐘）：在容器裡起一個無頭的 GNOME 48 Wayland 桌面（gnome-shell、xdg-desktop-portal-gnome、PipeWire），自己按下遠端桌面的授權、用存下的 token 重連，再讓 host 在文字編輯器裡多行貼上（中文、符號、空行）、雙擊換字、`ctrl+end`、`ctrl+s`，最後比對存檔內容和剪貼簿有沒有放回原樣；失敗時印出差在哪、留下截圖。這個桌面沒有實體鍵盤：腳本自己開一條遠端連線一直不關，當作插著的鍵盤，否則鍵盤會隨連線開關忽有忽無。Windows、macOS 和 X11 用真機或 `Xvfb` 測。

`npm run check` 也檢查 Git 已追蹤的 README、DESIGN、AGENTS、`docs/` 和 `.pi/skills/` Markdown。`test/doc-prose.ts` 會指出檔案、行號和 unslop 規則編號。發布紀錄、程式碼片段和連結網址不檢查。

### 驗證證據

改到畫面的 commit（`src/` 或 `packages/*/src/` 底下的 `.tsx` 或 `.css`）在訊息裡寫一行 `Evidence:`，說證據在哪裡；`test/evidence.ts`（`npm run check`）檢查還沒推上 `origin/main` 的每個 commit：

```
Evidence: before/after ~/pi-tasks/shots/settings-{before,after}.png (emulator-5554, 412 px)
Evidence: before/after shots in the PR; perf scroll,stream 3 runs: test/perf/out/after.json, scroll gfxJank 1.2 → 1.1 %
Evidence: none, the label's typo; nothing else moves
```

- 截圖：同一個畫面改前、改後各一張，在模擬器（`adb -s emulator-5554 exec-out screencap -p > before.png`）或 Chrome 412 px 寬；手機和 iPad 只在使用者同意時用。截圖不進 repo，放在報告或 PR 裡，`Evidence:` 寫路徑或連結。
- 效能：改到對話、捲動、串流或動畫時，照下一節跑 `test/perf/run.ts`，寫出場景、次數和前後的數字。
- 小改動（文字、看不出差別的重構）寫 `Evidence: none, <為什麼>`。這一行不擋任何改動，只讓「有沒有看過」變成要回答的問題；發版時從這些行找出還沒在裝置上看過的畫面（release skill）。
- 只查還沒推出去的 commit：CI 的淺 checkout 沒有 `origin/main` 以外的歷史，在那裡等於不查。

### 效能量測（120 Hz）

只在 S24 上量；模擬器的 vsync、GPU、CPU 都不是手機的，數字只能拿來驗證腳本。

```sh
node test/perf/server.ts &                                  # 固定輸出的模型（localhost:8399）
node test/perf/fixture.ts setup <serial>                    # 測試 provider、「測試效能」Bot、30 則固定回答
node test/perf/run.ts --serial <serial> --label before     # 5 個場景，各暖機 1 次、量 5 次，取中位數
node test/perf/run.ts --serial <serial> --label after --compare test/perf/out/before.json
node test/perf/fixture.ts teardown <serial>                 # 移除 Bot、provider 和它的 key
```

- 場景：`scroll`（往上 3 次、往下 3 次 fling）、`stream`（停在底部串流約 10,000 字、42 秒，每 150 ms 一批）、`streamscroll`（串流中來回捲）、`typing`（輸入框打 30 個字，每 120 ms 一個，用 DevTools 的按鍵事件直接送進 WebView：`adb input text` 會先進手機的輸入法，中文輸入法下量到的是組字，不是 app）、`panel`（側欄開關 3 次）。`--scenes` 可以只跑其中幾個。
- 量多少：平常的改動只跑它碰到的場景、量 3 次（`--scenes scroll,stream --runs 3`），例如對話裡的元件、樣式、圖表。每一幀都會跑的程式（串流渲染、捲動和手勢的處理、動畫、對話怎麼掛上每一則），以及從上次量過的那一版以來動過畫面的發版（`src/app/`、CSS、WebView 或原生畫面），才跑全部場景、各 5 次：零碎的改動各自在誤差內，累積起來的退化在發版前抓。整版都沒動到畫面的發版不量，在發版的 commit 寫明；下一次量的發版仍和上次量過的那一版比。
- `gfxSlowMoving`、`gfxSlowMovingPct`、`gfxSlowAfterIdle` 把慢的幀（超過 1.5 個 vsync）分成兩種：離上一幀不到 4 個 vsync 的是連續動畫中的幀，看得出卡；之前閒了 4 個 vsync 以上的是閒置後的第一幀，GPU 已經降頻，常常慢，但畫面本來就停著，看不出來。`run.ts` 每 0.7 秒讀一次 `gfxinfo framestats`（只留最近 120 幀）拼出每一幀。目標仍然看 `gfxJankyPct`（全部的幀）；這兩個數字用來分辨掉的是哪一種（docs/research/streamscroll-perf.md）。「慢」是從 vsync 到畫完超過 12.5 ms，和 gfxinfo 的 deadline 不同（gfxinfo 容許排隊中的 buffer），所以 `panel` 這種一直在動的場景，`gfxSlowMoving` 會比 `gfxJankyPct` 算出的幀多。
- 一幀的預算是 8.33 ms，超過 1.5 個 vsync（12.5 ms）就算掉幀。`gfx*` 來自 `dumpsys gfxinfo`，是畫面實際送出的幀，包含 compositor 和 GPU；`raf*`、`loaf*`、`input*` 是頁面的主執行緒（rAF 間隔、Long Animation Frames、Event Timing），用來找原因。
- 頁面不在 120 Hz、開著的不是測試 Bot 時，`run.ts` 拒絕量。每一次量之前，熱狀態要是 0、AP 不超過 50°C，不然就等（`PERF_MAX_THERMAL_STATUS`、`PERF_MAX_AP`）。充電時手機比較熱，量要比較的數字前先拔掉。
- `typing` 時 Samsung 把更新率降到 60 Hz（真的用手指點輸入法也一樣），GPU 也因為每個字只畫一幀而降頻，所以 `gfx*`、`gpuP99`、`raf*` 量到的是降頻，不是 app。只看 `inputP95`（按鍵到畫面，Event Timing 取整到 8 ms，2026-10-29 在 S24 上量到約 32–40 ms，連整串對話都不畫也一樣）和 `inputProcessingP95`（事件處理，含 React 更新，同日量到約 6–8 ms，這段才是 app 能改的）。
- 掉幀從哪裡來、哪些方向已經試過沒有用，見 [research/render.md](research/render.md)。
- 每次 `stream` 都會在對話留下一則回答，DOM 越跑越大（每次約 +230 個節點，記在每一輪的 `nodes`）。比較前後時，兩邊都先 `teardown` 再 `setup`。
- pi 是從通知或連結打開的時候，每次重新載入都會回到那個 Bot，不是 fixture 設定的測試 Bot。`setup` 看到開著的不是自己的 Bot 就停下來、什麼都不改（2026-11-24 以前它會把開著的那個 Bot 換成測試模型）；這時從圖示重開 pi 再跑一次 `setup`。
- 隔了一段時間、重裝過的兩輪之間，同一版的 `stream` gfx 掉幀量到過 1.8 % 和 2.5 %（2026-11-24，S24，見 [design/ui-package.md](design/ui-package.md)）。要比較的兩版在同一輪裡接著量。

iPhone（60 Hz）用同一支 `run.ts` 加 `--ios`，經 MacBook Air 上的 CDP 橋（見 `.pi/skills/device-testing/SKILL.md` 的 iOS 一節）：

```sh
PERF_HOST=<這台 Mac 的 tailnet IP> node test/perf/server.ts &
export CDP_PORT=9223 PERF_BASE_URL=http://<這台 Mac 的 tailnet 名稱>:8399
node test/perf/fixture.ts setup ios
node test/perf/run.ts --ios --label iphone
node test/perf/fixture.ts teardown ios
```

- iPhone 連不到電腦的 `localhost`，ATS 又擋直連 `100.x` 的 HTTP，所以假模型聽在 tailnet IP、provider 用 tailnet 名稱。
- 場景是 `scroll`、`stream`、`streamscroll`、`panel`；捲動和開關側欄由頁面上的程式做（`scrollBy` 平滑捲動、按鈕和 Escape），量不到手勢處理。`typing` 不跑：這台電腦沒辦法在 iPhone 上打字。
- 只有頁面的 `raf*`：WebKit 沒有 Long Animation Frames、Event Timing 也只有部分，更沒有 `gfxinfo`，所以 iPhone 的數字只跟 iPhone 自己比，不跟 S24 比。一幀的預算照頁面量到的更新率算（60 Hz 是 16.7 ms）。
- 跑的時候 iPhone 要解鎖、pi 在前景、關掉低耗電模式；側欄開著時 `run.ts` 拒絕量。
