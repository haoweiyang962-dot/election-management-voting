# C 部分前端交接：身份、名册与结果

更新时间：2026-12-01。对应代码：`master`（`mgHurryo/election-management-voting`）。

本文说明 C 部分（登录、选民名册、结果页）交付了什么、代码在哪个文件、队友怎么运行和验证，以及和其他两块（A 选举管理、B 候选人与投票）的边界。

---

## 1. 一句话现状

**C 的三个页面都已接入正式路由并可用：`/login`、`/elections/:id/voters`、`/elections/:id/results`。**
仓库内不再有 C 相关占位页。前端单元测试 173 项全部通过（C 直接相关 82 项），类型检查、Lint、生产构建均通过。**真实后端联调尚未完成**，详见第 9 节。

### 1.1 本轮增量（相对 master 原状）

master 上这三页原本就能打开，但缺五样东西，本轮补齐了：

| 增量               | 文件                                                            | 解决什么                                                                                      |
| ------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 名册页账号目录下拉 | `src/pages/VoterRollPage.tsx`、`src/pages/ElectionWorkflow.css` | 原来只能背账号 ID 手输，输错才报错；现在可从活动账号列表里选人，ID 自动填入，手输仍保留为兜底 |
| 登录失败提示不残留 | `src/pages/LoginPage.tsx`                                       | 失败后开始改密码时，旧提示仍挂在屏幕上；现在改任一字段即消失，且与输入框做了无障碍关联        |
| 发布后焦点不丢失   | `src/pages/ElectionResultsPage.tsx`                             | 发布成功后触发按钮被移除，焦点掉到 `body`；现在交给接替它的 Print results                     |
| 六个场景的种子数据 | `backend/database/init/02_seed_demo.py`                         | 后端启动不建任何账号，原来没有数据可登录、没选举可验收；现在一条命令铺好全部状态              |
| 交接文档           | 本文                                                            | 让队友不改代码也能跑起来、验收、接着做                                                        |

种子脚本覆盖的状态：DRAFT、OPEN、CLOSED 未发布、CLOSED 已发布（明确赢家）、CLOSED 平票、CLOSED 零票。

---

## 2. 交付了哪些页面

| 页面     | 正式地址                 | 谁能进   | 已实现                                                                                                                               | 明确没做                                     |
| -------- | ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| 登录页   | `/login`                 | 游客     | 预置账号登录、失败文案与错误位固定、失败提示随输入消失并与字段关联、两个输入框都填才可提交、登录后回到原目标页、已登录身份展示       | 注册、找回密码、账号管理、语言切换           |
| 选民名册 | `/elections/:id/voters`  | 仅 ADMIN | 服务端分页、账号目录下拉选人、按精确 ID 添加、移除二次确认、DRAFT 才能增删、非 DRAFT 只读、加载/空/失败/重试、写失败后阻塞并提示刷新 | 用户搜索、批量导入、改投票额度、后台账号管理 |
| 结果页   | `/elections/:id/results` | 已登录   | CLOSED 才出票数、ADMIN 未发布预览、发布二次确认、发布后焦点交接、USER 只看已发布、并列/零票不判赢家、打印样式                        | 导出、自动平票裁决、实时刷新、撤回发布       |

对应 A 部分交接文档里的 MVP 范围表：登录页「不要扩展」注册/找回密码/账号管理；名册页「不要扩展」后台账号管理和真实选民数据库接入；结果页「不要扩展」导出、自动平票裁决、自动重投或晋级。以上全部遵守。

### 路由与权限闸门

`frontend/src/routes/AppRoutes.tsx`

```text
/login                              ← 无闸门，游客可进
RequireAuth
 ├─ /elections/:id/results          ← 登录即可（ADMIN 预览 / USER 仅已发布）
 └─ RequireRole role="ADMIN"
     └─ /elections/:id/voters       ← 仅 ADMIN
```

路由闸门只负责导航，**不代替后端授权**。名册和结果的最终可见性由服务端决定，前端从不因为「按钮在」就认为操作有效。

---

