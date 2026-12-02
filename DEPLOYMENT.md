# 博客部署、D1 数据迁移与 GitHub 登录

博客使用 VitePress，Cloudflare Pages 构建和托管网站；Pages Functions 提供碎碎念、登录和埋点接口；Cloudflare D1 保存数据。GitHub OAuth 直接确认登录身份，本站在 D1 中维护会话。

```mermaid
flowchart LR
    Code[GitHub master] -->|构建| Pages[Cloudflare Pages]
    Browser[浏览器] --> Pages
    Browser -->|同源 /api/*| API[Pages Functions]
    API -->|DB 绑定| D1[D1 数据库]
    Browser -->|登录授权| GitHub[GitHub OAuth]
    GitHub -->|回调| API
```

| 项目 | 配置 |
| --- | --- |
| 正式网址 | `https://blob.suilice.xyz` |
| 源码仓库 | `scattter/scattter.github.io` |
| Pages 项目 | [scattter-github-io](https://dash.cloudflare.com/56439f8e08d9eebe36282d56abded78d/pages/view/scattter-github-io) |
| Pages 默认域名 | `scattter-github-io.pages.dev` |
| 碎碎念入口 | `https://blob.suilice.xyz/moments` |
| D1 数据库名 | [scatter-blog](https://dash.cloudflare.com/56439f8e08d9eebe36282d56abded78d/workers/d1/databases/0362e696-e996-4c4a-aac2-19bf111fd5be/metrics) |
| D1 数据库 ID | `0362e696-e996-4c4a-aac2-19bf111fd5be` |
| D1 绑定名 | **`DB`**，代码使用此名称 |
| GitHub OAuth App | [Scatter Blog D1](https://github.com/settings/applications/4074074) |

2026-12-02 已在生产账户创建 D1 并初始化表结构，从 Supabase 读取并导入全部 16 条碎碎念（公开 9 条、私密 7 条）。在 D1 中按 ID 逐条比对正文、公开状态和保留微秒的 UTC 时间，差异为 0。原 Supabase 数据保留；本次使用控制台导入，尚未保存本地 JSON 备份。

Pages Production 已绑定 `DB`，保存两个功能开关、GitHub Client ID 和作者 ID；`GITHUB_CLIENT_SECRET` 已以加密密钥保存。Preview 未配置变量或数据库绑定。独立 OAuth App 已创建，回调地址已配置。这里记录数据迁移与环境配置，实际运行版本以 Pages 部署页为准。若再次迁移或切换数据源，需核对源库，处理上次导入之后新增或改过公开状态的记录。

下面是初始化和维护步骤；已完成的生产建库与导入无需重复执行。

## 1. 先导出 Supabase 历史数据

迁移期间先暂停发布和切换公开状态，直到新接口完成切换，避免遗漏导出之后发生的变化。

在旧站仍使用 Supabase 时，以博主身份打开 `/moments`，点击“导出备份”，得到 `version: 1` 的 JSON。作者导出包含公开和私密记录。不要使用匿名 API 导出，它只能读到公开内容。

也可以在原 [Supabase 项目](https://supabase.com/dashboard/project/dycpzdoyybpbqlittocw)的 SQL Editor 查询全部内容，并导出 JSON 数组：

```sql
select id, content, is_public, created_at
from public.moments
order by created_at desc, id desc;

select count(*) as total,
       count(*) filter (where is_public) as public_count,
       count(*) filter (where not is_public) as private_count
from public.moments;
```

记录总数、公开数、私密数，并保留原始 JSON。迁移工具只接受包含 `is_public` 的完整记录；不会猜测缺失字段的可见性。

将 JSON 放到本地 `.data/` 目录后生成 D1 SQL：

```bash
node scripts/migrate-moments.mjs .data/moments-backup.json
```

默认生成 `.data/moments.sql`，只生成文件，不访问远程数据库。工具验证数据、转义 SQL、统一 UTC 时间并保留微秒、原 ID、正文和可见性。它拒绝重复 ID、覆盖已有输出文件及写入 `docs/` 发布目录。`.data/` 已被 Git 忽略，不要将备份放进文章或静态资源目录。

输出文件已存在时，可指定新的路径：

```bash
node scripts/migrate-moments.mjs .data/moments-backup.json .data/moments-import-2.sql
```

## 2. 创建 D1、建表并导入

新环境可在 Cloudflare **Storage & databases → D1** 创建数据库 `scatter-blog`。也可以先登录 Wrangler，再创建：

```bash
npx wrangler login
npx wrangler d1 create scatter-blog
npx wrangler d1 execute scatter-blog --remote --file=d1/schema.sql
npx wrangler d1 execute scatter-blog --remote --file=.data/moments.sql
```

没有历史记录时跳过最后一条导入命令。[d1/schema.sql](./d1/schema.sql) 可重复执行，包含：

| 表 / 视图 | 用途 |
| --- | --- |
| `moments` | 正文、ID、时间和公开状态，新记录默认私密 |
| `sessions` | 登录会话的令牌哈希、GitHub 用户身份和过期时间 |
| `oauth_states` | 一次性登录状态和 PKCE 校验信息，10 分钟有效 |
| `page_views` | 页面访问明细、浏览器匿名 ID 和访问 IP |
| `analytics_daily` | 按北京时间汇总的每日 PV、UV 和独立 IP 数 |

导入对已存在的 ID 不覆盖，因此重跑不会改变已有内容或公开状态。第一次应导入新建的空表；切换前核对以下数量与 Supabase 导出一致，并抽查正文、原时间和私密内容：

```sql
SELECT count(*) AS total,
       sum(CASE WHEN is_public = 1 THEN 1 ELSE 0 END) AS public_count,
       sum(CASE WHEN is_public = 0 THEN 1 ELSE 0 END) AS private_count
FROM moments;

SELECT id, content, is_public, created_at
FROM moments
ORDER BY created_at DESC, id DESC
LIMIT 20;
```

可以在 D1 Console 执行查询，或使用 `npx wrangler d1 execute scatter-blog --remote --command "..."`。

## 3. 直接配置 GitHub OAuth

本项目已创建独立的 [Scatter Blog D1](https://github.com/settings/applications/4074074)，旧 `blob` OAuth App 仍用于 Supabase 登录。新环境可在 [GitHub OAuth Apps](https://github.com/settings/developers) 创建独立应用。

| GitHub 字段 | 值 |
| --- | --- |
| Application name | `Scatter Blog D1` |
| Homepage URL | `https://blob.suilice.xyz` |
| Authorization callback URL | **`https://blob.suilice.xyz/api/auth/callback`** |

保存 Client ID，生成 Client Secret。Secret 只放在 Cloudflare 的服务端 Secret 中。

本项目 Client ID 为 `Ov23liLh2iOCDlNFdkNs`；作者 `scattter` 的 GitHub 数字 ID 为 `51482472`，已通过 GitHub 用户 API 核对。

访问 `https://api.github.com/users/你的GitHub用户名`，取响应中的数字 `id` 作为 `GITHUB_OWNER_ID`。它不是 GitHub 用户名，也不是旧 Supabase User UID；作者身份不再使用 `VITE_SUPABASE_OWNER_ID`。

登录流程：**点击博主登录 → 服务端生成 state 和 PKCE → GitHub 授权 → 服务端用授权码获取真实 GitHub 身份 → 写入 D1 会话 → 回到 `/moments`**。只请求识别账号所需的公开身份，不申请仓库权限。

本站会话有效期为 7 天，Cookie 使用 `HttpOnly`、`Secure`、`SameSite=Lax` 和 `__Host-` 前缀。D1 只保存随机会话令牌的 SHA-256 哈希，GitHub access token 用于身份确认后不再保存。退出登录会删除当前会话；登录时清理过期会话和授权状态。旧 Supabase 登录状态不会迁移，首次使用新版本需重新登录。

## 4. 配置 Cloudflare Pages

继续使用现有 Pages Git 集成：

| 设置 | 值 |
| --- | --- |
| Production branch | `master` |
| Framework preset | VitePress |
| Root directory | 仓库根目录，留空 |
| Build command | `yarn docs:build` |
| Build output directory | `docs/.vitepress/dist` |
| Node 版本 | `22`，仓库包含 `.node-version` |

在 Pages 项目 **Settings → Bindings → Add → D1 database** 中，为 **Production** 添加名为 **`DB`** 的绑定，并选择刚建的数据库。

在 **Settings → Variables and Secrets → Production** 配置：

| 名称 | 值 | 类型 |
| --- | --- | --- |
| `NODE_VERSION` | `22` | 变量 |
| `YARN_VERSION` | `1.22.22` | 变量，保持与项目包管理器一致 |
| `SITE_URL` | `https://blob.suilice.xyz` | 变量，必须为 HTTPS 根地址 |
| `VITE_MOMENTS_ENABLED` | `true` | 变量，数据导入和登录配置完成后开启 |
| `VITE_ANALYTICS_ENABLED` | `true` | 变量 |
| `GITHUB_CLIENT_ID` | 新 OAuth App 的 Client ID | 服务端变量，不加 `VITE_` |
| `GITHUB_CLIENT_SECRET` | 新 OAuth App 的 Client Secret | 加密 Secret，不加 `VITE_` |
| `GITHUB_OWNER_ID` | 作者的 GitHub 数字用户 ID | 服务端变量，不加 `VITE_` |

Preview 环境保持两个 `VITE_*_ENABLED=false`，不要绑定生产 D1 或配置生产 OAuth Secret。接口验证 `SITE_URL`，默认 `pages.dev` 地址不能访问正式数据接口。

完成旧数据核对后，再推送包含本次改动的代码并部署。`functions/` 位于仓库根目录，Cloudflare Git 构建会同时部署 Functions；`docs/public/_routes.json` 将 Function 调用限定在 `/api/*`，文章与静态资源继续由 Pages 分发。绑定和环境变量变更都需要重新部署。

新版本不再读取 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`VITE_SUPABASE_OWNER_ID`、`SUPABASE_SECRET_KEY`，验收后可从 Pages 配置移除它们。先保留原 Supabase 项目和备份，确认迁移完整后再决定是否关闭。

原 `.github/workflows/auto-deploy.yml` 只发布静态文件到 GitHub Pages，不能承载这些 API。它没有配置两个新功能开关，正式站以 Cloudflare Pages 为准。

## 5. 权限、数据与验收

所有 D1 访问通过服务端绑定进行，浏览器没有数据库凭据。每次请求都验证数据库会话；只有会话中的 GitHub 数字 ID 等于服务端 `GITHUB_OWNER_ID` 时才是作者。

| 操作 | 访客 / 普通 GitHub 账号 | 作者 |
| --- | --- | --- |
| 阅读公开碎碎念 | 允许 | 允许 |
| 阅读私密碎碎念 | 不允许 | 允许 |
| 发布碎碎念 | 不允许 | 允许，默认私密 |
| 切换公开 / 私密 | 不允许 | 允许 |
| 修改正文、ID、时间或删除记录 | 不开放 | 不开放 |
| 页面导出全部内容 | 不提供 | 允许 |
| 读取访问 IP 明细 | 不提供网页接口 | 在 D1 后台查看 |

发布、切换状态和退出都验证同源 `Origin`。服务端控制读取过滤、字段校验和更新时间，前端修改作者标记不会获得权限。接口响应禁用缓存，避免私密内容被共享缓存保存。分页按 UTC 时间和 ID 倒序，重复发布事件复用 ID 去重。

上线后按顺序验证：

1. 匿名访问 `/moments`，只出现公开记录。
2. 用作者 GitHub 登录，确认历史记录、私密记录、时间和总数正确。
3. 发布私密内容，切换公开 / 私密；确认刷新后状态保存。
4. 在另一浏览器或无痕窗口确认私密内容不可读取；普通 GitHub 账号不能发布或切换状态。
5. 退出登录，确认私密内容消失，旧会话不能再写入；其他标签页切回时会重新检查登录状态。
6. 导出备份，确认包含作者能读取的全部记录。
7. 打开首页、切换文章、刷新；确认 `POST /api/track` 返回 `204`，D1 中出现访问数据。

本地针对性检查使用内存 SQLite 执行真实 SQL，并模拟 GitHub 响应；它不能代替 Cloudflare 上的 D1 绑定、OAuth 回调、Cookie 和真实数据迁移验收。

## 6. 每日访问统计

首次打开、刷新、跨页面跳转和浏览器缓存恢复会记录 PV。同页锚点、查询参数切换及 404 页面不计入。UV 按本站 `localStorage` 中的匿名 UUID 去重；清除存储、无痕模式或更换设备会产生新的 UUID。禁用存储时只能在当前页面生命周期内去重。

IP 从 Cloudflare 请求头取得，支持 IPv4 和 IPv6，并在写入前规范化；不采信请求体或 `X-Forwarded-For`。页面路径不含查询参数和哈希，登录授权码不会进入访问记录。IP 是出口地址，独立 IP 数和 UV 分开统计。

在 D1 Console 中查询：

```sql
-- 最近 30 天的每日 PV / UV / IP 数；日期使用北京时间，没有访问的日期不产生行。
SELECT * FROM analytics_daily
WHERE visit_date >= date('now', '+8 hours', '-29 days')
ORDER BY visit_date DESC;

-- 今天各个 IP 的访问次数与独立访客数。
SELECT ip, count(*) AS pv, count(DISTINCT visitor_id) AS uv
FROM page_views
WHERE visit_date = date('now', '+8 hours')
GROUP BY ip
ORDER BY pv DESC;

-- 最近 100 次访问，转为北京时间显示。
SELECT datetime(created_at, '+8 hours') AS visited_at, path, ip, visitor_id
FROM page_views
ORDER BY created_at DESC
LIMIT 100;
```

统计以成功写入的事件为准，日期按服务端写入时刻确定。禁用 JavaScript、请求被拦截、网络故障或超出平台额度会导致漏计；同源检查也无法识别所有伪造流量。明细持续保存，删除明细会改变对应日期的汇总。

## 7. 域名与搜索引擎配置

保持现有阿里云 DNS，在 Pages **Custom domains** 中关联 `blob.suilice.xyz`，对应 CNAME 记录指向 `scattter-github-io.pages.dev`。这里只修改 `blob` 子域名，不需要迁移整个域名的 NS。

`SITE_URL` 同时用于 sitemap、canonical、robots.txt 和 API 来源校验。迁移后核对：

- `https://blob.suilice.xyz/robots.txt` 中的 Sitemap 指向正式域名。
- `https://blob.suilice.xyz/sitemap.xml` 使用正式域名和无 `.html` 后缀的地址。
- 中文文章路径、图片、旧 `.html` 地址跳转正常。
- GitHub OAuth 回调是正式域名的 `/api/auth/callback`。

## 8. 本地检查与备份

```bash
yarn test:blog
```

测试使用 Node 自带 SQLite，需 Node 22.13+ 或 24；只进行模块编译和本地测试，不启动服务、不执行完整站点构建。`yarn test:analytics` 只运行埋点检查。

本地 `.env.example` 可复制为 `.env.local` 供 VitePress 使用。普通 `yarn docs:dev` 只提供前端，不运行 Pages Functions；本地前端预览可保持两个功能开关关闭。需要完整联调时，另外准备 HTTPS 地址、测试 D1、独立 OAuth App 和 Wrangler 环境，不要连接生产数据。

日常可以在作者页面导出 JSON，也可以导出完整 D1：

```bash
npx wrangler d1 export scatter-blog --remote --output=.data/blog-backup.sql
```

导出文件包含私密内容和会话元数据，应保存在仓库忽略的目录或独立备份位置。`supabase/schema.sql`、`supabase/set-owner.sql` 只保留为旧版迁移和回退参考，新部署不执行它们。

| 现象 | 检查位置 |
| --- | --- |
| 页面显示“碎碎念暂未开放” | 构建时是否设置 `VITE_MOMENTS_ENABLED=true` |
| API 返回 `404` | 相应服务端功能开关是否启用；是否使用 Cloudflare Git 部署 |
| API 返回 `403` | `SITE_URL` 和请求域名、Origin 是否一致；当前账号是否为作者 |
| API 返回 `503` | `DB` 绑定、schema、D1 配额及服务端环境变量 |
| GitHub 登录失败 | OAuth 回调地址、Client ID / Secret、Cookie 是否启用及授权是否在 10 分钟内完成 |
| 登录后没有作者操作 | `GITHUB_OWNER_ID` 是否为当前 GitHub 账号的数字 ID |
| 安装依赖仍访问腾讯镜像 | 部署是否使用仓库当前 `yarn.lock` 与 `.yarnrc` |

官方参考：[D1 与 Pages 绑定](https://developers.cloudflare.com/pages/functions/bindings/#d1-databases)、[D1 导入导出](https://developers.cloudflare.com/d1/best-practices/import-export-data/)、[GitHub OAuth](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)、[Cloudflare IP 请求头](https://developers.cloudflare.com/fundamentals/reference/http-headers/)。
