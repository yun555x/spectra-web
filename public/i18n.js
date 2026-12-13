/* Spectra-Web 中英双语引擎
 * 设计：以「中文原文」作为 key（t('中文') → 'English'，查不到就原样返回中文），
 * 因此漏翻只会退化成中文，不会报错或显示 undefined。
 *   - 静态页面：扫描文本节点 + placeholder 属性，自动替换（原始值用 WeakMap 记住，可来回切）
 *   - 动态面板：render 完 innerHTML 后调 I18N.scan(el)
 *   - 状态提示：直接用 t('…')
 */
'use strict';

window.I18N = (() => {
  const DICT = {
    '云端常驻识别服务（魔搭）': 'Cloud recognizer (ModelScope)',
    // ---------------- 页头 / 导航 ----------------
    'Spectra-Web · 波谱分析工作台': 'Spectra-Web · NMR Workbench',
    '🧪 Spectra-Web 波谱分析工作台': '🧪 Spectra-Web NMR Workbench',
    '结构式截图 → ChemDraw / NMR 谱图预测 ｜ 谱图图片 → 峰位 → 结构反推':
      'Structure screenshot → ChemDraw / NMR prediction ｜ Spectrum image → peak list → structure',
    '① 结构 → 谱图': '① Structure → Spectra',
    '② 谱图 → 结构': '② Spectra → Structure',
    '③ 我的云端记录': '③ My Cloud Records',
    '④ 数据来源与方法': '④ Data Sources & Methods',

    // ---------------- 模式一：输入 ----------------
    '① 结构输入': '① Structure Input',
    '方式一：结构式截图识别': 'Option 1 · Recognize from a screenshot',
    '推荐': 'Recommended',
    '截取文献中的化学结构式后，': 'After capturing a structure from the literature, ',
    '在此按 Ctrl+V 粘贴': 'press Ctrl+V here',
    '或点击选择图片文件': 'or click to choose an image file',
    '⚙ 识别服务设置（云端共享 / 自建接入）': '⚙ Recognizer settings (shared cloud / self-hosted)',
    '优先使用': 'By default, ',
    '云端共享的识别服务': 'a shared cloud recognizer',
    '：任何登录用户都可以把自己跑起来的 DECIMER 服务地址共享出来，':
      ' is used: any signed-in user can publish the address of their own running DECIMER service, and ',
    '其他人打开本页会': 'anyone else who opens this page will ',
    '自动接入': 'connect to it automatically',
    '，无需任何配置即可截屏识别。也可以自己填写地址。':
      ', with no configuration at all. You can also enter your own address.',
    '云端共享列表：': 'Shared list: ',
    '（读取中…）': '(Loading…)',
    '使用所选': 'Use selected',
    '共享我的地址': 'Share my endpoint',
    '自建地址：填入可公网访问的 DECIMER 服务地址（内网穿透或云服务器上的':
      'Self-hosted: enter a publicly reachable DECIMER endpoint (a tunnel, or a cloud server running ',
    '）。留空并保存表示清除。': '). Leave it blank and save to clear.',
    '保存并测试连接': 'Save & test connection',
    '方式二：化合物名称 / CAS 号': 'Option 2 · Compound name / CAS number',
    '查询': 'Search',
    '方式三：SMILES 输入': 'Option 3 · SMILES input',
    '示例：': 'Examples: ',
    '阿司匹林': 'Aspirin',
    '对乙酰氨基酚': 'Paracetamol',
    '乙酸乙酯': 'Ethyl acetate',
    '萘普生': 'Naproxen',
    '② 预测 NMR 谱': '② Predict NMR spectra',
    '耦合常数 J (Hz)': 'Coupling J (Hz)',
    '正向预测': 'Forward prediction',
    '跨谱图归属': 'Cross-spectrum assignment',
    '无可靠匹配': 'No reliable match',
    '最高分不足或与第二名过于接近时，第一名不可采信：真实结构可能不在内置库中。':
      'When the top score is low or too close to the runner-up, the first hit must not be trusted: the true structure may not be in the built-in library.',
    '以上候选都不是': 'None of the candidates',
    '如果都不像，就不要硬选一个 —— 库检索只能给出“最像”的结构。':
      'If none of them fits, do not force a choice — a library search can only return the closest structure.',
    '库外结构判定': 'Out-of-library structure',
    '没有候选被接受。库内检索只能给出最像的结构；若真实化合物不在库中，第一名必然是错的。':
      'No candidate was accepted. A library search only returns the closest structure; if the true compound is absent, the top hit is necessarily wrong.',
    '分子式': 'Molecular formula',
    '红外特征峰 (cm⁻¹)': 'IR bands (cm⁻¹)',
    '质谱 m/z': 'MS m/z',
    '我的推断': 'My conclusion',
    '如 1715, 1600, 1250': 'e.g. 1715, 1600, 1250',
    '如 180, 138, 43': 'e.g. 180, 138, 43',
    '结合分子式、红外与质谱，说明你认为的结构或下一步实验':
      'Using the formula, IR and MS, state the structure you propose or the next experiment',
    '记录此结论': 'Save this conclusion',
    '已记录在本机；保存到云端时会一并带上。': 'Saved locally; it is included when you save the record to the cloud.',
    '¹JCH：氢与该碳直接相连': '¹JCH: this hydrogen is directly bonded to this carbon',
    '³JHH：两个氢之间存在耦合': '³JHH: these two hydrogens couple to each other',
    '¹H 谱中无对应峰': 'no matching ¹H signal',
    '无对应峰': 'no matching signal',
    '在 ¹H 谱中查看': 'Show in ¹H spectrum',
    '在 ¹³C 谱中查看': 'Show in ¹³C spectrum',
    '二维相关峰由连接表拓扑推导，不含强度信息；它是教学示意，不等同于实测二维谱。':
      'Cross-peaks are derived topologically from the connection table and carry no intensity; they are a teaching illustration, not a measured 2D spectrum.',
    '正在生成该结构的预测谱…': 'Building the predicted spectrum for this structure…',
    '预测谱与实测谱对比': 'Predicted versus measured spectrum',
    '预测（经验库）': 'Predicted (empirical library)',
    '实测（拾峰结果）': 'Measured (picked peaks)',
    '仅实测': 'measured only',
    '仅预测': 'predicted only',
    '信号': 'Signal',
    '预测': 'Predicted',
    '实测': 'Measured',
    '多重度 / J (预测)': 'Multiplicity / J (predicted)',
    '状态': 'Status',
    '偏差原因（我的解释）': 'Reason for the deviation (my explanation)',
    '匹配': 'matched',
    '如：溶剂峰 / 检出限 / 预测偏差': 'e.g. solvent peak / detection limit / prediction error',
    '匹配容差 0.25 ppm。「仅预测」可能是检出限、弱相关或模型局限；「仅实测」可能是杂质、溶剂或库外结构。预测是可被实验检验的假设，不是答案。':
      'Matching tolerance 0.25 ppm. "Predicted only" may be a detection limit, a weak correlation or a model limitation; "measured only" may be an impurity, the solvent, or a structure outside the library. A prediction is a hypothesis that can be tested, not an answer.',
    '生成失败': 'Failed to build',
    '结构匹配': 'Structure matching',
    '云端记录': 'Cloud records',
    '方法与数据': 'Methods & data',
    '在线': 'Online',
    '离线': 'Offline',
    '分析完成': 'Analysis complete',
    '分析完成 · {s} s': 'Analysis complete · {s} s',
    '结构预览': 'Structure preview',
    '谱图': 'Spectrum',
    '积分': 'Integral',
    '多个 J 用逗号分隔，例如 8.0, 2.0': 'Separate multiple J values with commas, for example 8.0, 2.0',
    '恢复预测值': 'Restore the predicted values',
    '无裂分': 'no splitting',
    '⬇ 导出 ChemDraw (.cdxml)': '⬇ Export ChemDraw (.cdxml)',
    'CDXML 可直接用 ChemDraw 打开编辑；若需 .cdx，用 ChemDraw 另存即可。':
      'CDXML opens directly in ChemDraw for editing; use "Save As" in ChemDraw to obtain .cdx.',

    // ---------------- 模式一：结果 ----------------
    '③ 预测结果': '③ Prediction Results',
    '滚轮缩放 · 拖拽平移 · 双击复位 · 悬停看数值 · 点峰表行可定位':
      'Scroll to zoom · drag to pan · double-click to reset · hover for values · click a table row to locate',
    '☁ 保存到云端': '☁ Save to cloud',
    '核磁频率': 'Frequency',
    '溶剂': 'Solvent',
    '丙酮-d₆': 'Acetone-d₆',
    '峰位标注': 'Peak labels',
    '积分曲线': 'Integral curve',
    '频率与溶剂用于谱图标注；化学位移由经验库推算，非实测':
      'Frequency and solvent are annotation only; chemical shifts are estimated from an empirical library, not measured.',
    '¹H 氢谱': '¹H spectrum',
    '¹³C 碳谱': '¹³C spectrum',
    '归属与溯源': 'Assignment & Provenance',
    '输入结构后点击「预测 NMR 谱」，此处将显示谱图与归属表':
      'Enter a structure and click "Predict NMR spectra"; spectra and the assignment table appear here.',
    '一键碳氢直接相关（横轴 ¹H，纵轴 ¹³C）': 'One-bond C–H correlations (x: ¹H, y: ¹³C)',
    '远程碳氢相关（横轴 ¹H，纵轴 ¹³C）': 'Long-range C–H correlations (x: ¹H, y: ¹³C)',
    '氢氢耦合相关（横轴 / 纵轴均为 ¹H）': 'H–H coupling correlations (both axes: ¹H)',

    // ---------------- 模式二 ----------------
    '① 上传 NMR 谱图': '① Upload an NMR Spectrum',
    '把 ¹H（或 ¹³C）谱图截图': 'Paste a ¹H (or ¹³C) spectrum screenshot ',
    '粘贴到此': 'here',
    '或点击选择图片': 'or click to choose an image',
    '② 标定化学位移轴': '② Calibrate the Chemical-Shift Axis',
    '点击': 'Click ',
    '开始标定': 'Start calibration',
    '，然后在图上': ', then on the image ',
    '依次点击两个已知化学位移的位置': 'click two positions with known chemical shifts, one after another',
    '（例如 TMS 峰 0.00 与溶剂峰 7.26）。': ' (e.g. TMS at 0.00 and the solvent peak at 7.26).',
    '点击后在右侧填入该位置的 ppm 值：': 'After each click, enter the ppm value of that position on the right:',
    '点 A：': 'Point A: ',
    '点 B：': 'Point B: ',
    '清除标定': 'Clear calibration',
    '两个点即可建立「像素 ↔ ppm」的线性映射。也可跳过标定，直接在右栏手工录入峰位。':
      'Two points define the linear "pixel ↔ ppm" mapping. You may skip calibration and type the peaks in manually.',
    '③ 自动拾峰': '③ Automatic Peak Picking',
    '建议先用鼠标在图上': 'It is recommended to first ',
    '拖拽框选谱图主体区域': 'drag a box over the spectral region',
    '（排除标题、分子式等文字），再拾峰；单击画布可恢复整图。':
      ' on the image (excluding titles, formulas and other text) before picking; a single click restores the full image.',
    '灵敏度：': 'Sensitivity: ',
    '自动拾峰': 'Pick peaks',
    '清空峰': 'Clear peaks',
    '算法：逐列扫描墨迹顶端 → 峰高轮廓 → 阈值分段取极大值（自动屏蔽坐标框线与积分曲线）。积分需人工填写（自动拾峰只能给出峰位）。':
      'Algorithm: scan the top of the ink column by column → build a peak-height profile → threshold and take local maxima (axis frames and integral traces are masked out). Integrals must be entered manually — automatic picking yields positions only.',
    '④ 峰列表': '④ Peak List',
    '+ 添加一行': '+ Add a row',
    '分子式（可选，显著提升准确率）：': 'Molecular formula (optional, greatly improves accuracy): ',
    '⑤ 匹配结构': '⑤ Match Structure',
    '☁ 保存本次解析到云端': '☁ Save this analysis to the cloud',
    '本模块是': 'This module performs ',
    '库检索': 'a library search',
    '，不是从头解析结构：它把输入的峰位与内置化合物库的 HOSE 预测谱逐一比对后排序。':
      ', not de-novo structure elucidation: it ranks built-in compounds by comparing your peaks with their HOSE-predicted spectra.',
    '若真实化合物不在库中，排名第一的也必然是错的 —— 匹配结论会明确提示这一点。':
      'If the true compound is not in the library, the top hit is necessarily wrong — the result panel states so explicitly.',
    '真正未知物的结构解析仍需结合 MS / IR / 二维谱人工推断。':
      'Genuinely unknown compounds still require manual interpretation combining MS / IR / 2D NMR.',

    // ---------------- 模式三 / 模式四 ----------------
    '☁ 我的云端记录': '☁ My Cloud Records',
    '记录在 WorkBuddy 云数据库中按账号隔离（行级安全策略保证只能看到自己的数据），':
      'Records are isolated per account in the WorkBuddy cloud database (row-level security guarantees you only see your own data); ',
    '原图存在云存储中并以短时效签名 URL 显示。换一台设备登录后仍能继续。':
      'original images live in cloud storage and are shown through short-lived signed URLs. Sign in elsewhere to continue.',
    '刷新': 'Refresh',
    '数据来源与预测方法（可追溯）': 'Data Sources and Prediction Methods (Traceable)',
    '架构说明见 docs/ARCHITECTURE.md · 路线对比见 docs/ROADMAP.md · 数据来源：NMRShiftDB2 / DECIMER / RDKit / OpenChemLib':
      'Architecture: docs/ARCHITECTURE.md · Roadmap: docs/ROADMAP.md · Data sources: NMRShiftDB2 / DECIMER / RDKit / OpenChemLib',

    // ---------------- 登录框 ----------------
    '登录 / 注册': 'Sign in / Sign up',
    '登录后可保存预测记录、谱图解析与识别结果，并共享自己的结构识别服务给别人使用。':
      'After signing in you can save predictions, spectrum analyses and recognition results, and share your own recognizer with others.',
    '手机号': 'Phone number',
    '获取验证码': 'Send code',
    '或': 'or',
    '微信登录': 'Sign in with WeChat',
    '稍后再说': 'Later',
    '登录': 'Sign in',
    '退出': 'Sign out',

    // ---------------- 状态提示（app.js） ----------------
    '预测中…': 'Predicting…',
    '查询中…': 'Searching…',
    '测试中…': 'Testing…',
    '匹配中…': 'Matching…',
    '识别服务': 'Recognizer',
    '由用户共享': 'shared by a user',
    '未命名结构': 'Untitled structure',
    '共享失败：': 'Sharing failed: ',
    '保存失败：': 'Save failed: ',
    '已清除标定': 'Calibration cleared.',
    '预测失败：': 'Prediction failed: ',
    '正在共享…': 'Publishing…',
    '直连失败：': 'Direct connection failed: ',
    '匹配失败：': 'Matching failed: ',
    '未命名': 'Untitled',
    '已恢复整图扫描': 'Full-image scanning restored.',
    '请先上传谱图图片': 'Please upload a spectrum image first.',
    '已清除远程识别地址': 'The remote recognizer address has been cleared.',
    '正在与化合物库比对…': 'Comparing against the compound library…',
    '当前没有可选的共享地址': 'No shared endpoint is available right now.',
    '请先拾峰或手工录入峰位': 'Please pick peaks or enter at least one peak manually.',
    'CDXML 生成失败：': 'CDXML generation failed: ',
    '我的 DECIMER 服务': 'My DECIMER service',
    '请先预测一次，再保存到云端': 'Run a prediction first, then save to the cloud.',
    '✓ 连接成功，截屏识别已启用': '✓ Connected — screenshot recognition is enabled.',
    '识别服务未返回 SMILES': 'The recognizer returned no SMILES.',
    '请输入化合物名称或 CAS 号': 'Please enter a compound name or CAS number.',
    '请先拾峰或手工录入至少一个峰位': 'Please pick peaks or enter at least one peak manually.',
    '识别服务返回 ': 'The recognizer returned ',
    '预处理截图…': 'Pre-processing the image…',
    '（已裁边）': ' (cropped)',
    '（已裁边并缩放）': ' (cropped and resized)',
    '（已缩放）': ' (resized)',
    '截图建议：只框住结构式本身，四周留白与页边会被自动裁掉；图像过小会自动放大到 640 px 以上再识别。':
      'Tip: frame just the structure. Surrounding white space and page margins are cropped automatically, and small images are upscaled to at least 640 px before recognition.',
    '识别成功：': 'Recognized: ',
    '，正在自动预测…': ', predicting now…',
    '✓ 已共享，其他访客打开页面会自动接入': '✓ Published — other visitors will connect automatically.',
    '请先输入 SMILES 或粘贴结构式截图': 'Please enter a SMILES or paste a structure screenshot.',
    '请先在下方填入你自己的识别服务地址，再共享': 'Enter your own recognizer address below before sharing.',
    '给这个共享识别服务起个名字（别人会看到）：': 'Give this shared recognizer a name (visible to others):',
    '✓ 截屏识别服务已就绪，可直接粘贴结构式截图': '✓ Recognizer ready — you can paste a structure screenshot now.',
    '请先完成坐标轴标定（点两个已知化学位移的位置）':
      'Please calibrate the axis first (click two positions with known chemical shifts).',
    '识别中…（DECIMER 深度学习模型，首次调用需加载模型，约 1–2 分钟）':
      'Recognizing… (DECIMER deep-learning model; the first call loads the model, ~1–2 min)',
    '未检测到峰 —— 可降低灵敏度重试、用鼠标框选谱图主体区域，或直接手工录入峰位':
      'No peaks detected — lower the sensitivity, drag-select the spectral region, or type peaks in manually.',
    '提示：正在从云端获取共享识别服务…若长时间无响应，可用 SMILES 输入，或在「识别服务设置」中填入自建识别服务地址；本机运行 npm run start:decimer 也可启用':
      'Fetching the shared recognizer from the cloud… If it stays silent, use SMILES input, or fill in your own endpoint under "Recognizer settings"; running npm run start:decimer locally also works.',
    '✗ 无法连接该地址（请确认服务已启动且可公网访问）':
      '✗ Cannot reach this address (make sure the service is running and publicly reachable).',

    // ---------------- 状态提示（cloud.js） ----------------
    '原图': 'Original image',
    '匿名': 'Anonymous',
    '已删除': 'Deleted.',
    '已登录': 'Signed in',
    '● 在线': '● Online',
    '读取中…': 'Loading…',
    '读取失败：': 'Load failed: ',
    '已退出登录': 'Signed out.',
    '○ 未连通': '○ Unreachable',
    '删除失败：': 'Delete failed: ',
    '已登录用户': 'Signed-in user',
    '（无标题）': '(untitled)',
    '载入失败：': 'Load failed: ',
    '正在校验…': 'Verifying…',
    '已保存到云端': 'Saved to the cloud.',
    '结构截图识别': 'Structure screenshot recognition',
    '结构 → 谱图': 'Structure → Spectra',
    '谱图 → 结构': 'Spectra → Structure',
    '正在发送验证码…': 'Sending the code…',
    '登录失败，请重试': 'Sign-in failed, please try again.',
    '云端共享列表读取失败：': 'Could not read the shared list: ',
    '已切换到该共享识别服务': 'Switched to that shared recognizer.',
    '验证码已发送，请查收短信': 'Code sent — check your SMS.',
    '请先为当前手机号获取验证码': 'Request a code for this phone number first.',
    '已载入结构，正在重新预测…': 'Structure loaded, re-predicting…',
    '云服务未加载': 'Cloud service not loaded',
    '请输入正确的 11 位手机号': 'Please enter a valid 11-digit phone number.',
    '设置未保存 —— 请确认已登录': 'Settings not saved — please make sure you are signed in.',
    '云服务未加载：请检查网络后刷新页面': 'Cloud service not loaded: check your network and refresh.',
    '原图未能上传到云存储，已只保存数据：': 'Image upload failed, data only was saved: ',
    '共享失败 —— 请先登录再共享识别服务': 'Sharing failed — sign in before publishing a recognizer.',
    '确定删除这条云端记录？此操作不可恢复。': 'Delete this cloud record? This cannot be undone.',
    '已载入峰列表，可点「⑤ 匹配结构」重跑': 'Peak list loaded; click "⑤ Match Structure" to re-run.',
    '授权回调缺少有效的登录方式，请重新登录。': 'The callback carries no valid sign-in method; please sign in again.',
    '当前 SDK 不支持该登录方式的回调，请改用手机号登录。':
      'This SDK cannot handle that sign-in callback; please use phone sign-in instead.',
    '没有删除任何记录 —— 该记录可能不存在，或不属于当前账号':
      'Nothing was deleted — the record may not exist or may belong to another account.',
    '没有写入任何记录 —— 请确认已登录（未登录时云端会拒绝写入）':
      'Nothing was written — please sign in (the cloud rejects writes from anonymous users).',
    '登录后即可把预测结果、谱图解析与识别记录保存到云端，换设备也能继续。':
      'Sign in to save predictions, spectrum analyses and recognition results to the cloud, and continue on another device.',
    '共享地址当前都无法直连（提供者可能没开机，或你的网络无法直连其地址）。可在下方填入自己的地址。':
      'No shared endpoint is directly reachable right now (the host may be offline, or your network cannot reach it). You can enter your own below.',
    '云服务未加载，无法读取云端记录。': 'Cloud service not loaded — cannot read cloud records.',
    '还没有云端记录 —— 在「结构 → 谱图」或「谱图 → 结构」里点「☁ 保存」试试。':
      'No cloud records yet — click "☁ Save" in "Structure → Spectra" or "Spectra → Structure".',

    // ---------------- 表格 / 面板 ----------------
    'δ (ppm)': 'δ (ppm)',
    '积分': 'Integral',
    '操作': 'Action',
    '删除': 'Delete',
    '编号': 'No.',
    '归属原子': 'Assigned atoms',
    '匹配依据（HOSE 层 / 命中 / σ）': 'Evidence (HOSE level / hits / σ)',
    '实测分布': 'Observed range',
    '证据强度': 'Evidence strength',
    '碳类型': 'Carbon type',
    '多重度': 'Multiplicity',
    '证据强度总览': 'Evidence strength overview',
    '数据来源': 'Data Sources',
    '方法': 'Method',
    '引用': 'Citation',
    '逐条信号匹配依据': 'Per-Signal Match Evidence',
    '信号': 'Signal',
    '命中记录': 'Hits',
    '谱图': 'Spectrum',
    '信号数': 'Signals',
    '高': 'High',
    '中': 'Medium',
    '低': 'Low',
    '核': 'Nucleus',
    '数据库': 'Database',
    'HOSE 码条目': 'HOSE entries',
    '统计谱图数': 'Spectra counted',
    '库文件': 'Library file',
    '尚无峰位 —— 自动拾峰，或点「+ 添加一行」手工录入':
      'No peaks yet — pick peaks automatically, or click "+ Add a row" to type them in.',
    '（预测一次后显示实际库规模）': '(run a prediction to show the actual library size)',
    '匹配结论：': 'Verdict: ',
    '观测 δH': 'Observed δH',
    '预测 δH': 'Predicted δH',
    '偏差': 'Deviation',
    '载入此结构 → 预测谱图': 'Load this structure → predict spectra',
    '分子式一致': 'Formula matches',
    '分': ' pts',
    '个观测峰': ' observed peaks',
    '个峰的谱图解析': '-peak spectrum analysis',
    '组信号': ' signals',
    '个原子（含氢）': ' atoms (including H)',
    '分子式': 'Molecular formula',
    '结构预览': 'Structure preview',
    '无信号': 'No signals',
    '预测谱（经验库推算，非实测）': 'Predicted spectrum (empirical estimate, not measured)',

    // ---------------- 「数据来源与方法」长段落 ----------------
    '1. 化学位移预测：HOSE 码 + NMRShiftDB2':
      '1. Chemical-shift prediction: HOSE codes + NMRShiftDB2',
    '2. 二维谱：由分子连接表拓扑推导（非查表）':
      '2. 2D NMR: derived from molecular topology (not table lookup)',
    '3. 结构式图像识别：DECIMER Image Transformer':
      '3. Structure image recognition: DECIMER Image Transformer',
    '4. 结构 → ChemDraw：CDXML 导出': '4. Structure → ChemDraw: CDXML export',
    '5. 谱图 → 结构：库检索（不是从头解析）':
      '5. Spectrum → structure: library search (not de-novo elucidation)',
    // —— 英文模式漏翻补齐（2026-12）——
    '② 预测 NMR 谱': '② Predict NMR spectra',
    '● 在线': '● Online',
    '○ 未连通': '○ Offline',
    '（暂无共享地址）': '(no shared endpoints)',
    '波谱分析工作台': 'NMR Workbench',
    '匿名用户': 'Anonymous',
    '登录 / 注册': 'Sign in / Sign up',
    '退出': 'Sign out',
    '云服务未加载': 'Cloud service not loaded',
    '云服务未加载，无法读取云端记录。': 'Cloud service not loaded; cloud records cannot be read.',
    '登录后即可把预测结果、谱图解析与识别记录保存到云端，换设备也能继续。':
      'Sign in to save predictions, spectrum analyses and recognitions to the cloud, and continue on another device.',
    '还没有云端记录 —— 在「结构 → 谱图」或「谱图 → 结构」里点「☁ 保存」试试。':
      'No cloud records yet — click "☁ Save" in either mode to try.',
    'ModelScope 创空间，7×24 常驻': 'ModelScope Space, running 24/7',
    '（预测一次后显示实际库规模）': '(the real library size appears after one prediction)',
    '尚无峰位 —— 自动拾峰，或点「+ 添加一行」手工录入':
      'No peaks yet — pick automatically, or click "+ Add row"',
    'HOSE 层': 'HOSE level',
    '高': 'High',
    '中': 'Medium',
    '低': 'Low',
    '活泼氢*': 'exchangeable H*',
    '截图预览': 'Screenshot preview',
    'YUN（云）': 'YUN (cloud)',
    '云': 'Cloud',
    'DECIMER 共享识别服务（自动同步）': 'DECIMER shared recognizer (auto-sync)',
    '✓ 已共享，其他访客打开页面会自动接入': '✓ Shared — other visitors will connect automatically',
    '未检测到峰 —— 可降低灵敏度重试、用鼠标框选谱图主体区域，或直接手工录入峰位':
      'No peaks detected — lower the sensitivity and retry, drag a box over the main spectrum area, or enter peaks manually',
    '⑤ 匹配结构': '⑤ Match structure',
    '请输入正确的 11 位手机号': 'Enter a valid 11-digit mobile number',
  };

  // 含 HTML 标签的长段落：按 id 存中英两版，用 tb('about1') 取
  const BLOCKS = {
    about1: {
      zh: `HOSE（Hierarchically Ordered Spherical description of Environment）把每个原子的化学环境
      按「由近及远的球壳」编码成字符串，数据库中每个 HOSE 码对应一批实测化学位移的统计量
      （均值 mean、标准差 std、样本数 ncs、分布区间 min–max）。
      预测时先查最完整的 HOSE 码，查不到就逐层剥掉最外壳再查，直到命中。
      命中层数越深、样本越多，结果越可靠 —— 这正是「证据强度」三档判据的来源。`,
      en: `HOSE (Hierarchically Ordered Spherical description of Environment) encodes the chemical
      environment of each atom as a string of concentric "shells", from nearest to farthest. In the
      database each HOSE code carries the statistics of a batch of measured shifts (mean, std, sample
      count ncs, and the min–max range). Prediction looks up the most complete code first and, on a
      miss, strips the outermost shell and retries until it hits. The deeper the level and the larger
      the sample, the more reliable the value — which is exactly where the three-level confidence
      rating comes from.`,
    },
    about2: {
      zh: `引用：NMRShiftDB2 — Steinbeck C. et al., <i>J. Chem. Inf. Model.</i>
      （https://nmrshiftdb.nmr.uni-koeln.de）；HOSE 方法 — Bremser W., <i>Anal. Chim. Acta</i> 1978。
      证据强度判据：高 = HOSE≥4 层且命中记录≥10；中 = HOSE≥3 层且记录≥3；低 = 其余。`,
      en: `Citations: NMRShiftDB2 — Steinbeck C. et al., <i>J. Chem. Inf. Model.</i>
      (https://nmrshiftdb.nmr.uni-koeln.de); HOSE method — Bremser W., <i>Anal. Chim. Acta</i> 1978.
      Evidence strength rule: high = HOSE level ≥ 4 with ≥ 10 hits; medium = level ≥ 3 with ≥ 3 hits;
      low = everything else.`,
    },
    about3: {
      zh: `HSQC = 一键 ¹J<sub>CH</sub>（键距 1）；HMBC = ²J/³J<sub>CH</sub>（键距 2–3）；
      COSY = ³J<sub>HH</sub>（键距 3）。做法是在显式加氢后的分子图上做 BFS 求最短键距。
      这是<b>拓扑规则</b>而非强度预测，因此只保证「可能出现的相关」，不保证实际一定能观测到
      （例如 HMBC 中 ²J 常常很弱、COSY 中某些二面角下 ³J≈0）。`,
      en: `HSQC = one-bond ¹J<sub>CH</sub> (bond distance 1); HMBC = ²J/³J<sub>CH</sub> (2–3);
      COSY = ³J<sub>HH</sub> (3). The implementation runs breadth-first search on the
      hydrogen-expanded molecular graph to obtain the shortest bond distance. This is a
      <b>topological rule</b>, not an intensity prediction, so it guarantees only
      "correlations that may appear" — not that they will actually be observed
      (²J in HMBC is often very weak, and ³J ≈ 0 at certain dihedral angles in COSY).`,
    },
    about4: {
      zh: `DECIMER 是 CNN/ViT 编码器 + Transformer 解码器的端到端模型，直接把结构式图片「翻译」成 SMILES。
      典型准确率：清晰排版的结构式 85–95%；手绘、低分辨率、含 Markush 结构或电荷/同位素标注的图会明显下降。
      因此识别后<b>务必核对 SMILES</b> —— 本站会自动把识别结果填入输入框并出谱，方便你目视校验。`,
      en: `DECIMER is an end-to-end model with a CNN/ViT encoder and a Transformer decoder that
      "translates" a structure image straight into SMILES. Typical accuracy: 85–95% on cleanly
      typeset structures, noticeably lower for hand-drawn or low-resolution images and for figures
      with Markush structures or charge/isotope labels. <b>Always check the SMILES</b> afterwards —
      this site fills the result into the input box and predicts the spectra immediately so you can
      verify it visually.`,
    },
    about5: {
      zh: `用 RDKit.js（WebAssembly）生成 2D 坐标，解析 molfile V2000 后按 ACS 标准键长 14.4 pt 缩放，
      输出 ChemDraw XML（.cdxml），可直接用 ChemDraw 打开；需要 .cdx 时用 ChemDraw 另存即可。`,
      en: `2D coordinates are generated with RDKit.js (WebAssembly); the molfile V2000 is parsed and
      scaled to the ACS standard bond length of 14.4 pt, then written out as ChemDraw XML (.cdxml),
      which opens directly in ChemDraw. Use "Save As" in ChemDraw if you need .cdx.`,
    },
    about6: {
      zh: `流程：谱图图片 → 坐标轴标定 → 逐列像素拾峰 → 峰列表 → 与内置化合物库的 HOSE 预测谱逐一比对 → 排序。
      打分：预测谱先按 0.25 ppm 合并成「峰包络」（避免 HOSE 把芳香氢过度拆分导致虚高），
      再做一对一最优匹配；未匹配的观测峰罚 1.5×tol，未匹配的预测包络罚 0.8×tol；
      分数 = 100·max(0, 1 − 平均代价/(2·tol))，¹H tol=0.50 ppm、¹³C tol=3.0 ppm。
      <b>局限：若真实化合物不在库中，排名第一的也必然是错的。</b>`,
      en: `Pipeline: spectrum image → axis calibration → column-wise pixel peak picking → peak list →
      compare against the HOSE-predicted spectra of every built-in compound → rank. Scoring: predicted
      shifts are first merged into "peak envelopes" at 0.25 ppm (so HOSE does not over-split aromatic
      protons and inflate the error), then matched one-to-one optimally; unmatched observed peaks cost
      1.5 × tol and unmatched predicted envelopes cost 0.8 × tol; score = 100 · max(0, 1 − mean cost /
      (2 · tol)), with ¹H tol = 0.50 ppm and ¹³C tol = 3.0 ppm.
      <b>Limitation: if the true compound is not in the library, the top-ranked hit is necessarily wrong.</b>`,
    },
  };

  // 含变量的句子：用 {name} 占位，运行时由 tp() 填值
  const PATTERNS = {
    '得分差 #1 − #2：{g} 分': 'Score gap #1 − #2: {g} points',
    '库外结构：{n} 个峰的谱图解析': 'Out-of-library: analysis of {n} peaks',
    '²J/³JCH：相隔 {b} 键的远程相关': '²J/³JCH: long-range correlation across {b} bonds',
    '¹H 峰 H-{i} · 原子 {a}': '¹H signal H-{i} · atoms {a}',
    '¹³C 峰 C-{i} · 原子 {a}': '¹³C signal C-{i} · atoms {a}',
    '分析完成 · {s} s': 'Analysis complete · {s} s',
    '分子式 {f} · 共 {n} 个原子（含氢）': 'Molecular formula {f} · {n} atoms including H',
    '（证据强度 {p}%）': '(evidence strength {p}%)',
    '（其中 {m} 组为多重峰，已按峰中心合并）':
      ' ({m} group(s) are multiplets, each reported at its intensity-weighted centre)',
    '识别服务返回 {s}': 'Recognizer returned HTTP {s}',
    '已从 {s} 获取：{smi}': 'Retrieved from {s}: {smi}',
    '已载入谱图（{w}×{h}）。请点「开始标定」并点选两个已知化学位移位置。':
      'Spectrum loaded ({w}×{h}). Click "Start calibration" and pick two known chemical-shift positions.',
    '标定中：请点击第一个点（对应「点 A」的 ppm 值）':
      'Calibrating: click the first point (the ppm value entered for "Point A").',
    '已取点 A（x={x}px，δ={v}）。请点击第二个点。':
      'Point A recorded (x = {x} px, δ = {v}). Now click the second point.',
    '标定完成：A={a} ppm，B={b} ppm。可点「自动拾峰」。':
      'Calibration done: A = {a} ppm, B = {b} ppm. You can click "Pick peaks" now.',
    '扫描区域已设为 ({x1},{y1})–({x2},{y2})，可点「自动拾峰」。再次单击画布可恢复整图。':
      'Scan region set to ({x1},{y1})–({x2},{y2}); click "Pick peaks". Click the canvas again to restore the full image.',
    '拾到 {n} 个峰。请核对峰位并填写积分，然后点「匹配结构」。':
      '{n} peaks picked. Check the positions, fill in the integrals, then click "Match Structure".',
    '已在 {n} 个化合物中完成比对': 'Compared against {n} compounds',
    '内置化合物库：{n} 个常见化合物（用于「谱图 → 结构」匹配）。':
      'Built-in compound library: {n} common compounds (used by "Spectra → Structure").',
    '判据：{r}': 'Criterion: {r}',
    '二维谱规则：{r}': '2D rule: {r}',
    '预测时间：{t}。低证据强度表示数据库中相似化学环境样本稀少，需结合文献核对。':
      'Predicted at {t}. Low confidence means the database holds few examples of a similar environment — cross-check against the literature.',
    '打分参数：¹H 容差 {a} ppm · ¹³C 容差 {b} ppm · 预测峰包络合并阈值 {c} ppm':
      'Scoring: ¹H tolerance {a} ppm · ¹³C tolerance {b} ppm · peak-envelope merge threshold {c} ppm',
    '{s} 分': '{s} pts',
    '未匹配观测峰 {a} 个 · 未匹配预测包络 {b} 个':
      'Unmatched observed peaks: {a} · unmatched predicted envelopes: {b}',
    '{n} 个峰的谱图解析': 'Analysis of a {n}-peak spectrum',
    '{n} 个观测峰': '{n} observed peaks',
    ' · 最佳匹配 {s} 分': ' · best match {s} pts',
    '¹H {a} 组信号 · ¹³C {b} 组信号': '¹H: {a} signals · ¹³C: {b} signals',
    '{l} 层 / {n} 条 / ±{s}': 'level {l} / {n} hits / ±{s}',
    '共 {n} 条云端记录': '{n} cloud records',
    '✓ 已接入共享识别服务「{label}」（由 {owner} 提供），可直接粘贴结构式截图':
      '✓ Connected to the shared recognizer "{label}" (provided by {owner}) — you can paste a structure screenshot now.',
    '正在探测 {n} 个共享地址…': 'Probing {n} shared endpoints…',
    '云端共 {n} 个共享地址，其中 {m} 个当前可直连':
      '{n} shared endpoints in the cloud, {m} currently reachable',
    '云端共 {n} 个共享地址，{m} 个在线，已自动接入「{label}」':
      '{n} shared endpoints, {m} online — auto-connected to "{label}"',
    '库匹配 {n} 条 · 证据强度 {c}': 'Library hits: {n} · Evidence strength: {c}',
    '{c} · 库匹配 {n} 条 · 证据强度 {cf}': '{c} · Library hits: {n} · Evidence strength: {cf}',
    '库匹配 {n} 条 · 证据强度 {c} · σ=±{s}': 'Library hits: {n} · Evidence strength: {c} · σ=±{s}',
    'σ=±{s} · HOSE {l} 层': 'σ=±{s} · HOSE level {l}',
    '相关峰 {n} 个': '{n} correlations',
    '内置化合物库：{n} 个常见化合物（用于「谱图 → 结构」匹配）。':
      'Built-in library: {n} common compounds (used for spectrum → structure matching).',
  };

  const PLACEHOLDER = {
    '如 aspirin、naproxen、阿司匹林、50-78-2': 'e.g. aspirin, naproxen, 50-78-2',
    '例如 CC(=O)Oc1ccccc1C(=O)O': 'e.g. CC(=O)Oc1ccccc1C(=O)O',
    '11 位手机号': '11-digit phone number',
    '6 位短信验证码': '6-digit SMS code',
    // —— 「谱图 → 结构」匹配结论（服务端拼接的动态句，按片段替换）——
    '无候选': 'No candidates',
    '高可信：首选 ': 'High confidence: the top hit scores ',
    ' 分，领先第二名 ': ' pts, ahead of #2 by ',
    ' 分，可直接采用。': ' pts — can be adopted directly.',
    '中等可信：首选 ': 'Medium confidence: the top hit scores ',
    ' 分，与第二名差距 ': ' pts, ',
    ' 分 —— HOSE 预测在芳香区本身有 0.2~0.4 ppm 误差，建议补填分子式后重查。':
      ' pts behind #2 — HOSE predictions in the aromatic region carry a 0.2–0.4 ppm error; provide the molecular formula and search again.',
    '弱匹配：库中最接近的化合物仅 ': 'Weak match: the closest library compound scores only ',
    ' 分，真实结构很可能不在库内 —— 请补充峰位、核对峰数，或改用结构截图识别。':
      ' pts; the true structure is likely absent from the library — add peaks, check the peak count, or use structure-image recognition instead.',
    '基本不匹配（首选 ': 'Essentially no match (top hit ',
    ' 分）：库内无相似化合物，建议改用结构截图识别或手工输入 SMILES。':
      ' pts): no similar compound in the library — use structure-image recognition or enter the SMILES manually.',
    '本模块只在内置 ': 'This module searches only among the ',
    ' 个常见化合物中检索，若真实结构不在库内，排名第一的也必然是错的。':
      ' compounds of the built-in library; if the true structure is not in it, the top-ranked hit is necessarily wrong.',
    // —— 匹配结果卡片 ——
    '观测 δH': 'Observed δH',
    '预测 δH': 'Predicted δH',
    '偏差': 'Deviation',
    '积分': 'Integral',
    '分子式一致': 'Formula match',
    '载入此结构 → 预测谱图': 'Load this structure → predict spectra',
    '正在与化合物库比对…': 'Comparing against the compound library…',
    '匹配失败：': 'Match failed: ',
    '请先拾峰或手工录入至少一个峰位': 'Pick peaks or enter at least one peak manually first',
    // —— 反推页脚注（<b> 把整段拆成了多个文本节点）——
    '，不是从头解析结构：它把输入的峰位与内置化合物库的预测谱逐一比对后排序。':
      ', not de novo structure elucidation: it ranks the entered peaks against the HOSE-predicted spectra of the built-in compound library.',
    '真正未知物的结构解析仍需结合 MS / IR / 二维谱人工推断。':
      'Structure elucidation of truly unknown compounds still requires manual reasoning with MS / IR / 2D NMR.',
    '如 C9H8O4': 'e.g. C9H8O4',

  };

  const KEY = 'spectra.lang';
  let lang = 'en';
  try { lang = localStorage.getItem(KEY) || 'en'; } catch { /* 忽略 */ }

  const origText = new WeakMap();
  const origPh = new WeakMap();
  const listeners = [];

  function t(s) { return lang === 'en' ? (DICT[s] || s) : s; }
  /** 长段落：tb('about1') 直接返回对应语种的整段 HTML 文本 */
  function tb(id) {
    const b = BLOCKS[id];
    if (!b) return id;
    return lang === 'en' ? b.en : b.zh;
  }

  /** 带变量的句子：tp('已在 {n} 个化合物中完成比对', { n: 320 }) */
  function tp(pattern, vals) {
    const fill = (s) => s.replace(/\{(\w+)\}/g, (m, k) => (vals && vals[k] != null ? vals[k] : m));
    if (lang !== 'en') return fill(pattern);
    return fill(PATTERNS[pattern] || pattern);
  }

  /** 扫描 root 下的文本节点：按「中文原文」替换，原始值记在 WeakMap 里可随时还原 */
  function scan(root) {
    if (!root) return;
    const nodes = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    while (w.nextNode()) nodes.push(w.currentNode);
    for (const n of nodes) {
      if (!origText.has(n)) origText.set(n, n.nodeValue);
      const o = origText.get(n);
      const key = o.trim();
      if (!key) continue;
      if (lang !== 'en') { n.nodeValue = o; continue; }
      // 先做整节点精确匹配；未命中再做长片段（≥8 字）替换，
      // 用于覆盖服务端拼接的动态句（如匹配结论）与被 <b> 拆开的段落。
      let v = o;
      const ex = DICT[key];
      if (ex) {
        v = v.replace(key, ex);
      } else {
        for (const k in DICT) {
          if (k.length >= 8 && v.indexOf(k) !== -1) v = v.split(k).join(DICT[k]);
        }
      }
      n.nodeValue = v;
    }
    // 带 HTML 标签的整块替换
    if (lang === 'en') {
      root.querySelectorAll('[data-block]').forEach(() => {});
    }
    root.querySelectorAll('[placeholder]').forEach((el) => {
      if (!origPh.has(el)) origPh.set(el, el.getAttribute('placeholder'));
      const o = origPh.get(el);
      el.setAttribute('placeholder', lang === 'en' ? (PLACEHOLDER[o] || o) : o);
    });
  }

  function setLang(next, silent) {
    lang = next === 'en' ? 'en' : 'zh';
    try { localStorage.setItem(KEY, lang); } catch { /* 忽略 */ }
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    if (!silent) listeners.forEach((fn) => { try { fn(); } catch { /* 忽略 */ } });
    scan(document.body);
    const btn = document.getElementById('langToggle');
    if (btn) btn.textContent = lang === 'en' ? '中文' : 'English';
    document.title = lang === 'en'
      ? 'Spectra-Web · NMR Workbench'
      : 'Spectra-Web · 波谱分析工作台';
    return lang;
  }

  window.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('langToggle');
    if (btn) {
      btn.addEventListener('click', () => setLang(lang === 'en' ? 'zh' : 'en'));
    }
    setLang(lang, true);
  });

  return {
    t, tb, tp, scan, setLang,
    get lang() { return lang; },
    onChange(fn) { listeners.push(fn); },
    /** 供 render 函数把含 ${} 的模板里的固定中文段替换掉 */
    block(s) { return tb(s); },
  };
})();
