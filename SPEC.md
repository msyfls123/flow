# SPEC: flow

> 一个用 React Flow 编排、直接编译为 XState 状态机并可在 Cloudflare 上运行的可视化工作流编辑器。

| 项目 | 内容 |
| --- | --- |
| 文档状态 | Draft |
| 版本 | 0.1 |
| 日期 | 2026-12-02 |
| 技术栈 | Astro 7 · Cloudflare Workers · React 19 · React Flow 13 · XState 6.0.0-beta.7 · d3-hierarchy |
| 代码目录 | `flow/` |
| 体验版 | 无需登录，数据存 `localStorage` |
| 标准版 | `@ebichu-cc/auth` 登录，数据存 Durable Object SQLite，D1 存索引 |

## 1. 文档约定

- **必须 / 禁止**：不满足即视为需求未完成。
- **应当 / 建议**：默认实现，偏离时需要在 PR 中说明理由。
- **可以**：可选增强。
- 代码标识符、类型名、路径统一使用英文；产品文案默认简体中文，架构上预留 i18n。
- 本文中的「流程文档」指 `FlowDocument`；「节点」指 React Flow node；「连线」指 edge；「端口」指 React Flow handle。
- 逻辑节点（and/or/xor/not）在本版本中是**条件组合器**，不是并发网关，详见第 8 章。

## 2. 背景与目标

### 2.1 产品定位

用户可以在画布上拖拽节点、连线、嵌套子流程，并给节点配置动作（调用大模型、读写 R2、发邮件、等待人工审批等）。编辑结果不是一份「仅供展示的图」，而是一份**可编译、可执行的状态机定义**：`FlowDocument` 是唯一事实来源，`compileFlow()` 将其确定性地转换为 XState 的 machine config。编辑器自身也由 XState actor 驱动，与运行时使用同一套状态机模型。

### 2.2 核心用户故事

1. 我在画布上从某个节点的输出端口拖出一条线，松手后直接创建下一个节点并自动连线。
2. 我把多个节点拖进一个容器节点，形成一个子流程；它可以作为整体被调用，也对应 XState 的一个复合状态。
3. 我给节点配置动作：先生成文案，再把结果写入 R2，再发送邮件，最后等待人工点击「通过」。
4. 我尝试把 `end` 节点连到别的节点，编辑器立即提示该连接非法。
5. 我插入一个 `xor` 节点，配置两条带条件的出口，只有一条会执行。
6. 我在体验版快速试用，刷新不丢数据；登录标准版后，流程图保存到云端，并能在列表中按标题、标签搜索。

### 2.3 目标

- **G1**：完整的画布编辑能力：拖拽、增删改查、框选、对齐、撤销重做、自动布局。
- **G2**：节点支持任意层级嵌套，子流程可折叠、可整体移动、可编译为复合状态。
- **G3**：连线具备端口语义和实时校验，非法连接在 UI 层和编译层双重拦截。
- **G4**：编辑器中的流程定义可以直接导出/编译为 XState 配置，并能在浏览器或 Durable Object 中执行。
- **G5**：节点动作可插拔，内置 AI、R2、邮件、HTTP、人工审批等动作。
- **G6**：体验版与标准版共用同一套领域模型、校验器、编译器和 UI，仅持久化与运行时适配器不同。

### 2.4 非目标（v1）

- 实时多人协同编辑（CRDT / Yjs）。
- 完整兼容 BPMN 2.0 或 SCXML 全量语义。
- 在浏览器或服务端执行任意用户 JavaScript。
- 移动端的高级编辑能力（子流程拖拽/解组、批量操作）；移动端提供画布浏览、节点/连线基础编辑与底部属性/运行面板。
- 任意复杂 fork/join（嵌套 fork、分支共享节点、跨层级汇合）；v1 仅支持同一层级内的线性分支 fan-out/join。
- 单点登录、组织/团队成员管理（由 `@ebichu-cc/auth` 的后续能力决定）。

### 2.5 术语表

| 术语 | 含义 |
| --- | --- |
| Flow / 流程 | 一份完整的 `FlowDocument` |
| Node / 节点 | 画布上的一个状态或动作单元 |
| Edge / 连线 | 状态之间的转移，带端口语义 |
| Handle / 端口 | 节点上的连接点，ID 决定转移类型 |
| Subflow / 子流程 | 可包含子节点的容器节点，编译为复合状态 |
| Gate / 逻辑节点 | and / or / xor / not 条件节点 |
| Action / 动作 | 节点执行期的副作用或计算步骤 |
| Run / 运行实例 | 一次状态机执行，拥有独立 context 与事件流 |
| Demo / 体验版 | 无登录，localStorage 持久化，浏览器内运行 |
| Cloud / 标准版 | 登录，DO SQLite 持久化，服务端运行 |

## 3. 架构总览

### 3.1 架构图

```mermaid
flowchart TB
  subgraph Browser["浏览器"]
    UI["React Flow 画布 / Inspector / Run Panel"]
    Store["Editor Actor (XState)"]
    Repo["FlowRepository"]
    Compiler["compileFlow() 纯函数"]
    DemoRT["Demo Runtime (XState Actor)"]
    LS[("localStorage")]
  end

  subgraph CF["Cloudflare Worker"]
    Astro["Astro SSR + API Routes"]
    Auth["Auth Middleware (@ebichu-cc/auth)"]
    D1[("D1: editor 索引")]
    FlowDO[("FlowDO: 流程文档 SQLite")]
    RunDO[("RunDO: 运行状态 SQLite")]
    R2[("R2: 资产 / 导出 / 大结果")]
    AI["Workers AI"]
    Mail["Email Routing"]
  end

  UI --> Store
  Store --> Repo
  Store --> Compiler
  Compiler --> DemoRT
  Repo -->|demo| LS
  Repo -->|cloud| Astro
  Astro --> Auth
  Astro --> D1
  Astro --> FlowDO
  Astro --> RunDO
  FlowDO -->|异步投影| D1
  RunDO --> R2
  RunDO --> AI
  RunDO --> Mail
```

### 3.2 分层

| 层 | 职责 | 关键模块 |
| --- | --- | --- |
| 领域层 | 文档模型、端口契约、校验、编译 | `src/common/model`、`src/common/validation`、`src/common/compiler` |
| 编辑器层 | 画布、Inspector、快捷键、撤销重做、布局 | `src/client/components`、`src/client/containers`、`src/client/stores` |
| 动作层 | 动作注册表、内置动作、配置 schema | `src/common/actions` |
| 持久化层 | 本地 / 远端仓库适配 | `src/client/persistence` |
| 运行时 | Demo Actor、RunDO、审批、事件流 | `src/runtime`、`src/server/do` |
| 接入层 | Astro 页面、API、鉴权、D1 索引 | `src/pages`、`src/middleware.ts`（转发到 `src/server/middleware.ts`）、`src/server` |

### 3.3 两种运行形态

| 能力 | 体验版 Demo | 标准版 Cloud |
| --- | --- | --- |
| 入口 | `/playground` | `/`、`/flow/:id` |
| 鉴权 | 无 | `@ebichu-cc/auth` 会话 |
| 数据存储 | `localStorage` | FlowDO SQLite（文档）+ D1（索引） |
| 文件/大结果 | 不使用 | R2 |
| 运行位置 | 浏览器内 XState Actor | RunDO 内 XState Actor |
| AI / 邮件 / 审批 | Mock 或需用户自填 Key | Workers AI / Email / 服务端审批 |
| 数据迁移 | 支持导出 `.flow.json` | 登录后可导入本地草稿 |

### 3.4 关键设计决策

1. **Handle-as-semantics**：不额外维护一份「转移类型」配置，端口 ID 本身决定编译结果（`out` = 正常完成，`out:error` = 错误分支，`out:event:<NAME>` = 事件分支，`out:true/false` = 条件分支）。
2. **单一事实来源**：`FlowDocument` 同时服务画布、校验、编译、运行；不存在第二份「状态机图」。
3. **纯函数编译**：`compileFlow(doc)` 不访问网络、不读写存储，输出可序列化 config 与可执行 machine，便于测试与导出。
4. **DO 是文档事实来源，D1 是可重建索引**：按 flow 分片的 DO 负责强一致读写与版本管理；D1 只保存列表、搜索所需的基础信息，允许最终一致。
5. **适配器隔离**：持久化、鉴权、动作执行都通过接口注入，Demo 与 Cloud 共用上层代码。
6. **表达式安全**：守卫与模板统一使用内置的同步 JSONata 子集，禁止 `eval` / `new Function`。
7. **运行实例固定版本**：一次 run 绑定 `flowId + flowVersion`，编辑中的新版本不会影响正在运行的实例。

### 3.5 Cloudflare 资源

```jsonc
// wrangler.jsonc（M6 实际配置）
{
  "name": "flow",
  "main": "src/server/entry.ts",
  "compatibility_date": "2026-11-23",
  "compatibility_flags": ["global_fetch_strictly_public"],
  "assets": { "directory": "./dist", "binding": "ASSETS" },

  "d1_databases": [
    { "binding": "EDITOR_DB", "database_name": "editor", "database_id": "...", "migrations_dir": "migrations" },
    { "binding": "AUTH_DB", "database_name": "auth", "database_id": "..." }
  ],

  "durable_objects": {
    "bindings": [
      { "name": "FLOW_DO", "class_name": "FlowDO" },
      { "name": "RUN_DO", "class_name": "RunDO" }
    ]
  },
  "exports": {
    "FlowDO": { "type": "durable-object", "storage": "sqlite" },
    "RunDO": { "type": "durable-object", "storage": "sqlite" },
    "FlowDurable": { "type": "durable-object", "state": "deleted" }
  },

  "r2_buckets": [
    { "binding": "FLOW_ASSETS", "bucket_name": "flow-assets" }
  ],

  // Optional. Requires a sender domain onboarded to Email Sending.
  "send_email": [
    {
      "name": "EMAIL",
      "destination_address": "msyfls123+flow@gmail.com",
      "remote": true
    }
  ],
  "vars": {
    "EMAIL_FROM": "flow@ebichu.cc",
    "EMAIL_ALLOWED_RECIPIENTS": "msyfls123+flow@gmail.com"
  }
}
```

> M6 实际加入了 `RUN_DO`（SQLite DO）。`AI` 绑定未默认开启：没有 `env.AI` 时
> `ai.complete` 回退到 Demo 实现。邮件通过可选的 `EMAIL` 绑定发送：
> `EMAIL_FROM` 必须是 **已在 Email Sending 中启用发送的域名** 下的地址，否则会报
> `E_SENDER_DOMAIN_NOT_CONFIGURED`（could not find domain config of sending domain）。
> `EMAIL_ALLOWED_RECIPIENTS` 是收件人白名单，未列出的 `email.send` 收件人会被
> 重定向到第一个白名单地址（并在结果里记录 `redirectedFrom`），审批邮件同样适用。
> 未配置 `EMAIL` 绑定时 `email.send` 返回 `simulated: true`，不阻塞运行。
> `FLOW_ASSETS` 直接复用 M5 的 R2 bucket。

> **部署前提**：`astro.config.mjs` 必须设置 `output: 'server'`。默认的 `static` 输出会让 Cloudflare 适配器进入 assets-only 模式，生成 no-op worker；此时即使 `wrangler.jsonc` 配置了 Durable Object，也会因为入口文件不导出 DO 类而报错。server 模式下，`src/server/entry.ts` 作为 `main` 时必须显式导出 DO 类。

环境变量（`.dev.vars` / Secrets）：

| 变量 | 用途 |
| --- | --- |
| `AUTH_COOKIE_NAME` | 可选，覆盖共享会话 Cookie 名（本地开发） |
| `LOGIN_URL` | 可选，登录 worker 地址，默认 `https://login.ebichu.cc` |
| `APPROVAL_SECRET` | 可选；当前实现改为每个 run 随机生成密钥并存入 `run.secret`，无需配置 |
| `EMAIL_FROM` | 发件地址，必须属于已启用 Email Sending 的域名 |
| `EMAIL_ALLOWED_RECIPIENTS` | 逗号分隔的收件人白名单；未列出的收件人会被重定向到第一项 |
| `HTTP_ALLOWED_HOSTS` | 可选，逗号分隔的出站域名白名单（支持 `*.example.com`）；为空时仅阻断私网地址 |
| `AI_GATEWAY_URL` | 可选，外部模型网关地址（M7） |
| `AI_GATEWAY_TOKEN` | 可选，模型网关 Token（M7） |
| `RESEND_API_KEY` | 可选，若不用 Cloudflare Email Sending（M7） |

## 4. 核心数据模型

### 4.1 FlowDocument

```ts
export type FlowId = string;
export type NodeId = string;
export type EdgeId = string;

/** 编辑器、校验器、编译器的唯一事实来源 */
export interface FlowDocument {
  schemaVersion: 1;
  id: FlowId;
  /** 服务端分配的乐观锁版本；Demo 本地自增 */
  version: number;
  meta: FlowMeta;
  variables: VariableDef[];
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: Viewport;
  settings: FlowSettings;
}

export interface FlowMeta {
  title: string;
  description?: string;
  tags: string[];
  ownerId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface FlowSettings {
  direction: 'TB' | 'LR';
  allowCycles: boolean;
  maxSteps: number;
  layout: {
    engine: 'd3-hierarchy';
    /** 同层节点间距 */
    nodeGap: number;
    /** 层与层之间的间距 */
    rankGap: number;
    /** 多个连通分量之间的间距 */
    componentGap: number;
  };
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
```

### 4.2 FlowNode

```ts
export type FlowNodeType =
  | 'start'
  | 'end'
  | 'task'
  | 'subflow'
  | 'logic-and'
  | 'logic-or'
  | 'logic-xor'
  | 'logic-not';

export interface FlowNode {
  id: NodeId;
  type: FlowNodeType;
  /** 顶层节点为绝对坐标；有 parentId 时为相对父节点的坐标 */
  position: { x: number; y: number };
  parentId?: NodeId;
  extent?: 'parent';
  width?: number;
  height?: number;
  data: FlowNodeData;
}

export interface FlowNodeData {
  label: string;
  description?: string;
  /** start 不需要；end 使用 final；其余节点必填 */
  execution?: NodeExecution;
  /** 仅 logic-* 节点 */
  gate?: GateConfig;
  /** 可选覆盖默认输出端口（task 常用） */
  outputs?: PortSpec[];
  /** 透传给 XState 的有限覆盖项 */
  machine?: MachineOverrides;
  ui?: NodeUi;
}

export interface NodeUi {
  color?: string;
  collapsed?: boolean;
  note?: string;
}
```

> 持久化前必须剥离 React Flow 的临时 UI 字段（`selected`、`dragging`、`measured` 等）。

### 4.3 节点执行模式

```ts
export type NodeExecution =
  | { kind: 'instant'; steps?: ActionStep[] }
  | { kind: 'invoke'; steps?: ActionStep[]; invoke: ActionStep; retry?: RetryPolicy }
  | { kind: 'wait'; steps?: ActionStep[]; wait: WaitSpec }
  | { kind: 'final'; outcome: 'success' | 'failure' };

export type WaitSpec =
  | { kind: 'event'; events: WaitEvent[]; timeoutMs?: number }
  | { kind: 'human'; prompt: string; assignee?: string; events: WaitEvent[]; timeoutMs?: number }
  | { kind: 'delay'; durationMs: number };

export interface WaitEvent {
  /** 全局唯一，编译为 XState 事件名；建议大写蛇形 */
  name: string;
  label?: string;
  assignTo?: string;
}

export interface RetryPolicy {
  maxAttempts: number;
  backoffMs: number;
  /** 指数退避倍率，默认 2 */
  factor?: number;
}
```

约束：

- 一个节点最多一个异步 `invoke`；多个同步步骤按 `steps` 顺序执行。
- `wait.kind = 'delay'` 时忽略 `events`。
- `wait.kind = 'human'` 由运行时创建审批记录并发送通知。
- `invoke.steps` 在 invoke 之前作为 entry actions 执行。

### 4.4 ActionStep

```ts
export type ActionType =
  | 'ai.complete'
  | 'ai.classify'
  | 'r2.putObject'
  | 'r2.getObject'
  | 'email.send'
  | 'http.request'
  | 'data.set'
  | 'data.template'
  | 'data.validate'
  | (string & {});

export interface ActionStep {
  id: string;
  type: ActionType;
  /** 由动作注册表的 Zod schema 校验 */
  config: Record<string, unknown>;
  /** 将写入值落到 context.vars 的目标路径（变量 key） */
  assignTo?: string;
  /**
   * 可选 JSONata，选取要写入的值。invoke 额外提供 `output`
   * （动作返回值）；instant 只有 `vars` / `meta`。
 * 仅用于 invoke 动作：留空时写入完整输出，填写后按其求值结果写入。
 * instant 步骤（data.set / data.template）不使用该字段。
   */
  valueFrom?: string;
  /** JSONata 布尔表达式；false 时跳过该步骤 */
  when?: string;
}
```

### 4.5 FlowEdge

