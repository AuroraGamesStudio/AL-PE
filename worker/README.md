# Allay Launcher 皮肤库 - Cloudflare Workers 部署指南

> 存储方案：**D1**（用户 & 作品元数据）+ **KV**（图片 & 付款码二进制）
> KV 免费额度：每个命名空间最多 **1000 条记录**，每条最大 25MB，单张 MC 皮肤通常 10~100KB，可存约 500~1000 张

---

## 第一步：在 Cloudflare Dashboard 创建资源

### 1. 创建 D1 数据库
1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)
2. 进入 **D1** → **Create Database**
3. 名称填 `skinlib-db`，区域选最近的（如 `eeu`）
4. 记下页面顶部的 **Database ID**（UUID 格式，复制保存）

### 2. 创建 KV 命名空间
1. 进入 **KV** → **Create Namespace**
2. 名称随意（如 `skinlib-kv`，binding 名称由 wrangler.toml 决定，可以不改）
3. 记下 **Namespace ID**（UUID 格式，复制保存）

---

## 第二步：修改 wrangler.toml

打开项目根目录的 `wrangler.toml`，把两个占位符替换成上一步拿到的 UUID：

```toml
# D1 数据库
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"

# KV 命名空间
kv_namespaces = [
  { binding = "SKIN_KV", id = "yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy" }
]
```

---

## 第三步：初始化数据库并部署

在项目根目录执行：

```bash
# 1. 推送 migration 到 D1（自动建表）
npx wrangler d1 migrations apply --remote

# 2. 部署 Worker
npx wrangler deploy
```

部署成功后会输出 URL，例如：
```
https://skinlib-api.your-name.workers.dev
```

---

## 第四步：更新前端 API 地址

打开 `website/` 下的四个 HTML 文件，找到开头的这两行：

```js
const API = 'https://al.gt.tc';
const BASE = 'https://al.gt.tc';
```

替换为你的 Worker 地址：

```js
const API = 'https://skinlib-api.your-name.workers.dev';
const BASE = 'https://skinlib-api.your-name.workers.dev';
```

然后把 `website/` 文件夹部署到任意静态托管（Cloudflare Pages、GitHub Pages、Vercel 等）。

---

## KV 容量提醒

| 项目 | 免费额度 |
|------|----------|
| KV 记录数 | 最多 1000 条 |
| 单条大小 | 最大 25MB |
| 预估可存皮肤 | 约 500~1000 张（按平均 50KB/张估算）|

超出 1000 条后 Cloudflare 会返回 500 错误。如需更大容量，可在 Dashboard 升级 KV 为付费套餐。

---

## 常见问题

**Q: 上传成功但图片短暂加载不出来？**
A: KV 是最终一致性，上传后 1~2 秒内可能读不到最新值，刷新重试即可。

**Q: 如何本地调试？**
A:
```bash
npx wrangler d1 create skinlib-db-local --local
npx wrangler d1 migrations apply --local
npx wrangler dev
```

**Q: 忘记密码怎么办？**
A: 当前使用 SHA-256 单向哈希存储，无法逆向找回。可在 D1 控制台手动更新密码字段。

**Q: 旧 PHP 文件可以删掉吗？**
A: 可以，旧的 `skinlib-api.php` 已不再使用，建议保留作备份后删除。
