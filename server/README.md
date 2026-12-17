# XU 精读助手 · 本地服务

这是 XU 精读助手的本地模型网关。它只监听本机回环地址，负责：

- 保存文本模型接口配置和 API Key；
- 从文本接口的 Base URL 读取 `/models` 并测试 `/chat/completions`；
- 将“问答 / 建议问题 / 分镜 / 校验 / 旁白”等任务分配给对应类型的模型；
- 检查本机 Kokoro 配音，并实际生成一小段测试音频；
- 为后续代码模板微动画和旁白生成保留同一套 provider 调度方式。

默认有两个 provider：文本模型（`text`）和本机语音合成（`tts`）。文本模型可以在配置页通过“＋ 添加文本模型”保存多个自定义实例，每个实例单独保存 Base URL、API Key 和模型，再通过任务角色切换使用。视频模型卡已移除；视频相关 adapter 与端点工具暂时保留在代码和独立测试中，但默认不启用。配置页也没有文生图、图像编辑、ASR 或 Gemini 卡。

## 启动

要求 Node.js 20 或更高版本（本机已验证 Node 22）。

在仓库根目录运行：

```powershell
node server\src\index.mjs
```

也可以双击 `server\start.cmd`。启动后打开：

- 模型配置页：<http://127.0.0.1:8787/settings>
- 健康检查：<http://127.0.0.1:8787/api/health>

按 `Ctrl+C` 停止服务。默认端口为 `8787`，可以通过环境变量 `XU_ASSISTANT_PORT` 修改；`XU_ASSISTANT_HOST` 只接受回环地址。

本机语音服务单独启动：

```powershell
# 双击 E:\AI-Models 中的“03 配音 Kokoro - 8092.lnk”，或运行：
& 'E:\AI-Models\launchers\start-model.ps1' -Kind voice
```

它默认监听 `http://127.0.0.1:8092/v1`，没有 `/v1/models`，只有：

- `GET /health`
- `POST /v1/audio/speech`

## 密钥放在哪里

在模型配置页手动填写文本接口地址和 API Key，先点击“获取可用模型”，从接口返回的模型列表里选择模型，再点击“保存并测试”。本机语音卡不需要 Key。文本 Key 会写入：

```text
%LOCALAPPDATA%\XU-AI-Assistant\providers.local.json
```

这个位置不在仓库内，`server/data/` 和 `.env*` 也已加入 `.gitignore`。配置页不会回显已保存的 Key，本地服务的 API 也不会返回它。

也支持环境变量（优先级高于配置页）：

- `XMU_API_KEY`：文本 provider 的环境变量 Key。

如果 Key 来自环境变量，配置页会显示来源并禁止在界面中修改。

## 模型配置方式

配置页有两个 provider：

| provider id | label | kind | adapter | 默认配置 | 用途 |
| --- | --- | --- | --- | --- | --- |
| `xmu-text` | 文本模型 | `text` | `openai-chat` | Base URL 和模型为空，需要填写 | 问答、建议、分镜、校验 |
| `tts-local` | 语音合成 | `tts` | `local-tts` | `http://127.0.0.1:8092/v1`，模型 `kokoro-82m-v1.1-zh` | 微动画旁白 |

文本 provider 的流程：

1. 手动填写 Base URL；配置页的“＋ 添加文本模型”可以创建额外的 `text-*` provider，每个实例独立保存配置；
2. 粘贴 API Key；
3. 点击“获取可用模型”，调用该 Base URL 下的 `/models`；
4. 从返回的模型列表里选择模型，再保存；
5. 点击“保存并测试”，会发一条最小 `/chat/completions` 请求。

模型调用使用 OpenAI 兼容的 `/chat/completions`。默认请求体带 `thinking: {"type":"disabled"}`；如果接口不接受该字段，联调时需要按实际返回调整。

本机语音 provider 的流程：