## 3. 一次操作怎样经过代码

### 3.1 登录

```text
打开 /login（或访问受保护页被 RequireAuth 拦下）
        ↓ RequireAuth 把原地址放进 state.from
填用户名 / 密码 → 提交
        ↓
AuthContext.signIn()
        ↓
api.login() → POST /api/v1/auth/login（public，不带 Token）
        ↓
校验返回 user.status === 'ACTIVE'，否则当 401 处理
        ↓
tokenStore.set(access_token)  ← 只存访问令牌，不存密码
        ↓
setUser() → navigate(from) 回到原目标页
```

刷新页面时走另一条链：`AuthProvider` 挂载 → 有 Token 才调 `api.me()` 恢复身份 → 失败时**保留 Token** 以便重试，不直接踢人。

### 3.2 名册增删

```text
/elections/1001/voters  （从详情页「选民名册」进入）
        ↓ useParams 拿到字符串 ID '1001'
useVoterRoll('1001')
        ↓ 先读选举：api.election('1001')
        ↓ 再读名册：api.voters('1001', page)   ← 每页 20，服务端分页
        ↓ 仅当名册可编辑（DRAFT）才额外读账号目录：
          api.eligibleVoters(1) → GET /users/eligible-voters   ← 每页 100
        ↓
添加：先从下拉选人（自动填入 ID）或直接输入 ID → isValidId 校验
      → api.addVoter(id, userId) → POST /elections/:id/voters
移除：点 Remove → WorkflowConfirmation → api.removeVoter(id, userId) → DELETE …/voters/:userId（204 无正文）
        ↓ 成功后 revision+1，重新查询当前页
```

### 3.3 结果发布

```text
/elections/1001/results
        ↓ useElectionResults('1001', role)
        ↓ 读选举：api.election('1001')
        ↓ 门禁：status === 'CLOSED' 且（ADMIN 或 results_published_at 非空）才继续
        ↓ 读结果：api.results('1001')
        ↓
ADMIN 且未发布 → 「Publish results」→ 确认框 → api.publishResults(id)
                                    → POST /elections/:id/results/publish（无请求体）
        ↓ 返回值必须带本场 election_id 和 results_published_at，否则判为无效响应
        ↓ 就地替换结果数据，按钮消失，出现「Print results」
```

---

## 4. 文件清单

### 4.1 页面与样式

| 文件                                         | 行数 | 作用                                                    |
| -------------------------------------------- | ---: | ------------------------------------------------------- |
| `frontend/src/pages/LoginPage.tsx`           |  113 | 登录页（含失败提示与字段关联）                          |
| `frontend/src/pages/VoterRollPage.tsx`       |  244 | 选民名册页（含账号目录下拉）                            |
| `frontend/src/pages/ElectionResultsPage.tsx` |  365 | 结果页（含发布后焦点交接）                              |
| `frontend/src/pages/ElectionResultsPage.css` |  545 | 结果页样式，含平板/移动断点和 `@media print`            |
| `frontend/src/pages/ElectionWorkflow.css`    |  303 | 名册页复用的工作流样式（≤800px、≤480px 断点、下拉样式） |

### 4.2 数据逻辑（Hook）

| 文件                                       | 行数 | 作用                           |
| ------------------------------------------ | ---: | ------------------------------ |
| `frontend/src/hooks/useVoterRoll.ts`       |  104 | 名册查询、分页、增删、失败阻塞 |
| `frontend/src/hooks/useElectionResults.ts` |  108 | 结果门禁查询、发布、失败阻塞   |

### 4.3 身份与鉴权

| 文件                                 | 行数 | 作用                                   |
| ------------------------------------ | ---: | -------------------------------------- |
| `frontend/src/store/AuthContext.tsx` |   92 | 会话状态：恢复、登录、登出、跨标签同步 |
| `frontend/src/store/auth-context.ts` |   11 | Context 定义                           |
| `frontend/src/store/token.ts`        |    8 | Token 存储键与读写（只存这一个键）     |
| `frontend/src/routes/guards.tsx`     |   22 | `RequireAuth` / `RequireRole`          |
| `frontend/src/hooks/useAuth.ts`      |    7 | 取 Context 的便捷入口                  |

