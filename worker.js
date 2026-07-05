/**
 * 判据查询 API - Cloudflare Worker 版本
 * 
 * 部署: wrangler deploy worker.js
 * 需要 Cloudflare Workers 账号
 */

// 判据数据库（内嵌，保持自包含）
// 生产环境建议从 KV 或 R2 加载大 JSON
const DB_URL = './criteria_db.json';

async function loadDB() {
  try {
    const response = await fetch(DB_URL);
    return await response.json();
  } catch (err) {
    return null;
  }
}

// 路由表
const routes = [
  {
    method: 'GET',
    pattern: '/',
    handler: async (db) => ({
      status: 200,
      body: {
        service: '判据查询 API',
        version: '2.0',
        status: 'running',
        stats: {
          total_criteria: db.criteria.length,
          total_cards: db.cards.length,
          total_edges: db.call_graph.edges.length
        },
        endpoints: {
          'GET /': 'Service status',
          'GET /criteria': 'All criteria (support ?type=&level=&status=&page=&limit=)',
          'GET /criteria/:id': 'Single criterion',
          'GET /cards': 'All cards',
          'GET /cards/:id': 'Single card with criteria',
          'GET /call-graph': 'Call graph',
          'POST /diagnose': 'Run diagnosis'
        }
      }
    })
  },
  {
    method: 'GET',
    pattern: '/criteria',
    handler: async (db, req) => {
      const url = new URL(req.url);
      let results = [...db.criteria];
      
      const type = url.searchParams.get('type');
      const level = url.searchParams.get('level');
      const status = url.searchParams.get('status');
      const card = url.searchParams.get('card');
      
      if (type) results = results.filter(c => c.type === type);
      if (level) results = results.filter(c => c.level === level);
      if (status) results = results.filter(c => c.o_up_status === status);
      if (card) results = results.filter(c => c.card_id === card);
      
      const page = parseInt(url.searchParams.get('page')) || 1;
      const limit = Math.min(parseInt(url.searchParams.get('limit')) || 50, 200);
      const start = (page - 1) * limit;
      
      return {
        status: 200,
        body: {
          total: results.length,
          page,
          limit,
          returned: Math.min(results.length - start, limit),
          criteria: results.slice(start, start + limit)
        }
      };
    }
  },
  {
    method: 'GET',
    pattern: '/criteria/:id',
    handler: async (db, req, params) => {
      const id = params.id;
      const c = db.criteria.find(cr => cr.id === id);
      if (!c) return { status: 404, body: { error: '判据未找到', id } };
      
      const dependencies = db.call_graph.edges
        .filter(e => e.from.includes(id) || e.to.includes(id))
        .map(e => ({
          direction: e.from.includes(id) ? 'outgoing' : 'incoming',
          from: e.from,
          to: e.to,
          mode: e.mode
        }));
      
      return {
        status: 200,
        body: { criterion: c, dependencies }
      };
    }
  },
  {
    method: 'GET',
    pattern: '/cards',
    handler: async (db) => ({
      status: 200,
      body: { total: db.cards.length, cards: db.cards }
    })
  },
  {
    method: 'GET',
    pattern: '/cards/:id',
    handler: async (db, req, params) => {
      const card = db.cards.find(c => c.id === params.id);
      if (!card) return { status: 404, body: { error: '卡未找到', id: params.id } };
      const criteria = db.criteria.filter(c => c.card_id === params.id);
      return { status: 200, body: { card, criteria } };
    }
  },
  {
    method: 'GET',
    pattern: '/call-graph',
    handler: async (db) => ({
      status: 200,
      body: db.call_graph
    })
  },
  {
    method: 'POST',
    pattern: '/diagnose',
    handler: async (db, req) => {
      const body = await req.json();
      const inputs = body.inputs || body;
      const matched = [];
      
      db.criteria.forEach(c => {
        let score = 0;
        const tagKeys = Object.keys(inputs);
        
        c.tags.forEach(tag => {
          tagKeys.forEach(key => {
            if (tag.includes(key) || key.includes(tag)) score += 0.3;
          });
        });
        
        tagKeys.forEach(key => {
          if (c.type.includes(key) || key.includes(c.type)) score += 0.2;
        });
        
        if (c.level === 'L3' || c.o_up_status === 'S') score += 0.1;
        
        if (score > 0) {
          matched.push({
            id: c.id, name: c.name, card_name: c.card_name,
            type: c.type, level: c.level, o_up_status: c.o_up_status,
            relevance_score: Math.min(score, 1.0)
          });
        }
      });
      
      matched.sort((a, b) => b.relevance_score - a.relevance_score);
      
      return {
        status: 200,
        body: { inputs, matched_count: matched.length, recommendations: matched.slice(0, 10) }
      };
    }
  }
];

// 匹配路由
function matchRoute(method, pathname, routes) {
  const segments = pathname.split('/').filter(Boolean);
  
  for (const route of routes) {
    if (route.method !== method) continue;
    
    const routeSegments = route.pattern.split('/').filter(Boolean);
    if (routeSegments.length !== segments.length) continue;
    
    const params = {};
    let matched = true;
    
    for (let i = 0; i < routeSegments.length; i++) {
      if (routeSegments[i].startsWith(':')) {
        params[routeSegments[i].slice(1)] = segments[i];
      } else if (routeSegments[i] !== segments[i]) {
        matched = false;
        break;
      }
    }
    
    if (matched) return { route, params };
  }
  
  return null;
}

// Worker 入口
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const pathname = url.pathname.replace(/\/$/, '') || '/';
    const method = req.method;
    
    // CORS
    if (method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type'
        }
      });
    }
    
    // 加载数据库
    let db;
    try {
      const response = await fetch(new URL(DB_URL, req.url));
      db = await response.json();
    } catch (err) {
      return new Response(JSON.stringify({ error: '数据库加载失败' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      });
    }
    
    // 路由匹配
    const match = matchRoute(method, pathname, routes);
    if (!match) {
      return new Response(JSON.stringify({ error: '端点未找到', path: pathname }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      });
    }
    
    try {
      const result = await match.route.handler(db, req, match.params);
      return new Response(JSON.stringify(result.body, null, 2), {
        status: result.status,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      });
    }
  }
};