1. “检查本机配音”前先启动 `E:\AI-Models` 中的 Kokoro 配音服务；微动画任务会自动启动/停止，不要求先手动启动；
2. 确认配置页的“配音服务地址”为 `http://127.0.0.1:8092/v1`；
3. 点击“检查本机配音”；
4. 服务会请求 `/health`，再调用 `/v1/audio/speech` 生成一小段测试 WAV，并返回音色、耗时和字节数。

语音 provider 不需要 API Key，也不需要手动填写模型 ID；默认音色是 `zf_001`，可用音色来自 Kokoro `/health` 的返回。微动画的旁白生成、语速调整和音频缓存已经接入；显式检查仍要求服务已运行。

## 任务分配

默认有五个任务：

- `chat`：问答与解释，指向 `xmu-text`
- `suggestions`：建议问题，指向 `xmu-text`
- `storyboard`：微动画分镜，指向 `xmu-text`
- `qa`：事实与引用校验，指向 `xmu-text`
- `tts`：微动画旁白，指向 `tts-local`

默认角色类型由 `providers.default.json` 的 `roleKinds` 约束：文本任务只能分配到 `text` provider，旁白角色只能分配到 `tts` provider。`/api/roles` 会校验类型。`/api/chat` 只接受文本角色和文本 provider；旁白生成接口将在后续微动画流程中接入。

## 本地 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 服务状态、文本/语音是否已完成配置、内容目录、数据目录和工作区路径 |
| PUT | `/api/data-directory` | 移动整个数据目录（含配置、API Key、settings 和 workspace）；默认目录保留 `location.json` |
| GET | `/api/workspace` | 只返回数据目录、工作区、sessions、cache、logs 和 jobs 路径 |
| PUT | `/api/workspace` | 修改工作区位置；`path` / `migrate` / `reset`，复制模式下旧目录保留 |
| GET | `/api/fs?path=...` | 文件夹浏览器：磁盘根、子目录和文件列表 |
| GET | `/api/sessions?limit=30` | 最近的问答记录摘要 |
| GET | `/api/config` | 非敏感配置（不含 API Key） |
| POST | `/api/providers` | 新增自定义文本 provider（`kind: "text"`），返回新 id |
| PATCH | `/api/providers/:id` | 更新 `baseUrl`、`model`、`enabled`、`apiKey` 或 `clearApiKey` |
| DELETE | `/api/providers/:id` | 删除自定义文本 provider；被任务角色使用时拒绝 |
| PUT | `/api/roles` | 更新任务到 provider 的分配 |
| GET | `/api/providers/:id/models` | 文本从 Base URL `/models` 读取模型 |
| POST | `/api/providers/:id/test` | 文本发最小聊天请求；本机语音生成一小段测试音频 |
| POST | `/api/chat` | 按文本 `role` 或文本 `providerId` 调用聊天接口 |
| GET | `/api/courses` | 列出从 XU 内容目录扫描到的课程 |
| POST | `/api/retrieve` | 只看检索结果，不调用大模型，便于调试和评测 |
| POST | `/api/ask` | 课程级 RAG：检索 + 当前小节定位 + 模型回答 + 引用；保存会话与缓存 |
| POST | `/api/ask/stream` | 同上，但返回 `application/x-ndjson` 阶段事件和增量文本 |
| POST | `/api/animation` | 创建代码模板微动画任务：分镜 → Kokoro 旁白 → 侧栏时间线 |
| GET | `/api/animation/:id` | 查询微动画任务状态、分镜、时间线和文件 |
| GET | `/api/animation/:id/audio/:sceneId.wav` | 读取镜头旁白 WAV |
| POST | `/api/animation/:id/export` | 创建 MP4 导出任务（无头 Edge/Chrome + ffmpeg） |
| GET | `/api/animation/:id/export` | 查询导出状态和进度 |
| GET | `/api/animation/:id/export/file` | 下载已导出的 MP4 |
| GET | `/api/sessions?limit=30` | 列出本地历史对话，附带微动画任务数量 |
| GET | `/api/sessions/:id` | 读取一条历史对话的完整回答、引用和关联微动画 |
| DELETE | `/api/sessions/:id` | 删除一条会话及关联微动画任务 |
| DELETE | `/api/sessions` | 清空全部历史会话和微动画任务（回答缓存保留） |