> 说明：登录页、鉴权框架、Token 存储、请求封装是仓库原有基础（对应 PR #22 登录页、PR #15 前端框架）。C 部分是在其上完善行为，不是重写。

### 4.4 复用组件

| 文件                                                         | 作用                                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `frontend/src/components/elections/WorkflowConfirmation.tsx` | 内联二次确认：焦点移入标题、取消后焦点还给触发按钮；名册移除和结果发布共用 |
| `frontend/src/components/AsyncState.tsx`                     | `LoadingState` / `ErrorState`（带重试和返回入口）                          |
| `frontend/src/shared/errors.ts`                              | 错误码 → 英文文案映射                                                      |
| `frontend/src/shared/ids.ts`                                 | `isValidId`：正整数且不超过 `2^64-1`，不经过 `Number`                      |
| `frontend/src/components/AppLayout.tsx`                      | 匿名登录时隐藏顶栏；结果页加 `shell-results` 类                            |

### 4.5 测试

| 文件                                              |     用例数 | 覆盖                                                                                |
| ------------------------------------------------- | ---------: | ----------------------------------------------------------------------------------- |
| `frontend/src/pages/WorkflowPages.test.tsx`       |         47 | 名册 22 + 结果/发布 25                                                              |
| `frontend/src/pages/VoterRollPicker.test.tsx`     |          5 | 账号下拉：列人、填入 ID、无账号/读失败时降级为手输、只读名册不发目录请求            |
| `frontend/src/store/AuthContext.test.tsx`         |         12 | 会话恢复、跨标签、过期响应                                                          |
| `frontend/src/pages/LoginPage.test.tsx`           |          7 | 登录提交、失败、错误位、禁用态、英文文案                                            |
| `frontend/src/pages/LoginPageFeedback.test.tsx`   |          4 | 失败提示随输入消失、下次失败重新出现、`aria-invalid`/`aria-describedby` 关联        |
| `frontend/src/pages/ResultsPublishFocus.test.tsx` |          2 | 发布成功后焦点交给打印按钮、直接打开已发布页不抢焦点                                |
| `frontend/src/routes/guards.test.tsx`             |          5 | 游客拦截、USER 访问 ADMIN 路由被拒                                                  |
| `frontend/src/api/client.test.ts`                 |         10 | Token 注入、401 触发会话过期、超时与错误码                                          |
| `frontend/e2e/results-editorial.spec.ts`          |          3 | 长姓名/长候选人列表在移动端可读、打印时平票结果仍是可读表格、打印样式不污染其他路由 |
| `frontend/e2e/workflows.spec.ts`                  |          1 | 空/锁定/不可用状态在移动端仍可操作                                                  |
| `frontend/e2e/m3-election.spec.ts`                | 1 项涉及 C | 登录报错不让表单在桌面/移动端变形                                                   |

### 4.6 后端种子数据

| 文件                                    | 行数 | 作用                                                                                   |
| --------------------------------------- | ---: | -------------------------------------------------------------------------------------- |
| `backend/database/init/02_seed_demo.py` |  398 | 建 26 个账号和 6 场覆盖全部状态的演示选举，可重复执行，`APP_ENV=production` 时拒绝运行 |

---

## 5. 接口速查

全部是**仓库原有封装**（`src/api/index.ts`），C 没有新造接口。默认前缀 `/api/v1`。

