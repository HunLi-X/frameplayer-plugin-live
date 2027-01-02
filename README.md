# Frame Player 2 直播插件（虎牙 · B站）

一个 Frame Player 2 插件骨架：浏览并观看虎牙、B站的**公开免费**直播，每个房间可以单独选择并记住清晰度。

> **合规边界（先读这段）**
> - 本插件只提供本来就免费、无需登录即可观看的直播间的入口，不绕过任何登录、付费或地区限制。
> - B站的"原画 / 4K / 杜比"需要登录：插件用**观众自己填写的 SESSDATA**（存本机钥匙串，可选权限），
>   属于"用观众自己的账号"，不做任何绕过。
> - Frame Player 官方插件库要求说明"用户为什么有权观看"，且不收录无授权内容——虎牙/B站直播插件
>   **基本不可能进入官方库**，请以"自用 / 非官方分发"定位。
> - 风险提示：B站 2026 年 1 月起对非官方接口严厉打击（bilibili-API-collect 仓库因律师函关停）。
>   两个平台的接口随时可能变化，本骨架的解析逻辑要跟着维护。

## 目录结构

```
plugin.json            清单：id、hosts、mediaHosts、permissions、sections
locales/zh.json 等     界面文案（en 必需）
src/plugin.ts          definePlugin：open（历史回放重新解析地址）+ 三个组件入口
src/play.ts            共享播放入口：解析流 → player.open，清晰度记忆
src/lib/types.ts       平台无关类型
src/lib/md5.ts         纯 JS MD5（虎牙签名需要；插件环境里 WebCrypto 只有 SHA）
src/lib/huya.ts        虎牙：房间页解析 + antiCode 签名 + ratio 清晰度
src/lib/bili.ts        B站：room_init/get_info/Master/info/getRoomPlayInfo
src/sections/live.svelte  主界面：平台切换、房间号输入、虎牙热门列表
src/RoomPage.svelte    房间详情页：封面、主播、清晰度选择、观看按钮
src/Search.svelte      播放器全局搜索里的房间查找
src/Settings.svelte    设置页：B站 SESSDATA、虎牙线路偏好
test/                  kit 假装播放器的端到端测试 + MD5 向量
scripts/probe.ts       直连真实接口的探针（bun scripts/probe.ts [虎牙房间] [B站房间]）
```

## 开发

```bash
bun install                 # 安装 @frameplayer/plugin
bun run check               # svelte-check（应当 0 错误）
bun test                    # 5 个端到端测试（不联网，接口假装）
bun scripts/probe.ts        # 直连真实接口验证（虎牙签名 + B站取流）
bun run dev                 # 构建到 dist/dev，热更新
```

## 安装与通过 Release 更新

版本唯一来源是 Tag 名 `vX.Y.Z`；`plugin.json`、`package.json` 与 `.fpplugin` 文件名中的版本号都与它同步，
无需手动改版本号。发布流程：

1. 每次推送到 `main`（或点击「自动生成 Tag」），`.cnb.yml` 取当前 `major.minor` 下已有 Tag 与
   `plugin.json` / `package.json` 版本号中的较大 patch +1，创建同名 Tag
   （如已有 `v0.1.15` → `v0.1.16`；仅打 Tag，不改文件）。
