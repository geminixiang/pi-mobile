# 收件匣：打開 pi，不用先補對話

**核心目的：** 隔一週打開，掃一眼就知道哪些事需要我、pi 已經做了什麼。不用先想起進度，不用打一輪問題找背景，也不用追問到底有沒有寄出。

## 用起來的樣子

手機一般開啟先到「收件匣」（暫名），左側欄仍是找 Bot、打開對話的地方。每件事只留一張最新的卡：發生什麼、pi 做到哪、來源在哪。先顯示要我決定的事，再顯示值得看的結果。結果不用按「已讀」清空；重複巡視、工具步驟和等待中的瑣事留在對話。沒有要做的事就留白；來源沒查完就寫「部分未查」，不是「沒事」。

要寄信時，把對象、管道、全文和附件直接放在卡面，我看得懂就按一次；想改才進對話。結果卡則是一按展開來源，不要求我做事。像面談已排進行事曆、但還沒回信，是兩個事實；像官網沒留言欄而停住，要明寫沒送出，不能拿原本同意的文字改送成履歷。

[一頁畫面稿](cards.html) · [有卡等著](cards-waiting.png) · [展開一張](cards-expanded.png) · [沒有待辦](cards-empty.png)。畫面稿用改寫案例，核准是目標畫面，不是首輪試做。

## 三個畫面稿

S24 上原版的「可口程度」是 4.5／10。收件匣的骨架不換，只比同一封草稿、三則回條和同一個空態，看看哪一種會想打開。三版都可以用 `?state=waiting`、`?state=expanded`、`?state=empty` 直接看狀態。

| 畫面 | 刻意放寬的慣例 | 手感與代價 |
|---|---|---|
| [V1 Feed](cards-v1.html) · [首屏](cards-v1-waiting.png) · [滑動中](cards-v1-gesture-1.png) · [下一張](cards-v1-gesture-2.png) | 不做密列表：放大首字方塊、標題和整塊 Bot 色面；色面是識別區，不是側邊線 | 垂直滑或按箭頭換卡，核准與先不寄在拇指邊；專注一件事，但比較多件要多滑。滑到尾端不算核准，也不能蓋掉還待決定的事 |
| [V2 Stack](cards-v2.html) · [首屏](cards-v2-waiting.png) · [飛出](cards-v2-gesture-1.png) · [下一張上來](cards-v2-gesture-2.png) | 容許三層卡紙和顯眼倒數；空態多一個落下的勾與短回條，不只一行字 | 點核准，前一張飛開、後一張接上；倒數的是還沒看完的卡，不是成功送達。模擬核准後仍明寫尚未寄出 |
| [V3 Rich list](cards-v3.html) · [首屏](cards-v3-waiting.png) | 列加高、給色籤與早安摘要，比原本的列表更鬆；仍不加列表外框 | 用 App 現成像素頭像做辨識，點開時原列不移、來源彈一下；全貌最好掃，但不如前兩版專注 |