| 操作     | 函数                            | HTTP                                                                      |
| -------- | ------------------------------- | ------------------------------------------------------------------------- |
| 登录     | `api.login(username, password)` | `POST /auth/login`（public，不带 Token）                                  |
| 恢复身份 | `api.me()`                      | `GET /auth/me`                                                            |
| 读选举   | `api.election(id)`              | `GET /elections/:id`                                                      |
| 读名册   | `api.voters(id, page)`          | `GET /elections/:id/voters?page=&page_size=20`                            |
| 账号目录 | `api.eligibleVoters(page)`      | `GET /users/eligible-voters?page=&page_size=100`，ADMIN；只返回 ID 与姓名 |
| 加选民   | `api.addVoter(id, userId)`      | `POST /elections/:id/voters`，体 `{ user_id }`                            |
| 移除选民 | `api.removeVoter(id, userId)`   | `DELETE /elections/:id/voters/:userId`，204                               |
| 读结果   | `api.results(id)`               | `GET /elections/:id/results`                                              |
| 发布结果 | `api.publishResults(id)`        | `POST /elections/:id/results/publish`，无请求体                           |

返回结构：单项 `{ data: 对象 }`，列表 `{ data: 数组, meta: { page, page_size, total } }`，删除返回 204 无正文（不要读 `.data`）。

关键字段：

- `Voter`：`election_id, user_id, display_name, vote_quota`（当前恒为 1）
- `Result`：`election_id, position_title, results_published_at, total_votes, candidates[{candidate_id, name, vote_count}], winner_candidate_id`
- `User`：`id, username, display_name, role('ADMIN'|'USER'), status('ACTIVE'|'DISABLED')`

**ID 一律保持字符串**，不做 `Number(id)`，避免 BIGINT 精度丢失。

---

## 6. 实现约定（评审时重点看这几条）

### 6.1 状态门

- 名册：只有 `election.status === 'DRAFT'` 才出现添加表单和移除按钮；其他状态显示「离开草稿后名册只读」。
- 结果：只有 `CLOSED` 才请求 `api.results`。DRAFT/OPEN 完全不发请求，避免「先看到票数」的越权观感。
- USER 且未发布：**不发结果请求**；即使服务端返回了未发布的结果，前端也按无效响应拒绝渲染。

### 6.2 写入只发生一次

两个 Hook 都用 `busy` ref 加锁，并检查 `blocked`、`snapshot.key` 是否对应当前路由。重复点击不会产生第二个请求。

### 6.3 失败即阻塞

写请求失败后 `blocked = true`，**在成功刷新之前禁止再次写入**。理由：超时可能已经写入成功，盲目重试会造成重复添加或重复发布。界面上给出「先 Refresh 核对状态」的提示，输入框仍保留内容供检查。

### 6.4 过期响应丢弃

Hook 用 `key = ${id}/${page}/${revision}` 作为快照标识，只有快照的 key 等于当前 key 才算加载完成。切换选举 ID 或翻页时，旧请求的结果不会覆盖新页面内容。

### 6.5 服务端说了算

- 赢家只认 `winner_candidate_id`；前端不做平票裁决。
- 平票时（无赢家且最高票并列）显示「Two-way tie / Three-way tie / N-way tie」，并在表格里把并列领先者标为 `Tied for first`，其他行不加任何评价性文案。
- `total_votes === 0` 显示「No votes cast」，不显示赢家。
- 票数占比以 `total_votes` 为分母（只描述已计票数），不推算投票率、不推算选民总数。

### 6.6 账号目录是加速器，不是必经路径

- 目录只在名册可编辑（DRAFT）时才请求一次；只读名册连这个请求都不发。
- 目录读失败或无账号时，下拉不渲染、也不弹错误，手输 ID 仍然可用——名册的主路径始终是「精确 ID」。
- 下拉只列前 100 个活动账号（接口单页上限），超出时占位文案会写「First 100 of N accounts」，其余账号手输即可。
- 选中后只把 ID 填进输入框，仍要显式点「Add voter」，不会因为误触下拉就写入。

### 6.7 时间窗与状态可能不同步

`status` 还是 OPEN 但 `ends_at` 已过时，结果页按时间窗显示「Voting has ended」，不显示「Voting has not closed」自相矛盾；同时 ADMIN 的返回入口仍指向详情页（那里才有 Close voting）。`useNow` 每 30 秒同步一次时钟，长会话中页面状态会自己翻转，不需要手动刷新。

### 6.8 无障碍与打印

