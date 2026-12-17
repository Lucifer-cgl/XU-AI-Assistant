# 面板内置渲染库

这些文件从本机已安装的 XU 项目 `node_modules` 复制，用于离线渲染回答中的 Markdown 和 LaTeX。扩展运行时不访问 CDN。

| 目录 | 库 | 版本 | 许可 |
| --- | --- | --- | --- |
| `marked/` | marked | 15.0.12 | MIT |
| `katex/` | KaTeX | 0.16.22 | MIT |
| `dompurify/` | DOMPurify | 3.4.15 | Apache-2.0 / MPL-2.0 |

KaTeX 的字体文件位于 `katex/fonts/`，请与 `katex.min.css` 一起保留。
