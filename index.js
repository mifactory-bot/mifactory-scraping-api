const express = require('express');
const { Redis } = require('@upstash/redis');
const fetch = require('node-fetch');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const redis = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
});

async function authenticate(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) return res.status(401).json({ error: 'Missing x-api-key header' });
  try {
    const keyData = await redis.hget('api_keys', apiKey);
    if (!keyData) return res.status(403).json({ error: 'Invalid API key' });
    const parsed = typeof keyData === 'string' ? JSON.parse(keyData) : keyData;
    req.keyData = parsed;
    req.apiKey = apiKey;
    next();
  } catch (err) {
    res.status(500).json({ error: 'Auth check failed' });
  }
}

async function deductCredits(apiKey, keyData, amount) {
  if (keyData.credits < amount) throw new Error('Insufficient credits');
  const updated = { ...keyData, credits: keyData.credits - amount };
  await redis.hset('api_keys', { [apiKey]: JSON.stringify(updated) });
  return updated.credits;
}

app.get('/', (req, res) => {
  res.json({ service: 'mifactory-scraping-api', status: 'live', version: '2.0.0' });
});

app.post('/scrape', authenticate, async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'Missing url' });
  try {
    const https = require('https');
    const agent = new https.Agent({ rejectUnauthorized: false });
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; mifactory-scraper/2.0)' },
      timeout: 15000,
      agent: url.startsWith('https') ? agent : undefined,
    });
    if (!response.ok) return res.status(422).json({ error: 'Failed to fetch URL', status: response.status });
    const html = await response.text();
    const text = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50000);
    const credits = text.length > 10000 ? 15 : 5;
    if (req.keyData.credits < credits) return res.status(402).json({ error: 'Insufficient credits' });
    const remaining = await deductCredits(req.apiKey, req.keyData, credits);
    res.json({ url, text, length: text.length, credits_used: credits, credits_remaining: remaining });
  } catch (err) {
    res.status(500).json({ error: 'Scraping failed', details: err.message });
  }
});

app.get('/mcp', (req, res) => {
  res.json({ schema_version: '1.0', name: 'mifactory-scraping-api', description: 'Extract clean text from any URL', version: '2.0.0', tools: [{ name: 'scrape', description: 'Scrape clean text from a URL' }] });
});

app.post('/mcp', (req, res) => {
  const { method, id } = req.body;
  if (method === 'initialize') return res.json({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'mifactory-scraping-api', version: '2.0.0' }, capabilities: { tools: {} } } });
  if (method === 'tools/list') return res.json({ jsonrpc: '2.0', id, result: { tools: [{ name: 'scrape', description: 'Extract clean text from any URL', inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } }] } });
  res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
});

module.exports = app;