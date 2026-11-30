pi mobile：Android 的手機 Bot 可以直接在手機上跑 Alpine Linux。iPhone、iPad 照舊用 just-bash。

> **非官方社群專案**：pi mobile 不是 [pi](https://pi.dev) 官方產品，與 Earendil 沒有關聯，也沒有經過他們背書。問題請回報到這個 repo。

## 下載

- **Android**：在設定最下面更新，或手動覆蓋安裝 APK。不用先移除 App。需要 Android 16 以上、arm64 手機。
- **iPhone、iPad**：從 TestFlight 更新。

## 這一版有什麼

- **手機上就能跑 Git、Go 和 Python**：Bot 可以用 `apk` 安裝它需要的套件，再直接在手機上抓程式碼、改檔、跑測試。不必先配對一台電腦。下載與編譯會用網路、儲存空間和電池。
- **工作區可看 Git 變更**：Android 手機 Bot 打開工作區，就能在「變更」分頁看檔案差異。

## 要注意

- 既有 Bot 第一次打開資料夾時會複製舊檔，原本的檔案保留。裝回舊版只會看到舊副本；要帶回 Linux 裡的新修改，先匯出。
- 手機上的指令會在目前回合等到結束，不支援離開回合後繼續跑的工作。持久檔案請放在 Bot 資料夾，不要放 `/tmp`。
- 更新後若 Android 關掉無障礙服務，到設定 › 手機 › 代你操作 App 再打開。
