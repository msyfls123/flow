# flow

Cloudflare + Astro + React Flow + XState 的可视化工作流编辑器。

画布上的流程图会直接编译为 XState 状态机配置，可在浏览器体验版或 Cloudflare Durable Object 中运行。

## 开发

```sh
pnpm install
pnpm dev
```

后台运行开发服务器：

```sh
astro dev --background
astro dev status
astro dev logs
astro dev stop
```

## 构建与部署

```sh
pnpm build
pnpm deploy
```

## 文档

- [SPEC.md](./SPEC.md)：领域模型、编辑器、编译器、动作、持久化与运行时规格
- [Astro 文档](https://docs.astro.build)
- [Cloudflare Workers 文档](https://developers.cloudflare.com/workers/)