```ts
export interface FlowEdge {
  id: EdgeId;
  source: NodeId;
  target: NodeId;
  /** 必须来自源节点声明的端口 */
  sourceHandle: string;
  /** 必须来自目标节点声明的端口 */
  targetHandle: string;
  data?: EdgeData;
  type?: 'default' | 'smoothstep' | 'straight';
}

export interface EdgeData {
  label?: string;
  /** JSONata；XOR 分支必需 */
  condition?: string;
  /** 同一 handle 多条出边时的求值顺序，数字小优先 */
  priority?: number;
  /** 暂时禁用；禁用边不参与编译 */
  disabled?: boolean;
}
```

### 4.6 变量与类型系统

```ts
export type ValueType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'object'
  | 'file'
  | 'any';

export interface VariableDef {
  key: string;
  type: ValueType;
  defaultValue?: unknown;
  description?: string;
  /** 密钥只存引用，真实值由 Worker Secret 提供 */
  secretRef?: string;
}

export interface PortSpec {
  id: string;
  label: string;
  type: ValueType;
  required?: boolean;
  description?: string;
}
```

类型可赋值规则：

| 源类型 → 目标类型 | 是否允许 |
| --- | --- |
| 任意 → `any` | 允许 |
| `any` → 具体类型 | 仅允许 `any` |
| `file` → `object` | 允许 |
| 同类型 | 允许 |
| 其余组合 | 拒绝 |

> `file` 在 context 中表示为 `{ key, mime, size, etag }`，不把二进制放进状态机上下文。

### 4.7 层级关系

```mermaid
flowchart TB
  Root["Flow Root (machine)"]
  S["start"]
  T["task"]
  Sub["subflow"]
  C1["child start"]
  C2["child task"]
  C3["child end"]
  E["end"]

  Root --> S
  S --> T
  T --> Sub
  Sub --> C1
  C1 --> C2
  C2 --> C3
  Sub --> E
```

规则：

- 顶层节点（无 `parentId`）构成根状态机。
- `parentId` 必须指向同文档中的 `subflow` 节点。
- 子节点坐标相对于父节点；移动父节点时子节点跟随。
- 允许递归嵌套：子流程内可以再有子流程。
- 禁止父子链成环。
- 跨边界连线禁止直达子节点；必须经过子流程节点的 `in` / `out` / `out:error` 端口。
- 子流程必须包含恰好一个直接子级 `start`，以及至少一个直接子级 `end`。

### 4.8 示例文档（节选）

```json
{
  "schemaVersion": 1,
  "id": "flow_demo",
  "version": 3,
  "meta": {
    "title": "内容生成与审核",
    "tags": ["demo", "content"],
    "createdAt": 1764614400000,
    "updatedAt": 1764618000000
  },
  "variables": [
    { "key": "topic", "type": "string" },
    { "key": "draft", "type": "string" }
  ],
  "nodes": [
    {
      "id": "start",
      "type": "start",
      "position": { "x": 0, "y": 0 },
      "data": { "label": "开始" }
    },
    {
      "id": "draft",
      "type": "task",
      "position": { "x": 0, "y": 120 },
      "data": {
        "label": "生成草稿",
        "execution": {
          "kind": "invoke",
          "invoke": {
            "id": "s1",
            "type": "ai.complete",
            "config": {
              "model": "@cf/meta/llama-3.1-8b-instruct",
              "prompt": "为主题 {{ vars.topic }} 写一段 100 字介绍"
            },
            "assignTo": "draft"
          },
          "retry": { "maxAttempts": 2, "backoffMs": 1000 }
        }
      }
    },
    {
      "id": "check",
      "type": "logic-xor",
      "position": { "x": 0, "y": 260 },
      "data": { "label": "质量判断" }
    },
    {
      "id": "publish",
      "type": "task",
      "position": { "x": 220, "y": 400 },
      "data": {
        "label": "发布",
        "execution": {
          "kind": "invoke",
          "invoke": {
            "id": "s1",
            "type": "email.send",
            "config": { "to": "reviewer@example.com", "subject": "新草稿", "text": "{{ vars.draft }}" }
          }
        }
      }
    },
    {
      "id": "end",
      "type": "end",
      "position": { "x": 0, "y": 540 },
      "data": {
        "label": "结束",
        "execution": { "kind": "final", "outcome": "success" }
      }
    }
  ],
  "edges": [
    { "id": "e1", "source": "start", "target": "draft", "sourceHandle": "out", "targetHandle": "in" },
    { "id": "e2", "source": "draft", "target": "check", "sourceHandle": "out", "targetHandle": "in" },
    {
      "id": "e3",
      "source": "check",
      "target": "publish",
      "sourceHandle": "out:branch:pass",
      "targetHandle": "in",
      "data": { "condition": "$contains(vars.draft, '。')", "priority": 0 }
    },
    {
      "id": "e4",
      "source": "check",
      "target": "end",
      "sourceHandle": "out:else",
      "targetHandle": "in",
      "data": { "priority": 1 }
    },
    { "id": "e5", "source": "publish", "target": "end", "sourceHandle": "out", "targetHandle": "in" }
  ],
  "viewport": { "x": 0, "y": 0, "zoom": 1 },
  "settings": {
    "direction": "TB",
    "allowCycles": false,
    "maxSteps": 1000,
    "layout": { "engine": "d3-hierarchy", "nodeGap": 40, "rankGap": 80, "componentGap": 120 }
  }
}
```

## 5. 节点与端口规范

### 5.1 节点类型

| 类型 | 作用 | 执行模式 | 编译结果 |
| --- | --- | --- | --- |
| `start` | 流程入口 | 固定 | `always` 转移到下游 |
| `end` | 流程结束 | `final` | `type: 'final'`，entry 时写入 outcome |
| `task` | 普通任务 | `instant` / `invoke` / `wait` | entry / invoke / on / after |
| `subflow` | 子流程容器 | 固定 | 复合状态，`initial` 指向子 start |
| `logic-and` | 全部条件为真 | 固定 | 生成组合 guard 的 `always` |
| `logic-or` | 任一条件为真 | 固定 | 生成组合 guard 的 `always` |
| `logic-not` | 条件取反 | 固定 | 生成取反 guard 的 `always` |
| `logic-xor` | 多路互斥选择 | 固定 | 按优先级排列的条件 `always` |

### 5.2 端口命名

| 端口 ID | 含义 |
| --- | --- |
| `in` | 唯一输入端口 |
| `out` | 正常完成 / 默认输出 |
| `out:error` | 错误分支 |
| `out:timeout` | 超时分支 |
| `out:true` / `out:false` | 逻辑节点布尔结果 |
| `out:else` | XOR 兜底分支 |
| `out:branch:<branchKey>` | XOR 具名分支，`branchKey` 匹配 `^[A-Za-z][A-Za-z0-9_-]{0,31}$` |
| `out:event:<EVENT_NAME>` | wait 节点的外部事件分支 |

### 5.3 端口契约

| 节点类型 | 输入 | 输出 |
| --- | --- | --- |
| `start` | 无 | `out: any` |
| `end` | `in: any` | 无 |
| `task` | `in: any` | `out`（类型取 `data.outputs[0]`，默认 `any`）、`out:error: object`；wait 模式额外有 `out:event:*`、`out:timeout` |
| `subflow` | `in: any` | `out: any`、`out:error: object` |
| `logic-and/or/not` | `in: any`（控制边） | `out:true: boolean`、`out:false: boolean` |
| `logic-xor` | `in: any`（控制边） | `out:branch:*: any`、`out:else: any` |

端口由 `getHandles(node)` 纯函数推导，不额外持久化，避免文档与代码契约漂移。

### 5.4 节点默认尺寸

| 类型 | 最小宽 | 最小高 | 说明 |
| --- | --- | --- | --- |
| 普通节点 | 180 | 64 | 可手动 resize |
| subflow | 280 | 160 | 随子节点自动扩展 |
| 逻辑节点 | 120 | 56 | 菱形/紧凑样式 |
| start / end | 80 | 40 | 胶囊形 |

## 6. 编辑器功能

### 6.1 画布

- 使用 `@xyflow/react` 的 `ReactFlow`，外层 `ReactFlowProvider`。
- 支持平移、缩放、框选、多选、吸附对齐、网格背景、MiniMap、Controls。
- 受控模式：节点、连线、viewport 全部来自 editor store，确保撤销重做与持久化一致。
- 连线默认 `smoothstep`，运行中激活的边使用动画样式。
- 画布空白处双击打开节点面板；右键空白处打开「粘贴 / 自动布局 / 导入」。
- 工具栏区分两种起点：
  - 「新建空白流程」（`createBlankDocument`）：只有一个 `start` 节点。
  - 「加载演示流程」（`createDemoDocument`）：高分直接发布 → 邮件；低分直接不通过 → 站内通知；中间分进入人工复核，通过走发布+邮件、驳回走站内通知；通知分支经 OR 合并后按 `approved` 决定成功/失败。同时覆盖 fork/AND join、XOR、子流程、等待事件、Demo 动作与变量。
  - 标题旁显示 `DEMO` / `空白` / `流程` 徽标。

### 6.2 节点 CRUD

| 操作 | 入口 | 行为 |
| --- | --- | --- |
| 创建 | 左侧 Palette、双击画布、`+` 按钮、端口拖拽 | 插入节点并选中；默认类型 `task` |
| 读取 | 选中节点 | 右侧 Inspector 展示标签、执行模式、动作、变量、端口 |
| 更新 | Inspector / 双击标题 / 拖拽 | 实时更新 store，参与撤销栈 |
| 删除 | Delete、右键菜单、节点工具栏 | 同时删除相连边；子流程删除整棵子树，删除前确认 |
| 复制 | Ctrl/Cmd+C、工具栏 | 复制节点及其内部边；跨层级复制时保留相对结构 |
| 粘贴 | Ctrl/Cmd+V | 偏移 24px 粘贴；ID 重新生成 |
| 复制为副本 | 工具栏「复制」 | 复制子树并自动布局到右侧 |

### 6.3 从 Handle 新建下一级节点

这是核心交互，必须支持两种「下一级」：

1. **下游节点（默认）**
   - 从 `out` 类端口按下并拖动，出现连接线和「松手创建节点」提示。
   - 在空白画布松手：记录 `screenToFlowPosition`，打开节点类型选择器；选择后创建节点、自动连接到当前端口、自动选中并聚焦标题输入。
   - 在已有节点上松手：直接连接（若校验通过），不创建新节点。
   - 从 `out:true` / `out:false` 拖拽时，选择器默认过滤为可接收 `boolean` 的节点；从 `out:branch:*` / `out` 拖拽时过滤为可接收 `any` 的节点。
2. **子节点（Alt/Option + 拖拽，或节点菜单「添加子节点」）**
   - 若当前节点不是 `subflow`，先提示「转换为子流程」；确认后把节点转为容器，并在其内部创建 `start`、`end` 与子节点。
   - 若当前节点已是 `subflow`，直接在子流程内创建节点，并连接到内部 `start`（子节点成为第一级子状态）。
3. **节点上的 `+` 快捷按钮**
   - 悬停节点时在右侧/底部显示 `+`，点击直接在布局方向的下游创建一个 `task` 并连线。
4. **拖拽预览**
   - 拖动过程中显示目标节点高亮与端口类型提示；非法目标显示红色与原因。

### 6.4 嵌套与子流程

- 只有 `subflow` 节点可以成为 `parentId`。
- **转入容器**：拖动节点悬停在 `subflow` 上，容器高亮；松手后将节点 `parentId` 设为该子流程，坐标转换为相对坐标；若拖入的是 `task`，先询问是否转换为 `subflow`。
- **移出容器**：拖动到容器外并松手；坐标转换为父级坐标；若容器内不再有节点，保留空容器或提示删除。
- **框选建组**：选中多个同级节点 →「创建子流程」；自动生成内部 `start` / `end`，原节点移入，外部入边改接子流程 `in`，外部出边改接子流程 `out`。
- **解组**：子流程节点菜单「解组」；子节点提升到父级并保持绝对位置，内部 `start` / `end` 删除，外部边重连。

> M2 已实现：子流程创建（含内部 `start` / `end`）、拖入/拖出、折叠、解组、`d3.hierarchy` 自动布局。框选建组、拖到普通节点自动转换为 subflow、外部边自动重连延后到 M3 前后实现。
- **折叠**：`ui.collapsed = true` 时隐藏后代节点与内部边，只显示摘要（节点数、运行状态）；编译不受影响。
- **父节点尺寸**：选中子流程时显示 `NodeResizer`；子节点超出时自动 `expandParent` 扩展父节点。
- **阻止非法嵌套**：父子链成环、跨层级拖动、把 `start`/`end` 拖入另一个流程等操作必须被拒绝并提示。

### 6.5 连线 CRUD

- 从源端口拖到目标端口创建；`isValidConnection` 实时校验。
- 点击连线选中，`Delete` 删除；自定义边在 hover 时显示删除按钮和标签。
- 双击边编辑标签；XOR 分支边必须填写 `condition`，Inspector 提供 JSONata 输入与校验。
- 支持边 `disabled` 开关：禁用后不参与编译，但仍保留在画布上。
- 同一对节点、同一对端口之间禁止重复连线。

### 6.6 自动布局（d3.hierarchy）

- 引擎：`d3-hierarchy`，使用 `d3.hierarchy()` 构建布局树，再用 `d3.tree()` 计算 tidy tree 坐标；不使用 ELK / dagre。
- 方向：`TB` / `LR`，来自 `settings.direction`。TB 时 `(tree.x, tree.y)` 直接映射为 `(x, y)`；LR 时交换为 `(tree.y, tree.x)`。
- 核心问题：流程图是 DAG（可能含环），而 `d3.hierarchy` 只处理树。布局前必须构造一棵**布局树**，步骤如下：
  1. **先子后父**：按 `parentId` 递归处理嵌套子流程，先布局最内层，得到子节点相对坐标和容器包围盒；容器尺寸作为上一层节点的尺寸参与布局。
  2. **计算 rank**：在当前流程层级内用 Kahn 拓扑排序求最长路径 rank；遇到环时断开回边，被断开的边只参与渲染，不进入布局树。
  3. **选择主父节点**：每个非根节点只保留一个主父边，优先选择 rank 最小的前驱；平级时按边 `priority`、`edge.id`、源节点 ID 排序。其余入边作为 cross edge，不进入布局树。
  4. **构建层级**：由虚拟根 → `start` → 主父链构造 `LayoutNode` 树，调用 `d3.hierarchy()`。
  5. **计算坐标**：`d3.tree().nodeSize([1, 1]).separation(...)`，`separation` 返回「两个节点各自半径 + `nodeGap`」，即按**节点自身实测尺寸**而非层内最大尺寸计算间距。深度方向不用 `d3.tree` 的 unit depth，而是用 **DAG rank（最长路径）** 作为层索引，按每层最大交叉轴尺寸累加 offset（`Σ 层高 + rankGap`）。这样多父节点汇合时会落在所有前驱之后，不会因为主父较浅而与上游同层；同时避免大 subflow 把整层兄弟间距撑大。
  - 节点尺寸优先取 `node.width/height`，其次 `node.measured`（React Flow 上报的真实 DOM 尺寸），最后回退到按类型定义的默认值（`start/end` 64、`task` 72、逻辑节点 96、`subflow` 320×240）。逻辑节点默认高度需覆盖 true/false 分支 footer，否则会出现与下游节点重叠。
  6. **处理合并与交叉**：cross edge 不参与重叠消解，允许交叉；如需更整洁，可对同一 rank 的 merge 节点做一次横向平移后处理。
  7. **连通分量**：多个连通分量分别布局后装箱排列，分量间留 `componentGap`。
- 确定性：主父选择、子节点顺序均使用稳定的 `priority → edge.id → node.id` 排序，保证同一份文档得到相同布局。
- 手动布局优先：只有用户显式点击「自动布局」或开启「新建节点后自动布局」时才重排；手动拖拽的位置始终持久化。
- M2 先在主线程同步执行并一次性提交节点位置；M7 再迁移到 Web Worker，避免大图阻塞 UI。
- 布局回归测试固化在 `src/common/layout/d3Hierarchy.test.ts`：逻辑节点与下游节点间距 ≥ `rankGap`、大 subflow 不撑大兄弟间距、嵌套子节点不越出父容器；由 `pnpm test`（Vitest）执行。
- 动画可关闭，遵循 `prefers-reduced-motion`。
- 取舍：`d3.hierarchy` 擅长树形分层，速度快、依赖小；对复杂 DAG 的跨边不做正交路由，边可能交叉。若后续需要更强的层次布局或边路由，应新增独立能力，而不是替换领域模型。

