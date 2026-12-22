# CopyAnything

在任意网页或屏幕内容里复制文字：**网页层面的选择/复制限制（CSS user-select、copy/cut/contextmenu 事件拦截、oncopy 属性）由随包的浏览器扩展解除；图片、Canvas、PDF 画布、视频画面或任何应用里不可选中的文字，用本地 OCR 做像素级识读**。OCR 跑在本机（Windows 自带 OCR，不联网）。

## 组成

| 目录 | 内容 |
| --- | --- |
| `lib/extension/` | Chromium Manifest V3 扩展（Chrome / Edge）：解除页面复制限制 + 选区复制 + 框选识图 |
| `lib/engine.js`、`lib/capture.ps1`、`lib/ocr.ps1`、`lib/server.js` | 截图 + Windows.Media.Ocr 引擎与本机回环 HTTP 服务（默认 `127.0.0.1:17991`） |
| `lib/index.js`、`cordis.patch.yml` | DeepSeek Harness 宿主插件：注册 `copyanything_copy_screen` / `copyanything_ocr_image` / `copyanything_ocr_service` 工具，并可随插件加载自动启动 OCR 服务 |
| `bin/ocr-server.mjs` | 单独启动本地 OCR 服务：`node bin/ocr-server.mjs [--port 17991]` |
| `test/` | Node 单测 + 真实 headless Edge 加载扩展的端到端测试（`npm test`） |

## 已配置的用法

- 浏览器优先用 **Edge**，打开工具栏中的 **CopyAnything** 扩展图标（如果被折叠，点地址栏右侧的拼图／扩展按钮）。弹窗按钮：**选中文字复制**、**框选识图**、**整窗 OCR**、**解除页面限制**、**测试 OCR 服务**。**框选识图**就是应对图片、Canvas、输入框、禁止复制的页面等内容“原样不可选”时的操作：拖框后识别文字直接写入剪贴板；**整窗 OCR** 则是截取当前窗口来识别。
- 单独的屏幕／原生应用内容：在当前对话里用 `copyanything_copy_screen`，可把 `mode` 设为 `"window"`、`"region"` 或 `"screen"`；只要 OCR 返回的文字要放进剪贴板，再复制工具结果或使用脚本。浏览器外弹窗不能读取键盘／选区消息，届时 OCR 是绕开应用限制的办法。
- 确认 OCR 服务在线：`GET http://127.0.0.1:17991/health`。健康检查返回 `ok: true` 只说明 OCR 引擎和扩展能启动，并不保证每张图都能准确识别。

## 安装与下载

- 源码安装：`git clone https://github.com/nevercanner/dsh-plugin-copyanything.git && cd dsh-plugin-copyanything && npm install`。
- 打包产物（已随 tag 提交在仓库里，可直接下载）：
  `https://raw.githubusercontent.com/nevercanner/dsh-plugin-copyanything/v0.1.1/dist/dsh-plugin-copyanything-0.1.1.tgz`
- 宿主插件挂载：把本目录以本地链接方式挂进 DSH 插件 profile（同其他本地 DSH 插件）。

## 安装扩展

1. 打开 `chrome://extensions`（Chrome）或 `edge://extensions`（Edge），开启“开发者模式”。
2. “加载已解压的扩展程序”，选择本仓库的 `lib/extension/` 目录。
3. 启动本地 OCR 服务（任选其一）：`node bin/ocr-server.mjs`；或让 DSH 加载本插件（`autoStart: true` 默认）；或直接使用扩展弹窗里的“测试 OCR 服务”确认在线。
4. 普通网页无需操作：扩展默认在页面加载完成后自动解除文字选择/复制限制，鼠标拖选后可直接 `Ctrl+C`，或在浮动操作条点“复制选区”。

## 三种用法

- **网页文字**：直接拖选 → `Ctrl+C`，或点“复制选区”。扩展的 `page-guard.js` 在页面主世界（MAIN world）以 `document_start` 注入，先抢占 `copy/cut/contextmenu/selectstart/dragstart` 捕获阶段，清掉 `oncopy`/`onselectstart`/`unselectable`，并用 `!important` CSS 重设 `user-select`，包括同源 iframe 与 open shadow root。
- **图片 / Canvas / PDF 画布 / 视频画面**：扩展弹窗点“框选识图”，在页面上拖出矩形；或 DSH 里调用 `copyanything_copy_screen`。区域截图经本地 OCR 后写入剪贴板，全程不离机。
- **整个窗口 / 整屏**：扩展弹窗“整窗 OCR”；DSH 工具 `copyanything_copy_screen(mode=window|screen)`。

## DSH 工具

```jsonc
// 复制当前活动窗口里的文字（窗口标题栏也会一并识别，可用于任何原生应用）
{ "mode": "window" }
// 识别屏幕上指定矩形
{ "mode": "region", "x": 100, "y": 200, "w": 800, "h": 120 }
// 识别本地图片
// 工具名：copyanything_ocr_image，参数 { "imagePath": "D:/shots/a.png" }
// 查看或重启服务
// 工具名：copyanything_ocr_service，参数 { "action": "status" | "start" | "stop" }
```

> 宿主插件依赖 DSH 安装里的 `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/schemastery`；在 DSH 的插件 profile 中以本地链接方式挂载（与仓库内其他本地 DSH 插件相同）。浏览器扩展本身不依赖 DSH，可独立运行。

## 本地 OCR 服务接口

默认 `http://127.0.0.1:17991`，用于扩展里的本地回环请求。

- `GET /health` → `{ ok, service, version, engine, languages, busy }`
- `POST /ocr`，`Content-Type: application/json`：
  - `{ "mode": "image", "image": "D:/shots/a.png", "lang": "zh-Hans-CN", "scale": 2 }`：`image` 是 **OCR 进程能读取的本地图片文件路径**（不是 base64、不是 `file:` URL）。
  - `{ "mode": "window" | "region" | "screen", ... }`：`window` 可通过 `hwnd` 选择窗口（缺省当前前台窗口）；`region` 传 `x,y,w,h`，均为物理屏幕像素；`screen` 截取全部显示区域。
  - 返回 `{ ok, text, lines, lineCount, language, engine }`；服务同一时间仅处理一个请求，忙时 HTTP 429，错误说明在 `error`。

## 边界

- 扩展解除的是**页面脚本层面**的限制；DRM 视频解密、服务端内容、禁用扩展的浏览器内置页（`chrome://`、应用商店）无法由页面脚本处理，这些场景请用本机 OCR 兜底。
- OCR 识别的是屏幕像素：不会读出隐藏文字，识别准确率受分辨率/字号/背景影响；复杂公式、艺术字体可能需人工校对。
- 需要本机已安装至少一种 Windows 识别语言（中文系统自带 `zh-Hans-CN`）；可用 `copyanything_ocr_service({action:"status"})` 或访问 `http://127.0.0.1:17991/health` 查看。
- 所有截图与 OCR 均在本地内存/临时目录完成并在结束后清理，不发起外部网络请求。

## 验证

```powershell
npm test
```

测试覆盖：OCR 客户端错误映射、HTTP 服务路由与校验、manifest 断言，以及用 headless Edge 真实加载扩展，对含 `user-select:none`、`selectstart/copy` 拦截和 `oncopy` 属性的页面验证解锁成功、`Ctrl+C` 后剪贴板内容与原文逐字一致。

## License

MIT