- 二次确认把焦点移到标题，取消后焦点还给触发按钮。
- 发布成功会移除那个触发按钮，焦点改交给接替它的 `Print results`，不会掉回 `document.body`；直接打开已发布的结果页不会主动抢焦点。
- 登录失败时两个输入框都标 `aria-invalid` 并通过 `aria-describedby` 指向错误文案，读屏软件在聚焦字段时能听到原因。
- 状态/错误用 `role="status"` / `role="alert"` 播报，错误区域预留高度避免布局跳动。
- 表格带 `caption`，数字列用 `num` 等宽数字对齐。
- 打印时才出现 `OFFICIAL PUBLISHED RESULT` 或 `UNPUBLISHED PREVIEW - NOT AN OFFICIAL RESULT` 标记，**未发布时不给打印按钮**，避免把预览稿当正式结果带走。

### 6.9 登录失败提示的生命周期

`AuthContext` 的 `error` 只在下次 `signIn` 时重置，所以用户开始改密码时「Incorrect username or password」会一直挂在屏幕上，和正在重输的凭据自相矛盾。页面用 `hiddenError` 记住「哪一次失败已被用户开始纠正」，任一字段变化即隐藏；新一次失败是新的错误对象，因此会重新出现。这层处理只在页面内，不改共享的 `AuthContext` 状态。

---

## 7. 队友怎么看效果

### 7.1 跑起来

需要 Node.js 22.12 以上（本机验证用 22.22.2）。

```powershell
cd frontend
npm ci
copy .env.example .env.local     # 已有 .env.local 就跳过，注意别多出 .txt
npm run dev
```

默认 `http://localhost:5173`。端口被占用时按终端显示的端口替换。

### 7.2 只想看界面（不启后端）

C 的三个页面**都依赖真实接口**，没有像 A 那样的 `__preview` 模拟数据入口。所以有两种做法：

| 做法               | 适合           | 代价                             |
| ------------------ | -------------- | -------------------------------- |
| 起后端 + 真实数据  | 看真实行为     | 需要 MySQL、seed 账号（见下）    |
| 跑 Playwright 用例 | 看交互和边界态 | 用例用拦截的假数据，不是真实页面 |

```powershell
npx playwright install      # 首次需要
npm run test:e2e
```

### 7.3 账号和演示数据从哪来

**后端启动时不会创建任何默认账号。** 账号必须由获授权的 seed 流程准备，密码规则：≥8 字符、≤72 个 UTF-8 字节、至少一个字母和一个数字，不修剪空格。

本仓库新增了 `backend/database/init/02_seed_demo.py`，把账号和数据一次铺好：

```powershell
cd backend
uv run python database/init/02_seed_demo.py
```

它会建 **26 个账号**和 **6 场选举**，并打印每场选举的 ID 与预期表现：

| 账号                | 密码        | 用途                               |
| ------------------- | ----------- | ---------------------------------- |
| `admin`             | `Admin1234` | ADMIN，验证名册增删、结果发布      |
| `voter01`–`voter25` | `Voter1234` | USER，验证名册被拒、只看已发布结果 |

| 选举                                          | 状态                  | 用来验收什么                                           |
| --------------------------------------------- | --------------------- | ------------------------------------------------------ |
| Student Council 2026 (draft)                  | DRAFT                 | 第 3 步：名册增删、下拉选人、只读切换                  |
| Faculty Representative 2026 (open)            | OPEN                  | 第 4 步：结果页不发请求、显示「Voting has not closed」 |
| Budget Committee 2026 (closed, not published) | CLOSED 未发布         | 第 5 步：ADMIN 预览有 Publish 无 Print；USER 看不到    |
| Staff Council 2026 (published)                | CLOSED 已发布         | 第 6、7 步：明确赢家、票数占比、打印                   |
| Neighborhood Association 2026 (tie)           | CLOSED 已发布（5:5）  | 平票文案与 `Tied for first`，不宣布赢家                |
| Archive Committee 2026 (no votes)             | CLOSED 已发布（0 票） | 「No votes cast」，无赢家                              |

