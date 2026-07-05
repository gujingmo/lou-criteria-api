/**
 * 判据查询 API - Node.js Server
 * 
 * 超薄REST API，提供判据查询、调用图、诊断接口
 * 部署方式：node server.js（本地）或 wrangler deploy（Cloudflare Worker）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

// 启动时加载判据数据库
const DB_PATH = path.join(__dirname, 'criteria_db.json');
let db;

try {
  db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  console.log(`[加载] ${db.criteria.length} 条判据, ${db.call_graph.edges.length} 条调用边`);
} catch (err) {
  console.error('[错误] 无法加载数据库:', err.message);
  process.exit(1);
}

// 创建判据索引 (id -> criteria)
const criteriaIndex = {};
db.criteria.forEach(c => {
  criteriaIndex[c.id] = c;
});

// 创建卡索引 (card_id -> card)
const cardIndex = {};
db.cards.forEach(c => {
  cardIndex[c.id] = c;
});

/**
 * 解析请求体 (JSON)
 */
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(new Error('无效JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * 发送JSON响应
 */
function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data, null, 2));
}

/**
 * 诊断引擎：输入系统参数，返回匹配的判据
 */
function diagnose(inputs) {
  const matched = [];
  
  db.criteria.forEach(c => {
    // 基础匹配：所有判据都返回，标记相关度
    const score = calculateRelevance(c, inputs);
    if (score > 0) {
      matched.push({
        id: c.id,
        name: c.name,
        card_name: c.card_name,
        type: c.type,
        level: c.level,
        o_up_status: c.o_up_status,
        relevance_score: score
      });
    }
  });
  
  // 按相关度排序
  matched.sort((a, b) => b.relevance_score - a.relevance_score);
  
  return {
    inputs,
    matched_count: matched.length,
    recommendations: matched.slice(0, 10),
    all_matched: matched
  };
}

/**
 * 计算判据与输入的相关度
 * 注：这是一个轻量实现，后续可升级为基于标签权重匹配
 */
function calculateRelevance(criterion, inputs) {
  let score = 0;
  const tagKeys = Object.keys(inputs);
  
  // 按标签匹配
  criterion.tags.forEach(tag => {
    tagKeys.forEach(key => {
      if (tag.includes(key) || key.includes(tag)) {
        score += 0.3;
      }
    });
  });
  
  // 按类型匹配
  tagKeys.forEach(key => {
    if (criterion.type.includes(key) || key.includes(criterion.type)) {
      score += 0.2;
    }
  });
  
  // 数值参数匹配 (todo: 基于θ阈值的精确匹配)
  if (criterion.level === 'L3' || criterion.o_up_status === 'S') {
    score += 0.1; // 操作化判据优先
  }
  
  return Math.min(score, 1.0);
}

/**
 * 路由处理
 */
