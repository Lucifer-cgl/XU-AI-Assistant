# 墟 · 精读助手（XU-AI-Assistant）

> 在 XU 课程笔记页旁，带引用地问当前小节。

当前版本：`1.1.0`

XU 精读助手是 [XU 知识库](https://xu.lucifer-cgl.workers.dev/) 的可选浏览器扩展，加上一个只监听本机的 Node.js 服务。它会读取你正在阅读的课程、笔记和当前小节，检索本课程其他笔记，再由你配置的 OpenAI 兼容文本模型给出带引用的回答。后续微动画使用代码模板渲染，本机 Kokoro 负责旁白。

它不是新的模型厂商，不提供共享 API Key，也不会内置模型。文本模型的 Base URL、API Key 和模型选择由你在本机配置；语音合成默认使用 `E:\AI-Models` 中的本机 Kokoro，不需要 API Key，本机配音不可用时可以回退到当前文本模型的音频接口。

## 现在能做什么

- 在 XU 页面右下角打开“墟 · 精读助手”侧栏。
- 自动显示当前课程、笔记和当前小节；没有可靠小节时会退化为当前笔记/课程。
- 从当前课程的全部 Markdown 笔记中检索；可切换为“仅当前笔记”。
- 回答带 `[编号]` 引用；点击引用或“参考资料”可以回到原笔记并滚动到对应小节。
- 回答通过本地流式接口生成，侧栏显示阶段和耗时；最终回答使用 Markdown 与 KaTeX 渲染公式。
- 每次问答都保存为多文件会话；相同问题、模型、提示词和课程版本命中缓存时会显示“缓存命中”。
- 回答下方可以点“生成微动画”：用受约束分镜生成 3～5 个镜头，调用本机 Kokoro 合成旁白，在侧栏里用代码模板播放 15～40 秒的微动画。
- 点击侧栏顶部“历史”可以逐条打开过去的问答，查看当时的回答和微动画；每条右侧可删除，顶部可一键清空。删除会同步清理这条会话的记录、关联微动画、导出的视频、语音、回答/分镜/配音缓存和请求日志；清空全部会清理整个历史和缓存。
- 模型配置页提供：
  - **文本模型**：可以点“＋ 添加文本模型”保存多个文本模型，每个单独填写 Base URL、API Key 和模型；再在“任务分配”里选择当前问答、分镜等任务使用哪一个。比如一个 Key 额度用完，直接切换到另一个模型即可；
  - **语音合成**：固定连接本机 Kokoro（`http://127.0.0.1:8092/v1`），无需 Key；“检查本机配音”会实际生成一小段测试语音。停用语音合成后，微动画会尝试用当前文本模型的 `/audio/speech` 接口合成旁白；如果文本模型不支持音频，则生成静音版。
- API Key 只保存在本机用户目录，不写入扩展代码，不进入扩展侧栏，也不会被配置接口返回。
- 视频模型卡已移除。15～40 秒微动画改用代码模板渲染，不再接入 Seedance、可灵或 DeepSeek 视频模型。
- 侧栏与动画小窗支持独立的浅色/夜间配色，不跟随浏览器主题；选择会记住。

## 系统要求

- Node.js 20 或更高版本（本机使用 Node 22）。
- Chrome 或 Edge 116 或更高版本；导出 MP4 时本地服务会另外启动无头 Edge/Chrome 渲染画面。
- `ffmpeg` 可用（默认查找 PATH、`E:\ffmpeg\...` 或 `XU_FFMPEG_PATH`），用于合成 MP4。
- 一个 OpenAI 兼容的文本模型接口，需要支持 `/chat/completions`；如果要用“获取可用模型”，还需要支持 `/models`。
- 本机 Kokoro 配音服务，位于 `E:\AI-Models\voice\kokoro-82m-v1.1-zh`，默认监听 `http://127.0.0.1:8092/v1`。它会响应 `/health` 和 `/v1/audio/speech`，不需要 API Key。
- XU 仓库内容目录。默认读取与本仓库同级的 `XU/content`，例如 `E:\gitstudyshare\XU\content`；也可以在启动前设置 `XU_CONTENT_ROOT`。

## 安装与启动

详细步骤、常见问题和隐私说明见 [安装与使用](docs/安装与使用.md)。

### 直接下载安装包

最新发布包在 GitHub Release：

<https://github.com/Lucifer-cgl/XU-AI-Assistant/releases/latest>

1.1.0 的发布包名为 `XU-AI-Assistant-1.1.0.zip`，包含扩展、面板资源、本地服务、配置页、自动启动组件和文档。解压到一个长期保留的文件夹后再开始下面的步骤；不要只保留 `manifest.json` 而删掉 `server/` 或 `native-host/`。

### 1. 安装自动启动组件（只需一次）

浏览器安全策略不允许扩展直接创建本地进程，所以需要一个一次性的 Native Messaging 组件：

1. 在解压后的项目根目录双击 `install-native-host.cmd`，或运行：

```powershell
powershell -ExecutionPolicy Bypass -File native-host\install-native-host.ps1
```

它会为 Edge 和 Chrome 注册 `com.xuassistant.local`，把宿主程序复制到 `%LOCALAPPDATA%\XU-AI-Assistant\native-host\`，并写入本机 Node 路径和项目路径。不要在安装后移动项目目录；如果移动了目录或扩展 ID 变了，重新运行安装脚本。脚本使用当前扩展 ID；如果扩展 ID 变了，可以传参重跑，例如：

```powershell
powershell -ExecutionPolicy Bypass -File native-host\install-native-host.ps1 -ExtensionId 你的扩展ID
```

2. 在扩展管理页重新加载“墟 · 精读助手”，确认权限里包含“与本机应用通信”。
3. 刷新 XU 页面并打开侧栏。

之后打开侧栏时，扩展会自动在后台启动本地服务，**不显示控制台窗口**，也不需要再手动运行 `start.cmd`。关闭 XU 标签页、关闭浏览器或关闭侧栏时，服务会自动停止；侧栏 30 分钟没有操作也会自动休眠，下次使用时自动恢复。服务日志在：

```text
%LOCALAPPDATA%\XU-AI-Assistant\native-host\service.log
```

如果服务是你手动启动的，扩展不会替你关闭它。

### 2. 手动启动本机服务（备用）

如果自动启动组件不可用，仍可以在项目根目录运行：

```powershell
node server\src\index.mjs
```

也可以双击 `server\start.cmd`。服务启动后保持窗口运行：

- 模型配置页：<http://127.0.0.1:8787/settings>
- 健康检查：<http://127.0.0.1:8787/api/health>

### 3. 加载扩展

1. Chrome 打开 `chrome://extensions`；Edge 打开 `edge://extensions`。
2. 开启“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择包含 `manifest.json` 的仓库目录。
4. 打开 XU 任意课程笔记，点击右下角的“墟”按钮打开侧栏。除了两个在线 XU 域名，扩展也支持本地预览 `http://127.0.0.1:5175/`；修改 manifest 后需要重新加载扩展并刷新该页面。

## 配置模型

### 文本模型

1. 打开 <http://127.0.0.1:8787/settings>。
2. 在“文本模型”里手动填写 Base URL，例如 `https://token.xmu.edu.cn/v1`。
3. 粘贴 API Key。
4. 点击“获取可用模型”。页面会用当前 Base URL 和 Key 请求 `/models`，把返回的模型全部放入下拉框。
5. 选择模型（例如 `deepseek-v4.1-flash`），点击“保存并测试”。测试会发送一条最小聊天请求，通过后扩展侧栏就可提问。
6. 需要多个文本模型时，点击模型列表下方的“＋ 添加文本模型”。每个自定义模型单独保存 Base URL、API Key 和模型；到“任务分配”里把问答、建议问题、分镜或事实校验切换到要用的模型即可。一个模型的额度用完后，切换另一个即可继续。

### 本机 Kokoro 配音

1. 生成微动画时，服务会在需要旁白时自动启动本机 Kokoro，合成结束后自动关闭；如果你已经手动启动了它，结束后会保持运行。
2. 如果本机 Kokoro 不可用或“语音合成”模型被停用，服务会尝试用当前文本模型的 `/audio/speech` 接口合成旁白（例如多模态 Flash 模型）；接口不支持音频时生成静音版并给出警告。`Y=PE` 这类公式会被转换成可朗读的中文读法，避免变量被 TTS 跳过。
3. “检查本机配音”不会自动启动；需要先双击 `E:\AI-Models\03 配音 Kokoro - 8092.lnk`。首次生成时才加载模型，第一次检查会慢一些。
4. 在配置页确认“语音合成”卡片的配音服务地址是 `http://127.0.0.1:8092/v1`。
5. 点击“检查本机配音”。检查会实际调用 `/v1/audio/speech` 生成一小段 WAV；成功后显示音色和耗时。
6. 卡片不需要 API Key，也不需要填写模型名称；默认使用 `kokoro-82m-v1.1-zh`，默认音色 `zf_001`。

配音服务的端点：

- `GET /health`：返回当前模式、模型路径和可用音色；
- `POST /v1/audio/speech`：返回音频，`input` 为文本，`voice` 为音色名；
- 它不提供 `/v1/models`，所以配置卡不再调用模型列表接口。

## 模型选型

- **必需：文本模型**。负责问答、建议问题、分镜和事实校验；当前使用学校 DeepSeek Flash。
- **可用但非必须：语音合成**。微动画的旁白默认使用本机 Kokoro，不依赖学校 TTS 权限；条件不满足时尝试当前文本模型的音频接口，仍不可用则生成静音版。
- **不再使用：视频模型**。DeepSeek 没有视频生成模型；学校平台的视频模型当前没有对学生账号开放。微动画改用代码模板，B-roll 暂时省略。
- **暂不需要：文生图 / 图像编辑**。代码模板渲染公式、文字、箭头和流程；等确实需要首帧控制时再加图片卡。
- **暂不需要：语音识别（ASR）**。本项目没有语音输入或音频转写需求。
- **暂不需要：Gemini / 图像理解 / OCR**。方案明确不做选区、截图和图片公式识别。
- **暂不需要：嵌入 / 重排序**。当前检索是 BM25；以后要做混合检索时再加。

当前配置页只保存文本模型的 API Key，位置是：

```text
%LOCALAPPDATA%\XU-AI-Assistant\providers.local.json
```

该文件不在仓库中。配置页不会回显 Key，文本服务的 API 也不会返回 Key。旧的视频/远端语音 provider 即使曾保存过，也不再出现在配置页，也不会被任务分配使用。

## 使用方式

1. 在 XU 点开一篇 Markdown 课程笔记。
2. 点击“墟”打开侧栏，确认当前课程、笔记与小节。
3. 输入问题；也可以点快捷提问。按 `Ctrl+Enter`（Mac 上为 `Cmd+Enter`）也可以提交。
4. 侧栏会显示回答、模型/耗时/检索段数和参考资料。
5. 点击回答里的 `[编号]` 或资料卡片，XU 页面会跳回原笔记的对应小节。

## 代码模板微动画

完成一次回答后，回答下方会出现“生成微动画”按钮。点击后：

1. `storyboard` 角色生成 3～5 个镜头的 JSON 分镜，只使用当前回答里的事实；
2. 分镜会检查镜头数、时长、模板和数字/金额是否出现在回答中，不通过时降级为简洁的总结分镜；
3. 如果本机 Kokoro 没有运行，服务会通过 `E:\AI-Models\launchers\start-model.ps1 -Kind voice` 自动启动它；旁白合成结束后停止（如果服务是手动启动的则不会停止）；
4. `tts` 角色逐个镜头合成旁白；如果总时长超过 40 秒，会自动提高旁白语速再合成；
5. 用代码模板渲染并播放：`concept`、`flow`、`compare`、`formula`、`timeline`、`summary`、`graph`；
6. 支持 `graph` 坐标图模板：凯恩斯交叉、IS-LM、供求曲线、成本曲线等回答会优先画出坐标轴、曲线、交点和投影，而不是只用文字卡片；支持播放、暂停、继续、从头播放、字幕、悬浮小窗和进度条拖动；所有模板里的 `$...$` / `\(...\)` 公式，以及 `k_i`、`k_d` 这类裸 LaTeX 记号都会渲染；没有配音时仍会生成静音版；
7. 旁白会把公式里的数学关系读完整：`Y=PE` 会读成“歪 等于 批 伊”，`45°` 读成“四十五度”，`r1`、`Y1` 等变量不会因为 TTS 跳过拉丁字母而丢失；
8. 侧栏“放大”直接打开同步的悬浮小窗，不用先点“下载视频”；原动画仍留在侧栏，小窗通过 BroadcastChannel 同步同一镜头和同一进度；声音切到小窗，关闭小窗后侧栏恢复声音。悬浮小窗可以自由拉伸/缩小，视频始终按 16:9 跟随窗口变化，并尽量占满可用空间；字幕、进度条和按钮宽度跟着视频对齐；小窗里也带有进度条，可以直接拖动并与侧栏双向同步。悬浮小窗不会占用侧栏，也不会切换浏览器全屏或影响 XU 导航；
9. 侧栏“下载视频”会调用本地服务导出 MP4：服务用无头 Edge/Chrome 渲染分镜、用 ffmpeg 合成音轨，再把视频直接下载到浏览器默认下载文件夹；不会打开新页面，也不使用 tabCapture 或屏幕共享。视频同时保存在 `workspace/jobs/<jobId>/export.mp4`；
10. 侧栏有独立的浅色/夜间配色按钮，不再跟随浏览器配色；选择会记住，悬浮小窗、独立动画页和 PiP 小窗跟随同一套配色；
11. 分镜模型偶尔会把 `label` 和 `latex` 写反；服务端和侧栏都会自动纠正，旧任务打开时也会按正确字段重新渲染。

微动画任务目录在 `workspace/jobs/<jobId>/`，包含 `storyboard.json`、`timeline.json`、`audio/*.wav`、`subtitles.srt`、`narration.md` 等文件。分镜缓存和每个镜头的 TTS 缓存分别在 `workspace/cache/storyboards/` 和 `workspace/cache/tts/`。

## 记录、缓存与工作区

默认工作区：

```text
%LOCALAPPDATA%\XU-AI-Assistant\workspace
```

整个本地数据目录可以在配置页最下方的“数据目录、记录与缓存”里移动：目标目录会包含 `providers.local.json`（模型配置和 API Key）、`settings.local.json`、`workspace/`（记录、缓存、日志、后续 jobs）。也可以点“浏览文件夹…”打开本地文件夹浏览器：可切换磁盘、进入子文件夹、查看目录和文件列表，再选定当前文件夹。支持 `%USERPROFILE%\...` 和 `~` 这样的路径写法。

默认目录 `%LOCALAPPDATA%\XU-AI-Assistant` 在移动后只保留一个很小的 `location.json` 定位文件，服务下次启动会按它找到新的数据目录。原来的 `providers.local.json` 和 workspace 会一起移动到新位置，不会再把配置留在旧目录。

- `sessions/<时间>-<短id>/`：每次提问的完整记录，包含 `request.json`、`retrieval.json`、`prompt.json`、`answer.md`、`answer.meta.json`、`events.ndjson`、`session.json`。这些文件都不含 API Key。
- `cache/answers/<sha256>.json`：回答缓存。缓存键包含问题、当前小节、检索上下文、系统提示词、模型和来源笔记版本；课程笔记或提示词变化后不会误用旧答案。
- `logs/requests.ndjson`：每次请求的摘要日志。
- `jobs/<jobId>/`：微动画任务目录，包含分镜、旁白音频、时间线、字幕和逐字稿，不会混入问答记录。
- `cache/storyboards/` 和 `cache/tts/`：分镜和逐镜头旁白的缓存。

配置页最下方的“数据目录、记录与缓存”会显示这些路径和最近的问答记录；侧栏回答下方也会显示本次会话目录、文件清单以及是“新生成”还是“缓存命中”。

## 数据流与边界

- 扩展读取当前页面的笔记路径、标题层级和当前小节，不读取整篇正文，也不读取选区或剪贴板。
- 扩展把课程、笔记、小节、问题和检索范围发送给本机服务。
- 本机服务从 XU 内容目录读取 Markdown、按标题切块、建立内存中的 BM25 索引。
- 本机服务只把当前小节和检索到的片段发送给文本模型接口；本机 Kokoro 的文本和音频不会离开这台电脑。停用语音合成或本机 Kokoro 不可用并回退到文本模型语音时，旁白文本会发送到该文本模型接口。
- API Key 只由本机服务保存和读取，不发送给扩展页面。
- 问答记录、回答缓存和请求日志会写入上面的本地工作区；不会上传到开发者服务器。检索索引在内存中，不写入仓库。
- 当前只支持 Markdown 笔记。XU 中的完整 HTML 文档会显示为“不支持”。
- 当前检索是 BM25 关键词检索，还没有接入向量检索或重排。
- 文本问答、引用、流式进度、公式渲染、本机配音检查、代码模板微动画的生成与侧栏播放、历史对话、同步悬浮小窗、服务端直接导出 MP4 都已接入。
- 本机配置中的 API Key 是普通本地文件，不是操作系统凭据保险库；请保护好你的 Windows 用户目录。

更多安全说明见 [PRIVACY.md](PRIVACY.md)，本地服务接口见 [server/README.md](server/README.md)。

## 项目结构

```text
XU-AI-Assistant/
├─ manifest.json          # Manifest V3 权限和入口
├─ background.js          # 侧栏、活动标签页上下文与引用跳转
├─ content.js             # 当前笔记/小节识别、引用定位
├─ content.css            # XU 页面入口
├─ panel/                 # 精读侧栏（含本地 Marked / KaTeX / DOMPurify、theme.js）
├─ server/                # 本地 Node 服务：模型配置、RAG、引用、本机配音、MP4 导出
│  ├─ src/                # 服务实现（含 animation-export.mjs）
│  ├─ config/             # 默认 provider 定义（不含密钥）
│  ├─ prompts/            # 回答和分镜系统提示词
│  └─ test/               # 后端测试
├─ docs/                  # 安装与使用
├─ native-host/           # Native Messaging 隐藏启动/停止本地服务
├─ install-native-host.cmd
├─ version.json           # 手动更新检查
└─ .github/workflows/     # 完整发布包构建与 Release 附件上传
```

## 开发

```powershell
# 后端测试
npm --prefix server test

# 检查扩展脚本
node --check background.js
node --check content.js
node --check panel\panel.js
node --check panel\theme.js

# 检查服务端脚本
node --check server\src\app.mjs
node --check server\src\animation-export.mjs
```

发布时推送 `v*` 标签或手动运行 `.github/workflows/release.yml`。工作流会构建包含扩展、`server/`、`panel/` 和文档的完整 ZIP，并作为 Release 附件上传。完整发布包本地文件放在 `release/`（已在 `.gitignore` 中忽略），再手动上传到 GitHub Release。

默认端口为 `8787`，可用环境变量 `XU_ASSISTANT_PORT` 修改；本地服务只接受回环地址。配置目录可通过 `XU_ASSISTANT_DATA_DIR` 覆盖，课程内容目录可通过 `XU_CONTENT_ROOT` 覆盖。

## 当前未完成

- 面板内取消导出任务；当前导出在本地服务后台完成，完成后直接下载。
- 本机配音的音色选择、固定语速设置。
- 更严格的分镜事实 QA（目前有数字/金额一致性检查，失败时降级为总结分镜）。
- 可选向量检索/重排和评测集。
- 可选 B-roll 视频；当前不启用视频模型卡。

## 关联项目

- XU 仓库：<https://github.com/Lucifer-cgl/XU>
- XU 在线站点：<https://xu.lucifer-cgl.workers.dev/>
- XU 国内入口：<https://lucifer.gicp.fun/>

## 许可证

代码使用 [MIT License](LICENSE)。课程资料、文章和第三方内容不因本扩展的代码许可证而自动改变原有版权。
