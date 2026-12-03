# Spectra-Web 波谱分析工作台

**从结构到谱图，再回到结构** —— 面向本科波谱分析教学的在线双向核磁工作站。

A web-based bidirectional NMR workstation for undergraduate spectroscopy teaching:
structure → predicted spectra (¹H / ¹³C / HSQC / HMBC / COSY) → structure, with a
traceable evidence chain for every predicted signal.

在线版 / Live demo: <https://nmr.chemspectra.top>

---

## 它解决什么

常规习题只考答案，不考依据。本工作站把两个方向放进同一个窗口：

| 方向 | 输入 | 输出 |
|---|---|---|
| 正向 | 结构式截图、名称 / CAS 号、SMILES | ¹H、¹³C、HSQC、HMBC、COSY 预测谱；峰表；CDXML |
| 逆向 | 谱图截图 | 两点标定 → 自动拾峰 → 库内比对 → 候选排序 + 逐峰偏差 |

每条预测信号都带出处：归属原子、HOSE 命中层数、库里记录条数、σ、证据强度档位
（按层数与条数分高 / 中 / 低三档）。学生可以追问“这个数凭什么”，而不是照单全收。

## 快速开始

```bash
npm install          # 依赖：express / openchemlib / @rdkit/rdkit / nmr-predictor
node server.js       # 默认 http://127.0.0.1:3000
```

浏览器打开 <http://127.0.0.1:3000>，输入 SMILES（如阿司匹林 `CC(=O)Oc1ccccc1C(=O)O`）即可出谱。

截图识别需要额外的 DECIMER 服务，配置方式见 `docs/`；不配置时其余功能不受影响。

## 目录

```
server.js            Express 服务与 API（/api/predict、/api/library/match、/api/cdxml、/api/name2smiles、/api/recognize）
src/nmr.js           HOSE 码检索 + 位移预测 + 二维相关谱拓扑推导
src/spectraMatch.js  反推：打分、排序、库缓存
src/cdxml.js         SMILES → CDXML（RDKit）
src/library.js       内置 186 个教学化合物
public/              前端（原生 JS + Canvas，无框架）
data/                NMRShiftDB2 统计库（每次预测的位移来源）
hf-space/            云端识别服务的部署文件（可选）
```

## 数据

- 位移统计库：NMRShiftDB2（¹H 47,247 条 HOSE 码 / ¹³C 309,334 条），已压缩内置。
- 反推库：186 个常见教学化合物，C ≤ 12。
- 二维相关峰由分子连接表按最短键距拓扑推导，**不是**查表，也不含强度。

## 边界

- 位移为统计预测，与实测通常差 0.1–0.3 ppm（¹H），芳香区更大。
- 反推是库检索：真实化合物不在库内时，排名第一的候选必然是错的。
- 截图识别对图像质量敏感，识别结果需目视核对。

## 引用

若在课程或研究中用到本工具，请引用：

> 周云帆, 王伟. 从结构到谱图，再回到结构：面向本科波谱分析教学的在线双向核磁工作站. 2026.（投稿中）

## 许可

MIT License，见 `LICENSE`。第三方数据与模型遵循其原始许可（NMRShiftDB2、DECIMER、RDKit、OpenChemLib）。
