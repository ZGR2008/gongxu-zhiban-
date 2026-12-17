# 工序智伴 · AI 软件工程实训工作台

第九届「传智杯」全国 IT 技能大赛 · AI WEB 网页开发挑战赛｜省赛一等奖 · 全国总决赛作品

[在线体验](http://zgrwd.xyz/) · [备用直连](https://43.142.160.90/) · [B 站演示](https://www.bilibili.com/video/BV1LbmZzxEcb) · [本地启动](#本地启动) · [实测与复验](#实测与复验) · [教学与部署](docs/TEACHING-OPERATIONS.md)

> 请使用 http:// 访问主入口；若域名无法解析，请直接打开备用地址。

**演示导览：** [B 站完整演示（06:12）](https://www.bilibili.com/video/BV1LbmZzxEcb)。先看三端实训，再沿着一条需求修改复核引用、审查、测试和交付。

**参赛团队：** 三人分工：项目统筹与演示、前端体验、后端验证与知识审核。[团队分工说明](docs/archive/TEAM-EXECUTION-V9.md)

**需求改了，之前通过的测试还算数吗？** 工序智伴把需求原文、任务依赖、引用资料、代码审查、测试记录和交付文档连在一起。学生能说明每次修改的依据，教师能按提交快照复核，管理员能追踪授权与操作。

## 从一条借阅规则开始

打开「实训任务库 → 校园共享书架」。题目规定每人最多同时借 3 本书。试把上限改成 2 本，比较两个需求版本，再追问：**已有 2 本未还时，再借第 3 本应该通过还是拒绝？** 一次规则变更，就能看出哪些任务、边界用例和说明文档需要一起更新。

| 工序 | 操作与产物 |
| --- | --- |
| 01 需求分析 | 确认需求版本，逐行查看增删；用 UTF-16 起止位置回到原文片段。 |
| 02 Agent 规划 | 按需求拆解任务，查看依赖图；系统核对引用来源，检查无效依赖与循环依赖，由学生审核采纳。 |
| 03 知识库 | 结合关键词与向量检索，从问答引用跳回原文，核对规则出处。 |
| 04 代码审查 | 用 TypeScript 编译器解析 JS / TS 语法，分开展示确定性诊断与 AI 建议。 |
| 05 测试中心 | AI 辅助设计边界用例；学生实际执行，登记结果并保留历次记录。 |
| 06 文档与交付 | 修订项目文档，导出 Markdown；对照交付清单核查证据，打印或保存 PDF。 |

「学习成长」按当前已确认需求或历史记录展示任务进度、审查发现和测试执行情况，帮助学生选择下一步练习。

## 三端如何协作

- **学生 `/classroom`**：领取任务，在私有项目中完成实训，提交快照，对比前后两次成果。
- **教师 `/teaching`**：发布任务版本，按姓名和评阅状态筛选成果，对照快照给出反馈、退回或验收。
- **管理员 `/admin`**：管理角色和授权，查询审计记录；改密后，所有设备上的旧会话统一失效。

## 工程实现

| 层次 | 技术与设计 |
| --- | --- |
| 浏览器 | React 19、TypeScript、Vite、CodeMirror。SSE 流式显示生成过程；请求取消、超时和切换项目分别处理，防止旧响应覆盖新页面。 |
| API | Node.js、Fastify、Zod。教学读请求共享事务锁，撤权使用排他锁；关键写入再用行锁保护。接口配有限流和 Helmet 安全头。 |
| 数据与检索 | PostgreSQL 16、pgvector、28 个增量迁移。独立向量服务通过 Transformers.js 在本机运行量化 ONNX 模型，输出 512 维中文向量。 |
| 部署 | 主入口使用 HTTP，备用 IP 入口由 Nginx 终止 TLS；接入层反代 `/api/` 并支持 SSE。用 `TRUST_PROXY` 显式设置可信代理，默认关闭。 |

## 本地启动

适用 Windows PowerShell。准备 Node.js 22+（本次复验用 24.22.3）、pnpm 11.25.0 和已启动的 Docker Desktop（Compose v2，支持 `--wait`）。从源码根目录执行：

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path apps/api/.env)) { Copy-Item apps/api/.env.example apps/api/.env }
docker compose up -d --wait
pnpm --filter @gongxu/embedding model:download
```

数据库模板与本机 Compose 示例配套。将 `apps/api/.env` 中对应的向量配置设为：

```dotenv
EMBEDDING_BASE_URL=http://127.0.0.1:3010/v1
EMBEDDING_API_KEY=
EMBEDDING_MODEL=bge-small-zh-v1.5-q8-75c43b0-cls-w400-v1
```

使用 AI 生成时，另在本地填写 `AI_BASE_URL`、`AI_MODEL`、`AI_API_KEY`。真实凭据只保存在本地环境文件中。首次准备完成后，用一条命令启动：

```powershell
pnpm start:local
```

打开 [工作台](http://127.0.0.1:5173/)。脚本执行增量迁移，按需构建并启动 Web、API 和向量服务。可分别检查 [API 与数据库](http://127.0.0.1:3001/ready) 和 [向量服务](http://127.0.0.1:3010/ready)。模型下载与校验见[向量服务说明](apps/embedding/README.md)。

## 实测与复验

[桌面与移动端视图实测数据](docs/verification/national-ui-matrix.json) · [离线复算脚本](docs/verification/verify-national-ui.mjs)。可运行 `node docs/verification/verify-national-ui.mjs` 复算 120 个视图样本及 390px 页面高度变化。视频所述 219 项为录制时口径，下表 270 项为后续独立真库复验。

2026-12-16 在本机独立 PostgreSQL 16.15 + pgvector 0.8.7 上完成复验。数据库从 027 升至 028，再次运行迁移后原会话仍然有效。

| 验证项 | 本轮结果 |
| --- | --- |
| 类型检查、生产构建 | 三个应用均通过 |
| 真库主套件 | **270 / 270**，Web 66、API 196、向量服务 8 |
| [班级并发读取](apps/api/src/teaching/classroom-concurrency.test.ts) | 60 个独立学生会话并发请求，60 次 HTTP 200；连接池上限 10，本机 Fastify 注入测得 P95 **107 ms** |
| [最后 1 个调用额度](apps/api/src/ai/dispatch-postgres.test.ts) | 5 个并发请求竞争，向本机模拟模型服务派发 1 次 |
| [旧浏览器兼容回归](scripts/abort-compat.test.mjs) | 模拟缺少 `AbortSignal.any` 和 `timeout`，单独验证取消、超时和清理，1 / 1 通过 |

```powershell
pnpm typecheck
pnpm build
pnpm test
node --test scripts/abort-compat.test.mjs
```

常规 `pnpm test` 未接测试库时，本轮有 242 项通过、2 个真库测试组跳过。要复验完整的 270 项，先完成构建，再以普通用户执行下列命令。本机需有带 pgvector 的 PostgreSQL 工具；若不在 PATH 中，将 `GONGXU_TEST_PG_BIN` 指向其 `bin` 目录。脚本新建独立临时实例，结束后自动清理。

```powershell
node scripts/verify-classroom-local.mjs
```

## 源码导航与许可

```text
apps/web/             工作台、教学三端、版本对比与学习成长
apps/api/             业务服务、权限、检索、测试与 migrations/001–028
apps/embedding/       本地中文向量服务与模型校验清单
knowledge/            教学资料
evaluation/           评测用例与协议
scripts/              启动、构建辅助和复验脚本
docs/                 教学操作与工程说明
```

项目业务源码由团队维护，公开供竞赛评审与学习查阅。仓库未单独授予开源许可；第三方组件沿用各自许可，详见[前端依赖声明](apps/web/public/THIRD-PARTY-LICENSES.txt)与[星环组件来源](apps/web/public/previews/vendor/NOTICE.txt)。
