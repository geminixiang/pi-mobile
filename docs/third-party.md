# 第三方素材

## Simple Icons

設定 › 連接的服務裡的品牌圖示來自 npm 套件 [simple-icons](https://simpleicons.org) 16.36.0（CC0-1.0），由 `src/mcp/catalog.ts` 的 `icon` 欄位指定。圖示是各品牌的商標，只用來標示該服務。

## Lucide

自動化的圖示在 `src/triggers/TriggerIcon.tsx` 的 `TRIGGER_PATHS`，其他圖示在 `packages/pi-mobile-ui/src/elements/icons.tsx`。自動化的圖示取自 [Lucide](https://lucide.dev) 1.61.0：clock、headphones、bell、map-pin、wifi、battery-charging、battery-low、lock-open、image、car、globe、bluetooth、footprints、bike、person-standing。clock 和 globe 的圓半徑從 10 改成 9，跟 app 其他圖示的外框一致；其餘照原樣，只換成 app 自己的線寬。輸入框「附加」選單的相機（`CameraIcon`）也取自 Lucide 的 camera。設定首頁的模型、帳號、連接的服務、手機、自動化、資料庫（`ModelIcon`、`KeyIcon`、`PlugIcon`、`PhoneIcon`、`AutomationIcon`、`DatabaseIcon`）取自 Lucide 1.61.0 的 sparkles、key-round、plug、smartphone、zap、database，只換成 app 自己的線寬；全域記憶與電腦沿用 app 既有的 `MemoryIcon`、`TerminalIcon`，與 Bot 面板和抽屜一致。自動化列表的 `RepeatIcon`、`CalendarIcon`、`SkipIcon` 取自 Lucide 的 repeat、calendar、skip-forward，日曆改成直角，其餘照原樣。右側欄「能做什麼」與工具方塊的圖示（`src/app/bots/Abilities.tsx`、`src/app/bots/PlainTiles.tsx`）則直接來自 npm 套件 `lucide-react` 1.59.0（同為 ISC 授權）。

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```