2. `tag_push` 是唯一发布入口：先校验 Tag 内容仅版本号与 `main` 不同，再把版本号回写
   `plugin.json` / `package.json` 并同步提交到该 Tag；随后校验产物名 `cn.live.demo-<version>.fpplugin`，
   构建并发布到 [Releases](https://cnb.cool/220LOVE284/FramePlayer2_plugin/live/-/releases)，
   每个 Release 只附带一个 `.fpplugin`。手动打 `vX.Y.Z` tag 走同一套流程。
3. 最终所有 Tag、main 分支与配置文件/构建产物的版本号保持一致；若 Tag 版本低于已存在版本会中止同步，
   避免覆盖高版本 Tag。

Frame Player 2 更新插件需要指向某个 `.fpplugin` 的 HTTPS 地址及其 `sha256` 哈希。在最新 Release 的构建日志里
（`output update link` 阶段）会打印形如下面的更新链接，复制到浏览器打开即可在播放器中更新：

```
frameplayer2://plugin/install?url=<发布附件地址>&hash=sha256:<64位十六进制>
```

也可以手动下载最新 Release 的 `.fpplugin`，双击或拖入播放器安装；播放器会拒绝版本号更低的安装包。

在 Frame Player 2 里：设置 → 插件 → 打开 **Developer mode**，播放器会自动加载 `dist/dev` 的构建
（以 `<id>.dev`、名称带 "(Dev)" 与正式版并存）。

打包发布：

```bash
bun run build   # dist/plugin
bun run pack    # dist/cn.live.demo-<version>.fpplugin + sha256
```

## 使用

- 主界面输入**房间号、虎牙自定义域名或完整链接**（`485503` / `huya.com/xxx` / `live.bilibili.com/55`），
  或直接点虎牙热门列表里的房间。
- 详情页用下拉选择清晰度（虎牙：原画/超清/流畅…；B站：流畅→全高清→蓝光→原画/4K…），点"观看"。
- 每个房间的清晰度选择会被记住（storage），下次直接用；历史记录里再次播放会重新解析新地址
  （直播地址是短时效的，绝不缓存复用）。
- B站原画/4K：设置页粘贴你自己的 SESSDATA（浏览器登录后从 Cookie 复制）。

## 实现要点（为什么这么做）

### 虎牙（src/lib/huya.ts）

1. 房间页 `https://www.huya.com/<房间>` 里的 `hyPlayerConfig` 带全部数据。2027 年的页面里 `stream`
   是**直接内嵌的 JSON 对象**（`stream.data[0].gameLiveInfo / gameStreamInfoList`），旧版是 base64
   字符串——两种都兼容。
2. 签名（2027-01 实测 AL/TX/HS 三线 FLV & HLS 均有效）：`fm` base64 解码得到模板
   `{prefix}_$0_$1_$2_$3`，其中 `$0 = u`（非 0 随机 `uid`）、`$1 = sStreamName`（**不能带 `.flv`/`.m3u8` 扩展名**）、
   `$2 = md5("{seqid}|{ctype}|{t}")`（须满足 `seqid = u + Date.now()`）、`$3 = wsTime`（续期至当前 +6h），
   URL 参数必须带 `u=<uid>`（不能写成 `uid=`）。若参数名或 `$0`/`$1`/`seqid - u` 不一致，虎牙 CDN 会返回 HTTP 200
   但仅吐出约 7 秒 GOP 缓存后立即 EOF（表现为只播 7 秒且非实时）。
3. **FLV 与 HLS 均支持实时拉流**：默认走 HTTP-FLV（低延迟且支持全清晰度 `ratio` 切档），HLS 作为 `failed` 自动备胎。
4. 清晰度 = URL 上的 `ratio=<iBitRate>`（0 = 原画/蓝光），档位来自页面 `vMultiStreamInfo`
   （蓝光/超清/流畅…），三种 ratio 实测都返回 200。
5. 播放请求带 `Referer: https://www.huya.com/` 和浏览器 UA（`Film.headers`）。

### B站（src/lib/bili.ts）

1. 可用端点（未登录，2027-01 实测）：
   - `room/v1/Room/room_init?id=` 短号/长号 → room_id、live_status、uid
   - `room/v1/Room/get_info?room_id=` 标题、封面、分区、live_status
   - `live_user/v1/Master/info?uid=` 主播昵称
   - `xlive/web-room/v2/index/getRoomPlayInfo` 取流 + 清晰度档位
2. **风控**：请求头必须带全浏览器样式（`accept` / `accept-language` / `origin` 等），否则 `-352`。
   `getInfoByRoom`、`second/getList` 风控更严，不要用——所以 B站没有热门列表，用房间号直达。
3. 清晰度 `qn`：80 流畅 / 150 高清 / 250 全高清 / 400 蓝光 / 10000 原画 / 20000 4K / 30000 杜比，
   以返回的 `qn_desc ∩ accept_qn` 为准；拼流 = `https://{host}{base_url}{extra}`。
4. 原画/4K 需要登录：设置页的 SESSDATA 以 `Cookie: SESSDATA=...` 随 API 请求发送。
5. 直播流地址短时效（`expires` 参数），历史回放必须重新解析——插件结构已按此设计
   （`Film.url` 本来就不进历史）。

### 高画质档位（原画 / 蓝光 / 2K / 4K）为什么需要登录 —— 实测结论

用 `bun scripts/ratio-probe.ts <房间号>` 可以复现：

- 档位表之外的 ratio（如房间只有 原画/超清/流畅 时请求 4000/8000/20000/50000）→ **CDN 直接 403**。
  高画质档位是**服务端鉴权**的。网页端那类用户脚本（把清晰度菜单的 `data.status` 改 0、摘掉扫码角标）
  只是 UI 层补丁，其作者注释也承认未扫码时站侧不会下发流。
- 赛事类房间档位表内的 原画/蓝光10M/蓝光4M/2K/2K HDR，无登录同样 403，只有 超清/流畅 可拿。
- 所以插件侧的正路只有一条：**观众自己的虎牙登录 Cookie**（设置页填写，存本机钥匙串，随房间页请求
  与取流请求发送）。这与"用观众自己的账号"的定位一致，不是绕过。
- 很多 4K 房间的 4K 其实就是 `ratio=0` 的原画（源码率 2 万+ kbps），未登录就能拿到——详情页选
  原画即可；只有源本身被锁的房间（多见于赛事房）才需要 Cookie。
- 取流前有预检（`play.ts` 的 `preflight`）：403 时直接提示需要登录/换档，而不是让播放器黑盒失败。

### 真30M 档（来自社区脚本 snowlove12/huya-quality 的关键情报）

- 网页有时把「蓝光30M」档的 `iBitRate` 标成 **0**（与主播源流同值），按码率去重会把 30M 档和
  原画合并掉。插件按档位名识别（`/30\s*M/i`），把这一档修正为 **ratio=30000**，并在取流 URL 上
  追加 `codec=264` 强制 H.264 HTTP-FLV 直连。
- 依据（该脚本与虎牙原生 SDK 一致的行为）：**ratio、codec、sdkPcdn 不参与 wsSecret 签名**，
  换档不需要重新计算签名 —— 这也是本插件"一次签名、任选档位"做法的依据。
- 档位实际码率以房间的 `vMultiStreamInfo` 为准（实测赛事房 660002：4K HDR=20100、4K=20000、
  2K HDR=14100、2K=14000、HDR(10M)=4200、蓝光4M=4000），不要硬编码码率表。
- **HDR 档位（4K HDR / 2K HDR / HDR(10M)）只提供 H.265（HEVC）流**：服务端在 `vMultiStreamInfo` 中标记
  `iCompatibleFlag > 0`（如 `24576`），取流 URL 必须追加 `codec=265`，否则 AL 线路返回 404、HS/TX 线路超时无响应。
  Frame Player 2 内置的 FFmpeg 9.1 原生支持 `FLV_CODECID_X_HEVC`（Codec ID 12），带上 `codec=265` 即可直接硬解播放 10-bit HDR。
- 用 `bun scripts/tier-scan.ts [房间号...]` 扫描房间的真实档位表并测试高档位可播性。

### 播放中断自动重连（可选权限 playback）

直播地址是短时效签名 URL（`wsTime` 到期或断线后失效）。插件监听 `failed` 事件，重新解析一次
新地址并 `player.replace(session, film)` 原位替换 —— 等同于网页播放器"令牌过期重新取令牌重签"
的机制。每个 session 只替换一次，同房间两次重连间留 60 秒冷却。该权限为可选，不开也能正常看。

### 清晰度切换怎么做的

- 详情页 `fp-select` 选档 → 每房间记忆（storage `q.<platform>.<roomId>`）→ 点"观看"解析对应档位地址
  后 `player.open`。换清晰度 = 重新打开对应档位的流（直播场景的常规做法）。
- `player.replace(session, film)` 可以在播放中换地址不断流，但插件 UI 在播放中不可见，
  所以骨架没走这条路；想做成"播放中切档"需要播放器支持（可关注 kit 的后续版本）。

## 取流线路与格式（0.1.2 实测结论）

- **线路优先级 HS → HW → TX → AL**：AL/TX 线路会 302 到外部 CDN 边缘
  （`*.mobgslb.tbcache.com` / `*.bytefcdnrd.com`），播放器要求重定向目标也在 `mediaHosts`
  白名单内，否则拒收影片（日志：`... is not an address this plugin may reach`）。
  HS 线路直连 200。设置页可手动固定线路。
- **FLV 是主格式**（全清晰度可用，ratio 不参与 FLV 签名）；**HLS 是备格式**
  （`hs.hls.huya.com` 吃同一套 PC 签名，但 ratio 参与签名——实测带任何 ratio 都 403，
  只能取默认档），作为播放器不支持 FLV 容器时的自动备胎。
- 播放开场失败（`failed`）时自动翻转格式重连一次（FLV↔HLS），格式记忆存在 storage
  （`fmt.huya.<房间>`），日志有 `格式=flv/hls` 可查。

## 排查"看不了"（标题/封面正常但播放失败）

1. **先看插件日志**：设置 → 插件 → 本插件 → Log。日志里应有一行
   `播放器能力: {"containers":[...],"streams":[...]}` 和一行 `取流成功: huya 485503 档位=0 主机=al.flv.huya.com`。
2. `取流成功` 没出现 → 解析就失败了，看同一条日志里的报错（房间未开播/接口变化）。
3. `取流成功` 有、播放器仍拒收 → 看 `player.open 被拒:` 那行的原因：
   - 提到地址不可达（"not reach"）：流主机不在 `plugin.json` 的 `mediaHosts` 里，把日志里的主机加进去（通配，上限 16 个）。
   - `containers` 列表里没有 `flv`：这台播放器不收 HTTP-FLV，需要改走 HLS（虎牙 HLS 需另解签名，见上文）。
   - 其他：把日志整段发出来对照。

## 常见问题

- **地址 403 / 播不出**：先跑 `bun scripts/probe.ts <房间号>` 分辨是接口变了还是签名变了；
  虎牙签名算法对照 [streamlink 的 huya.py](https://github.com/streamlink/streamlink/blob/master/src/streamlink/plugins/huya.py) 校准。
- **B站 -352**：请求头不够"浏览器"；确认 `WEB_HEADERS` 里的字段没被删。
- **播放器报"影片地址不可达"**：媒体 CDN 域名不在 `mediaHosts` 里。到插件日志里找被拒的域名，
  把通配加进 `plugin.json` 的 `mediaHosts`（上限 16 个）。
- **fetch 里的 Cookie 被忽略**：确认 `secrets` 权限（可选）已开启，且 Cookie/SESSDATA 填了。
- **高画质档位 403**：见上文「高画质档位」一节——未登录时服务端不给高档流，填自己的 Cookie 或换一档。

## 免责

仅供学习研究。接口归属虎牙/哔哩哔哩，使用遵守其服务条款；接口随时可能变化，本骨架不承诺持续可用。