脚本可重复执行：每次先删掉标题以 `[DEMO]` 开头的旧选举再重建，账号只更新密码散列、不删除。`APP_ENV=production` 时直接拒绝运行。

### 7.4 手工验收路径

按 7.3 打印出来的选举 ID 替换下文的 `:id`。

1. 未登录直接访问 `/elections/:id/voters` → 应跳 `/login`；登录后回到 `/elections/:id/voters`。
2. 用 `voter01` 访问 `/elections/:id/voters` → 应跳 `/forbidden`。
3. ADMIN 打开 draft 那场的名册页 → 下拉能选到 `voter04`，ID 自动填入；加、删都有反馈；移除有确认框；翻页正常；删掉某页最后一条 → 自动回到上一个有效页。
4. 打开 draft 和 open 两场的结果页 → 都显示「Voting has not closed」，没有任何票数。
5. 打开「closed, not published」那场 → 未发布预览（含 0 票候选人），有 Publish 按钮，没有 Print。
6. 点发布 → 确认框 → 发布成功后按钮变 Print results，显示发布时间。
7. 用 `voter01` 打开同一场 → 只看到已发布结果，没有发布控件；打开未发布那场 → 显示「Results are not published」。
8. 打开 tie 那场 → 显示「Two-way tie」，两行都标 `Tied for first`，没有 Elected 标记。
9. 打开 0 票那场 → 显示「No votes cast」，总票数 0。

---

## 8. 验证记录（2026-12-01 本机实跑）

| 检查项       | 命令                                          | 结果                                                                               |
| ------------ | --------------------------------------------- | ---------------------------------------------------------------------------------- |
| 单元测试     | `npx vitest run`                              | **173 passed / 14 files**                                                          |
| 类型检查     | `npm run typecheck`                           | 通过，无输出                                                                       |
| Lint         | `npm run lint`                                | 0 warnings / 0 errors（65 文件，116 规则）                                         |
| 格式检查     | `npm run format:check`                        | 全部文件符合 Prettier 风格                                                         |
| 生产构建     | `npm run build`                               | 通过，`ElectionResultsPage` 10.12 kB、`VoterRollPage` 7.08 kB、`LoginPage` 2.26 kB |
| 种子脚本     | `uv run python database/init/02_seed_demo.py` | 未在 MySQL 上执行（缺库密码）；已用 SQLite 冒烟脚本验证建数据、计票、匿名、幂等    |
| 种子静态检查 | `ruff check` / `ruff format --check`          | 全部通过                                                                           |

C 直接相关的 82 个用例分布：名册 22、结果与发布 25、账号下拉 5、登录 7、登录失败提示 4、发布后焦点 2、鉴权闸门 5、会话 12。另有 `api/client.test.ts` 10 项覆盖 Token 注入与 401 会话过期。

种子脚本的冒烟验证覆盖：26 个账号；6 场选举；每场候选人数量与配置一致；每场按 `ballots → ballot_choices` 重算的票数与设定完全一致；所有 ballot 都是 `is_anonymous=TRUE` 且 `voter_id IS NULL`；参与记录数等于选票数且都引用名册内账号；重复执行后仍是 6 场、票数不变、账号不重复。

**没有做**：真实后端端到端联调。前端验证全部基于拦截响应；种子脚本只证明逻辑与约束正确，没有连过真实 MySQL。

---

## 9. 已知限制与后续事项

### 9.1 已知限制（评审时别当成 bug）