```ts
import { hierarchy, tree } from 'd3-hierarchy';

interface LayoutNode {
  id: string;
  width: number;
  height: number;
  children?: LayoutNode[];
}

const siblingSize = (n: LayoutNode) => (direction === 'LR' ? n.height : n.width);

const root = hierarchy<LayoutNode>(layoutTree);
const points = tree<LayoutNode>()
  .nodeSize([1, 1])
  .separation((a, b) => {
    const gap = a.parent === b.parent ? nodeGap : nodeGap * 1.15;
    return siblingSize(a.data) / 2 + siblingSize(b.data) / 2 + gap;
  })(root);

// 深度方向：按每层最大交叉轴尺寸 + rankGap 累加得到 offset
// TB: { x: point.x, y: depthOffset(depth) }
// LR: { x: depthOffset(depth), y: point.x }
```

### 6.7 撤销 / 重做与剪贴板

- 编辑器 store 使用 XState actor；撤销/重做通过基于 XState context 的文档快照历史实现（历史深度 100，拖拽/输入合并窗口 300ms）。
- 撤销栈只记录领域数据（nodes/edges/variables/meta），不记录 viewport 临时缩放和选中态。
- 剪贴板使用应用内内存 + `navigator.clipboard` 文本（`.flow-fragment.json`），支持跨标签页粘贴。
- 粘贴时重写所有节点 ID、边 ID、`parentId`、XOR 分支键，避免冲突。

### 6.8 快捷键

| 快捷键 | 行为 |
| --- | --- |
| `Ctrl/Cmd + Z` | 撤销 |
| `Ctrl/Cmd + Shift + Z` / `Ctrl + Y` | 重做 |
| `Ctrl/Cmd + C / V / D` | 复制 / 粘贴 / 副本 |
| `Delete` / `Backspace` | 删除选中 |
| `Ctrl/Cmd + A` | 全选 |
| `Ctrl/Cmd + S` | 立即保存 |
| `Ctrl/Cmd + Enter` | 运行流程 |
| `F` | 适应视图 |
| `L` | 自动布局 |
| `Shift + 拖动` | 框选 |
| `Space + 拖动` | 平移画布 |
| `Esc` | 取消连接 / 关闭面板 |

### 6.9 运行与校验面板

- 底部 Dock 提供两个 Tab：
  - **校验**：按错误/警告分组，点击定位到节点或边。
  - **运行**：输入变量、启动/取消、事件时间线、当前状态高亮、审批操作。
- 画布节点在运行时显示状态环：`running`、`waiting`、`succeeded`、`failed`、`skipped`。
- 运行中的边显示流动动画；走过的路径保留高亮，可一键清除。
- 画布高亮所有经过的节点（含父容器与内部状态）：经过节点统一使用 emerald 双层边框（border + ring），当前叶子节点额外显示 glow 与闪烁点；运行完成后保留路径，重新运行、重置流程或点击停止时清除。
- RunPanel 的停止操作会终止 actor、清空画布高亮，并显示「已停止」状态与「运行已停止」日志。
- 运行出错时高亮出错节点：invoke 失败会把 `meta.errorNodeId` 写入 context，画布用红色边框/指示点标记；RunPanel 状态显示为失败。
- 除 `start` / `end` / 逻辑节点外，Inspector 用 Tabs 承载「跳过执行 / 重试 / 执行条件」（`NodeOptionsTabs`）：跳过（`ui.skip`）对 task/subflow 生效，重试与执行条件仅 invoke 动作可用。跳过时节点作为占位直接通过，不执行动作、等待或子流程，并跳过其动作校验；目标依次取 `out` → `out:timeout` → 首条出边；画布显示「已跳过」。
- 运行面板打开即进入只读模式：工具栏（标题、撤销/重做、新建、布局、删除、模板重置）、画布拖拽/连线/重连/删除键、节点内联按钮与子流程缩放、Inspector 表单全部锁定，并显示「运行中已锁定」提示；仍可选择节点查看属性。
- 关闭 RunPanel 会解除锁定并发送 `RUN_CLEAR` 清除 active/visited/error 高亮；本地运行会同时停止 actor，云端运行保持运行（轮询暂停，重新打开面板后恢复）。
- RunPanel 右侧展示「运行时变量」：实时 `context.vars` 的 key、类型与实际值（本地订阅 / 云端轮询同步），无需在 Inspector 中查看。值为 `FileRef`（含嵌套在对象/数组中的文件）时，图片显示缩略图，其他文件显示文件名、大小与下载链接。

### 6.10 变量查看与表达式辅助

- Inspector 没有选中元素时显示变量面板：声明变量与节点输出引用（可直接插入到表达式）；最近一次运行的 `context.vars` 实际值改为在 RunPanel 的「运行时变量」中查看。
- 同一空状态提供「流程信息」：直接编辑 `meta.description` 与 `meta.tags`（回车/逗号添加标签，点击 × 删除），通过 `META_UPDATE` 进入文档、撤销栈与持久化。
- 声明变量支持增删改：key、类型（`string/number/boolean/object/file/any`）、默认值、描述；通过 `VARIABLES_SET` 写入文档并参与持久化/撤销。
- 运行时 vars 来自 editor context 的 `lastRun` 快照，不写入文档、不进入撤销栈、不参与持久化；重新运行时清空，重置流程时清空。
- 运行面板提供「运行变量」覆盖区：启动前可改本次运行的初始值，`compileFlow` 的 `initialVars` 会覆盖声明变量的默认值。`file` 类型变量提供文件选择器：云端上传到 `POST /api/flows/:id/assets`（存入 `flows/<flowId>/assets/`），Demo 模式读取为 data URL。
- 所有变量/表达式输入统一使用 `VarsInput`（`src/client/components/canvas/VarsInput.tsx`）：输入框右侧 Popover 列出声明变量、节点输出与常用 JSONata 语法（表达式模式可插入；模板模式作为参考），并提供 JSONata 文档链接。
- 「输出写入 vars」与「取值表达式」并排在一个 grid 中，复用于 `instant` 步骤与 `invoke` 动作（`AssignmentFields`）；前者为 key 模式（插入变量 key），后者为 expression 模式（插入 `vars.x`）。
- 选中节点时 Inspector 提供「输出结构」Accordion（`NodeOutputSection`）：invoke 按动作类型展示大致字段（有运行时值则展示真实结构），instant / wait 展示写入路径与事件载荷。
- 任务节点的 Inspector 提供「写入变量」：`instant` 节点可增删 `data.set` / `data.template` 步骤并配置 `assignTo`；`data.set` 的写入值支持 JSON / 纯文本 / `{{ vars.x }}` JSONata（保留类型），`data.template` 支持任意文本并用 `{{ vars.x }}` 插值。`invoke` 节点可配置输出写入路径 `assignTo` 与可选的 `valueFrom`（可访问 `output` / `vars` / `meta`）。
- ExpressionEditor 的「变量」按钮打开同一变量面板浮层；点击条目会把 `vars.key` 或 `vars["node-id"]` 插入到光标处。
- 带连字符的键统一使用括号字符串写法，避免 `-` 被解析成减号。

### 6.11 移动端布局

- 以屏幕宽度判断：`max-width: 1023px`（与桌面 Inspector 的 `lg` 断点一致）视为移动端。
- 移动端隐藏桌面 Inspector，改为底部 **shadcn Drawer**（`side="bottom"`，非模态）：
  - 使用 shadcn Tabs 将「属性」与「运行」合并到同一个抽屉；
  - 抽屉最大高度为可视高度的 `40%`（`--app-drawer`，回退 `40vh`），内容区域不超出，超出部分内部滚动；
  - 顶部保留关闭按钮；底部固定一个「属性 / 运行」圆形入口，运行中显示绿点状态。
- 「属性」页复用 `InspectorContent`；「运行」页复用 `RunPanel variant="embedded"`，未运行时显示启动按钮。
- 从工具栏启动运行、或从运行历史打开某个 run 时，自动打开抽屉并切到「运行」页。
- 非模态抽屉不阻止画布交互：抽屉打开时仍可选择节点/边，属性面板会实时更新。
- 抽屉关闭后运行面板保持挂载（`keepMounted`），云端轮询与运行状态不会因切换 Tab 或关闭抽屉而丢失。
- 移动端视口由 `visualViewport` 驱动（`--app-height` / `--app-top` / `--app-drawer`）：键盘弹出时编辑器、抽屉与浮层同步收缩，页面本身固定在可视视口内，不能因焦点或手势被滚动出屏幕。
- `viewport` meta 开启 `interactive-widget=resizes-content`；移动端输入框强制 16px，避免 iOS 聚焦时自动缩放撑开布局。

## 7. 连接与文档校验

### 7.1 校验分层

1. **连接时校验**：`isValidConnection(connection)`，只做局部、快速检查，避免阻塞拖拽。
2. **文档校验**：`validateFlow(doc)`，在保存前、编译前、手动刷新时执行，返回诊断列表。
3. **编译期校验**：`compileFlow()` 内部复用文档校验；存在 `error` 级诊断时拒绝编译。

### 7.2 结构规则

| 规则 | 级别 | 说明 |
| --- | --- | --- |
| 根流程恰好一个 `start` | error | `start` 必须无 `parentId` |
| 每个子流程恰好一个直接子级 `start` | error | 子流程入口 |
| 每个子流程至少一个直接子级 `end` | error | 子流程出口 |
| `start` 禁止有入边 | error | 含跨边界 |
| `end` 禁止有出边 | error | 含跨边界 |
| 禁止自环 | error | `source === target` |
| 禁止跨父级边界连线 | error | 子节点与外部节点不得直接相连 |
| `parentId` 必须指向 `subflow` | error | 且不能指向自身或后代 |
| 根流程至少一个 `end` | warning | 没有终点时编译为隐式 final |
| 非 `end` 节点无出边 | warning | 视为终点，UI 标记「未连接」 |

### 7.3 类型规则

- 边的 `sourceHandle` 必须存在于源节点 `getHandles()` 返回值中。
- 边的 `targetHandle` 必须存在于目标节点 `getHandles()` 返回值中。
- 源端口类型必须可赋值给目标端口类型（见 4.6）。
- `logic-*` 的控制输入只接受任意类型，但其运算结果只由 `gate.operands` 决定；下游 `out:true/false` 只允许连接到接受 `boolean` 或 `any` 的输入。
- 禁止把 `start.out` 连到 `end.in` 以外的「无输入」节点（当前仅 `start` 无输入）。

### 7.4 扇入 / 扇出规则

| 源节点 / 端口 | 最大出边 | 说明 |
| --- | --- | --- |
| `start.out` | 无限；除最多 1 条无条件兜底外，其余必须带 `condition` | 编译为按优先级排序的 `always` |
| `task.out` | 无限；除最多 1 条无条件兜底外，其余必须带 `condition` | 编译为按优先级排序的 `always` |
| `task.out:error` | 1 | 单一错误处理 |
| `task.out:timeout` | 1 | 单一超时处理 |
| `task.out:event:*` | 1 | 每个事件一个分支 |
| `subflow.out` | 1 | 对应 `onDone` |
| `subflow.out:error` | 1 | 子流程失败 |
| 逻辑 `out:true` / `out:false` | 各 1 | 避免语义歧义 |
| XOR `out:branch:*` / `out:else` | 各 1 | 每个分支一个目标 |
| `end.*` | 0 | 终点 |

| 目标节点 | 最大入边 | 说明 |
| --- | --- | --- |
| `start` | 0 | 入口 |
| `logic-and` / `logic-or` | 无限制 | 多入边作为 fork/join 的 join 点；无 operands 时只做汇合 |
| `logic-not` / `logic-xor` | 1 | 单控制入口 |
| `task` / `subflow` / `end` | 无限制 | 多条入边即状态机中的多条转移（merge） |

> M3 起 `task.out` 已放开多条出边：连接时若已有无条件出边会提示先补条件，避免产生歧义分支。

### 7.5 逻辑节点规则

- `logic-and` / `logic-or`：`gate.operands` 至少 2 条。
- `logic-not`：`gate.operands` 恰好 1 条。
- `logic-xor`：至少 2 条带 `condition` 的分支，且必须有 `out:else`。
- 同一 XOR 节点的分支 `condition` 不得完全相同；`priority` 必须唯一或可稳定排序。
- `condition` 必须是合法表达式（同步 JSONata 子集）且返回 boolean。
- 逻辑节点不得有 `execution` 或 `actions`。

### 7.6 循环规则

- `settings.allowCycles = false` 时，任何环都是 error。
- 允许环时，每个环必须至少包含一个「阻塞型」节点：`wait`、带 `invoke` 的 `task`、`wait.kind = 'delay'`。
- 禁止仅由 `instant` 节点组成的环，否则 `always` 会无限执行。
- 编译期对自动转移环做静态检测；运行时 `maxSteps` 作为兜底。

### 7.7 `isValidConnection` 流程

```ts
export interface ValidationResult {
  ok: boolean;
  diagnostics: Diagnostic[];
}

function isValidConnection(conn: Connection, doc: FlowDocument): ValidationResult {
  const source = findNode(doc, conn.source);
  const target = findNode(doc, conn.target);
  if (!source || !target) return fail('E_NODE_MISSING');

  const sourcePort = getHandles(source).find((h) => h.id === conn.sourceHandle);
  const targetPort = getHandles(target).find((h) => h.id === conn.targetHandle);
  if (!sourcePort || !targetPort) return fail('E_HANDLE_UNKNOWN');
  if (sourcePort.kind !== 'source' || targetPort.kind !== 'target') return fail('E_HANDLE_DIRECTION');

  if (source.id === target.id) return fail('E_SELF_LOOP');
  if (isAncestor(source, target) || isAncestor(target, source)) return fail('E_CROSS_BOUNDARY');
  if (source.parentId !== target.parentId) return fail('E_CROSS_BOUNDARY');
  if (!isAssignable(sourcePort.type, targetPort.type)) return fail('E_PORT_TYPE');

  // 结构规则：start 入边、end 出边、逻辑节点入边数、出边数等
  return checkStructuralRules(conn, doc);
}
```

UI 行为：

- 非法连接在拖拽过程中即显示红色和原因 Tooltip。
- 松手时不创建边，并在底部 toast 显示具体诊断。
- 批量粘贴/导入后执行完整 `validateFlow`，错误节点打上红色角标。

### 7.8 诊断码

```ts
export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  nodeId?: string;
  edgeId?: string;
  /** 可选的修复建议 */
  fix?: string;
}
```

| Code | 级别 | 含义 |
| --- | --- | --- |
| `E_START_MISSING` | error | 缺少 start |
| `E_START_MULTIPLE` | error | 多个根 start |
| `E_START_INCOMING` | error | start 有入边 |
| `E_END_OUTGOING` | error | end 有出边 |
| `E_PARENT_INVALID` | error | parentId 非法 |
| `E_PARENT_CYCLE` | error | 父子链成环 |
| `E_CROSS_BOUNDARY` | error | 跨边界连线 |
| `E_SUBFLOW_START` | error | 子流程 start 数量错误 |
| `E_SUBFLOW_END` | error | 子流程缺少 end |
| `E_HANDLE_UNKNOWN` | error | 端口不存在 |
| `E_PORT_TYPE` | error | 端口类型不兼容 |
| `E_FANIN_LOGIC` | error | `logic-not` / `logic-xor` 入边过多 |
| `E_FANOUT_AMBIGUOUS` | error | 多条无条件出边，但没有形成合法 fork/join |
| `E_JOIN_UNSUPPORTED` | error | AND 多入边没有对应的 fork 区域（OR 可作为合并点） |
| `E_XOR_CONDITION_MISSING` | error | XOR 分支缺少条件 |
| `E_XOR_ELSE_MISSING` | error | XOR 缺少 else |
| `E_XOR_CONDITION_DUPLICATE` | error | XOR 条件重复 |
| `E_CYCLE_NO_BLOCKER` | error | 无阻塞节点的环 |
| `E_VAR_COLLISION` | error | 变量名与节点输出名冲突 |
| `E_ACTION_CONFIG` | error | 动作配置不合法 |
| `E_EXPRESSION_INVALID` | error | JSONata 解析失败 |
| `W_UNCONNECTED_OUTPUT` | warning | 输出端口未连接 |
| `W_EMPTY_LABEL` | warning | 节点缺少标签 |
| `W_LARGE_FLOW` | warning | 节点/边数量接近上限 |

## 8. 逻辑节点语义

### 8.1 定位

逻辑节点有两种工作方式：

1. **条件组合器**：只有 1 条入边时，读取 context 中的变量或上游产物，计算 `gate.operands`，再从 `true` / `false`（或 XOR 分支）继续。
2. **fork/join 汇合点**：AND/OR 节点有多条入边时，作为 join 使用。一个节点的多条**无条件** `out` 出边视为 fork；AND join 会等所有分支完成后再继续，OR join 任一分支完成即继续。

   - **AND join 必须有对应的 fork 区域**，否则报 `E_JOIN_UNSUPPORTED`。
   - **OR 多入边允许没有 fork**，作为互斥分支的合并点：任意入边到达即继续。

当前 fork/join 会编译为 **XState `parallel` 状态**：

