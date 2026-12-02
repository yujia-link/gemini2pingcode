# Gemini to PingCode Wiki

一个 Chrome / Microsoft Edge（Manifest V3）浏览器插件，将 Google Gemini 网页版（`https://gemini.google.com`）的回答一键导出并导入到 PingCode Wiki 知识库中。

## 核心特性

- **复用 Gemini 原生 Markdown 复制**：点击回复下方的 **PingCode** 按钮时，插件先通过 MAIN-world 剪贴板拦截器同步挂载监听，再触发 Gemini 自带的「复制」按钮，直接获取 Gemini 官方生成的干净 Markdown（同时仍正常写入系统剪贴板，并保留 `clipboard.readText` 兜底）。
- **自动以 Gemini 提问作为文档标题**：导出时默认提取对应轮次中你在 Gemini 的提问作为导入的 `.md` 文档标题（自动过滤无障碍前缀与非法文件名字符，弹窗中可随时微调）。
- **零手工 ID 配置（知识库 + 目录树全自动联动）**：
  - 只需配置 PingCode 服务地址（默认 `https://pingcode.asiic.cn`，支持任意私有部署与 SaaS）。
  - 自动调用 `GET /api/wiki/pilot/selectable-visible-entries?ps=500` 拉取全部可见知识库（⭐ 星标知识库置顶分组）。
  - 自动调用 `GET /api/wiki/spaces/{spaceId}/page-tree-v2?scene=simple&only_fetch=child` 拉取并还原与 PingCode 左侧一致的多级目录树，支持关键词搜索、「仅目录」筛选，并按知识库分别记忆上次使用的导入目录。
- **复用本地 PingCode 登录会话**：无需配置 Open API Token，直接复用浏览器中当前已登录的 PingCode 本地 Cookie 会话调用：
  `POST /api/wiki/importer/spaces/{spaceId}/import-pages/markdown`（`multipart/form-data`，包含 `parent_id` 与 `uploadFile`）。
- **确认弹窗 & 静默一键模式**：
  - 普通点击弹出轻量确认窗：可快速核对标题、切换知识库、点选导入目录、展开微调 Markdown，`Enter` 直接导入。
  - 支持在插件弹窗中开启「静默一键导出」，或按住 `Shift + 点击` 按钮跳过弹窗直接导入到上次选择的知识库和目录。

## 安装方式（Edge / Chrome）

1. 打开扩展管理页面：
   - Microsoft Edge：`edge://extensions/`
   - Google Chrome：`chrome://extensions/`
2. 打开右上角 **「开发人员模式」**（Developer mode）。
3. 点击 **「加载解压缩的扩展」**（Load unpacked），选择本项目目录 `d:\code\pingcode`。
4. 建议将插件固定到浏览器工具栏，方便查看会话状态、切换默认知识库/目录及查看导出历史。

## 使用方法

1. 确保浏览器中已登录你的 PingCode（如 `https://pingcode.asiic.cn`）。点击工具栏插件图标可查看「PingCode 本地会话已就绪」，并自动列出所有知识库与目录树。
2. 打开（或刷新）[Gemini 网页版](https://gemini.google.com/)。
3. 在任意 Gemini 回答底部操作栏的「复制」按钮旁，点击 **「PingCode」** 按钮：
   - **普通点击**：自动触发 Gemini 原生复制并打开确认弹窗，默认填入你的提问作为标题，选好知识库和目录后按 `Enter` 即可导入。
   - **按住 `Shift` 点击**：跳过弹窗，直接以当前提问作为标题静默导入到上次选择的知识库与目录。
4. 导入完成后，右下角弹出成功提示，点击 **「打开 Wiki ↗」** 可直达目标目录页面。

## 运行测试

```bash
npm test
```
