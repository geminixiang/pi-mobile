# Huninn

Google Fonts 的 [Huninn Regular 原檔](https://github.com/google/fonts/blob/6545473dad45753506227374068a150d3abb577b/ofl/huninn/Huninn-Regular.ttf)（固定版本）。只轉 WOFF2 容器，未裁字或改 glyph。上游 [OFL 1.1](OFL.txt) 隨 App 封裝，`public/licenses/` 指向這份，沒有第二份授權內容。

重現：對上面的 TTF 執行 `uvx --from 'fonttools[woff]' fonttools ttLib.woff2 compress Huninn-Regular.ttf`。

原型的亮色 token 目前只備好，不套到既有畫面。正文和缺字交給 Android／iOS 的系統 CJK 字型，不另封裝 Noto Sans TC。