畫面稿沒裝 Motion。真做時 V1 滑動仍讓同一段 rAF 管拖曳與回位；不把位置交給第二套。若 V2 的前後卡進出，或 V3 的單段彈簧難以用 CSS 維護，才評估 `m` ＋ `LazyMotion` ＋ `domAnimation`，只讓它接手那些節點的 `transform`／`opacity`，不加 `domMax`、`layoutId`、滾動動效或循環。用 [Motion 的功能包尺寸](https://motion.dev/docs/react-reduce-bundle-size)做預估，實際分包和 S24 trace 要量過再決定。

## 互動

- **有回應，不自己動。** 點卡片時標題留在原位，版面一次定位，證據在原列下方短短淡入、位移，不讓列表抽動。核准按下有很小的回彈，送達以回條為準，不把按下或震動當成寄出。「今天沒事」等最後一件處理完才淡入；本來就空，打開直接顯示。首版不做滑動；若值得試，只讓滑動收起已處理的回條，不用手勢寄信或送件，也不取代可點的操作。
- **首步不加 Motion。** 借它的連續感，不用 `layoutId` 或彈簧庫。點按與淡入只用短的 CSS `opacity`／`transform`，無循環、無裝飾，串流、捲動中不播放，減少動態設定下直接切換。真要做拖曳，由手指和同一段 `requestAnimationFrame` 接手回彈，不用 CSS／WAAPI 接棒；[iPhone 上 WebKit 會留下過時的 transform](../../.pi/skills/css/SKILL.md#L75)。照 [DESIGN.md:126](../../DESIGN.md#L126)，工作只用靜止黃點。
- **效能。** 實作在 S24 120 Hz 用 [`test/perf/run.ts`](../../test/perf/run.ts) 跑改動前、後的 `scroll`、`stream`、`streamscroll`、`typing`、`panel` 各 5 次（有逐幀動畫）；比中位漏幀率與掉 vsync。現有場景只量對話／側欄，另用同套 trace 量收件匣展開、核准回饋、空態切換各 5 次，對照關動畫的同一版；若加滑動也量，並在 iPhone 驗證放手又接回不卡在半途。現在只畫了手機尺寸的 3 幀：[收起](cards-waiting.png) → [淡入中](cards-opening.png) → [展開](cards-expanded.png)，不是實機數據。

## 形狀

- **排程已經會叫醒 Bot。** Android 的通知事件及定時喚醒走 [TriggerReceiver](../../android/app/src/main/java/dev/geminixiang/pimobile/TriggerReceiver.kt#L19) → [processTriggerEvents](../../src/triggers/events.ts#L60) → [同一條對話的 `submit`](../../src/triggers/runs.ts#L490)。沿用[晨報](../../src/skills/builtin/morning-brief/SKILL.md#L8)的並行查來源與揭露缺口，及[白天巡視](../../src/skills/builtin/daytime-check/SKILL.md#L9)的只報變化，不搬它們的固定時段。`notify` 是提醒，不是收件匣的資料庫；iOS [未註冊 `Triggers`／`Notifications`](../../ios/App/App/MainViewController.swift#L35)，只有個別回合完成通知的 [`KeepAlive` 備援](../../src/app/session.ts#L307)，背景更新不能承諾跟 Android 一樣。
- **卡是讀法，不是另一份事項。** 畫面呼叫 `inboxOf(items, briefs)`，回傳能直接渲染的列；期限、等待、結束仍由 [`note_item`／`ItemDoc`](../../src/items/tool.ts#L25) 管，核准仍交給原本的執行入口。沿用[工作台 `boardOf`](../../src/workbench/board.ts#L64)從資料算畫面的做法，不把工作台或對話的 UI 狀態搬過來。每個參與的 Bot 在原本的回合用 `write` 更新一份短摘要；比照[結果卡](../../src/interaction/pages.ts#L11)只取已成功寫入的本機對話紀錄，不在開 App 時連電腦讀檔。摘要是回報用，不重存事項的狀態。
- **Bot 要交回條，不交流水帳。** 英文 Bot 技能草案：`Prepare from available sources. Report only material changes. Keep one current brief with the checked time, coverage, and source references; distinguish missing evidence from no change. Prepare drafts without sending, uploading, submitting, or deleting.` 讀入時經 `src/parse.ts` 驗證：已查／部分未查（含原因）／還沒有可用摘要；每個變動有時間及可打開的來源。寄件收據、原信、已讀和無回覆分開；未確認就不顯示完成，也不重送。
- **先不搬核准。** 現有[問題卡](../../src/interaction/QuestionCard.tsx#L9)送出文字，[`questionStates`](../../src/interaction/answers.ts#L7)把下一則使用者訊息當答案，不能拿未答卡直接當長期授權。日後真要在收件匣送出，須讓同一個執行閘接受綁定 Bot、草稿版本、管道及對象的一次核准；變了就不送。現有的[外部內容閘](../../src/agent/outside.ts#L134)不是這個契約，不繞過它，也不先做第二條送出路徑。

## 候選與取捨

| 方案 | 打開、行動 | 電耗、模型 | 風險與維護 |
|---|---|---|---|
| **A 跨 Bot 收件匣**：App 合併 Bot 回條及事項 | 打開就看；未來同張卡按一次核准 | 用同一輪產出，開啟只讀本機；多摘要的 tokens 要量 | 跨 Bot 排序有成本，但來源各有一個 owner、不另存已讀或待辦。換成帳務、行程也讀相同的回條，不寫死服務 |
| **B 對話頂端**：每個 Bot 用現有 Bot 的對話畫待辦及結果 | 一個 Bot 時最快；多 Bot 就得猜要去哪一條 | 同樣不需新喚醒或模型回合 | 不另存資料就很簡單，但為了找到該去哪個 Bot，終究要跨 Bot 索引；不能再手同步一份 badge，也不能重複實作核准 |
| **C 只用系統通知**：`notify` 發摘要，點開回原對話 | 有通知時快；清掉、關通知或隔一週就找不到 | 不新增輪詢，但每張都通知會多亮屏；較短的摘要不代表少查資料 | 鎖屏隱私、舊通知與跨平台差異；拿系統托盤當待辦 owner 會和 pi 分叉，完整草稿也放不下 |

選 A：不讓人先猜 Bot。借 B 的原對話查證、C 的少量急件提醒。接受跨 Bot 排序和回條的少量 tokens，不用新增喚醒來換即時。以上是讀碼後的預估，沒在手機量。

## 第一步與兩週驗證

只用求職管家本身已有的排程與可用來源，每輪最多改寫同一份短摘要；含推薦去重、草稿和可查的收據。不加全域 flag：試用裝置由這個 Bot 發出首份有效摘要才以收件匣開啟，其他 Bot 與沒有摘要的裝置照舊；不用 Bot 名稱判斷。不新開輪詢、工具或權限；核准及寄送留在現有對話，先驗證少打字這件事。

先錄一週現況，再量試用兩週（S24，同 Bot；手記，不傳正文）：每次有事可做的開啟，到第一個有用結果或核准的中位秒數少一半；要打字追查、問有沒有做成的開啟比例少一半；逐件對照來源，不能漏到期決定或出現未核准送出。另記每輪新增 tokens、每日喚醒、無事日有沒有被打擾；有漏件或多喚醒就不擴大。跨平台可用性另驗，不從 S24 推論。

## 要你決定的

- 事情都處理完了，首頁要完全空白，還是留最後一筆有用結果？建議留一筆近期結果在下方，不做未讀數。
- 來源少查一個，要立刻通知，還是開 pi 再看到？建議只在會影響期限時通知，其他在卡上寫清楚。
- 回信選項若一眼就看得到全文，要直接核准發出，還是仍先回對話？建議先用對話試兩週，確認真的少打字，再改成一次核准。

## 對未來的影響

收件匣不擁有排程、事項、核准或外部送達狀態，不新增 OS 專屬的第二個待辦清單。新增的風險是回條格式和新鮮度；將來只留一個解析入口，驗證「缺資料不是沒事」，不另創事件總線。核准契約與跨平台喚醒不在這次做。
