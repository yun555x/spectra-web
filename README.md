# Spectra-Web 波谱分析工作台

结构式截图识别 → ChemDraw (CDXML) 文件 → ¹H / ¹³C / HSQC / HMBC / COSY 自动预测。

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

详细架构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。NMR 数据库以 gzip 形式存放于 `data/`（约 10 MB，启动时解压加载）。

## 已知限制

- 在线版不支持截屏识别（云端沙箱无法运行 TensorFlow 识别模型），需要时用本机版；
- 活泼氢（OH / NH / COOH）不参与 ¹H 预测（位移受溶剂、浓度、交换速率影响大）；
- 罕见骨架可能查库失败，归属表中「置信度」列为低时请结合文献核对；
- 二维谱为相关峰位置模拟，不含峰强信息；
- `nmr-predictor` 的老依赖 `openchemlib-extended` 与新版 `ml-floyd-warshall` 不兼容，已由 `scripts/patch.js` 在 `npm install` 后自动打补丁（见 docs/ARCHITECTURE.md 附录）。
