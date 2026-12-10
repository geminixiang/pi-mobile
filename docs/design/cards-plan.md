# 收件匣實作計畫

**目的：** 打開 pi 就知道要不要做事，不必先補讀對話。把[已選定的 App 原型](app/index.html)做進產品，但「核准」不能畫成「已寄出」。這份先定要改的邊界，不改產品程式。

## 設計系統和 App 骨架

- **素材只進 `packages/pi-mobile-ui`。** [新 token](foundation.md)進 [`tokens.css`](../../packages/pi-mobile-ui/src/styles/tokens.css#L1)，走[原有 layer](../../packages/pi-mobile-ui/src/styles.css#L1)，舊名暫指新 token。離線 WOFF2 加兩份 OFL 1.1 版權／授權：Huninn 400 標題，Noto Sans TC 400／700 正文及缺字。本機 `@font-face`、`swap`、Unicode 分片，不擴大 [`fonts.ts`](../../packages/pi-mobile-ui/src/styles/fonts.ts#L6) 的啟動 `load()`。五表情機器人與立體圖示有實際消費者才由 [`./elements`](../../packages/pi-mobile-ui/package.json#L7) 匯出，不讀 Bot 或 runtime；[層檢查](../../test/code-rules.ts#L340)不改。
- **同一次換 `DESIGN.md` 和規則。** [`stylelint.config.js:17–24`](../../stylelint.config.js#L17)：字重放寬為 100–900／`inherit`（Huninn 不假裝有多個字重）；圓角檢查認新角色 token；允許 `:focus-visible`，同步拿掉 [`base.css:1`](../../packages/pi-mobile-ui/src/styles/base.css#L1) 全域 `outline` 重置。移除 [`no-side-stripe`](../../stylelint.config.js#L8)、`selector-class-pattern` 的 `.menu`／`.group` 禁令，和 [`test/code-rules.ts:52–74`](../../test/code-rules.ts#L52) 的 `OLD_BOXES` 分支及只為它存在的掃描。允許有外框的列表，但不因此重寫 `RowList`。不動技術規則：`!important`、`backdrop-filter`、特異性、JSX 只給 CSS 變數、分層與副作用限制。同步改 `AGENTS.md` 規則表及 CSS skill，不能讓舊規則從另一份文件回來。
- **靜止黃點不是硬規則；效能是。** [`App.tsx:191`](../../src/app/App.tsx#L191) 和 [`looks.css:117`](../../packages/pi-mobile-ui/src/styles/looks.css#L117) 不是 lint：新畫面只在真實狀態改變時換表情，可短彈一下；工作行可留靜態記號，不在串流或捲動時動。保留並收緊 [`keyframes-compositor-only`](../../stylelint/keyframes-compositor-only.js#L4)／[`transition-no-layout`](../../stylelint/transition-no-layout.js#L4) 到 opacity／transform（含 translate、scale、rotate）；瞬時換色不算動畫。將 [`looks.css:21`](../../packages/pi-mobile-ui/src/styles/looks.css#L21)、[`settings.css:10`](../../src/app/settings/settings.css#L10)、[`styles.css:81`](../../src/app/styles.css#L81) 等舊 transition 改即時或疊層淡入。[禁止無限動畫](../../stylelint/no-endless-animation.js#L4)仍在，撤掉舊連線圖的例外，將 [`bots.css:166–216`](../../src/app/bots/bots.css#L166) 無限跑的部分改成靜態數字／有開始與結束的回饋。按壓保留 [`data-pressed`](../../src/app/press.ts#L32)，不開 `:active`；拖曳和回位同一 owner，不讓 CSS 接手舊的位置。S24 量測不豁免。
- **手機只有一個導航狀態。** [功能地圖](../feature-map.md)的「左側欄」搬成 **Bot** 分頁的 `BotList`（含新增、設定）；原「右側欄」的 `BotPanel` 搬成列選中的 **Bot 資訊**，沿用連線圖、能做什麼、自動化、記憶、技能與 Bot 詳情。模型只從 Bot 資訊的連線圖開；對話的頂列保留瀏覽器和工作區，不再有開 Bot 資訊、模型的第二顆按鈕。撤掉手機的雙側 `SideSwipe` 開啟與 HTML 成果的 `openSide` 入口（[`App.tsx:140、282–352`](../../src/app/App.tsx#L140)、[`PageFrame.tsx:57`](../../src/interaction/PageFrame.tsx#L57)）。大螢幕保留頭像條／工作台／舞台／托盤，同三個目的地由頭像條進，不疊手機底欄（[`layoutAt`](../../src/workbench/layout.ts#L10)、[`App.tsx:475`](../../src/app/App.tsx#L475)）。`session` 的 route reducer 管分頁與子頁，`open(id)` 仍是唯一 Bot 切換；分享、通知與開檔走相同路由，不另外組畫面（[`session.ts:170、286`](../../src/app/session.ts#L170)、[`App.tsx:76`](../../src/app/App.tsx#L76)）。退回先關 [`Sheet`](../../packages/pi-mobile-ui/src/shell/Sheet.tsx#L18)／子頁，再回收件匣；寬窄切換不另開 controller。更新功能地圖；一般開啟有新鮮首份回條才預設收件匣，未設定或未巡視不假裝「今天沒事」。

## 回條與核准：兩層狀態，不讓文案代簽

文字測試（本機報告「欄位先不加長，先補狀態」及五張最差卡）保留 **14／26／300 字**：`title`／`line`／`body` 按 Unicode code point 算；來源、缺口與完整草稿另放詳情。`CardProposal` 是短文案＋穩定 `key`＋`kind`（回條／待處理）＋有類型的來源、事項或執行參照；不能提交 `status` 或聲稱來源為使用者。已核准用的原文不是模型摘要，也不被 300 字截斷。兩個狀態位是**事件事實**與**本人的下一步／對外結果**，例如「已入曆｜確認信未寄」；獨立查核也能並列「來源 A 部分｜來源 B 未查」。投影按欄位產生標籤，不拼成一個模糊的「完成」。

**選 `publish_brief`，不靠 `write`。** 兩個呼叫草圖（純方案，未新增介面）：

```ts
function publishBrief(bot: BotId, raw: unknown): Promise<Published | Invalid> { throw new Error("not implemented"); }
function inboxOf(briefs: readonly Brief[], facts: Facts): InboxView { throw new Error("not implemented"); }
function cardsFromWrites(entries: readonly EntryRecord[]): InboxView { throw new Error("not implemented"); }
```

複核偏好借[工作台的成功 `write`](../../src/workbench/board.ts#L143)；但 [`active-view.ts:13–24`](../../src/agent/active-view.ts#L13) 壓縮後裁歷史，讀檔要連電腦，另存快取又多一個 owner。選本機發布：既有回合用 codemode 按需呼叫，`defineAppTool` 驗外殼；Bot 由 `api.conversationId` 取得，回條在 [`parse.ts:30`](../../src/parse.ts#L30) `check` 一次並核對參照，失敗保留前版。新 per-bot v1 doc 只存最新原始回條，runtime 訂閱；不存首頁或已讀，也不挪用天氣／警示的 [`ResultsDoc`](../../src/agent/results.ts#L28)。舊 [`inboxOf`](../../src/app/docs.ts#L25) 只把 helper 改名 `queueOf`，仍讀原工具佇列。

`inboxOf` 是純投影：事項從 [`ItemDoc`](../../src/items/items.ts#L20)，實際核准從核准紀錄，寄件／送件從可綁到該動作的工具回執。MCP 有 [`structuredOutput`](../../src/mcp/mcp.ts#L44) 但不保證每個服務會給；試做只讓已知 schema 的執行 owner 留下 id／時間等可核對事實，不能對 codemode 的列印文字或 assistant prose 正則猜成功。已入曆可接 [`Calendar.insertEvent` 的事件 id](../../src/calendar/tool.ts#L204)，不是成功寄件。查不到回執顯示「未確認」；只有真的還沒送或工具確定沒送出才顯示「未寄／未送件」。欄位缺、聯絡管道未核實或有占位符就唯讀；特定職缺的門檻不套到別的提案，建議按鈕不算使用者指示，表單不收留言就讓新版重審。開 App 不叫模型、不讀遠端檔、不輪詢：沿用 [Android 事件啟動](../../src/triggers/events.ts#L60)，iOS 現有[原生註冊](../../ios/App/App/MainViewController.swift#L35)沒有 `Triggers`／`Notifications`，只承諾讀到已保存的回條。

**一按只允許同一份送出。** 不走 [`ask_user`](../../src/interaction/tool.ts#L26)／下一則訊息，也不把同意塞進 [`OutsideDoc`](../../src/agent/outside.ts#L77)；它是另一個外部內容判斷，現有 `sends: true` 是 [`tell_agent`](../../src/computer-agents/tool.ts#L114)，[手機畫面](../../src/phone-screen/confirm.ts#L29)又有自己的檢查。首個可送通道只接可驗證版本與回執的郵件：把抽屜接到現有 [`Forms` 待答](../../src/agent/forms.ts#L43) → [stateless MCP 同參數、同 `requestState` 的續接閘](../../src/agent/mcp-stateless.ts#L82)。目前 `FormRequest` 只有訊息和 schema，**還不符合**。先讓服務能力提供結構化的完整不可變提案；用既有 MCP 原路送答，不加新的發信路。若現有服務不支援，這個提交只上唯讀確認與「進對話」，不扣住前面步驟。另一案是在收件匣另起一輪依文字核准寄送，比沿用續接多一條可出錯的路，且模型可重解讀收件方，淘汰。通用瀏覽器、畫面送件及任意 MCP 不開一按核准。

核准綁 Bot、草稿 id／版本、寄件帳號／收件人、管道、主旨／正文／附件及續接 id。`Forms` 在續接前一次比對、記同意並領取；郵件端原子比對版本和冪等鍵。變更、過期、刪 Bot 或換連線須重審；重開只查回執、不重送。表單卡與工作台的合格動作走同一抽屜，不可用舊 `answer` 繞過；新增核准 v1 doc，普通 [`FormsDoc`](../../src/agent/forms.ts#L15) 不變。紅測試擴 [`mcp-confirm`](../../test/contracts/mcp-confirm.ts#L65) 的 Platform 路徑：顯示 v1 後換收件人、內容或管道再按，舊 `answer(callId, accept)` 會續接；新版不能發 accept。送端接收後斷線、重開也不得再送或顯示已寄。

## 分步提交與驗收

每步 `npm run check`；動 TSX／CSS 的提交帶 `Evidence:`。S24 120 Hz 前後同一輪；「全」是 [`run.ts`](../../test/perf/run.ts#L8) 的 `scroll,stream,streamscroll,typing,panel`，b 同步更新 `panel` 動作與 fixture 進入指定對話的前置檢查（[`run.ts:255`](../../test/perf/run.ts#L255)）；舊側欄和新抽屜非同一動作，另外留基準。

| 提交 | 驗收及 S24 場景 | iOS |
|---|---|---|
| a 素材、離線字型、token，不接畫面 | 驗本機 WOFF2／OFL 和打包差；原畫面 PNG 不變，無 FPS 場景 | IPA 包內有字型、飛航模式可載，現有首屏不變 |
| b 手機導覽、抽屜原型外殼、同步設計規則 | 舊通知／分享、返回、鍵盤、工作台切寬窄、手機不再能從舊側欄進同頁；全 ×5，加換頁／抽屜 trace ×5 | 瀏海與底部安全區、返回手勢、拖到一半反向、由鍵盤返回 |
| c 唯讀收件匣，只有已安裝發布技能的求職管家先產回條，不比對顯示名 | Platform 實跑壓縮、重開、錯 schema 和文字測試的五種反例；未新增動效，`scroll,streamscroll` ×3，另量首頁冷開／讀取；工具按[上線前流程](../tools.md#新工具上線前)在 S24 測成本、暫存 Bot 自然問題、更新快照和工具表 | 離線看快照、沒背景巡視時明示缺口、從回條返回收件匣 |
| d 核准抽屜和同版本續接 | 上述紅測試、點兩下／失敗／取消，核准和送達各有結果；全 ×5，加實際核准飛卡與降動態 trace ×5 | 連點、反拉、前背景交接和授權彈窗；同樣版本閘，不從另一條執行 |
| e 對話與 Bot 完成換皮 | 截圖和來源定位、長對話／輸入不回退；共享字型、按壓和串流畫面，全 ×5 | `scroll,stream,streamscroll,panel` ×5；實機補鍵盤／放大文字跑版 |

**成本與相容性。** Huninn／Noto Sans TC 原始 TTF 參考約 4.5／11.4 MiB（[Huninn](https://www.uutools.com/resources/huninn)、[Noto Sans TC](https://fontsource.org/fonts/noto-sans-tc/about)）；不是 APK／IPA 增量。a 先比 `dist` 字型總量、同版本 release APK／IPA 內的 Web 資產和壓縮後包重（[Capacitor webDir](../../capacitor.config.ts#L8)），量 S24／iOS 冷開首個可點畫面和 fallback；標題小集合先載，其他切片仍全包離線、不裁罕字。比相同排程的喚醒與待機耗電；前景開啟不加模型回合。iOS 合成器曾在拖曳接回時卡舊 transform（[現有紀錄](../../.pi/skills/css/SKILL.md#L75)），照 b／d 跟手驗。預期**無資料遷移**：[`BotIndex`](../../src/agent/bots.ts#L35)、事項、排程、表單、原對話與 [`pi-mobile.lastBot`](../../src/app/session.ts#L27) key／kind／版本不改；新增文件以空值開始、在 [Bot 移除](../../src/runtime/removal.ts#L44) 時一併退役。驗法：用 `Platform` seam 以舊 schema 開一份含事項、表單、設定、草稿的 store，新版打開能讀、同 id、不補寫或改名，新增回條後再開、刪 Bot 看不到遺留（沿用[舊 store contract 的做法](../../test/contracts/bots.ts#L37)）。目前只對過程式碼，還沒跑升級或實機數字。

## 對未來的影響

收件匣不成為第二個事項表、寄件清單、導航狀態或送出閘門。接受新增一個短回條工具和窄郵件契約，換掉對歷史文字與 `ask_user` 下一句的猜測；證據缺就退回唯讀，先不碰所有通道。產品選擇已反映在上面，沒有需要另問的題；確認計畫後從不改畫面的 a 開始。
