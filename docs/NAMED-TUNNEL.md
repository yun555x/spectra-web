# 命名隧道 + 自有域名：让识别服务地址永久固定

## 为什么要这样做

实测（2026-10-19，国内校园网）：

| 域名 | 国内直连 |
|---|---|
| `*.trycloudflare.com`（快速隧道） | ❌ 被阻断（DNS 能解析，IP 层不通） |
| `workers.dev` | ❌ 被阻断 |
| `www.cloudflare.com` / 自定义域名 | ✅ 正常 |

所以只要把隧道挂在**自己的域名**下，地址就既能固定、又能直连。

## 三步走

### 第 1 步：买域名（约 ¥9–30 首年，需实名）

推荐（任选其一）：

- **阿里云万网**：`wanwang.aliyun.com` → 搜 `.top` / `.xyz` / `.icu`，首年常 ¥9–15
- **腾讯云**：`dnspod.cloud.tencent.com` → 同类后缀价格接近
- **Namesilo / Cloudflare Registrar**：免实名，价格透明（`$` 结算），但国内访问体验差别不大

> 选 `.top` / `.xyz` 最便宜；`.com` 一般 ¥55–70/年。**不要买需要备案才能解析的奇怪后缀**——
> 我们要把 DNS 交给 Cloudflare，不涉及国内服务器备案。
>
> 国内注册商需**个人实名认证**（上传身份证，通常 30 分钟到 1 个工作日生效）。

### 第 2 步：把域名接入 Cloudflare（免费套餐即可）

1. 注册/登录 `dash.cloudflare.com` → **Add a site** → 输入你的域名
2. 选 **Free** 套餐
3. Cloudflare 会扫出原有 DNS 记录，直接 **Continue**
4. 它会给你两个 NS 地址（如 `xxx.ns.cloudflare.com`）→ 去你的注册商后台把 **Nameserver 改成这两个**
5. 回到 Cloudflare 点 **Done, check nameservers**，状态变成 **Active** 即可
   （一般 10 分钟，最长可能 24 小时）

### 第 3 步：一键配置隧道

双击 `setup-named-tunnel.cmd`，按提示输入 `ocr.你的域名.com`，脚本会自动完成：

```
[1/5] 检查 Cloudflare 授权    （已授权则跳过，否则开浏览器登录）
[2/5] 创建隧道 spectra-ocr
[3/5] 绑定 DNS：ocr.你的域名.com → 隧道
[4/5] 生成 ~/.cloudflared/config.yml 与 config/tunnel-*.txt
[5/5] 启动守护，地址写回网站云端共享表
```

之后识别地址**永久固定**为 `https://ocr.你的域名.com/predict`。

## 开机自启

双击 `install-autostart.cmd`（`uninstall-autostart.cmd` 取消）。
守护脚本检测到 `config/tunnel-name.txt` + `config/tunnel-url.txt` 存在时，
会自动改用命名隧道模式（`cloudflared tunnel run spectra-ocr`），不再用快速隧道。

## 验证

```bash
curl https://ocr.你的域名.com/health     # 应返回 {"status":"ok"}
```

然后在网站「识别服务设置」里应看到「● 在线」，或者直接粘贴一张结构式截图试试。

## 备选：免费域名

实在不想花钱可以用 DigitalPlat FreeDomain（`dpdns.org`，免费、支持 Cloudflare NS）。
缺点是这类免费域名随时可能被回收，不适合长期共享给别人用。