`/api/chat` 示例：

```json
{
  "role": "chat",
  "messages": [
    { "role": "system", "content": "只依据资料回答。" },
    { "role": "user", "content": "为什么有借必有贷？" }
  ]
}
```

写入类接口要求 `Content-Type: application/json`。服务只监听回环地址，并校验 Host 和 Origin；来自第三方网页的跨源访问会被拒绝。扩展的 `chrome-extension://` 来源已被允许。

## 课程检索（RAG）

本地服务默认读取仓库同级的 `XU/content`（即 `E:\gitstudyshare\XU\content`），也可以用 `XU_CONTENT_ROOT` 指定其他 XU 内容目录。

- 按 `课程：...` 目录归并课程，`作业/题库` 等子目录自动归入同一门课。
- 仅索引 Markdown；排除 `AGENTS.md`、`README.md` 和文件名含“课程说明”的管理文件。
- 按 H2/H3/H4 切分小节，长小节继续切成检索块；保留标题路径、原始 LaTeX、表格和原始来源标注。
- 默认 BM25 关键词检索（中文按字和二元词混合），后续可在同一位置替换为混合向量检索；当前优先保证可解释和可测试。
- 当前小节会强制加入上下文，其余资料从本课程所有笔记中检索；可以传入 `scope: "note"` 只查当前笔记。

`/api/ask` 示例：

```json
{
  "question": "为什么每笔业务都必须是有借必有贷？",
  "noteId": "xmu本财务管理/课程：会计学原理/会计学原理_第2章_账户与复式记账.md",
  "sectionTitles": ["三、科目、账户与借贷方向", "1. 账户比科目多了结构"],
  "scope": "course"
}
```

返回的 `citations` 里包含 `noteTitle`、`section`、`sourceRef`、`isCurrentSection` 和 `used`；回答正文里的 `[编号]` 与这些引用对应。

### 流式问答、缓存与工作区

`/api/ask/stream` 的响应是逐行 JSON（NDJSON），事件类型：

- `session`：会话 id 和目录；
- `phase`：`retrieval` 或 `generation`；
- `retrieval`：检索元数据和耗时；
- `cache`：缓存命中/未命中及缓存文件；
- `delta`：模型增量文本；
- `done`：完整回答、引用、用量、耗时、缓存和会话文件；
- `error`：错误代码、消息和会话目录。

问答记录保存在默认工作区：

```text
%LOCALAPPDATA%\XU-AI-Assistant\workspace
```

- `sessions/<id>/`：`request.json`、`retrieval.json`、`prompt.json`、`answer.md`、`answer.meta.json`、`events.ndjson`、`session.json`；
- `cache/answers/<sha256>.json`：缓存回答；缓存键包含问题、当前小节、检索上下文、系统提示词、模型和来源索引签名；
- `logs/requests.ndjson`：请求摘要；
- `jobs/`：后续微动画任务目录。

缓存命中时不会调用模型，`timing.modelMs` 为 0，并会创建新的会话记录。流式模型默认总超时 90 秒、无输出超时 20 秒；这是为了避免单次请求无限挂起。

### 代码模板微动画

`POST /api/animation` 接收回答、问题、当前笔记/小节和引用信息，创建异步任务。任务流程：