const routes = {
  // GET / - 服务状态
  'GET /': async (req, res) => {
    json(res, 200, {
      service: '判据查询 API',
      version: '2.0',
      status: 'running',
      stats: {
        total_criteria: db.criteria.length,
        total_cards: db.cards.length,
        total_edges: db.call_graph.edges.length,
        last_updated: db.meta.created
      },
      endpoints: {
        'GET /criteria': 'Get all criteria',
        'GET /criteria/:id': 'Get a single criterion with dependency chain',
        'GET /cards': 'Get all cards',
        'GET /cards/:id': 'Get a single card with its criteria',
        'GET /call-graph': 'Get the full call graph',
        'POST /diagnose': 'Run diagnosis with input parameters'
      }
    });
  },
  
  // GET /criteria - 所有判据
  'GET /criteria': async (req, res) => {
    const query = url.parse(req.url, true).query;
    let results = [...db.criteria];
    
    // 筛选
    if (query.type) results = results.filter(c => c.type === query.type);
    if (query.level) results = results.filter(c => c.level === query.level);
    if (query.status) results = results.filter(c => c.o_up_status === query.status);
    if (query.card) results = results.filter(c => c.card_id === query.card);
    
    // 分页
    const page = parseInt(query.page) || 1;
    const limit = Math.min(parseInt(query.limit) || 50, 200);
    const start = (page - 1) * limit;
    const paged = results.slice(start, start + limit);
    
    json(res, 200, {
      total: results.length,
      page,
      limit,
      returned: paged.length,
      criteria: paged
    });
  },
  
  // GET /criteria/:id - 单条判据
  'GET /criteria/:id': async (req, res, id) => {
    const c = criteriaIndex[id];
    if (!c) {
      return json(res, 404, { error: '判据未找到', id });
    }
    
    // 附上依赖链
    const dependencies = db.call_graph.edges
      .filter(e => e.from.includes(id) || e.to.includes(id))
      .map(e => ({
        direction: e.from.includes(id) ? 'outgoing' : 'incoming',
        from: e.from,
        to: e.to,
        mode: e.mode,
        trigger: e.trigger,
        exit: e.exit
      }));
    
    json(res, 200, {
      criterion: c,
      dependencies,
      card: cardIndex[c.card_id] || null
    });
  },
  
  // GET /cards - 所有卡
  'GET /cards': async (req, res) => {
    const cards = db.cards.map(c => ({
      ...c,
      criteria_count: db.criteria.filter(cr => cr.card_id === c.id).length
    }));
    json(res, 200, { total: cards.length, cards });
  },
  
  // GET /cards/:id - 单张卡及判据
  'GET /cards/:id': async (req, res, id) => {
    const card = cardIndex[id];
    if (!card) {
      return json(res, 404, { error: '卡未找到', id });
    }
    const criteria = db.criteria.filter(c => c.card_id === id);
    json(res, 200, { card, criteria });
  },
  
  // GET /call-graph - 调用图
  'GET /call-graph': async (req, res) => {
    json(res, 200, db.call_graph);
  },
  
  // POST /diagnose - 诊断
  'POST /diagnose': async (req, res) => {
    try {
      const body = await parseBody(req);
      const result = diagnose(body.inputs || body);
      json(res, 200, result);
    } catch (err) {
      json(res, 400, { error: err.message });
    }
  }
};

// 匹配路由
const routeEntries = Object.entries(routes);

// 创建服务器
const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const method = req.method;
  const pathname = parsedUrl.pathname.replace(/\/$/, '') || '/';
  
  // CORS 预检
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }
  
  // 路由匹配（支持路径参数）
  for (const [routeKey, handler] of routeEntries) {
    const [routeMethod, ...routeParts] = routeKey.split(' ');
    const routePath = routeParts.join(' ').replace(/\/$/, '') || '/';
    
    if (method !== routeMethod) continue;
    
    const routeSegments = routePath.split('/');
    const pathSegments = pathname.split('/');
    
    if (routeSegments.length !== pathSegments.length) continue;
    
    let match = true;
    const params = {};
    
    for (let i = 0; i < routeSegments.length; i++) {
      if (routeSegments[i].startsWith(':')) {
        params[routeSegments[i].slice(1)] = pathSegments[i];
      } else if (routeSegments[i] !== pathSegments[i]) {
        match = false;
        break;
      }
    }
    
    if (match) {
      try {
        await handler(req, res, params.id);
      } catch (err) {
        json(res, 500, { error: '服务器内部错误', message: err.message });
      }
      return;
    }
  }
  
  // 404
  json(res, 404, { error: '端点未找到', path: pathname });
});

// 启动
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`[启动] 判据查询API http://localhost:${PORT}`);
  console.log(`[端点]`);
  console.log(`  GET  /            - 服务状态`);
  console.log(`  GET  /criteria    - 所有判据`);
  console.log(`  GET  /criteria/:id- 单条判据`);
  console.log(`  GET  /cards       - 所有卡`);
  console.log(`  GET  /cards/:id   - 单张卡`);
  console.log(`  GET  /call-graph  - 调用图`);
  console.log(`  POST /diagnose    - 诊断`);
});
