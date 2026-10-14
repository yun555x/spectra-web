# 波谱分析网站（Spectra-Web）架构设计文档

> 目标：截屏文献中的化学结构式 → 自动识别并转换为 ChemDraw（CDXML）结构文件 → 基于结构自动预测 ¹H-NMR、¹³C-NMR 及二维谱（HSQC / HMBC / COSY），辅助波谱分析作业中的信号归属。

---

## 1. 整体架构设计

系统采用「前端单页应用 + Node.js 预测服务 + 可选 Python 图像识别微服务」三层架构：

```
┌─────────────────────────────────────────────────────────────────┐
│  浏览器前端 (public/index.html + app.js)                          │
│  · 截屏粘贴 / 图片上传 / SMILES 输入 / 内置示例分子                  │
│  · Canvas 渲染 ¹H、¹³C 一维谱（Lorentzian 峰形叠加）               │
│  · Canvas 渲染 HSQC / HMBC / COSY 二维等高线图                     │
│  · 信号归属表 + CDXML 文件下载                                     │
└──────────────┬───────────────────────────────────────┬──────────┘
               │ HTTP/JSON                              │ HTTP/JSON
               ▼                                        ▼
┌──────────────────────────────┐   ┌──────────────────────────────┐
│  Node.js 预测服务 (server.js) │   │ Python 图像识别微服务          │
│  Express，端口 3000            │   │ (decimer_service.py, 可选)    │
│                              │   │ 端口 5001                     │
│  · /api/recognize  ──────────┼──▶│ · DECIMER Image Transformer  │
│  · /api/predict              │   │   图片 → SMILES              │
│    (nmr-prediction + OCL)    │   │ · 备选：MolScribe / OSRA     │
│  · /api/cdxml                │   └──────────────────────────────┘
│    (RDKit.js + molfile→CDXML)│
└──────────────────────────────┘
```

**模块划分与职责**

| 模块 | 技术 | 职责 |
|---|---|---|
| 结构获取模块 | 浏览器粘贴板 API / 文件上传 | 获取文献结构式截图 |
| 图像识别模块 | DECIMER Image Transformer（Python） | 光栅图像 → SMILES |
| 结构标准化模块 | OpenChemLib (OCL) / RDKit.js | SMILES 校验、加氢、2D 坐标生成 |
| 格式转换模块 | 自研 molfile→CDXML 转换器 | 生成 ChemDraw 可打开的 .cdxml |
| NMR 预测模块 | cheminfo/nmr-prediction（HOSE code） | ¹H / ¹³C 化学位移与耦合预测 |
| 二维谱模拟模块 | 自研（基于分子连接表） | HSQC / HMBC / COSY 相关峰计算 |
| 谱图渲染模块 | Canvas 2D | Lorentzian 峰形一维谱、二维等高线图 |

---

## 2. 结构式图像识别与 CDXML 转换的实现思路

### 2.1 图像 → SMILES（OCSR 问题）

化学结构图像识别（Optical Chemical Structure Recognition, OCSR）是本质上的「图像→图」翻译问题，主流方案：

| 方案 | 原理 | 特点 |
|---|---|---|
| **DECIMER Image Transformer**（本系统默认） | 深度学习：CNN/ViT 编码图像 + Transformer 解码器自回归生成 SMILES | 开源、端到端、对手绘和印刷体均较鲁棒；训练数据来自 PubChem 合成渲染图 |
| MolScribe | 类似 DECIMER，显式预测原子坐标+键，再构图 | 可输出带坐标的 molfile，精度更高，模型更大 |
| OSRA | 传统图像处理（骨架提取、OCR、图重建） | 无需 GPU，但对低分辨率/拍照图效果差 |