1. 用 `storyboard` 角色生成 3～5 个镜头的 JSON 分镜；模板限定为 `concept`、`flow`、`compare`、`formula`、`timeline`、`summary`；
2. 校验数字/金额是否来自回答；未通过或模型失败时使用简化总结分镜；公式步骤里模型偶尔会把 `label` 和 `latex` 写反，服务端会自动纠正，非纯公式的 `latex` 会转成说明文字；
3. 用 `tts` 角色（默认本机 Kokoro）逐镜头生成旁白 WAV，按文本/音色/语速缓存；总时长超过 40 秒时自动提高语速重合成；如果 Kokoro 没有运行，会用 `options.launch` 里的 `E:\AI-Models\launchers\start-model.ps1 -Kind voice` 自动启动，旁白生成结束后停止（原本手动启动的不会停止）；如果 tts provider 被停用或无法启动，则尝试通过当前文本 provider 的 `/audio/speech`（`openai-speech` adapter）合成，失败后生成静音版；
4. 写入 `workspace/jobs/<jobId>/`：`request.json`、`storyboard.json`、`timeline.json`、`audio/*.wav`、`subtitles.srt`、`narration.md`、`job.json`；
5. `GET /api/animation/:id` 返回状态（`queued/storyboard/tts/done/error`）、`timeline` 和文件清单。当前没有取消接口。
6. 新任务会写入 `sessionId`；服务启动时会把旧任务按问题 + 回答内容关联到历史会话。
7. 导出 MP4 时，服务会启动无头 Edge/Chrome 打开 `/panel/index.html?standalone=...&export=1`，按时间抓帧，再用 ffmpeg 把镜头 WAV 按 `startSec` 合成音轨，输出到 `workspace/jobs/<jobId>/export.mp4`。需要本机 Edge/Chrome 和可用的 ffmpeg。

分镜缓存位于 `workspace/cache/storyboards/`，TTS 缓存位于 `workspace/cache/tts/`。侧栏用代码模板播放，不调用视频模型。分镜模板包括 `concept/flow/compare/formula/timeline/summary/graph`；`graph` 用归一化坐标画线、交点、投影和箭头。

## 扩展新模型

新增一类供应商时：

1. 在 `server/config/providers.default.json` 增加一个 provider；
2. 使用已实现的适配器：文本用 `openai-chat`，本机 Kokoro 用 `local-tts`；视频等只做模型列表/访问检查的代码仍保留 `openai-models`，但当前不启用；
3. 在 `server/src/config-store.mjs` 的 `ADAPTERS_BY_KIND` 中允许新的 `kind`/`adapter` 组合；
4. 在 `roles`、`roleKinds`、`roleLabels` 中增加相应任务角色；
5. 如果新增了接口协议，在 `server/src/providers/index.mjs` 注册适配器，并在配置验证中添加支持。

以后新增图片或视频模型时，按同样方式增加 provider 和任务角色；配置页和密钥存储层不需要重写。

## 测试

```powershell
npm --prefix server test
```

测试使用 mock OpenAI 和 mock 本机 TTS 服务，不会调用真实接口，也不需要使用真实 Key。

当前验证覆盖：

- 配置 API 不返回 API Key；
- Key 只保存在本机用户目录；
- 环境变量 Key 优先级；
- 文本任务分配与角色类型约束；
- OpenAI 兼容接口调用格式；
- 从上游读取可用模型列表；
- 连接测试与聊天调度；
- 本机 TTS 通过 `/health` 检查并调用 `/v1/audio/speech` 生成测试音频；
- 本机 TTS 默认无 Key、无模型列表；
- 视频端点工具和视频模型 adapter 的独立测试（当前默认配置不启用）；
- 课程发现、课程级检索、当前小节锚定与引用；
- 流式问答的 NDJSON 阶段事件、增量文本和最终 done；
- 多文件会话落盘（request/retrieval/prompt/answer/meta/events/session）；
- 回答缓存命中与重复请求不重新调用模型；
- 微动画异步任务、分镜约束、Kokoro 自动启动/停止、多文件 jobs 落盘、分镜和 TTS 缓存；
- 历史对话读取、关联微动画、逐条删除和清空全部；
- 源校验与请求格式校验。