- **AND join**：所有分支并发运行；每个分支到达区域内 final 后，parallel 状态通过 `onDone` 进入 join。
- **OR join**：所有分支并发启动；第一个完成的分支直接转移到 join，其余分支被取消（first-wins）。
- 分支必须是**同一层级内的线性 `out` 链**，且全部汇合到同一个 AND/OR 节点。
- 等待节点（human / event）的事件/超时出口不能直接放在 fork 分支里；需要并发等待时请用 subflow 封装，或改用单个等待节点的 `timeoutMs`。
- 嵌套 fork、分支共享节点、不同 join 汇合等复杂图形仍会报编译错误。

- `logic-not` / `logic-xor` 仍然只有 1 条入边。
- AND/OR 作为 join 时，`operands` 可以为空；非空时会在汇合后继续作为条件过滤。

### 8.2 and / or / not

```ts
export interface GateConfig {
  /** JSONata 布尔表达式，输入为 { vars, meta } */
  operands: string[];
}
```

| 节点 | 结果 |
| --- | --- |
| `logic-and` | 所有 operand 为 true |
| `logic-or` | 至少一个 operand 为 true |
| `logic-not` | 唯一 operand 取反 |

示例：

```json
{
  "type": "logic-and",
  "data": {
    "label": "是否可发布",
    "gate": {
      "operands": [
        "vars.score >= 0.8",
        "$exists(vars.draft) and $length(vars.draft) > 100"
      ]
    }
  }
}
```

### 8.3 xor

- `logic-xor` 不配置 operands；条件写在出边上。
- 出边按 `priority` 升序求值，第一个为 true 的分支执行；`out:else` 作为兜底。
- 同一时刻最多一条分支执行，符合「互斥选择」。
- 编译器不静态判断条件是否互斥；运行期按优先级短路，文档校验只要求条件非空且不重复。

```json
{
  "source": "check",
  "target": "publish",
  "sourceHandle": "out:branch:pass",
  "targetHandle": "in",
  "data": { "condition": "vars.score >= 0.8", "priority": 0 }
}
```

### 8.4 表达式上下文

表达式（同步 JSONata 子集，实现在 `src/common/expression`）的输入对象固定为：

```ts
{
  vars: Record<string, unknown>;   // 用户变量 + 节点输出
  meta: { runId: string; flowId: string; startedAt: number; step: number };
}
```

示例：`vars.draft != null and $length(vars.draft) > 100`。

- Inspector 的表达式编辑器提供语法高亮、当前流程变量与节点输出快捷插入、常用操作符，以及指向 JSONata 官方文档的链接。
- 表达式在保存时解析校验，编译时再次校验。
- 禁止访问 `$env`、网络、文件系统等宿主能力。
- 表达式超时（默认 50ms）或抛错视为求值失败，运行实例进入 `error` 分支。

### 8.5 编译结果

```ts
// MachineJSON 形式（由 machineFromJSON 注入 guard sources）
// logic-and / or / not
gate: {
  always: [
    { guard: { type: 'guard:gate:true' }, target: 'yesNode' },
    { target: 'noNode' }
  ]
}

// logic-xor
check: {
  always: [
    { guard: { type: 'guard:check:branch:pass' }, target: 'publish' },
    { guard: { type: 'guard:check:branch:revise' }, target: 'revise' },
    { target: 'end' } // out:else
  ]
}
```

```ts
// fork/join region（AND）：fork 进入 parallel；每个分支完成自己的 final 后 onDone
fork: { always: { target: '__fork_fork' } },
'__fork_fork': {
  type: 'parallel',
  states: {
    '__region_fork_0': {
      initial: 'a',
      states: { a: { /* ... */ }, '__done_fork_0': { type: 'final' } }
    },
    '__region_fork_1': {
      initial: 'b',
      states: { b: { /* ... */ }, '__done_fork_1': { type: 'final' } }
    }
  },
  onDone: { target: '#join' }
}

// OR join：分支尾部的 out 直接指向 join，首个完成的分支胜出
// a: { onDone: { target: '#join' } }
```

### 8.6 后续扩展

v1 已支持同层级线性分支的真正并发 fork/join（AND 等全部完成，OR 等首个完成）。仍需支持：

- 嵌套 fork、分支共享节点、不同 join 汇合。
- 分支内部包含 human/event 等待节点的图形（目前需用 subflow 封装）。
- 更细粒度的并发取消/超时策略。

## 9. XState 映射与编译

### 9.1 映射原则

1. **每个节点一个状态**（逻辑节点例外：也是状态，但只含 `always`）。
2. **每条边一条转移**，转移类型由源端口决定。
3. **子流程是复合状态**，子节点是嵌套 `states`。
4. **节点动作是 entry / invoke / on**，不把副作用写进转移条件。
5. **context 只存数据**，不存 React Flow UI 状态。
6. **编译确定性**：同一份 `FlowDocument` 永远产生同一份 config（包括 ID 和顺序）。

> 当前实现锁定 `xstate@6.0.0-beta.7` + `@xstate/react@7.0.0-beta.0`。编辑器 store 使用 v6 authoring API（`schemas`、transition function、`enq`）；编译器输出可序列化的 `MachineJSON`，运行时通过 `machineFromJSON(json, sources)` 注入 guards/actions/actors。所有 v6 API 差异收敛在 `src/common/compiler/xstate-adapter.ts` 与 `src/client/stores` 适配层。
> M3 实际实现：`compileFlow()` 先用 `validateFlow()` 拦截结构错误，再构建 v6 code config（内联 transition function 完成 guard 求值与 `vars` 赋值），用 `setup({ actors }).createMachine()` 实例化，最后用 `machineToJSON()` 导出。Demo 动作通过 `createAsyncLogic` 生成 mock actor；运行面板支持运行/停止/发送事件，并展示编译诊断。

`FlowDocument` 的节点字段与 XState 状态字段保持一一对应（`execution` → `entry/invoke/on/after`，`gate` → `always` + guard reference），边则通过源端口语义编译为转移。因此画布状态经 `toFlowDocument()` 序列化后即可直接用于编译；编辑器另提供「复制 XState 配置」与「下载 handlers 模板」两个导出能力。

### 9.2 节点 → 状态映射

| 节点 / 模式 | 生成的 XState 片段 |
| --- | --- |
| `start` | `start: { always: { target: 'downstream' } }` |
| `end` | `end: { type: 'final', entry: [{ type: 'assign:end:outcome' }] }` |
| `instant` | `state: { entry: [...], always: [...] }` |
| `invoke` | `state: { entry: [...], invoke: { id, src, input, onDone, onError } }` |
| `wait`（event/human） | `state: { entry: [...], on: { EVENT: ... }, after: { timeout: ... } }` |
| `wait`（delay） | `state: { entry: [...], after: { duration: ... } }` |
| `subflow` | `state: { initial: 'childStart', states: {...}, onDone: ... }` |
| `logic-*` | `state: { always: [guarded transitions] }` |

> v6 的代码侧编写使用 transition function：条件写在函数内，副作用通过 `enq` 入队；编译产物则使用 `MachineJSON` 中的 `guard` / `actions` 引用，由 `machineFromJSON` 注入实现。两种形式不要混用。

### 9.3 边 → 转移映射

| 源节点 / 端口 | 编译为 |
| --- | --- |
| `instant.out` | `always`（带 `condition` 时生成 guard reference） |
| `invoke.out` | `onDone`（带 `condition` 时生成 guard reference） |
| `invoke.out:error` | `onError` |
| `wait.out:event:<NAME>` | `on: { <NAME>: ... }` |
| `wait.out:timeout` | `after` |
| `wait`（delay）`out` | `after` |
| `subflow.out` | 复合状态的 `onDone` |
| `subflow.out:error` | 复合状态的 `onError` |
| `logic-and/or/not` `out:true/false` | `always` + 组合 guard reference / 取反 guard reference |
| `logic-xor` `out:branch:<key>` | `always` + 边 condition guard reference |
| `logic-xor` `out:else` | `always` 兜底（无 guard） |

### 9.4 编译算法

```ts
export interface CompileOptions {
  /** 动作注册表；缺少注册项时返回 E_ACTION_CONFIG */
  registry?: ActionRegistry;
  /** demo 允许 mock 动作；cloud 要求动作标记为可用 */
  mode?: 'demo' | 'cloud';
  /** 严格模式下把警告也视为失败 */
  strict?: boolean;
}

import type { AnyStateMachine, MachineJSON } from 'xstate';

/** 可序列化的 v6 定义；复杂表达式可退回 code config + machineToJSON */
export type MachineDefinition = MachineJSON;

export function compileFlow(
  doc: FlowDocument,
  options?: CompileOptions
): CompileResult;
```

步骤：

1. 执行 `validateFlow(doc)`；存在 error 时返回诊断并拒绝生成可执行 machine。
2. 按 `parentId` 构建树，根节点集合即根状态集合。
3. 建立 `nodeById`、`outgoingBySourceHandle`、`incomingByTarget` 索引。
4. 为每个节点生成状态骨架（start/end/task/subflow/logic）。
5. 为每个节点的出边生成转移，按 `priority`、再按 `edge.id` 稳定排序。
6. 为 `instant` / `invoke` 的同步步骤生成 `@xstate.assign` action 或自定义 action reference；为 invoke 生成 actor 与服务映射。
7. 为 wait 节点收集事件名并校验全局唯一；生成 `on` 与 `after`。
8. 为子流程设置 `initial` 为内部 start，递归编译子节点，收集 `end` 为 final。
9. 生成根 `initial`、`context` 初始值、内置错误状态。
10. 生成 `MachineJSON`；若存在无法数据化的表达式，则生成 v6 code config，并通过 `machineToJSON()` 导出并记录 `getMachineSerializationDiagnostics` 诊断。
11. 用 `machineFromJSON(definition, { guards, actions, actors, evaluators })` 或 `setup(...).createMachine(...)` 生成可执行 machine。
12. 返回 `{ definition, machine, bindings, diagnostics }`。

### 9.5 生成 ID 规范

| 类别 | 格式 | 示例 |
| --- | --- | --- |
| 状态 | 节点 ID | `draft` |
| guard | `guard:<nodeId>:<handle>` | `guard:check:branch:pass` |
| action | `action:<nodeId>:<stepId>` | `action:draft:s1` |
| actor | `actor:<nodeId>:<stepId>` | `actor:draft:s1` |
| assign | `assign:<nodeId>:<stepId>` | `assign:draft:s1` |

- 节点 ID 必须匹配 `^[A-Za-z][A-Za-z0-9_-]{0,63}$`。
- 保留前缀 `__` 供编译器使用：`__error`、`__timeout`、`__cancelled`。
- 节点 ID 在文档内唯一；子流程内也全局唯一，避免状态键冲突。

### 9.6 子流程映射

```ts
review: {
  initial: 'review_start',
  states: {
    review_start: { always: { target: 'collect' } },
    collect: {
      invoke: {
        id: 'actor:collect:s1',
        src: 'actor:collect:s1',
        input: ({ context }) => context.vars,
        onDone: ({ context, event }) => ({
          target: 'approved',
          context: { vars: { ...context.vars, collect: event.output } }
        }),
        onError: { target: 'failed' }
      }
    },
    approved: { type: 'final' },
    failed: {
      type: 'final',
      entry: ({ context }) => ({
        context: { meta: { ...context.meta, outcome: 'failure' } }
      })
    }
  },
  onDone: { target: 'publish' }
}
```

- 进入子流程：任何指向 `subflow.in` 的边直接以子流程状态为目标；XState 自动进入 `initial`。
- 离开子流程：`subflow.out` 编译为复合状态的 `onDone`。
- 多个内部 `end` 均标记为 `type: 'final'`，任意一个到达都会触发 `onDone`；如需区分结果，在 end 的 entry 中写入 `context.meta.outcome`，再在 `onDone` 后用 guard 分流。
- 内部错误：若无 `subflow.out:error`，向上冒泡到根 `__error`。

### 9.7 动作与 invoke 映射

```ts
// 同步步骤：v6 entry 函数返回 context patch
entry: ({ context }) => ({
  context: {
    vars: {
      ...context.vars,
      normalized: context.vars.raw
    }
  }
})

// 异步动作：invoke + onDone/onError 转移函数
invoke: {
  id: 'actor:draft:s1',
  src: 'actor:draft:s1',
  input: ({ context }) => ({ config: action.config, vars: context.vars }),
  onDone: ({ context, event }) => ({
    target: 'next',
    context: { vars: { ...context.vars, draft: event.output } }
  }),
  onError: ({ context, event }) => ({
    target: 'handle_error',
    context: { vars: { ...context.vars, error: event.error } }
  })
}
```

- `assignTo` 支持点路径：`result.text`、`items[0].id`；在 v6 中编译为 transition function 的 context patch。
- 未指定 `assignTo` 时默认写入 `vars[nodeId]`。
- 同步步骤的 `when` 在 transition function 中判断；不满足时返回 `undefined`，保留原值。
- 动作执行失败且未配置 `out:error` 时，转移到 `__error` 并记录错误。
- 导出为 `MachineJSON` 时，赋值使用 `@xstate.assign` 或带 evaluator 的自定义 action；无法数据化的复杂映射保留为 code config，并通过 `machineToJSON` 导出。

### 9.8 错误、超时与取消

- 每个 invoke 节点默认生成 `onError`：
  - 有 `out:error` 边 → 转到该目标。
  - 无 → 转到 `__error`。
- wait 节点配置 `timeoutMs` 时生成 `after`：
  - 有 `out:timeout` 边 → 转到该目标。
  - 无 → 转到 `__timeout`。
- 根机器增加 `CANCEL` 事件处理：转到 `__cancelled`，entry 中清理挂起 invoke。
- `__error` 状态下 entry 写入 `meta.error = event.error`，运行记录标记 `failed`。

### 9.9 编译输出示例

输入为 4.8 的文档，输出（省略部分）：

```ts
// 运行时展开后的形态；definition 则通过 machineToJSON(flowMachine) 获得。
export const flowMachine = setup({
  actors: {
    'actor:draft:s1': draftActor,
    'actor:publish:s1': publishActor
  }
}).createMachine({
  id: 'flow_demo',
  initial: 'start',
  context: {
    runId: '',
    flowId: 'flow_demo',
    vars: { topic: '', draft: '' },
    meta: { startedAt: 0, step: 0 }
  },
  states: {
    start: {
      always: { target: 'draft' }
    },
    draft: {
      invoke: {
        id: 'actor:draft:s1',
        src: 'actor:draft:s1',
        input: ({ context }) => ({ config: {}, vars: context.vars }),
        onDone: ({ context, event }) => ({
          target: 'check',
          context: { vars: { ...context.vars, draft: event.output } }
        }),
        onError: { target: '__error' }
      }
    },
    check: {
      always: ({ context }) =>
        Number(context.vars.score) >= 0.8
          ? { target: 'publish' }
          : { target: 'end' }
    },
    publish: {
      invoke: {
        id: 'actor:publish:s1',
        src: 'actor:publish:s1',
        input: ({ context }) => ({ config: {}, vars: context.vars }),
        onDone: { target: 'end' },
        onError: { target: '__error' }
      }
    },
    end: {
      type: 'final',
      entry: ({ context }) => ({
        context: { meta: { ...context.meta, outcome: 'success' } }
      })
    },
    __error: { type: 'final' },
    __timeout: { type: 'final' },
    __cancelled: { type: 'final' }
  }
});
```

配套的 `bindings`：

```ts
export interface CompileResult {
  /** 可序列化，用于导出/版本存储；无法数据化时为 null */
  definition: MachineJSON | null;
  /** 已注入 guards/actions/actors 的可执行机器 */
  machine: AnyStateMachine;
  bindings: {
    guards: string[];
    actions: string[];
    actors: string[];
  };
  diagnostics: Diagnostic[];
}
```

> v6 的 `machineFromJSON(definition, sources)` 负责把数据定义恢复为可执行机器；`machineToJSON(machine)` 负责反向导出。`definition` 中 guard/action/actor 以引用 ID 出现，实际实现通过 `sources` 注入。若某个动作无法用 JSON 表达，则保留 code config，并在导出时提示需要 evaluator。

### 9.10 有限覆盖

`node.data.machine` 只允许：

```ts
export interface MachineOverrides {
  entry?: string[];   // 已注册的全局 action id
  exit?: string[];
  meta?: Record<string, unknown>;
  tags?: string[];
}
```

禁止覆盖：

- 生成的 `always` / `on` / `invoke` / `onDone` / `onError`。
- 目标状态、guard 绑定。
- `initial` 与 `type: 'final'`。

这保证画布拓扑始终是行为事实来源。

### 9.11 编译不变量

- 不存在不可达状态（警告，不阻断）。
- 所有 `target` 必须指向已生成状态。
- 所有 guard/action/actor ID 必须存在于 bindings。
- 不超过 `settings.maxSteps` 的自动转移链（编译期静态估算，运行期再兜底）。
- 生成的 config 必须可被 `structuredClone`（无函数、无类实例）。

## 10. 动作系统

### 10.1 注册表接口

