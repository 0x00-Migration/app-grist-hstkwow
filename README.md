# Grist for Dopame OS

将 [Grist Core v1.7.23](https://github.com/gristlabs/grist-core/releases/tag/v1.7.23) 移植到 Dopame OS（Linux x86-64）。应用随包携带官方 Linux 运行时，在本地回环地址拉起 Grist，并通过 Bun 代理后端在 Dopame 窗口内提供完整表格编辑体验；文档、主数据库与本地快照均保存在 Dopame 应用数据目录（`ACDE_APP_DATA`）中。

## 构建

安装 Bun 1.4.5 与 acdev 1.2.3，然后运行：

```sh
bun install --frozen-lockfile
bun test
bun run check --platform linux
bun run build
```

首次构建会通过经 SHA-256 校验的独立 Crane 工具拉取 Grist 官方 Linux x86-64 镜像并提取运行时，无需 Docker（macOS 和 Linux 均可执行），后续构建会复用 `runtime/` 目录。如需使用镜像源，可通过环境变量 `GRIST_RUNTIME_IMAGE` 指定。

打包后的应用使用随包携带的 Node 二进制、上游 `@gristlabs/sqlite3` 驱动与上游 Pyodide Python 公式引擎运行。Dopame 窗口经 `http://acde.local` 通过 Bun 后端访问 Grist；多窗口自动复用同一个 Grist 进程，HTTP 请求、文件导出与 WebSocket 实时同步均直达同一实例。

## macOS 本地开发

运行 `bun run dev` 可在本地 Dopame 开发桌面中打开 Grist。首次运行会自动下载匹配的 Node.js 22 与 macOS 版 `@gristlabs/sqlite3` 到 `.grist-dev/`（不会打进安装包），开发数据存放在 `.grist-dev/dopame/data/`。在 Linux 上，`bun run dev` 直接通过 `acdev` 运行打包的 Linux 运行时。

其他开发选项：
- `bun run dev --browser`：直接在本机浏览器中预览（数据存放在 `.grist-dev/data/`）。
- `bun run dev --headless`：无头模式启动 Dopame 开发窗口，便于自动化测试。
- `bun run dev --browser --headless`：仅启动本地预览后端。

## 核心功能验收清单

在 Linux Dopame OS 上打开 Grist（多个窗口共享同一本地用户）：
1. **新建与持久化**：新建文档、建表加列并录入几行数据，关闭应用重开后确认数据仍在。
2. **Python 公式列**：添加公式列（如 `$Price * $Qty` 或 `$单价 * $数量`），确认 Pyodide 自动算出结果，修改原始单元格后公式列实时重算。
3. **双窗口实时同步**：点击右下角 **Tools → Open in New Window** 打开同一文档的第二个窗口，在任意窗口修改单元格，确认另一窗口实时更新。
4. **排序筛选与视图保存**：按某列排序并添加筛选条件、保存视图，重开文档后确认排序与筛选条件保留。
5. **CSV 导入与 XLSX 导出**：通过文件选择器导入 CSV 生成新表，校验列与数据正确；再通过 Grist 导出为 XLSX 并保存，校验下载的 `.xlsx` 文件完整可用。

## 无障碍增强（总管能操作）

[public/grist-window.mjs](public/grist-window.mjs) 通过 `MutationObserver` 持续增强 Grist 页面语义：
- 为 Grist 原生使用 `div` 实现的核心图标按钮（撤销、重做、分享与导出、搜索、新建、添加列、排序与筛选、保存/还原视图、左右面板开关，以及所有带 `title` 但无可见文字的图标元素）自动补充 `role="button"`、`tabindex="0"` 与可读 `aria-label`。
- 所有 Dopame 扩展控件均采用原生 `<nav>`、`<button>`、`<dialog>`、`<label>`、`<select>`、`<input>`，并通过 `role="status"` / `aria-live="polite"` 实时播报状态文字，不依赖 `alert()` / `confirm()` / `prompt()`。

## Dopame OS 新增功能

打开任意 Grist 文档后，页面右下角会显示可折叠的 **Tools** 胶囊按钮（`<nav aria-label="Dopame Grist Tools">`）。点击 **Tools** 展开菜单，除 **Open in New Window** 外，还提供 4 项原版单机 Grist Core 没有的实用功能：

### 1. 本地文档快照与一键恢复（`Snapshots`）
- **用途**：原版单机 Grist Core 在未配置外部 S3/MinIO 对象存储时无法使用快照功能。本功能在 Bun 后端提供免配置的本地快照接口（`/_dopame/api/docs/:docId/snapshots`），将完整 `.grist` 快照保存在 `ACDE_APP_DATA/dopame-snapshots/<docId>/`，支持随时打点备份并一键恢复为新文档。
- **验证方法**：
  1. 打开已有数据的文档，点击右下角 **Tools → Snapshots**。
  2. 输入备注（例如 `批量修改前`）并点击 **Create Snapshot**，确认列表中出现该快照（含时间戳与文件大小）。
  3. 修改或删除文档中的部分行，再次打开 **Snapshots**，点击该快照的 **Restore Copy**。
  4. 确认 Grist 将快照导入为新文档并自动打开，原数据完好无损。

### 2. 公式模板助手与公式审计（`Formula Assistant`）
- **用途**：无需记忆 Grist Python 公式语法，即可通过选择表、列和内置模板（相乘、相加、相减、安全除法、含税计算、文本拼接、阈值分级）一键创建公式列，同时集中列出当前表全部已有公式方便审计。
- **验证方法**：
  1. 打开包含数值列（如 `Price` 和 `Qty`）的文档，点击 **Tools → Formula Assistant**。
  2. 选择目标表、模板（如 `Multiply ($A * $B)`）、Column A 与 Column B，填写新列名（如 `Subtotal`），点击 **Add Formula Column**。
  3. 确认表中新增了对应公式列、Pyodide 自动计算出每行结果，且该公式出现在下方 **Existing Formulas** 列表中。

### 3. 数据质量体检与报告导出（`Data Quality`）
- **用途**：一键分析当前文档任意表的数据质量，统计总行数、各列空值数与缺失率、唯一值/重复值数量、公式错误单元格数，以及数值列的 `min / max / avg / sum`，支持一键导出 Markdown 体检报告。
- **验证方法**：
  1. 打开包含数据的文档，点击 **Tools → Data Quality**。
  2. 选择要分析的表，确认页面展示总行数、各列缺失率、重复数、错误数及数值统计。
  3. 点击 **Export Markdown Report**，确认保存的 `.md` 文件内容为完整的 Markdown 质量报告。

### 4. JSON 数组导入建表与 Markdown / JSON 表格导出（`JSON / Markdown`）
- **用途**：原版 Grist 支持 CSV/XLSX 导入与 CSV/TSV/DSV/XLSX 导出，但不支持直接导入 JSON 数组建表或导出为 GitHub 风格 Markdown / JSON。本功能可自动推断 JSON 数组字段类型（`Text` / `Numeric` / `Bool`）并在当前文档一键建新表，也可将任意表导出为 `.md` 或 `.json` 文件。
- **验证方法**：
  1. 打开任意文档，点击 **Tools → JSON / Markdown**。
  2. 在导入框粘贴 JSON 数组（例如 `[{"Item":"Apple","Price":12.5,"Qty":4},{"Item":"Book","Price":30,"Qty":2}]`），填写新表名并点击 **Import JSON as New Table**，确认新表与数据行成功写入 Grist。
  3. 在上方 **Export existing table** 选择任意表，分别点击 **Export Markdown** 和 **Export JSON**，检查保存的 `.md` 表格或 `.json` 文件与表数据一致。

## 许可证与声明

上游许可证与版权声明见 [LICENSE.txt](LICENSE.txt) 与 [NOTICE.txt](NOTICE.txt)。