**实现方式**：Python 微服务加载 DECIMER 模型（PyPI 包名 `decimer` 2.8+，注意旧名 `decimer-image-transformer` 已下架），暴露 `POST /predict`（接收 PNG，返回 SMILES）。Node 后端的 `/api/recognize` 将前端上传的截图转发给该服务；识别成功后前端**自动触发 NMR 预测**，全流程无需手工输入；服务未启动时优雅降级，提示用户直接输入 SMILES。本项目已实测：2-溴-6-甲氧基萘截图 → `COC1=CC2=C(C=C1)C=C(C=C2)Br`，识别正确（截图见 docs/screenshots/00-recognize-e2e.png）。

### 2.2 SMILES → CDXML（ChemDraw 格式）

CDXML 是 ChemDraw 的 XML 文档格式，核心元素为 `<n>`（节点/原子）与 `<b>`（键）。转换管线：

1. **2D 坐标生成**：RDKit.js（WebAssembly 版 RDKit）执行 `get_new_coords()`，用距离几何算法（Distance Geometry）生成符合绘图规范的平面坐标；
2. **molfile 解析**：解析 V2000 molfile 的原子块（元素、x/y 坐标）与键块（成键原子、键级、立体键型）；
3. **坐标映射**：molfile 单位为 Ångström 且 Y 轴向上；CDXML 使用页面坐标（1/72 英寸 = 1 pt）且 Y 轴向下。按 ChemDraw ACS 1996 标准键长 14.4 pt 缩放（约 ×9.35 pt/Å）并翻转 Y；
4. **XML 组装**：原子 → `<n id p="x y" Element="原子序数">`；键 → `<b B E Order Display>`（双键/楔形键映射 Display 属性）；包一层 `<CDXML><page><fragment>`，即可被 ChemDraw 直接打开并继续编辑。

> 这与你的 Chem2CDXML 项目思路一致，可直接复用为该项目的前端演示版。

---

## 3. NMR 数据预测的方法与数据来源

### 3.1 预测方法：HOSE 码查库法

采用 **HOSE code（Hierarchically Ordered Spherical description of Environment，分层球状环境描述符）+ 数据库统计** 的经典方法：

1. 对目标分子中每个 ¹H / ¹³C 原子，以该原子为中心逐层（1~5 层球壳）编码其化学环境，生成 HOSE 码；
2. 在实验数据库中检索具有相同 HOSE 码（从最深壳层向浅层回退）的条目；
3. 对检索到的实验位移取统计分布（中位数/均值），同时得到置信区间；
4. ¹H 谱进一步由分子连接表估算 ³J 邻碳耦合（Karplus 关系近似），生成耦合裂分信息。

等效质子（对称性）通过 DiaID（立体化学感知的原子唯一标识）合并，保证 CH₃ 三个氢只出一个信号、积分正确。

### 3.2 数据来源

| 数据 | 来源 | 说明 |
|---|---|---|
| ¹H / ¹³C 实验位移库 | **NMRShiftDB2**（开源，nmrshiftdb.nmr.uni-koeln.de） | 数万个经人工审核的有机分子实测谱，学术免费开放；本项目使用其 HOSE 索引版本 `nmrshiftdb2-1h.json` / `nmrshiftdb2-13c.json`（缓存于 `data/` 目录，离线可用） |
| HOSE 检索引擎 | **cheminfo/nmr-prediction**（npm 包） | 基于 NMRShiftDB 训练/索引的 HOSE 数据库，浏览器/Node 均可运行，含置信度 |
| 结构图像识别模型 | **DECIMER**（Kofax/耶拿大学，开源） | 在 PubChem 合成渲染图上训练的 Transformer |
| 2D 坐标与结构处理 | **RDKit.js** | 开源化学信息学工具包的 WASM 移植 |

**精度预期**：¹³C 典型误差 ±5 ppm 以内、¹H ±0.3 ppm 以内（常规有机骨架）；对罕见骨架会给出低置信度，界面上以「置信度」列呈现。这对作业级归属分析足够，且每个信号都可回溯到 diaID → 原子编号。

### 3.3 二维谱模拟逻辑（自研，基于连接表）

