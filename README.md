# Spectra-Web 波谱分析工作台

结构式截图识别 → ChemDraw (CDXML) 文件 → ¹H / ¹³C / HSQC / HMBC / COSY 自动预测；
**谱图图片 → 峰位 → 结构反推**（库匹配）。

## 三大模块

1. **结构 → 谱图**：截屏识别（DECIMER）/ 名称 CAS 查询 / SMILES 三种输入 → HOSE 码预测 ¹H ¹³C + 拓扑推导二维谱；专业渲染（缩放、悬停读数、峰表联动）；每条信号给出 HOSE 层数、命中记录数、σ、实测分布与置信度（见页面「数据来源与方法」）。
2. **谱图 → 结构**：上传 NMR 谱图 → 两点标定坐标轴 → 自动拾峰（连通域分析，自动剔除文字标注）→ 与内置 96 个常见化合物逐一比对 → Top-6 候选 + 逐峰偏差表；可填分子式大幅提升准确率。**注意这是库检索，化合物不在库内时排名第一也必然是错的。**
3. **数据来源与方法**：NMRShiftDB2（¹H 47,247 条 HOSE 码 / ¹³C 309,334 条）、DECIMER、RDKit；页面内有完整方法说明与引用。

## 三种使用方式

| 方式 | 入口 | 能力 |
|---|---|---|
| **① 在线版（推荐日常使用）** | <https://spectra-workbench.app.workbuddy.host/> | SMILES 输入 + 全部预测 + CDXML 下载；**不含截屏识别**（云端沙箱无法运行识别模型） |
| **② 本机版（需截屏识别时用）** | 双击目录下的 `start-all.cmd` | 截屏识别 + 全部预测 + CDXML，全功能 |
| **③ 自托管** | 仓库内 `Dockerfile` 部署到自有服务器 / Render / Railway | 同在线版，可用 `DECIMER_REMOTE_URL` 接上自己的识别服务 |

在线版打开即用，无需本机启动任何服务；本机版适合处理文献里的结构式截图。

## 本机版使用

最简单：双击 `start-all.cmd`（自动启动网站与识别服务并打开浏览器）。

手动启动：

```bash
npm install            # 首次安装依赖
node server.js         # 网站服务，端口 3000
npm run start:decimer  # 识别服务，端口 5001（需先 pip install decimer flask）
```

启动后：在文献/PDF 中截取结构式 → 页面左侧按 **Ctrl+V** 粘贴，识别成功后**自动出谱**；也可直接粘贴 SMILES（ChemDraw「Copy As SMILES」或 PubChem 获取）或用内置示例。点击「下载 ChemDraw (.cdxml)」可导出结构文件。

实测：文献中截取 2-溴-6-甲氧基萘结构式，粘贴后约 3 秒识别为 `COC1=CC2=C(C=C1)C=C(C=C2)Br` 并自动出谱（见 docs/screenshots/00-recognize-e2e.png）。

## 发布到自己的账号（GitHub → 云平台）

本仓库已初始化 Git（含首次提交）。推到自己的 GitHub 后，可直接用仓库里的 `Dockerfile` 部署：

```bash
git remote add origin https://github.com/<你的用户名>/spectra-web.git
git branch -M main
git push -u origin main
```

- **Render / Railway**：连接该 GitHub 仓库 → 选择 Docker 环境 → 自动构建部署（服务监听 `PORT`，无需额外配置）；
- **GitHub Pages 不适用**：NMR 预测依赖 Node 后端，Pages 只能托管纯静态页面，无法运行预测引擎。

## 技术栈与数据来源

| 环节           | 技术                                    | 数据来源             |
| ------------ | ------------------------------------- | ---------------- |
| 图像→SMILES    | DECIMER Image Transformer（深度学习）       | PubChem 合成渲染图训练  |
| SMILES→CDXML | RDKit.js 2D 坐标 + 自研 molfile→CDXML 转换器 | —                |
| ¹H/¹³C 预测    | HOSE 码查库（cheminfo/nmr-predictor）      | NMRShiftDB2 实验谱库 |
| 二维谱          | 分子连接表推导 ¹J/²³J 相关                     | 与一维预测自洽          |

详细架构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，交付路线对比（网站 vs APP 安装包）见 [docs/ROADMAP.md](docs/ROADMAP.md)。NMR 数据库以 gzip 形式存放于 `data/`（约 10 MB，启动时解压加载）。

## 已知限制

- 在线版不支持截屏识别（云端沙箱无法运行 TensorFlow 识别模型），需要时用本机版；
- 活泼氢（OH / NH / COOH）不参与 ¹H 预测（位移受溶剂、浓度、交换速率影响大）；
- 罕见骨架可能查库失败，归属表中「置信度」列为低时请结合文献核对；
- 二维谱为相关峰位置模拟，不含峰强信息；
- `nmr-predictor` 的老依赖 `openchemlib-extended` 与新版 `ml-floyd-warshall` 不兼容，已由 `scripts/patch.js` 在 `npm install` 后自动打补丁（见 docs/ARCHITECTURE.md 附录）。

## 在线版接入自建识别服务（可行，已验证接口）

流程：**自建识别服务 → 公网地址 → 填进网站「识别服务设置」**（保存即生效，无需重新部署）。

服务端已支持运行时切换与持久化：`POST /api/settings/recognizer`，配置写入 `config/recognizer.json`；
识别时按「本机 127.0.0.1:5001 → 远程地址」顺序尝试，任一可用即可自动出谱。

| 方案 | 成本 | 适用场景 | 步骤 |
|---|---|---|---|
| **A. 本机 + 内网穿透**（推荐先试） | 免费 | 电脑开机时用，零服务器 | 双击 `start-recognizer-public.cmd`（需先放好 `cloudflared.exe`）→ 复制输出的 `https://xxx.trycloudflare.com` → 填入网站设置 |
| **B. 云服务器 / NAS（Docker）** | 轻量服务器约 ￥50/月起 | 需要随时可用（含手机、他人使用） | `docker compose -f docker-compose.recognizer.yml up -d` → 把 `http://服务器IP:5001` 填入设置（建议配反向代理 + HTTPS） |
| **C. 只在本机用全功能版** | 免费 | 你本人在电脑前处理文献 | 直接双击 `start-all.cmd`，无需任何配置 |

**服务器最低配置**：2 核 2 GB 内存、5 GB 磁盘（TensorFlow CPU 推理；模型约 570 MB，首次启动自动下载）。
建议把 5001 端口经 Nginx/Caddy 加 HTTPS 后再暴露公网。

**安全提醒**：网站上任何人只要知道地址就能改「识别服务设置」，服务端会代理图片到该地址。
个人使用没问题；若要把链接广泛分享，请在识别服务前面加一层访问口令（Nginx Basic Auth 即可）。