```ts
import type { z } from 'zod';

export interface ActionDefinition<C = unknown> {
  type: string;
  label: string;
  category: 'ai' | 'storage' | 'email' | 'http' | 'data' | 'human';
  schema: z.ZodType<C>;
  availability: 'demo' | 'cloud' | 'both';
  timeoutMs?: number;
  execute(ctx: ActionContext<C>): Promise<ActionOutput>;
}

export interface ActionContext<C> {
  config: C;
  vars: Record<string, unknown>;
  meta: { runId: string; flowId: string; nodeId: string; stepId: string };
  env: ActionEnv;
  signal: AbortSignal;
  secrets: Record<string, string>;
}

export interface ActionOutput {
  value: unknown;
  /** 大结果落到 R2 时返回引用 */
  artifact?: { key: string; mime: string; size: number };
}

export interface ActionEnv {
  ai?: Ai;
  r2?: R2Bucket;
  email?: SendEmail;
  fetch: typeof fetch;
}

export type ActionRegistry = Map<string, ActionDefinition>;
```

- 注册表在启动时构建：`ActionRegistry`，实现在 `src/common/actions`；内置动作 + 自定义注册项合并。
- 每个动作同时提供 Zod `schema`（校验）和 `fields` 元数据（Inspector 表单），避免运行时依赖 `zod-to-json-schema`。
- 未注册的 `type`、可用性不匹配、配置非法都会在编译前报 `E_ACTION_CONFIG`；未注册动作在 Demo 中同样拒绝执行。
- Inspector 的「执行模式」支持 `instant / invoke / wait`；`invoke` 提供动作选择、配置字段、输出写入、`when` 与重试策略，`wait` 支持事件/人工/延时。
- `instant` 的「+」提供步骤类型菜单：`data.set`（设置变量）和 `data.template`（模板字符串）。
- `invoke` 动作选择器只列出异步动作；`data.set` / `data.template` / `data.validate` 等同步动作只能用于 `instant` 步骤。

### 10.2 内置动作

| 类型 | 类别 | 可用性 | 主要输出 | 说明 |
| --- | --- | --- | --- | --- |
| `ai.complete` | AI | cloud / demo(mock) | `{ text, usage }` | Workers AI 或 AI Gateway 文本生成 |
| `ai.classify` | AI | cloud / demo(mock) | `{ label, score }` | 分类/情感等 |
| `r2.putObject` | storage | both（cloud 真实 / demo 内存 mock） | `FileRef` | 从文件变量（`source`）或文本 `body` 写入；key 支持模板，默认归入 `flows/<flowId>/` |
| `r2.getObject` | storage | both（cloud 真实 / demo 内存 mock） | `{ key, filename, mime, size, url, file, body? }` | 按 key 或文件变量读取；文本类型额外返回 `body`，二进制返回 `file` 引用 |
| `email.send` | email | cloud / demo(mock) | `{ ok, to, from, messageId }` | 支持 HTML 正文；`images` 把名称映射为 R2 文件并以 `{{ images.name }}` 插入 |
| `http.request` | http | cloud(real) / demo(mock) | `{ status, headers, body }` / `{ status, headers, key?, file }` | Cloud 发真实请求：可配 headers/body、超时；文本 1MB；`responseType=file` 时返回 `FileRef`，落盘时额外输出 `key` |
| `data.set` | data | both | 写入的值 | 字面量、纯文本，或 `{{ vars.x }}` JSONata（保留类型） |
| `data.template` | data | both | 渲染后的字符串 | 任意文本，`{{ vars.x }}` 插值为字符串 |
| `data.validate` | data | both | `{ valid, errors }` | 使用 Zod schema 校验上下文 |

人工审批不是普通 action，而是 `wait.kind = 'human'`；这样它天然映射为 XState 的等待状态，而不是阻塞一个 Promise。

> M4 已实现：内置动作注册表与 Demo 实现、任务节点执行模式编辑、事件/人工/延时等待、事件载荷写入 `vars`、重试退避；内置 DEMO 的人工复核分支可直接在 RunPanel 发送 `APPROVED` / `REJECTED`。
>
> M6 云端实现：`ai.complete` 优先使用 `env.AI`；`r2.*` 使用 `FLOW_ASSETS`；
> `email.send` 与审批邮件统一从 `EMAIL_FROM` 发送，并把未列入
> `EMAIL_ALLOWED_RECIPIENTS` 的收件人重定向到白名单第一个地址（结果中保留
> `redirectedFrom`）。发送失败会把 Cloudflare 错误码与修复提示写入运行日志，
> 并把节点标红（如 `E_SENDER_DOMAIN_NOT_CONFIGURED`）。

> Cloudflare Email Routing 的 `send_email` 绑定只能发往已验证的目标地址。如果需要向任意收件人发送审批邮件，应改用 Resend 等邮件 provider，并通过 `RESEND_API_KEY` 注入。

### 10.3 配置与模板

```ts
type TemplateValue =
  | string
  | { $expr: string }
  | TemplateValue[]
  | { [key: string]: TemplateValue };
```

- 普通字符串中的 `{{ ... }}` 按 JSONata 插值；例如 `"主题：{{ vars.topic }}"`。
- 需要返回非字符串时使用 `{ "$expr": "vars.items[0]" }`。
- 模板在动作执行前解析；解析失败按动作失败处理。
- 配置中的 `secretRef` 只保存名称，运行时从 `env` / Secrets 注入。
- `ActionField.group` / `groupLabel` 可把互斥输入归入 Tabs；切换 tab 会清空其他组的字段值。已用于 `email.send`（纯文本 / HTML）、`r2.getObject`（对象 Key / 从变量读取）、`r2.putObject`（文件变量 / 文件内容）。

### 10.4 同步与异步

- `instant` 的 `steps` 全部是同步动作（`data.*`），编译为 entry actions。
- `instant` 步骤不使用 `valueFrom`：`data.set` 的值支持 JSON / 纯文本 / `{{ expr }}`（按 JSONata 求值并保留类型）；`data.template` 支持任意文本并以字符串方式插值。
- `invoke` 只允许一个异步动作；`steps` 先执行。未配置 `assignTo` 时输出默认写入 `vars.<nodeId>`。
- 异步动作的超时默认 30s（AI 可配置 120s），由 `AbortSignal` 控制。
- 动作返回值超过 256KB 时，必须写入 R2 并在 context 中只保留引用。

### 10.5 人机回环

```ts
{
  kind: 'wait',
  wait: {
    kind: 'human',
    prompt: '请审核生成内容',
    assignee: 'reviewer@example.com',
    events: [
      { name: 'APPROVED', label: '通过', assignTo: 'reviewDecision' },
      { name: 'REJECTED', label: '驳回', assignTo: 'reviewDecision' }
    ],
    timeoutMs: 86400000
  }
}
```

流程：

1. RunDO 进入 wait 状态，写入 `approval` 表。
2. 通过 Email Routing 发送带签名链接的邮件。
3. 用户点击链接 → `POST /api/approvals/:token` → Worker 校验 HMAC、过期时间、单次使用 → 向 RunDO 发送 `APPROVED` / `REJECTED`。
4. RunDO 恢复 actor，继续执行。
5. 超时由 DO alarm 触发，发送 `TIMEOUT`，走 `out:timeout`。

Demo 模式下，审批在运行面板中以弹窗模拟。

实现补充：

- 审批链接的 GET 确认页通过 `RunDO.describeApproval(token)` 读取事件标签（不消耗 token），
  按钮文案随事件变化，例如 `通过` → 「确认通过」、`驳回` → 「确认驳回」。
- Inspector 的「处理人」使用 shadcn Select，选项来自 `EMAIL_ALLOWED_RECIPIENTS`；
  该列表由 `GET /api/me` 的 `email.allowedRecipients` 下发。未配置白名单时才回退为文本输入。

### 10.6 重试

- `retry` 仅作用于 `invoke`。
- 采用指数退避：`backoffMs * factor^(attempt-1)`，默认 `factor = 2`。
- 每次重试写入运行事件，`attempt` 持久化；DO 被驱逐后从快照恢复并继续。
- 非幂等动作（邮件、HTTP POST）必须携带幂等键：`<runId>:<nodeId>:<stepId>`；服务端动作实现应自行去重或记录。

### 10.7 安全

- 动作配置中禁止出现明文密钥；只允许 `secretRef`。
- `http.request`（Cloud）：仅允许 `http/https`；默认阻断 localhost、私网、链路本地与云元数据地址；可用 `HTTP_ALLOWED_HOSTS` 配置白名单（支持 `*.example.com`）；不跟随重定向（`redirect: 'manual'`）；20s 超时；响应最大 1 MiB；支持自定义 headers（值支持模板）与 body。
- Demo 模式的 `http.request` 仍是 mock（`demoStatus` / `demoBody`），不发起真实请求，避免浏览器 CORS 与 SSRF。
- R2 桶保持私有；访问通过 Worker 鉴权代理或短期签名 URL。
- AI 提示词与输出按用户隔离；日志中不记录完整提示词与密钥。
- 所有动作在 Cloud 中按 run 隔离，用户只能读取自己的 run。

### 10.8 注册新 Action 与 Cloud 映射

内置动作定义在 `src/common/actions/builtin.ts`，Cloud 实现集中在
`src/server/runActions.ts` 的 `CLOUD_ACTION_FACTORIES`。两者保持一一对应：

- 每个 **异步** 内置动作必须有同名 factory；`runActions.test.ts` 会断言覆盖，
  并校验不存在多余的 factory。
- `data.set` / `data.template` / `data.validate` 等同步纯动作列入
  `CLOUD_PASSTHROUGH_ACTIONS`，在两侧使用同一实现。
- 如果某个异步动作缺少 factory，`createCloudActionRegistry()` 会把它标记为
  demo-only，Cloud 校验会拒绝执行，而不是静默跑 mock。
- `ai.complete` / `ai.classify` 优先使用 `env.AI`；没有 AI 绑定时回退到 Demo 实现。

注册自定义动作：

1. 在 `src/common/actions/custom.ts` 的 `customActions` 中添加 `ActionDefinition`
   （schema、fields、Demo `execute`、`availability`）。
2. 如需 Cloud 执行，在 `src/server/customActions.ts` 的 `customCloudActions`
   中添加同名 factory（`(context) => ActionDefinition`）。
3. 编辑器通过 `defaultActionRegistry` 自动列出该动作；Cloud 运行会合并
   `customCloudActions`。

运行时也可以调用 `registerAction(definition, { override? })` /
`registerActions(definitions, { override? })` 注册，但需要在创建 run 之前完成；
跨端共享的动作优先写入 `customActions`，避免客户端与服务端 bundle 不一致。

> 拆分原则：`src/common/actions` 只放 schema、字段与纯/Demo 实现；任何依赖
> `env`、R2、AI、Email 的代码都放在 `src/server`。

### 10.9 运行时文件（FileRef）

运行时文件用可 JSON 序列化的 `FileRef` 表示，存放在 `src/common/model/file.ts`：

```ts
export interface FileRef {
  kind: 'file';
  key?: string;        // R2 对象 key（云端上传/r2.* 输出）
  filename: string;
  mime: string;
  size: number;
  url?: string;        // 公共域名 URL（见下）
  dataUrl?: string;    // 内联预览 / 惰性转换结果
  file?: File;         // 仅内存中的原始 File（不可序列化）
  transient?: boolean; // 文件体只在内存，DO 重启后丢失
}
```

- 文件变量来源：RunPanel 文件选择器上传，或前序节点写入（`http.request` / `r2.getObject` 返回 `file`）。
- **r2 数据按流程共享**：`r2.putObject` / `r2.getObject` 使用 `flows/<flowId>/` 前缀，而不是 `runs/<runId>/`。显式 `flows/` key 原样使用；其他 key 相对流程根（`flows/<flowId>/<key>`）；留空 key 落到 `flows/<flowId>/<nodeId>/<filename>`。同一 flow 的不同 run / 节点可读写同一份数据。
- **所有运行时文件都在 `flows/<flowId>/` 下**：`http.request` 的 `responseType=file` 返回 `FileRef`。默认不落盘，`FileRef.file` 保留原始 `File` 供下游动作读取；勾选「直接落盘到 R2」后可配置文件名/Key，写入 `flows/<flowId>/`，输出中额外包含 `key`，`file` 为带 `key`/`url` 的 `FileRef`。
- **临时文件风险**：不落盘时 `FileRef.transient = true`。RunDO 持久化状态前会递归剔除 `File` 对象（`stripFilesForStorage`），因此 DO 被回收/重启后文件体无法恢复；UI 在配置和运行结果中都会提示。
- **惰性展示**：`File` 不直接序列化。RunDO 返回 `RunStateView` 时用 `fileRefsForClient` 按需转换为 `dataUrl`；单个文件仅在 ≤ 256KB 时内联（`MAX_INLINE_CLIENT_BYTES`），更大的临时文件只返回元数据，避免 DO RPC 响应过大。RunPanel 也优先调用 `fileToDataUrl`（带 WeakMap 缓存）展示图片与下载。
- `GET /api/runs/:id` 区分 `forbidden` / `run not found` 与其他错误；其他错误返回 500 与真实消息，不再统一伪装成「运行不存在」。
- 云端上传：`POST /api/flows/:id/assets`（multipart `file`）→ `flows/<flowId>/assets/<uuid>-<name>`，返回 `FileRef`；需登录且是该流程的 owner。
- 文件列表：`GET /api/flows/:id/assets` → `{ files: FileRef[] }`，供 `r2.getObject` 的 key 选择器与运行时文件选择使用。
- 本地预览：`GET /api/runs/assets?key=` 鉴权代理 `flows/` 下的对象（校验 flow owner；兼容旧的 `runs/` 对象并校验 run owner），RunPanel 的图片与下载优先走该代理，避免本地 miniflare R2 与线上公共域名不一致。
- `FLOW_ASSETS` 已开通公共域名 `https://flow-assets.ebichu.cc`（可用 `R2_PUBLIC_BASE_URL` 覆盖）；`FileRef.url` 默认指向该域名，邮件图片等外部场景使用它。
- `src/server/assets.ts` 统一解析文件值：`FileRef`（含内存 `File`）、public URL、R2 key、data URL。`readFileValue()` 返回 bytes/mime/size；`resolveR2KeyFromValue()` 只取 key。
- 文本响应/对象内联进 `vars.body`；二进制返回 `FileRef`（落盘时有 `key`/`url`，未落盘时有内存 `File`），RunPanel 用代理 URL 或惰性 `dataUrl` 展示图片、文件名与下载链接。
- `email.send` 的 `images` 字段把名称映射到 key / public URL / `{{ vars.file.key }}`，运行时解析为公共 URL 后替换 HTML 中的 `{{ images.<name> }}`。
- **Demo 模式本地 R2 mock**：`r2.putObject` / `r2.getObject` 在 `availability = both`，Demo 使用 `src/common/actions/builtin.ts` 里的内存 `demoR2Store`，对象以 `FileRef.dataUrl` 形式保留在当前页面会话；key 规则与 Cloud 一致（`flows/<flowId>/...`）。刷新页面后内存清空。

## 11. 数据持久化

### 11.1 Repository 接口

```ts
export interface FlowSummary {
  id: string;
  title: string;
  description?: string;
  tags: string[];
  ownerId?: string;
  version: number;
  nodeCount: number;
  edgeCount: number;
  updatedAt: number;
  thumbnailUrl?: string;
  lastRunStatus?: RunStatus;
}

export interface ListQuery {
  query?: string;
  tag?: string;
  cursor?: string;
  limit?: number;
}

export interface Page<T> {
  items: T[];
  nextCursor?: string;
  total?: number;
}

export interface FlowRepository {
  readonly mode: 'demo' | 'cloud';
  list(query: ListQuery): Promise<Page<FlowSummary>>;
  get(id: string): Promise<FlowDocument | null>;
  create(doc: FlowDocument): Promise<FlowDocument>;
  save(doc: FlowDocument, expectedVersion: number): Promise<FlowDocument>;
  delete(id: string): Promise<void>;
  duplicate(id: string): Promise<FlowDocument>;
}
```

`LocalFlowRepository` 与 `RemoteFlowRepository` 实现同一接口。
`src/client/persistence` 维护一个当前活动仓库：`/` 使用 localStorage，
`/flow/:id` 使用 `/api/flows`；`setFlowRepository()` 在页面容器挂载前切换。

### 11.2 体验版：localStorage

| Key | 内容 |
| --- | --- |
| `flow:demo:v1:index` | 流程摘要数组 |
| `flow:demo:v1:flow:<id>` | 完整 `FlowDocument` |

行为：

- 自动保存：变更后 debounce 600ms，最长 5s 强制落盘。
- 每次保存 `version + 1`，`meta.updatedAt = Date.now()`。
- 写入失败（配额不足）时：
  - 停止自动保存；
  - 顶部显示持久化错误；
  - 引导用户导出 `.flow.json` 或删除旧流程。
- 容量预警：单文档 > 1.5MB 或总占用 > 4MB 时提示。
- 支持「导出全部」「导入」；导入时校验 `schemaVersion` 并重新分配冲突 ID。
- Demo 不使用 R2/Email/AI 真实凭据；相关动作使用 mock 或在配置中标注为「仅标准版可用」。
- 页面关闭前若仍有未落盘变更，使用 `beforeunload` 提醒。

