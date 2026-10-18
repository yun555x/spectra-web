# Spectra-Web 交付路线对比：继续做网站 vs 打包成 APP 安装包

> 更新：2026-10-18。结论先行：**短期继续做网站（PWA 化），中期提供 Electron 单机版安装包**。两者不冲突，代码 90% 复用。

---

## 一、两条路线对比

| 维度 | 路线 A：继续做网站 | 路线 B：打包 APP 安装包（Electron/Tauri） |
|---|---|---|
| **技术栈** | 现有 Node.js + Express + 原生 Canvas，零改动 | 在现有代码外套 Electron（Chromium + Node）或 Tauri（Rust + 系统 WebView）壳 |
| **工作量** | 已完成，只剩维护 | Electron：1–2 天（打包、签名、自动更新）；Tauri：2–4 天（需 Rust 工具链） |
| **部署方式** | 已上线（WorkBuddy 托管 / 可迁移 Render、Railway），发链接即用 | 需分发 .exe/.dmg 安装包（网盘 / GitHub Releases），每次更新要重发 |
| **离线使用** | 打开后可用；识别服务离线不可用（需本机 DECIMER） | **完全离线**：预测、CDXML、拾峰、匹配全本地；DECIMER 可随包捆绑 |
| **他人使用门槛** | 零：打开浏览器即用 | 中：下载 → 安装 → 可能遇 SmartScreen 告警（未签名） |
| **维护成本** | 低：改完即全网生效 | 高：每个版本都要打包、分发、处理系统兼容性 |
| **识别服务（OCSR）** | 云端无 GPU/TF，需自建识别服务或本机 | 可直接捆绑 decimer（Python sidecar 或 onnx 转换），开箱即用 |
| **数据隐私** | 输入经服务器传输 | 全本地，不出机器 |
| **适用场景** | 作业、课程、随手查询、多人共用 | 无网环境（实验室/教室）、高频使用者、需要捆绑识别 |

### 关键结论

1. **结构截图识别是唯一「重依赖」**：DECIMER 需要 TensorFlow（约 500 MB + 内存 2 GB）。这是两条路线的分水岭——网站版解决不了云端跑模型的问题，安装包反而天然解决。
2. 网站版其余功能（HOSE 预测、二维谱、CDXML、谱图匹配）全部在服务器/浏览器完成，**已稳定上线**，继续做网站边际成本≈0。
3. 安装包的主要价值 = 离线 + 捆绑识别 + 隐私，代价 = 分发与维护。

---

## 二、推荐方案：分两阶段

### 阶段 1（现在）：网站 + PWA 化 ✅ 基本完成

- [x] 核心：结构→谱图（¹H/¹³C/HSQC/HMBC/COSY）+ 溯源面板
- [x] 谱图→结构（拾峰 + 96 化合物库匹配）
- [x] CDXML 导出（ChemDraw 可直接打开）
- [x] 在线发布：https://spectra-workbench.app.workbuddy.host/
- [ ] PWA：加 manifest.json + Service Worker，手机可「添加到主屏幕」离线壳
- [ ] 识别服务接入：自建识别服务 + 内网穿透（`start-recognizer-public.cmd` 已备好），或部署到带 GPU 的 PaaS

### 阶段 2（需要离线/分发时）：Electron 单机版

**分步实施**（预计 1–2 天）：

1. `npm i -D electron electron-builder`，新建 `electron/main.js`：创建窗口加载现有 `public/`，把 Express 换成内置路由或直接 file:// + 本地 API。
2. 后端逻辑复用：`server.js` 中的 `/api/predict`、`/api/cdxml`、`/api/library/*` 移植到 Electron 主进程（同是 Node，几乎零改动）。
3. 识别捆绑：用 PyInstaller 把 `decimer_service.py` 打成单文件 exe 作为 sidecar，Electron 启动时拉起、退出时杀掉；或把 DECIMER 转 ONNX 用 onnxruntime-node（工作量更大，暂不推荐）。
4. 打包：`electron-builder --win portable`（免安装单文件）或 `--win nsis`（安装向导）；代码签名证书可选（无签名会有 SmartScreen 提示）。
5. 分发：GitHub Releases（免费、可自动更新）。

**所需依赖**：electron、electron-builder、PyInstaller（sidecar）、（可选）codesign 证书。

**已知风险**：
- 安装包体积 ~250–400 MB（Chromium + TF 模型另计，捆绑 DECIMER 后约 700 MB）
- 无签名 → Windows SmartScreen / macOS Gatekeeper 告警
- TensorFlow 在部分老机器上的 AVX 指令集要求

### 替代方案（按场景）

| 场景 | 方案 |
|---|---|
| 只想让别人偶尔用 | 继续用在线版，识别走「识别服务设置」接入你自建的地址 |
| 实验室几台固定电脑 | 免安装 portable 版（解压即用），不做安装向导 |
| 全离线且不想带 Python | 预测库换纯 JS/ONNX 实现（nmrshifted / 自训练模型），工作量大（1–2 周），仅在有强需求时做 |
| 手机端 | 网站响应式已可用；APP 需 React Native 重写，不建议 |

---

## 三、成本一览（粗估）

| 项目 | 网站 | Electron 安装包 |
|---|---|---|
| 初次开发 | 0（已完成） | 1–2 人日 |
| 每次更新 | 改完即生效 | 重新打包 + 分发，约 0.5 人日 |
| 服务器 | 免费托管（WorkBuddy/Render 免费档） | 无（用户本机运行） |
| 识别服务 | 自建 VPS ≈ ¥30–60/月，或本机+内网穿透 0 元 | 0（随包捆绑） |
| 分发 | 发链接 | GitHub Releases / 网盘 |
