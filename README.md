# 判据查询 API (Criteria Query API)

> 基于 T 算子 + 漏框架的结构化判据数据库，提供 REST API 供 AI 治理/合规/风险评估工具集成。

## 快速开始

```bash
# 获取所有判据
curl https://criteria.lou-framework.dev/criteria

# 获取单条判据（含依赖链）
curl https://criteria.lou-framework.dev/criteria/Ch44

# 获取调用图
curl https://criteria.lou-framework.dev/call-graph

# 诊断：输入系统参数，返回判据匹配结果
curl -X POST https://criteria.lou-framework.dev/diagnose \
  -H "Content-Type: application/json" \
  -d '{"inputs": {"制度冗余度": 0.35, "噪声水平": "高"}}'
```

## 数据源

| 数据集 | 记录数 | 大小 | 格式 |
|--------|:------:|:----:|:------|
| criteria_db.json | 164 条判据 | ~76KB | JSON |
| 调用图 | 13 条边 + 20 节点 | 内嵌 | JSON |
| O/U/P 分层 | S=19 / O=145 | 标记 | JSON |

## 判据结构

每条判据包含：

```json
{
  "id": "Ch44",
  "name": "三问优先级判据",
  "card_id": "card_01",
  "card_name": "方向诊断",
  "type": "direction",
  "description": "域间映射的完备性判据",
  "status": "active",
  "o_up_status": "O",
  "level": "L1",
  "tags": ["方向", "优先级", "映射"],
  "weight": 0.5
}
```

## 调用图结构

```json
{
  "edges": [
    {
      "from": "Ch16·噪声最小化",
      "to": "Ch56·挫锐解纷",
      "mode": "模式1",
      "trigger": "噪声检测完成",
      "exit": "降噪完成+连续2个正确判断"
    }
  ],
  "nodes": [
    {
      "id": "Ch16·噪声最小化",
      "layer": "S",
      "out_degree": 1,
      "in_degree": 2
    }
  ]
}
```

## 部署

### 方式一：Cloudflare Worker（推荐）

将 `worker.js` 部署到 Cloudflare Workers：

```bash
wrangler deploy worker.js
```

### 方式二：本地 Node.js

```bash
npm install
node server.js
# Server running on http://localhost:3000
```

## 许可证

MIT License

## 相关项目

- [漏框架 (G(V,E∪E'))](https://github.com/your-org/lou-framework) — 系统漏与堵的结构化诊断框架
- [T 算子认知工具包](https://github.com/your-org/t-operator) — 道德经×判据体系的工具化实现

---

> 判据维护：[小玄子工作室](https://github.com/your-org)
> 判据版本：2.0 | 更新日期：2026-07-05
> 当前判据状态：14[O] / 94[U] / 0[P] → 持续操作化中