#### 11.2.1 保存节流（云端）

云端保存由 RxJS 调度器 `src/client/stores/saveScheduler.ts` 控制，避免高频编辑持续
写 DO/D1：

- 以 **30s chunk** 为单位，最多在 chunk 末尾保存一次。
- chunk 内提交（`persist.schedule` 与手动保存）超过 **20 次** 视为连续编辑，
  跳过本次保存，保留最新文档进入下一个 chunk。
- 下一个 chunk 提交次数回落到阈值以内时保存；保存完成后开启新的 30s chunk。
- 连续 **5 分钟** 每个 chunk 都超过阈值时立即强制保存一次。
- 手动保存（工具栏「立即保存」/ `Ctrl/Cmd + S`）以 `urgent` 提交：无论当前 chunk 提交量多少都立即保存；若已有保存在途，则在当前写入完成后立即写入最新文档，不再等待下一个 chunk。
- `beforeunload` / 卸载时的保存标记为 `urgent`，绕过节流立即写入；demo 的
  localStorage 仍保持 600ms debounce（本地写入不增加服务器压力）。
- UI 状态：编辑后先显示「未保存」，只有调度器真正发出保存请求时才切为
  「保存中…」；保存成功后 `SAVE_SUCCESS.pending` 会区分是否仍有更新。
- 实现上用可重置的单次 `timer`（`switchMap`）作为 chunk 边界，而不是
  `bufferTime`：手动/紧急保存会提前结束并重置 chunk，固定的 `bufferTime`
  窗口无法表达这种“保存后重新开始 30s”的语义。

### 11.3 标准版：认证

标准版复用 ebichu 的统一登录：`login.ebichu.cc` 负责注册/登录/登出并写入
`*.ebichu.cc` 共享 Cookie；本应用只读取 Cookie 并对照 `AUTH_DB` 校验会话。

- 依赖：`@ebichu-cc/auth@0.1.3`（ESM，无运行时依赖），集成点封装在
  `src/server/auth.ts`：

```ts
import { createAuth } from '@ebichu-cc/auth';
import {
  createD1SessionRepository,
  createD1UserRepository,
} from '@ebichu-cc/auth/d1';

export function createAuthService(env: Env) {
  return createAuth({
    users: createD1UserRepository(env.AUTH_DB),
    sessions: createD1SessionRepository(env.AUTH_DB),
  });
}

export interface FlowUser {
  id: string;
  email: string;
}
```

- Cookie：统一使用 `resolveSessionCookie({ dev: import.meta.env.DEV })`：
  - 开发：`ebichu_session`，host-only、非 Secure，`localhost` 任意端口共享；
  - 生产：`__Secure-ebichu_session`，`Domain=ebichu.cc`、Secure。
  - `AUTH_COOKIE_NAME` / `AUTH_COOKIE_DOMAIN` 可用于特殊部署覆盖。
- 跨项目本地登录（参考 `@ebichu-cc/auth` README 的 “Local development
  across projects”）：所有项目共用同一个 `persistState` 目录
  （本项目为 `../.ebichu-state`）、同一个 `auth` D1 `database_id`，并由登录
  worker 统一执行 `auth` 迁移；各项目只需用相同 resolver 读取 Cookie。
  注意 `localhost` 与 `127.0.0.1` 不共享 Cookie。
- 路由：
  - `GET /auth/login?returnTo=...`：跳转登录 worker。
  - `GET /auth/callback`：登录 worker 写入 Cookie 后回到 `returnTo`。
  - `POST /auth/logout`：调用 `auth.logout(token)` 并清除 Cookie。
- `src/middleware.ts` 是 Astro 入口 shim，实际逻辑在 `src/server/middleware.ts`：
  为 `/flow/*`、`/api/flows/*`、`/api/assets`、`/api/runs`、`/api/me` 注入
  `locals.user`；未登录的页面请求跳转登录，API 请求返回 401。
  首页 `/` 与 `/playground` 公开：首页对匿名用户展示落地页，登录后展示流程列表。
- 已移除 `dev@local` 自动登录。本地开发同样需要登录：
  - `astro dev` 下 `/auth/login` 默认跳转 `http://localhost:4321/login?return_to=<当前地址>`；
  - 与登录 worker 共享 `../.ebichu-state` 的 `auth` D1 后，登录一次即可在
    `localhost` 任意端口复用；
  - 不需要登录的体验版位于 `/playground`。
- 首页 `/` 区分用户：匿名显示落地页（登录 / 进入体验版），登录后显示流程列表。
- 「新建流程」是一个下拉选择：空白流程或演示模板。
- API 层必须再次校验 ownership（FlowDO 以 `owner_id` 为准），不能只信任前端。
- 首次登录后可提示导入 Demo 本地草稿（M7 收尾项）。
- 在 `src/common/types/env.d.ts` 扩展 `App.Locals`：

```ts
declare namespace App {
  interface Locals {
    title?: string | null;
    user: import('../server/auth').FlowUser | null;
  }
}
```

> Astro 7 + Cloudflare 适配器已经移除 `locals.runtime.env`。服务端统一使用
> `import { env } from 'cloudflare:workers'` 访问 D1 / DO / R2 绑定。

### 11.4 Durable Object：FlowDO

每个流程一个 DO 实例：`env.FLOW_DO.idFromName(flowId)`。它负责文档的强一致读写、版本管理与 D1 投影。

```sql
CREATE TABLE IF NOT EXISTS flow (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  doc TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS flow_version (
  flow_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  doc TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT,
  PRIMARY KEY (flow_id, version)
);

CREATE TABLE IF NOT EXISTS sync_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flow_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
```

约束：

- `flow_version` 默认保留最近 20 个版本。
- 保存时在同一个 SQLite 事务中写 `flow`、`flow_version`、`sync_outbox`，事务后
  立即尝试投影 D1；失败则保留 outbox，由 `alarm()` 指数退避重试。
- 若 `expectedVersion !== currentVersion`，返回 `conflict` 结果，API 映射为
  `409 FLOW_VERSION_CONFLICT`。
- `blockConcurrencyWhile()` 中执行建表与迁移。
- `create` 语义为 `expectedVersion === 0`；已存在则返回冲突。

```ts
export interface SaveResult {
  ok: true;
  doc: FlowDocument;
  version: number;
  syncedToD1: boolean;
}

export interface FlowVersionSummary {
  version: number;
  createdAt: number;
  createdBy?: string;
  nodeCount: number;
  edgeCount: number;
}

export type SaveOutcome =
  | SaveResult
  | { ok: false; code: 'conflict'; currentVersion: number }
  | { ok: false; code: 'forbidden' }
  | { ok: false; code: 'not_found' };

export class FlowDO extends DurableObject<Env> {
  getDoc(userId: string): Promise<FlowDocument | null>;
  saveDoc(doc: FlowDocument, expectedVersion: number, user: FlowOwner): Promise<SaveOutcome>;
  listVersions(userId: string): Promise<FlowVersionSummary[] | null>;
  restoreVersion(version: number, user: FlowOwner): Promise<SaveOutcome>;
  delete(userId: string): Promise<{ ok: true } | { ok: false; code: 'forbidden' | 'not_found' }>;
}
```

> `FlowDocument` 来自 React Flow，不属于 `Rpc.Serializable` 的结构，因此客户端
> 通过显式声明的 `FlowDoStub` 接口调用 DO，避免 RPC 返回类型被推断为 `never`。

### 11.5 D1：`editor` 数据库索引

`editor` 是与文章编辑器共享的数据库，`0001_init.sql`（`articles` /
`resources` / `article_resources`）由对方维护，不要在本项目中重建或修改。
本项目所有 D1 对象统一使用 `flow_` 前缀，迁移文件为
`migrations/0002_flow_index.sql`。

D1 只保存**可重建的索引信息**，不保存完整文档。

```sql
CREATE TABLE IF NOT EXISTS flow_index (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  owner_email TEXT,
  title TEXT NOT NULL,
  description TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'private',
  version INTEGER NOT NULL DEFAULT 1,
  node_count INTEGER NOT NULL DEFAULT 0,
  edge_count INTEGER NOT NULL DEFAULT 0,
  thumbnail_key TEXT,
  last_run_status TEXT,
  last_run_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_flow_index_owner_updated
  ON flow_index(owner_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_flow_index_updated
  ON flow_index(updated_at DESC);
```

可选全文搜索（D1 支持 FTS5，目前使用 `LIKE`，数据量大时再启用）：

```sql
CREATE VIRTUAL TABLE IF NOT EXISTS flow_index_fts USING fts5(
  title, description, tags, content='flow_index', content_rowid='rowid'
);

CREATE TRIGGER IF NOT EXISTS flow_index_ai AFTER INSERT ON flow_index BEGIN
  INSERT INTO flow_index_fts(rowid, title, description, tags)
  VALUES (new.rowid, new.title, new.description, new.tags);
END;

CREATE TRIGGER IF NOT EXISTS flow_index_ad AFTER DELETE ON flow_index BEGIN
  INSERT INTO flow_index_fts(flow_index_fts, rowid, title, description, tags)
  VALUES ('delete', old.rowid, old.title, old.description, old.tags);
END;

CREATE TRIGGER IF NOT EXISTS flow_index_au AFTER UPDATE ON flow_index BEGIN
  INSERT INTO flow_index_fts(flow_index_fts, rowid, title, description, tags)
  VALUES ('delete', old.rowid, old.title, old.description, old.tags);
  INSERT INTO flow_index_fts(rowid, title, description, tags)
  VALUES (new.rowid, new.title, new.description, new.tags);
END;
```

- 搜索默认按 title / description / tags 模糊匹配。
- 列表分页使用 `(updated_at, id)` 游标（base64），避免深分页。
- 软删除：`deleted_at` 非空；定期清理。

### 11.6 运行历史（run_index）

运行历史是「索引 + 最终结果快照」，不是 RunDO 的实时镜像。
FlowDO 只持有可列表化的元数据，实时过程仍以 RunDO 为准。

**表结构**（在 FlowDO 的 `migrate()` 中创建）

```sql
CREATE TABLE IF NOT EXISTS run_index (
  run_id          TEXT PRIMARY KEY,
  flow_id         TEXT NOT NULL,
  flow_version    INTEGER NOT NULL,
  owner_id        TEXT NOT NULL,
  status          TEXT NOT NULL,
  outcome         TEXT,
  started_at      INTEGER NOT NULL,
  finished_at     INTEGER,
  end_node_id     TEXT,
  end_node_label  TEXT,
  error           TEXT,
  vars_json       TEXT,
  vars_truncated  INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_run_index_started
  ON run_index (owner_id, started_at DESC, run_id DESC);
```

`status` 取值：`running` / `waiting` / `succeeded` / `failed` / `cancelled` /
`timed_out`。`outcome` 为 `success` / `failure` / `cancelled` 等聚合结论。

**稀疏投影策略（避免写放大）**

RunDO 每次运行最多向 FlowDO 投影 2～3 次，**绝不在 `onSnapshot` 中逐帧写入**：

| 时机 | 写入内容 |
| --- | --- |
| `start` | `status=running`、`started_at` |
| 首次进入 `waiting` | 仅更新 `status=waiting` |
| 终态 | `status`、`finished_at`、`outcome`、`end_node_*`、`error`、最终 vars |

**可靠性**

- RunDO 侧维护 `run_projection` outbox 表（`run_id, payload, attempts, next_attempt_at`）。
  每次投影先落到自己的 SQLite，再由 `flushProjections()` 推送 FlowDO：
  成功即删除 outbox，失败按指数退避写入 `next_attempt_at` 并由 `alarm()` 重试。
  `scheduleAlarm()` 同时考虑 timer 与 `run_projection` 的最早到期时间。
- outbox 的删除与失败退避都按 `(run_id, payload)` 匹配：RPC 在途期间如果
  `project()` 写入了更新的 payload（例如 `running` 尚未送达时运行已进入终态），
  旧 payload 不会删掉新 payload，下一轮 `drainProjections()` 会继续发送最新摘要。
- FlowDO 侧 `upsertRun()` 幂等，且**终态不会被非终态覆盖**（防止 `succeeded` 回退成
  `waiting`）。
- `listRuns()` / `getRun()` 遇到非终态行时会向对应 RunDO 调用 `resyncIndex()`
  重建终态摘要并回写，可自愈历史遗留的「索引为 running、RunDO 已完成」脏数据。
- 投影失败不影响运行的正常推进与最终结果。

**保留策略**：按 `started_at DESC` 每个流程保留最近 `RUN_RETENTION = 200` 条，超出部分
以 `DELETE ... LIMIT -1 OFFSET ?` 删除。

**详情 vars**：入库前先 `stripFilesForStorage()` 剔除 `File` 对象；序列化后超过 256KB
则置 `vars_truncated = 1` 且不保存 vars，避免单行过大。

**前端**：工具栏「运行历史」按钮打开 shadcn Drawer（基于 `@base-ui/react/dialog`），
列表按 `(started_at, run_id)` keyset 翻页；点击单条展示开始/结束时间、最终变量、
最终停止节点名与成功状态。列表中存在 `running` / `waiting` 记录时，Drawer 会叠加
RunDO 的实时状态。

### 11.7 R2 键布局

| 前缀 | 用途 |
| --- | --- |
| `flows/<flowId>/thumb.png` | 列表缩略图 |
| `flows/<flowId>/assets/<uuid>-<name>` | 用户上传资产 / 运行时文件变量 |
| `flows/<flowId>/exports/<version>.json` | 版本导出 |
| `flows/<flowId>/<nodeId>/<filename>` | `r2.putObject` 写入的对象（key 留空时为节点自动命名） |

所有运行时 R2 数据都以流程为根，同一 flow 的不同 run 共享；不再使用 `runs/<runId>/` 前缀。

- 桶 `flow-assets` 私有；读取通过 `GET /api/assets?key=...` 鉴权代理。
- 上传通过 `POST /api/flows/:id/assets`（multipart，单文件 ≤ 25MB）；key 由服务端生成，禁止客户端任意指定前缀。
- 生命周期规则：运行附件默认保留 30 天。

### 11.8 API 设计

所有接口返回 JSON；错误格式统一：

