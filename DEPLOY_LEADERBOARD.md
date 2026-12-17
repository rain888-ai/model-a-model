# 《模了个型 · MODEL A MODEL》全服同步排行榜部署指南

本项目采用与 `xiangnningm.pages.dev` 及《剑阵天门》同款的 **Cloudflare Pages + Pages Functions + D1 数据库** 免费全栈架构（无需购买独立服务器，免费额度即可支撑每日十万级排行榜同步请求）。

## 一、全栈架构文件一览
- `functions/api/leaderboard.js` — `GET /api/leaderboard?tab=daily|all&clientId=...`（今日榜 / 全服总榜 50 强、同分并列、AI 战队实时战况、我的排位与上一名分差）
- `functions/api/run/start.js` — `POST /api/run/start`（第 2 关开局签发防篡改会话签名与北京时间日期）
- `functions/api/run/submit.js` — `POST /api/run/submit`（分段消除轨迹与速度防篡改核验、服务端计算算力分、原子更新个人最高纪录、实时返回名次变化）
- `functions/api/profile.js` — `POST /api/profile`（**先打后取名认领**与随时改名同步，保留历史最高成绩）
- `schema.sql` — Cloudflare D1 SQLite 表结构
- `wrangler.toml` — Cloudflare Pages 与 D1 绑定配置
- `server/dev-api.mjs` — 本地联调模拟后端（运行 `node server/dev-api.mjs` 即可在本地体验完整实时同步）

## 二、核心排行榜特性
1. **先打后取名认领（Play-First, Claim-Later）**：玩家无需登录注册，点开即玩；通关或结算后在结果弹窗输入玩家昵称并点「确认上榜」，即刻将已核验成绩同步公开至今日榜与全服总榜。
2. **改名保留历史最高分**：基于浏览器持久化 `clientId`，在主界面或排行榜随时修改昵称会自动刷新全服榜单名称，不丢任何通关纪录。
3. **通关永远优先 + 0 道具硬核加权**：第 2 关通关（168/168）严格高于未通关进度，0 道具速通登顶；未通关玩家也能凭已消除牌数上榜并看到与上一名的实时分差。
4. **30 天离线补传队列**：网络波动时自动暂存待提交战绩，联网或刷新后自动补传核验。

## 三、3 步免费上线到 Cloudflare Pages（同款 `*.pages.dev` 域名）

### 第 1 步：创建免费 D1 数据库并建表
```bash
npx wrangler login
npx wrangler d1 create model-a-model-db
# 将终端返回的 database_id 填入 wrangler.toml 的 database_id 字段后执行：
npx wrangler d1 execute model-a-model-db --remote --file=./schema.sql
```

### 第 2 步：一键发布到 Cloudflare Pages
方式 A（命令行直接发布）：
```bash
npx wrangler pages deploy . --project-name=model-a-model
```
方式 B（绑定 GitHub 仓库自动部署）：
1. 在 Cloudflare Dashboard -> **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git** 选择 `rain888-ai/model-a-model`（构建命令留空，输出目录填 `.`）。
2. 在项目 **Settings -> Bindings** 中添加 D1 绑定：Variable name 填 `DB`，选择 `model-a-model-db`，重新部署即可自动激活 `● 实时全服` 排行榜！

### 第 3 步（可选）：如前端继续托管在 GitHub Pages
在 `index.html` 加载 `js/game.js` 之前添加一行配置指向已部署的 Cloudflare Pages 域名即可跨域连通实时全服排行榜：
```html
<script>window.MODEL_A_MODEL_API_BASE = 'https://model-a-model.pages.dev/api';</script>
```
