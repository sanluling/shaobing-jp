# 烧饼日语・桌面冲刺版 (Shaobing-JP Desktop)

面向 **JLPT N2 / N1 冲刺** 的本地桌面 Web / PWA 日语学习应用，参考烧饼日语的核心备考闭环，并结合桌面端键鼠效率与本地 Python **Edge-TTS 真声朗读 + pykakasi 自动振假名**。

## 启动方式

双击 `start.bat`，或在终端运行：

```powershell
& "$env:USERPROFILE\.local\bin\uv.exe" run server.py --open
```

打开后访问 `http://127.0.0.1:8765`。在 Chrome / Edge 地址栏右侧点击「安装应用」即可固定为独立桌面窗口（PWA）。

## 核心功能

- **备考看板**：今日待复习（艾宾浩斯 SRS）、7 天学习记录、四维能力分析（词汇/文法/读解/听解）、JSON 备份恢复与 CSV/TSV 词库导入。
- **背单词（N2/N1 完整词库 + SRS 闪卡）**：内置 **7,270+ 词**（N2 3,213 词 + N1 4,057 词，支持 N2/N1 自由切换与高频/中频/低频筛选）+ 48 个精讲置顶词、**每日新词上限设置**、**词库总览搜索与分页**、`Space / 1-4 / R / E / S` 全键盘流。
- **语法与刷题**：**80 条精编 N2/N1 核心易混语法**（N2 40 条 + N1 40 条，支持正推/倒推艾宾浩斯复习与关键词图鉴速查）+ 专项真题风格刷题 + 错题自动收录重练。

## 开源数据致谢

扩展 N2 / N1 完整词表清洗自开源项目 [`5mdld/anki-jlpt-decks`](https://github.com/5mdld/anki-jlpt-decks)（协议：[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)，仅用于个人非商业日语学习）。可通过 `uv run python scripts/build_vocab.py` 重新同步生成。
- **精听与跟读工作台**：男女双声部 Edge-TTS 朗读、单句播放/循环、变速（0.75x–1.3x）、振假名/原文/翻译独立开关、听写填空模式、麦克风跟读对比，以及**本地 MP3/WAV + LRC/SRT 字幕导入**。
- **阅读与划词查词**：N2/N1 长难句拆解阅读 + 粘贴任意日语文章自动标假名（`pykakasi`），点击/划词即时查词并一键收入生词本。

## GitHub 同步与部署

- **日常拉取更新**：`git pull`
- **提交并推送更新**：
  ```powershell
  git add .
  git commit -m "update: 描述本次修改"
  git push
  ```
- **Cloudflare Workers 自动部署**：工作流位于 `.github/workflows/deploy-cloudflare.yml`。在 GitHub 仓库 `Settings -> Secrets and variables -> Actions` 中配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` 后，每次推送到 `main` 会自动部署至 `201914.xyz` 与 `jp.201914.xyz`。
- **GitHub Pages 静态预览（可选）**：工作流位于 `.github/workflows/deploy-pages.yml`。可在 GitHub Actions 页面手动触发 `workflow_dispatch`，或在启用 GitHub Pages 后添加仓库变量 `ENABLE_GITHUB_PAGES=true` 实现每次更新自动发布 `./web` 静态前端（注意：云端 `/api/tts` 与 `/api/sync` 仍由 Cloudflare Workers 提供）。