```json
{
  "error": {
    "code": "FLOW_VERSION_CONFLICT",
    "message": "流程已在其他位置更新",
    "details": { "currentVersion": 7 }
  }
}
```

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/flows?query=&tag=&cursor=&limit=` | 是 | D1 列表 |
| `POST` | `/api/flows` | 是 | 创建流程，写 FlowDO + D1 |
| `GET` | `/api/flows/:id` | 是 | 从 FlowDO 读取完整文档 |
| `PUT` | `/api/flows/:id` | 是 | 保存，`If-Match` 或 body.expectedVersion |
| `DELETE` | `/api/flows/:id` | 是 | 软删除 |
| `POST` | `/api/flows/:id/duplicate` | 是 | 复制流程 |
| `GET` | `/api/flows/:id/versions` | 是 | 版本列表 |
| `POST` | `/api/flows/:id/versions/:version/restore` | 是 | 恢复版本 |
| `POST` | `/api/flows/:id/assets` | 是 | 上传资产到 R2 |
| `GET` | `/api/assets?key=` | 是 | 鉴权读取 R2 对象 |
| `GET` | `/api/flows/:id/runs?cursor=&limit=` | 是 | 运行历史列表（keyset 分页，≤100/页） |
| `GET` | `/api/flows/:id/runs/:runId` | 是 | 单条运行历史详情（含最终 vars） |
| `POST` | `/api/runs` | 是 | 启动运行 |
| `GET` | `/api/runs/:id` | 是 | 运行详情 + 事件 |
| `POST` | `/api/runs/:id/events` | 是 | 发送事件 |
| `POST` | `/api/runs/:id/cancel` | 是 | 取消运行 |
| `POST` | `/api/approvals/:token` | 否（签名） | 审批回调 |

Astro 端点要求：

- 所有动态 API 路由声明 `export const prerender = false`。
- 使用 `import { env } from 'cloudflare:workers'` 访问 D1 / DO / R2 绑定
  （Astro 7 已移除 `locals.runtime.env`）。
- 写操作校验 `Origin` / CSRF token（M7 收尾）；当前通过会话 Cookie + 同源
  `SameSite=Lax` 与 ownership 校验防护。

> M5 已实现 `flows` CRUD、versions、duplicate、assets 与 `/api/me`。
> M6 已实现 `runs` 四个端点与 `approvals` 回调；`POST /api/runs` 可选接收
> `doc + baseVersion`，这样即使自动保存尚未 flush，运行也会使用编辑器中的
> 最新文档（仍以 FlowDO 的 ownership 为准）。

### 11.9 一致性与冲突

- **文档事实来源**：FlowDO。`PUT /api/flows/:id` 成功写入 DO 后才返回成功。
- **D1 投影**：FlowDO 在同一事务中写 `sync_outbox`，请求尾部立即尝试 upsert D1；
  失败则由 `alarm()` 指数退避重试。
- **投影失败**：保留 outbox，指数退避重试；列表页可能短暂显示旧标题/旧更新时间，前端可显示「同步中」。
- **冲突**：客户端保存携带 `expectedVersion`；不匹配返回 409，前端提供「覆盖 / 另存副本 / 重新加载」。
- **删除**：DO 删除文档并写 outbox；D1 软删除；R2 对象异步清理。
- **已删除/不存在的流程**：读取返回 404，编辑器展示「无法打开流程」而不是回退到
  Demo 文档；保存返回 404 时进入 fatal 状态并停止继续编辑。列表在窗口重新获得
  焦点/可见时重新拉取，避免展示已删除的旧条目。
- **版本恢复**：从 `flow_version` 读取，生成新版本（版本号递增，不覆盖历史）。

### 11.10 迁移

- `FlowDocument.schemaVersion` 从 1 开始；升级在客户端加载时执行纯函数迁移。
- Demo localStorage 与 Cloud 使用同一迁移链。
- DO 侧对 `schemaVersion` 做兼容检查；过旧文档在读取时迁移后写回。
- D1 索引表使用 `d1_migrations` 记录版本；`0001_init.sql` 属于文章编辑器，
  本项目从 `0002_flow_index.sql` 开始。

## 12. 运行时与执行

### 12.1 体验版运行时

- 使用 `@xstate/react` / `createActor` 在浏览器创建机器。
- 动作服务由 `createDemoActionEnv()` 提供：
  - `ai.*` 返回固定示例或基于用户输入的本地模板；
  - `email.send` 在面板中展示「已模拟发送」；
  - `r2.*` 使用 IndexedDB 或内存 mock；
  - `http.request` 受浏览器 CORS 限制，默认禁用。
- 运行面板显示状态时间线；审批用弹窗模拟。
- 取消时 `actor.stop()`；页面卸载时停止 actor。

### 12.2 标准版运行时：RunDO

每次运行一个 DO：`env.RUN_DO.idFromName(runId)`。

实际建表（`RunDO.migrate()`，构造函数内 `blockConcurrencyWhile`）：

```sql
CREATE TABLE IF NOT EXISTS run (
  id TEXT PRIMARY KEY,
  flow_id TEXT NOT NULL,
  flow_version INTEGER NOT NULL,
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL,          -- pending/running/waiting/succeeded/failed/cancelled/timed_out
  context TEXT NOT NULL,         -- { vars, meta }
  snapshot TEXT,                 -- actor.getPersistedSnapshot()
  flow_doc TEXT NOT NULL,        -- 启动时的文档快照（恢复时不依赖 FlowDO）
  visited TEXT NOT NULL DEFAULT '[]',
  origin TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL DEFAULT '', -- 审批 HMAC 密钥（每 run 随机）
  error TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS run_event (
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,            -- state / event / status / approval / error
  node_id TEXT,
  text TEXT,
  payload TEXT,
  created_at INTEGER NOT NULL,
  event_id TEXT,                 -- 幂等键
  PRIMARY KEY (run_id, seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_run_event_event_id
  ON run_event (run_id, event_id) WHERE event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS approval (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  status TEXT NOT NULL,          -- pending / used
  token_hash TEXT NOT NULL,      -- SHA-256(token)
  nonce TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS timer (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  event TEXT NOT NULL
);
```

对外投影类型见 `src/common/run/types.ts`：

```ts
export type ServerRunStatus =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

export interface RunStartInput {
  runId: string;
  flowId: string;
  flowVersion: number;
  ownerId: string;
  doc: FlowDocument;
  vars: Record<string, unknown>;
  origin: string;
}

export interface RunStateView {
  id: string;
  flowId: string;
  flowVersion: number;
  status: ServerRunStatus;
  value: unknown;
  vars: Record<string, unknown>;
  currentNodeIds: string[];
  visited: string[];
  waitingEvents: RunWaitingEvent[];
  outcome?: 'success' | 'failure';
  errorNodeId?: string;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt?: number;
  events: RunEventView[];
  approvals: RunApprovalLink[];
}

export type RunEventResult =
  | { ok: true; state: RunStateView }
  | { ok: false; code: string; message: string; state: RunStateView };
```

`RunDO` 的 RPC 接口（`src/server/runs.ts` 显式声明，避免 React Flow 类型
不满足 `Rpc.Serializable` 而被推断成 `never`）：

```ts
class RunDO {
  start(input: RunStartInput): Promise<RunStateView>;
  getState(ownerId?: string): Promise<RunStateView>;
  sendEvent(input: RunEventInput): Promise<RunEventResult>;
  cancel(ownerId: string): Promise<RunStateView>;
  handleApproval(token: string): Promise<{ ok: true; state: RunStateView } | { ok: false; code: string; message: string }>;
}
```

> M6 已实现：每个 run 一个 DO（`idFromName(runId)`），启动时把文档快照写入
> `flow_doc`，恢复时直接使用它重新编译，不依赖 FlowDO 版本是否仍存在。
> 状态由 `deriveStatus()` 从 actor snapshot 推导：`done` + `meta.outcome`、
> `error`、以及「当前叶子状态是 wait 节点」→ `waiting`。

### 12.3 Actor 持久化与时钟

- 每次状态转移后调用 `actor.getPersistedSnapshot()`，JSON 序列化写入 `run.snapshot`。
- DO 被驱逐后，从 `flow_id + flow_version` 重新编译机器，并用 `restoreActor(machine, snapshot)`（`xstate/persist`）恢复。
- snapshot 旁边写入 `xstateVersion` / `machineVersion`；不兼容时拒绝恢复或走 `machineVersions` 迁移，避免 beta 升级后静默恢复错误状态。
- 若文档版本已被删除或机器 ID 变化，运行标记为 `failed`，错误码 `FLOW_VERSION_UNAVAILABLE`。
- `xstate/durable`（experimental）作为 RunDO 的候选实现评估：可提供 checkpoint/inbox/timer 恢复；未验证前不替换现有 snapshot + clock 方案。
- **时钟**：XState 的 `after` 依赖 clock；服务端注入 `PersistedClock`：
  - 延迟任务写入 `timer` 表；
  - 使用 `ctx.storage.setAlarm(min(due_at))`；
  - alarm 触发时发送对应事件并清理；
  - 这样 DO 驱逐/重启后定时器不丢失。
- 事件日志只用于 UI 时间线与审计，恢复以 snapshot 为准。

> M6 实际实现：`ensureActor()` 从 `run.flow_doc` 用 `compileFlow(doc, { mode: 'cloud', registry, actors, onStateEnter })` 重建机器；已有 snapshot 时用 `restoreActor(machine, snapshot, { clock })`（`xstate/persist`）恢复，否则 `createActor(machine, { clock })`。`clock` 把 `setTimeout` 写入 `timer` 表并调用 `ctx.storage.setAlarm`；`alarm()` 回放到期函数并清理。
> 已知限制：XState 的 `after` 定时器在 DO 驱逐后不会被 snapshot 携带；恢复后如果没有重新进入该状态，原延迟不会自动重排（当前 Demo 的人工/事件等待不依赖此路径）。

### 12.4 事件与审批

- 外部事件通过 `POST /api/runs/:id/events` 进入 RunDO：
  - 仅 owner 可发送；
  - 事件名必须在当前 wait 节点声明中，或为 `CANCEL`；
  - 幂等键 `<runId>:<eventId>` 防重复。
- 审批 token：
  - 载荷 `{ runId, nodeId, eventName, exp, nonce }`；
  - HMAC-SHA256（`APPROVAL_SECRET`）；
  - 数据库存 `token_hash`，单次使用；
  - 过期或已使用返回 410。
- 审批邮件包含「通过」「驳回」两个链接；链接直接 POST 到 Worker（或落地页再 POST）。

> M6 实际实现：token 形如 `runId.nonce.hmac`，HMAC 输入为
> `runId:nodeId:eventName:nonce`，密钥为 run 启动时随机生成并存入
> `run.secret`（无需额外 `APPROVAL_SECRET`）。`GET /api/approvals/:token`
> 返回确认页，`POST` 才真正提交；`approval.token_hash` 单次使用，过期返回 410。
> 事件白名单取自当前等待节点声明的 `wait.events`；`POST /api/runs/:id/events`
> 支持 `eventId` 幂等键，重复提交返回同一状态。
>
> 云端 RunPanel 每 1s 轮询 `GET /api/runs/:id` 并同步：事件时间线、当前状态、
> 经过节点高亮、错误节点红框、以及「待审批」链接列表。

```mermaid
sequenceDiagram
  participant U as 用户
  participant W as Worker API
  participant R as RunDO
  participant M as Email
  U->>W: 启动运行
  W->>R: start(flowVersion, input)
  R->>M: 发送审批邮件
  M-->>U: 审批链接
  U->>W: POST /api/approvals/:token
  W->>W: 校验 HMAC + 单次使用
  W->>R: sendEvent(APPROVED)
  R-->>W: 新快照
  W-->>U: 200 OK
```

### 12.5 幂等、配额与清理

- 动作幂等键：`<runId>:<nodeId>:<stepId>`；重试复用同一键。
- 运行上限：
  - 单次 `maxSteps` 默认 1000；
  - 最长运行时间 24h；
  - 单用户并发运行数默认 3；
  - 单 run 事件数 5000。
- 超限行为：标记 `failed`，错误码 `RUN_LIMIT_EXCEEDED`。
- 清理：`expires_at` 到期后删除 run/event/approval/timer 及 R2 附件；默认保留 30 天。

### 12.6 可观测性

- DO 内记录结构化日志：`runId`、`flowId`、`nodeId`、`stepId`、`action`、`duration`、`status`。
- 关键指标：运行成功率、平均步数、动作失败率、等待审批时长、重试次数。
- Workers Observability 已开启；可选接入 OpenTelemetry。
- 错误上报不包含用户内容与密钥。

### 12.7 状态推送与成本备忘（WebSocket）

> 状态：**自适应轮询已实现；WebSocket 推送待实现**。本节作为后续优化的备忘。

#### 当前实现：自适应轮询

- `RunPanel` 在云端运行期间轮询 `GET /api/runs/:id`：
  - `running`：1s
  - `waiting`（等待审批/事件）：5s
  - 页面不可见（`document.hidden`）：暂停，重新可见时立即拉取一次
  - 终端状态或面板关闭：停止
  - 同一时刻只允许一个 in-flight 请求
- 成本口径：每次轮询 = **1 次 Worker 请求 + 1 次 DO RPC 请求**（每个 RPC 方法调用计一次 DO 请求）。
- 一次等待 10 分钟的审批：1s 轮询约 1200 次请求，5s 轮询约 240 次。

#### WebSocket 方案（替代轮询）

1. `RunDO` 增加 `fetch(request)`：
   - 校验 `Upgrade: websocket`，创建 `WebSocketPair`
   - 使用 Hibernation API（`ctx.acceptWebSocket(server)`），避免连接期间持续计 duration
   - 连接建立后推送一次完整 `RunStateView`
   - 实现 `webSocketMessage` / `webSocketClose`（客户端可发 ping 或什么都不发）
2. 状态变化时广播：在 `onSnapshot`、`appendEvent`、`cancel`、审批/事件处理后，`await getState()` 并推给 `ctx.getWebSockets()`。
3. 新增 `GET /api/runs/:id/socket`：
   - Astro 路由校验登录与 ownership
   - 将 Upgrade 请求转发给 `env.RUN_DO.get(id).fetch(request)`
4. 前端：
   - 收到 `{ type: 'state', state }` 复用现有 `applyCloudState`
   - 断线重连（指数退避）+ 保留当前自适应轮询作为 fallback
   - 多标签页各自维护连接；事件提交仍走 `POST /api/runs/:id/events`
5. 休眠语义：
   - 等待中的 run 可以休眠；事件/审批/alarm 唤醒时 `ensureActor()` 从 snapshot 恢复
   - 正在执行异步 invoke 时 DO 不会休眠
   - `after` 定时器跨驱逐的恢复限制仍存在（见 12.3）

#### Cloudflare 计费要点

| 项 | 计费方式 |
| --- | --- |
| WebSocket 建立 | 1 次请求（Worker upgrade + DO 连接） |
| 出站消息 | 不收费 |
| 入站消息 | 按 20:1 折算为请求 |
| `accept()` | 整个连接期间计 duration |
| Hibernation API | 空闲时可休眠，不产生 duration |
| RPC 方法 | 每次调用 1 次 DO 请求 |
| alarm | 1 次 DO 请求 |

> 因此 WebSocket + Hibernation 可以把一次 10 分钟等待从约 240~1200 次请求降到约 2 次；
> 但如果使用普通 `accept()`，长连接的 duration 可能比轮询更贵。

#### 风险

- Astro Cloudflare adapter 对 `101 Upgrade` Response 的透传需要实测（主要不确定性）。
- Hibernation 下内存 actor 会消失，依赖 snapshot 恢复；需补充恢复/广播的回归测试。
- 断线、重连、多标签页、事件提交与推送的幂等需要处理。

## 13. UI / UX

### 13.1 页面布局

```text
┌─────────────────────────────────────────────────────────┐
│ TopBar: 标题 | 模式 | 保存状态 | 运行 | 布局 | 导出      │
├──────────┬───────────────────────────────┬──────────────┤
│ Palette  │          React Flow           │  Inspector   │
│ 节点类型 │                               │  节点/边配置 │
│ 模板     │                               │  变量/动作   │
├──────────┴───────────────────────────────┴──────────────┤
│ Dock: 校验 | 运行时间线 | 审批 | 控制台                  │
└─────────────────────────────────────────────────────────┘
```

- 桌面优先；< 1024px 时 Inspector 变为抽屉。
- 只读分享页隐藏 Palette 和编辑操作。

### 13.2 节点视觉

- 顶部：图标 + 标题 + 类型徽标。
- 中部：执行模式摘要（如 `AI · 生成`、`等待审批`）。
- 底部：端口标签与类型颜色。
- 状态：
  - 选中：主色描边；
  - 运行中：脉冲环；
  - 等待：琥珀色环；
  - 失败：红色角标 + 错误摘要；
  - 校验错误：红色虚线描边。
- 端口只在 hover / 选中 / 连接时放大显示，降低视觉噪音。
- 逻辑节点使用紧凑样式，显示 `AND` / `OR` / `XOR` / `NOT` 与操作数数量。

### 13.3 边视觉

- 默认 `smoothstep`；错误边红色虚线；禁用边灰色虚线。
- 激活路径使用动画 + 高亮。
- hover 显示标签、删除按钮；XOR 分支边常驻显示条件摘要。

### 13.4 反馈

- 保存状态：`未保存` / `保存中` / `已保存 hh:mm` / `保存失败`。
- 非法连接：拖拽时红色 + 原因；松手 toast。
- 编译失败：底部 Dock 展开，定位第一条错误。
- 危险操作（删除子流程、覆盖版本）二次确认。
- 空状态：提供「从模板创建」与「导入 JSON」。

### 13.5 可访问性

- 所有交互可用键盘完成；节点可通过 Tab 聚焦，方向键移动。
- 端口有 `aria-label`，说明类型与方向。
- 颜色不是唯一状态指示；同时使用图标/文本。
- 尊重 `prefers-reduced-motion`，关闭动画。
- 对比度满足 WCAG AA。

### 13.6 文案与 i18n

- 默认 `zh-CN`，字符串集中管理，避免硬编码。
- 节点类型、诊断码、动作名称均通过 i18n key。
- 后续可基于 Astro i18n 增加 `en`。

## 14. 非功能需求

### 14.1 性能预算

| 指标 | 目标 |
| --- | --- |
| 首屏 JS（gzip） | ≤ 350KB，Inspector / Run Panel 懒加载 |
| 画布交互 | 300 节点内平移缩放 ≥ 50fps |
| 编译耗时 | 500 节点 < 50ms（Worker/主线程） |
| 自动布局（d3.hierarchy） | 500 节点 < 1s（Worker） |
| 自动保存 | 变更后 2s 内落盘（Demo）/ 发出请求（Cloud） |
| 列表接口 p95 | < 300ms |
| DO 读取文档 p95 | < 100ms |

### 14.2 安全

- 所有 Cloud API 校验会话与 owner。
- 表达式仅 JSONata，禁止 `eval` / `new Function` / 动态 import。
- HTTP 动作 allowlist + SSRF 防护。
- 密钥只存 Secret，文档中仅存 `secretRef`。
- R2 私有；资源读取必须鉴权。
- 写接口校验 CSRF；cookie 使用 `HttpOnly`、`Secure`、`SameSite=Lax`。
- 用户输入在画布中按纯文本渲染，禁止 `dangerouslySetInnerHTML`。
- 速率限制：创建/保存/运行按用户限流；审批链接限流。

### 14.3 可观测性

- 结构化日志 + 请求 ID。
- 关键错误上报（Sentry 或 Workers Logpush，可后接）。
- 运行事件保留用于审计与回放。
- 监控：错误率、p95 延迟、DO 存储用量、D1 行数、R2 用量。

### 14.4 兼容性与响应式

- 现代 Chromium / Firefox / Safari 最近两个大版本。
- 移动端：只读画布 + 审批操作；编辑提示使用桌面端。
- 深浅色主题沿用现有 CSS 变量。

### 14.5 测试策略

| 层级 | 工具 | 覆盖 |
| --- | --- | --- |
| 单元 | Vitest | 模型、端口契约、校验器、编译器、表达式、d3.hierarchy 布局树与确定性 |
| 组件 | Vitest + Testing Library | Inspector 表单、连接校验提示、运行面板 |
| 集成 | `@cloudflare/vitest-pool-workers` | FlowDO / RunDO / D1 API、鉴权 |
| E2E | Playwright | 创建节点、端口拖拽、嵌套、保存、登录、运行、审批 |
| 快照 | Vitest | 固定 flow fixture → machine config 黄金快照 |

编译器的黄金测试必须覆盖：

- start/end、instant、invoke、wait、delay；
- 子流程嵌套两层；
- 逻辑节点四种类型；
- 错误/超时分支；
- 多入边 merge；
- 循环检测。

## 15. 技术选型与工程结构

### 15.1 依赖

新增运行时依赖：

| 包 | 用途 |
| --- | --- |
| `xstate` | 编辑器 store、编译器/运行时；锁定 `6.0.0-beta.7` |
| `@xstate/react` | React 绑定（编辑器、运行面板）；锁定 `7.0.0-beta.0` |
| `d3-hierarchy` | 自动布局（`d3.hierarchy` + `d3.tree`） |
| 内置 `src/common/expression` | 同步 JSONata 子集，供 guard 与模板求值 |
| `zod` | 文档与动作配置校验 |
| `zod-to-json-schema` | Inspector 表单 schema |
| `@ebichu-cc/auth` | 标准版登录 |

开发依赖：

| 包 | 用途 |
| --- | --- |
| `vitest` | 单元/集成测试 |
| `@testing-library/react` | 组件测试 |
| `@playwright/test` | E2E |
| `@cloudflare/vitest-pool-workers` | Workers 集成测试 |
| `@types/d3-hierarchy` | d3-hierarchy 类型 |

### 15.2 目录结构（建议）

```text
src/
  middleware.ts                  # Astro 入口，转发到 server/middleware
  pages/                         # Astro 路由（独立保留）
    index.astro
    playground.astro
    flow/[id].astro
    api/flows/...
    api/runs/...
    api/approvals/[token].ts
    auth/...
  client/                        # 浏览器端 UI / 状态 / 持久化
    components/
      canvas/
        EditorToolbar.tsx
        ExecutionEditor.tsx
        ExpressionEditor.tsx
        FlowMetaPanel.tsx
        Inspector.tsx
        RunHighlight.tsx
        RunPanel.tsx
        VariablesPanel.tsx
      nodes/
        NodeShell.tsx
        StartNode.tsx
        EndNode.tsx
        TaskNode.tsx
        SubflowNode.tsx
        LogicNode.tsx
      edges/
        CustomEdge.tsx
      ui/
        button.tsx
        dropdown-menu.tsx
    containers/
      app.tsx
      Flow.tsx
      FlowList.tsx
    stores/
      editorMachine.ts
      persistenceActor.ts
      saveScheduler.ts
    persistence/
      repository.ts
      local.ts
      remote.ts
      index.ts
    layout/
      Layout.astro
    styles/
      global.css
    lib/
      utils.ts
  common/                        # 客户端 / 服务端共享的领域层
    model/
      flow.ts
      node.ts
      edge.ts
      port.ts
      factory.ts
      ids.ts
    validation/
      connection.ts
      document.ts
      types.ts
    compiler/
      compileFlow.ts
      demoActors.ts
    actions/
      registry.ts
      builtin.ts
      custom.ts
      types.ts
    layout/
      d3Hierarchy.ts
    graph/
      forkJoin.ts
    demo/
      demoDocument.ts
    expression/
      index.ts
    run/
      types.ts
    types/
      env.d.ts
  server/                        # Cloudflare Worker
    entry.ts                     # Worker 入口（wrangler main）
    middleware.ts                # 鉴权 middleware 实现
    auth.ts
    http.ts
    d1.ts
    flows.ts
    runs.ts
    runActions.ts
    customActions.ts
    FlowDO.ts
    RunDO.ts

migrations/                      # D1 迁移（仓库根目录）
  0002_flow_index.sql
```

### 15.3 环境与脚本

```jsonc
{
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "deploy": "astro build && wrangler deploy",
    "db:migrate:local": "wrangler d1 migrations apply editor --local --persist-to ../.ebichu-state",
    "db:migrate:remote": "wrangler d1 migrations apply editor --remote",
    "cf-typegen": "wrangler types",
    "test": "vitest run",
    "test:e2e": "playwright test"
  }
}
```

- 本地开发使用 Astro Cloudflare 适配器的本地运行时；通过 `persistState.path =
  '../.ebichu-state'` 与登录 worker 共享 D1/DO/R2 状态，从而共用同一份登录态。
  首次切换后需要对新状态目录执行一次 `pnpm db:migrate:local`。
- 本地密钥放 `.dev.vars`，不提交。
- 部署前运行 `pnpm db:migrate:remote`；DO 使用 `exports.FlowDO.storage = "sqlite"`。
- R2 桶需预先创建：`wrangler r2 bucket create flow-assets`
  （本项目已创建，绑定名 `FLOW_ASSETS`）。

### 15.4 本地调试 R2 动作

有两条路径，按是否需要真实 R2 选择：

1. **体验版 `/playground`（无需登录）**：`r2.*` 现在在 Demo 模式也可用，使用内存 mock（`demoR2Store`），key 规则与 Cloud 一致，文件以 `FileRef.dataUrl` 呈现。适合调试动作配置、模板变量、输出结构与 RunPanel 文件展示；刷新页面后 mock 数据清空。
2. **标准版 `/flow/:id`（真实 R2）**：本地 `astro dev` 通过 Miniflare 提供真实绑定。
   - 启动登录 worker（默认 `http://localhost:4321`），在 `http://localhost:4322/` 登录；未登录访问 `/flow/:id` 会 302 到 `/auth/login`。
   - D1 首次需 `pnpm db:migrate:local`。
   - 本地 R2 对象持久化在 `../.ebichu-state/v3/r2/flow-assets`。
   - 公共域名不会提供本地对象；RunPanel 的预览/下载走 `GET /api/runs/assets?key=flows/<flowId>/...` 鉴权代理。
   - `r2.putObject` 后可在运行时变量里查看 `FileRef`，或直接访问代理 URL 验证文件内容。

## 16. 里程碑

| 阶段 | 交付物 | 退出标准 |
| --- | --- | --- |
| M0 基础 | 依赖、领域模型、XState 编辑器 actor、localStorage 仓库、受控画布 | 可增删节点并持久化到 localStorage |
| M1 编辑体验 | CRUD、端口拖拽、连接校验、撤销重做、Inspector | 需求 1、4 验收通过 |
| M2 嵌套 | subflow 容器、拖入/解组、折叠、内部 start/end、d3.hierarchy 自动布局 | 需求 2 验收通过 |
| M3 编译 | `compileFlow`、逻辑节点、fork/join、导出 XState config、Demo 运行、内置演示流程 | 需求 5 与「直接作为配置」验收通过 · **已实现** |
| M4 动作 | 动作注册表、内置动作、Demo mock、运行时间线 | 需求 3 的 Demo 部分验收通过 · **已实现** |
| M5 云端持久化 | Auth 适配、FlowDO、D1 `flow_index` 索引、R2、API | 需求 6 的标准版保存/列表验收通过 · **已实现** |
| M6 服务端运行 | RunDO、持久化 clock、审批邮件、事件 API | 人工审批闭环验收通过 · **已实现** |
| M7 收尾 | 性能、可访问性、错误处理、文档、E2E | 质量门禁全绿 |

## 17. 验收标准

### 17.1 功能验收

1. **端口新建节点**
   - 从任意 `out` 端口拖到空白处松手，出现节点选择器；选择后新节点被创建、自动连线、自动选中。
   - 从 `out:true` 拖拽时，选择器只展示可接收布尔值的节点。
   - 点击节点 `+` 按钮可直接创建下游 `task`。

2. **嵌套子流程**
   - 可将节点拖入 `subflow`，坐标正确转换，父节点自动扩展。
   - 子流程包含内部 `start` / `end`，折叠后仍可运行。
   - 编译结果中，子流程为复合状态，子节点为嵌套 `states`。

3. **自定义动作**
   - Inspector 可添加 `ai.complete`、`r2.putObject`、`email.send`、`http.request`、`data.*`。
   - 配置经过 schema 校验；保存后编译为 `invoke` / entry actions。
   - Demo 模式动作使用 mock 并可见执行日志；Cloud 模式使用真实绑定。

4. **连线校验**
   - `end` 出边、`start` 入边、自环、跨边界、类型不兼容、逻辑节点多入边均被拒绝并提示原因。
   - 非法连接不会写入文档。

5. **逻辑节点**
   - `and` / `or` / `not` 按 operands 计算并走 `true` / `false` 分支。
   - `xor` 按 priority 命中第一条条件，缺少 `else` 或条件为空时编译失败。

6. **持久化**
   - Demo 刷新后数据保留；导出/导入 `.flow.json` 成功。
   - 标准版登录后可创建、保存、列出、搜索、删除流程。
   - 保存冲突返回 409 并给出处理选项。
   - 文档存于 FlowDO SQLite，D1 `editor.flow_index` 可查询到标题、标签、更新时间等基础信息。
   - 大资产写入 R2，鉴权后可读取。

7. **自动布局（d3.hierarchy）**
   - 点击「自动布局」后，同一层节点按 `d3.tree()` 坐标排列，方向与 `settings.direction` 一致。
   - 存在多入边（merge）、环、多个连通分量时仍能生成稳定布局，不崩溃。
   - 同一文档连续布局两次结果完全一致。
   - 嵌套子流程先布局内部，再以容器包围盒参与外层布局。

### 17.2 质量门禁

- `astro check` / TypeScript 无错误。
- 单元测试覆盖编译器、校验器、表达式、Repository。
- 编译器黄金快照稳定。
- E2E 覆盖：创建→连线→嵌套→保存→运行→审批。
- 无 `eval` / `new Function`；无明文密钥。
- Lighthouse 可访问性 ≥ 90（编辑器页面尽力而为）。

### 17.3 需求追踪矩阵

| 原始需求 | 对应章节 | 验收项 |
| --- | --- | --- |
| ReactFlow 主体，拖拽 / CRUD / layout | 6 | 17.1.1、17.1.2、17.1.7 |
| 整个 React Flow 状态可作为 XState 配置 | 4、9 | 17.1.3、17.1.5 |
| 1. 从 handle 新建下一级 node | 6.3 | 17.1.1 |
| 2. 嵌套，sub flow 作为 child state | 4.7、6.4、9.6 | 17.1.2 |
| 3. 节点自定义 actions（LLM / R2 / 邮件 / 人工） | 10 | 17.1.3、17.1.6 |
| 4. edge 根据上下游判断可否连接 | 7 | 17.1.4 |
| 5. 特殊逻辑节点 and/or/xor/not | 8 | 17.1.5 |
| 6. 体验版本地存储 / 标准版登录 + DO SQLite + D1 editor | 11、12 | 17.1.6 |

## 18. 风险与开放问题

### 18.1 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| XState 6 beta 的破坏性变更 | store/编译器/运行时返工，运行中 snapshot 失效 | 精确锁定 `6.0.0-beta.7`；snapshot 写入版本；升级前跑全量 M0/M1 冒烟与恢复测试；canary 部署 |
| `@xstate/react@7.0.0-beta.0` 不稳定 | 编辑器交互异常、SSR/hydration 问题 | 锁定 beta 版本；React 接入收敛到 `src/client/stores`；升级时优先跑 E2E |
| `@ebichu-cc/auth` 接口或部署方式未定 | 登录/鉴权阻塞 | 先定义 `AuthAdapter`，提供本地 mock；接入时只改适配器 |
| React Flow 嵌套坐标与拖动边界问题 | 子流程交互不稳定 | 统一坐标转换函数；E2E 覆盖拖入/拖出/解组；必要时限制跨层拖拽 |
| `d3.hierarchy` 只接受树，而流程是 DAG | 跨边交叉、层次感弱于完整分层布局 | 先构造主父生成树再交给 `d3.tree`；cross edge 不参与布局；提供宽度感知 sweep；后续可新增边路由 |
| localStorage 5MB 限制 | Demo 大数据丢失 | 容量预警、导出、限制单文档 1.5MB |
| DO SQLite 单对象存储上限 | 超大流程无法保存 | 限制 500 节点 / 2MB 文档；超出引导拆分 |
| fork/join 图形限制 | 复杂分支无法编译 | 编译期报 `E_FANOUT_AMBIGUOUS` 并说明原因；仅支持同层级线性分支；用平行展示等待节点 |
| 服务端动作安全（SSRF、密钥泄漏） | 安全事故 | allowlist、私网拦截、secretRef、审计日志 |
| 邮件送达率 | 审批通知失败 | 提供站内审批与重发；记录投递状态 |
| 长时间运行的 DO 成本 | 费用上升 | 限制并发/步数/时长；等待审批时释放 actor，仅保留快照 |

### 18.2 开放问题

1. **XState 6 beta 升级策略**：每次 beta 升级是否保留现有 snapshot？何时切到 stable？升级差异始终收敛在 `xstate-adapter.ts` 与 `src/client/stores`。
2. **`xstate/durable` 采用时机**：实验 API 稳定前，RunDO 是否继续使用自研 snapshot + clock + inbox。
3. **`@ebichu-cc/auth` 契约**：会话格式、cookie 名称、用户 ID 类型、是否支持组织/租户。
4. **并发语义**：v1 已把同层级线性分支编译为 XState `parallel`（AND 等全部完成，OR 首个完成）；嵌套 fork、等待节点分支等复杂图形何时支持。
5. **协作编辑**：是否规划多人实时协同；若需要，应尽早决定 Yjs 与 DO 的结合方式。
6. **模型供应商**：仅 Workers AI，还是需要 OpenAI/Anthropic 等外部网关。
7. **运行历史保留策略**：30 天是否合适；是否需要导出/归档。
8. **分享与权限**：是否需要 `unlisted` 只读链接、团队可见、公开模板市场。
9. **模板生态**：是否提供官方模板与一键克隆；模板是否需要独立市场页。
10. **审批渠道**：除邮件外，是否需要站内通知、Slack、Webhook。
11. **表达式能力边界**：JSONata 是否足够；是否需要更贴近 JavaScript 的语法子集（仍保持安全沙箱）。

---

## 附录 A：最小可用流程（可直接作为 fixture）

```json
{
  "schemaVersion": 1,
  "id": "flow_min",
  "version": 1,
  "meta": {
    "title": "最小流程",
    "tags": [],
    "createdAt": 1764614400000,
    "updatedAt": 1764614400000
  },
  "variables": [],
  "nodes": [
    { "id": "start", "type": "start", "position": { "x": 0, "y": 0 }, "data": { "label": "开始" } },
    {
      "id": "hello",
      "type": "task",
      "position": { "x": 0, "y": 120 },
      "data": {
        "label": "打招呼",
        "execution": {
          "kind": "instant",
          "steps": [
            { "id": "s1", "type": "data.set", "config": { "value": "hello" }, "assignTo": "greeting" }
          ]
        }
      }
    },
    {
      "id": "end",
      "type": "end",
      "position": { "x": 0, "y": 240 },
      "data": {
        "label": "结束",
        "execution": { "kind": "final", "outcome": "success" }
      }
    }
  ],
  "edges": [
    { "id": "e1", "source": "start", "target": "hello", "sourceHandle": "out", "targetHandle": "in" },
    { "id": "e2", "source": "hello", "target": "end", "sourceHandle": "out", "targetHandle": "in" }
  ],
  "viewport": { "x": 0, "y": 0, "zoom": 1 },
  "settings": {
    "direction": "TB",
    "allowCycles": false,
    "maxSteps": 1000,
    "layout": { "engine": "d3-hierarchy", "nodeGap": 40, "rankGap": 80, "componentGap": 120 }
  }
}
```

对应编译结果（核心部分）：

```ts
{
  id: 'flow_min',
  initial: 'start',
  context: { runId: '', flowId: 'flow_min', vars: {}, meta: { startedAt: 0, step: 0 } },
  states: {
    start: { always: { target: 'hello' } },
    hello: {
      entry: ['action:hello:s1'],
      always: { target: 'end' }
    },
    end: { type: 'final', entry: 'action:end:success' },
    __error: { type: 'final', entry: 'action:__error' },
    __timeout: { type: 'final', entry: 'action:__timeout' },
    __cancelled: { type: 'final', entry: 'action:__cancelled' }
  }
}
```