1. 名册的账号下拉**只列前 100 个**活动账号，且没有按姓名远程搜索（原生 `select` 的 type-ahead 只在这 100 个里生效）。超过 100 人时其余账号仍可手输 ID；输错会得到 `USER_NOT_FOUND` 的文案提示。
2. 名册每页固定 20 条，接口层 `page_size` 写死，页面没有改页大小。
3. 名册增删只允许 DRAFT；后端还额外要求该选民没有参与记录，删除被拒时前端只展示错误码文案。
4. 添加成功后停在当前页；如果名册很长，新加的人可能出现在最后一页，需要翻页确认。界面提示语已说明要 Refresh。
5. 结果页无轮询，发布状态变化靠手动 Refresh。
6. 发布不可撤回——没有 unpublish 接口，确认框文案已明确「发布后对所有 ACTIVE 账号可见」。
7. 已登录再访问 `/login` 显示一张「Signed in」卡片而不是自动跳转，这是刻意保留的中转态，不是遗漏。
8. 平票时不产生赢家，服务端会返回 `RESULT_NOT_DECIDED`；前端只如实展示「没有宣布赢家」，不做任何自动裁决或重投。
9. 下拉里不会屏蔽已经在名册上的人（前端只知道当前页的名单），重复添加由后端返回 `VOTER_ALREADY_EXISTS`。

### 9.2 后续事项

1. **真实后端联调**：核对 `/auth/me` 恢复、名册分页与 204 删除、结果门禁在真实数据下的表现，以及 `RESULT_NOT_DECIDED` 的实际返回时机。跑完 7.4 的九步即可覆盖。
2. **把种子脚本接进 README**：后端 README 的初始化段落目前只写了 `00` 和 `01` 两个脚本，需要补一行 `02_seed_demo.py`（本仓库尚未改动后端文档，避免和 B 的改动冲突）。
3. **CI**：把 `test + typecheck + lint + format:check + build` 串进流水线，避免后续改公共组件时静默回退。
4. **设计令牌**：结果页样式目前沿用仓库既有变量；等团队确认 `docs/frontend/FRONTEND_CONSTRAINTS.md` 里的 editorial 调色板后需要再对一次。
5. **名册按姓名搜索**：如果后端愿意加一个 `?q=` 参数，下拉可以升级成搜索框；目前不新增接口契约。

---

## 10. 与 A、B 的边界

| 事项                                     | 归谁                       | 说明                                      |
| ---------------------------------------- | -------------------------- | ----------------------------------------- |
| 选举列表/详情/创建/编辑                  | A                          | C 不改                                    |
| 候选人增删改、投票选择与提交             | B                          | C 不改                                    |
| 详情页「选民名册」「查看结果」入口       | A 提供                     | C 只实现目标页，不改入口                  |
| 初始名册                                 | A 在创建页提交 `voter_ids` | C 的名册页不能假设名单为空                |
| 明细票 ↔ 选民关系                        | 谁都拿不到                 | 匿名投票，不记录用户与选择的对应关系      |
| 公共路由、布局、全局样式、依赖、API 类型 | 先协调再改                 | C 只新增页面自己的 CSS，未改 `styles.css` |

改动公共文件前先在群里说一声，避免覆盖队友的提交。

---

## 11. 想改代码时从哪进

| 想改什么        | 打开                                                                                   |
| --------------- | -------------------------------------------------------------------------------------- |
| 登录行为/文案   | `src/pages/LoginPage.tsx` + `src/store/AuthContext.tsx`                                |
| 名册交互        | `src/pages/VoterRollPage.tsx` + `src/hooks/useVoterRoll.ts`                            |
| 账号下拉        | `src/pages/VoterRollPage.tsx`（`Choose an account`）+ `src/hooks/useEligibleVoters.ts` |
| 名册页排版      | `src/pages/ElectionWorkflow.css`（`.workflow-add` 与两条断点）                         |
| 结果展示规则    | `src/pages/ElectionResultsPage.tsx` + `src/hooks/useElectionResults.ts`                |
| 结果页排版/打印 | `src/pages/ElectionResultsPage.css`（`@media print` 在第 443 行起）                    |
| 演示数据        | `backend/database/init/02_seed_demo.py`（改 `SCENARIOS` 即可）                         |
| 错误文案        | `src/shared/errors.ts`                                                                 |
| 权限闸门        | `src/routes/guards.tsx` + `src/routes/AppRoutes.tsx`                                   |

改完至少跑 `npm run test && npm run typecheck && npm run lint && npm run format:check`，涉及布局再跑一次 `npm run build` 并看一眼 760px 以下的宽度。改后端脚本则跑 `uv run ruff check . && uv run ruff format --check .`。
