# Spectra-Web 波谱分析工作台

结构式截图识别 → ChemDraw (CDXML) 文件 → ¹H / ¹³C / HSQC / HMBC / COSY 自动预测。

## 快速开始

```bash
npm install        # 首次安装依赖
node server.js     # 启动服务
```

浏览器打开 <http://localhost:3000>

- **截图识别**：在文献/PDF 中截取结构式 → 页面左侧按 Ctrl+V 粘贴（需先启动 DECIMER 服务，见下）
- **SMILES 输入**：直接粘贴 SMILES（可从 ChemDraw「Copy As SMILES」或 PubChem 获取），或点击内置示例
- 点击「预测 NMR 谱」→ 查看氢谱、碳谱、HSQC、HMBC、COSY 及归属表
- 点击「下载 ChemDraw (.cdxml)」→ 用 ChemDraw 打开继续编辑

## 图像识别服务（DECIMER）

```bash
pip install decimer flask     # 建议独立虚拟环境；首次运行自动下载模型（约 570 MB）
npm run start:decimer          # 启动识别服务，监听 127.0.0.1:5001
```

启动后在页面左侧直接 Ctrl+V 粘贴（或点击选择图片）结构式截图即可：**识别成功后会自动触发 NMR 预测**，无需任何手工输入。实测：文献中截取 2-溴-6-甲氧基萘结构式，粘贴后约 3 秒识别为 `COC1=CC2=C(C=C1)C=C(C=C2)Br` 并自动出谱（见 docs/screenshots/00-recognize-e2e.png）。

> 注：PyPI 上的包名是 `decimer`（旧名 `decimer-image-transformer` 已下架）。

## 技术栈与数据来源

| 环节           | 技术                                    | 数据来源             |
| ------------ | ------------------------------------- | ---------------- |
| 图像→SMILES    | DECIMER Image Transformer（深度学习）       | PubChem 合成渲染图训练  |
| SMILES→CDXML | RDKit.js 2D 坐标 + 自研 molfile→CDXML 转换器 | —                |
| ¹H/¹³C 预测    | HOSE 码查库（cheminfo/nmr-predictor）      | NMRShiftDB2 实验谱库 |
| 二维谱          | 分子连接表推导 ¹J/²³J 相关                     | 与一维预测自洽          |

详细架构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 已知限制

- 活泼氢（OH / NH / COOH）不参与 ¹H 预测（位移受溶剂、浓度、交换速率影响大）；
- 罕见骨架可能查库失败，归属表中「置信度」列为低时请结合文献核对；
- 二维谱为相关峰位置模拟，不含峰强信息；
- `nmr-predictor` 的老依赖 `openchemlib-extended` 与新版 `ml-floyd-warshall` 不兼容，`npm install` 后需对 `node_modules/openchemlib-extended/lib/extend/getAllPaths.js` 做两处兼容性补丁（见 docs/ARCHITECTURE.md 附录或 scripts/patch.js）。