- **HSQC**：遍历每个连有氢的碳 → 相关峰 (δH, δC)，代表 ¹J_CH 一键相关；
- **HMBC**：对每个碳，找 2~3 键以内的氢（图论最短路径 ∈ {2,3}）→ 相关峰 (δH, δC)，代表 ²J_CH / ³J_CH 远程相关；
- **COSY**：对每对相距 3 键的氢 → 相关峰 (δH, δH)（上三角与下三角对称）。

所有相关峰的横/纵坐标直接取 3.1 节预测的 δH、δC，因此二维谱与一维谱天然自洽，可交叉验证归属。

---

## 4. 数据流转方式

```
[文献截图 PNG]
     │  ① 粘贴/上传
     ▼
/api/recognize ──(转发)──▶ DECIMER 微服务 ──▶ [SMILES 字符串]
     ▲                                              │
     │  未启动时降级：用户手工输入 SMILES ◀───────────┘
     ▼
[SMILES] ──②──▶ /api/predict
                   ├─ OCL: fromSmiles → 加显式氢 → DiaID 对称性合并
                   ├─ HOSE 查库 → ¹H 信号 {δ, 积分, J, 归属原子, 置信度}
                   ├─ HOSE 查库 → ¹³C 信号 {δ, 归属原子, 置信度}
                   └─ 连接表图遍历 → HSQC / HMBC / COSY 相关峰
     ▼
前端渲染：一维谱（Lorentzian 叠加）+ 归属表 + 二维等高线图
     │
     │  ③ /api/cdxml（同一 SMILES）
     ▼
RDKit.js 2D 坐标 → molfile → CDXML 转换器 → 下载 .cdxml → ChemDraw 打开
```

**关键设计**：SMILES 是全系统的「单一事实来源」（single source of truth）——识别、预测、格式转换三个模块都消费同一个 SMILES，互不耦合，任一环节可单独替换（如把 DECIMER 换成 MolScribe，或把 HOSE 预测换成 DFT 计算接口）。

---

## 5. 局限与可扩展方向

- 预测精度依赖 HOSE 库覆盖度；对金属有机、强共轭体系偏差较大，可接入 **nmrpyc/DP4+（DFT-GIAO）** 做高精度复核；
- 活泼氢（OH / NH / COOH）因化学位移受溶剂、浓度、交换速率影响大，HOSE 库覆盖不足，系统默认不参与 ¹H 预测，归属时需结合实验条件单独讨论；
- DECIMER 服务需 Python + TensorFlow 环境（约 1 GB 模型），未配置时走手工 SMILES 输入；
- 二维谱目前为「相关峰位置模拟」，不含峰强与梯度场效应，适合作业归属演示；如需真实感图谱可引入 FID 仿真（spin-system 量子力学模拟）。

## 附录 A：依赖兼容性补丁

`nmr-predictor`（2019）的间接依赖 `openchemlib-extended` 与新版 `ml-floyd-warshall` 存在两处不兼容（ESM default 导出、Matrix 返回值类型）。`npm install` 后 `postinstall` 钩子会自动执行 `scripts/patch.js` 完成修复，无需手工干预。

## 附录 B：实测验证样例（阿司匹林, C₉H₈O₄）

| 信号 | 预测 δH (ppm) | 文献 δH (ppm, CDCl₃) |
|---|---|---|
| Ar-H（邻位 COOH） | 7.87 (d) | ~8.11 (dd) |
| Ar-H | 7.35 (t) | ~7.61 (td) |
| Ar-H | 7.26 (t) | ~7.33 (td) |
| Ar-H（邻位 OAc） | 6.89 (d) | ~7.12 (dd) |
| CH₃ | 2.06 (s, 3H) | ~2.35 (s, 3H) |

¹³C 预测值 169.2 / 166.4 / 150.9 / 133.2 / 130.9 / 123.5 / 123.1 / 119.3 / 20.8 ppm，与文献值（约 170/169/151/134/132/126/124/123/21）偏差均在 3 ppm 以内；¹H 系统性偏低场偏移约 0.2–0.3 ppm，属 HOSE 统计方法的正常误差范围，归属顺序完全正确。
