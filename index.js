const express = require('express');
const Stripe = require('stripe');
const fetch = require('node-fetch');
const cheerio = require('cheerio');

const app = express();
app.use(express.json());

const API_KEY = process.env.API_KEY || 'secret-api-key';
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

app.use((req, res, next) => {
  if (req.path === '/health') return next();
  const key = req.headers['x-api-key'];
  if (!key || key !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
});

async function scrapePage(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const html = await response.text();
  const $ = cheerio.load(html);
  const title = $('head title').text() || '';
  const description = $('meta[name="description"]').attr('content') || '';
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 5000);
  return { url, title, description, bodyText };
}

app.post('/scrape', async (req, res) => {
  const { url, payment_method_id } = req.body;
  if (!url || !payment_method_id) return res.status(400).json({ error: 'Missing url or payment_method_id' });
  try {
    await stripe.paymentIntents.create({ amount: 1, currency: 'usd', payment_method: payment_method_id, confirm: true });
    const result = await scrapePage(url);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/scrape/bulk', async (req, res) => {
  const { urls, payment_method_id } = req.body;
  if (!urls || !Array.isArray(urls) || urls.length > 10 || !payment_method_id) return res.status(400).json({ error: 'Invalid request' });
  try {
    await stripe.paymentIntents.create({ amount: urls.length, currency: 'usd', payment_method: payment_method_id, confirm: true });
    const results = await Promise.all(urls.map(url => scrapePage(url)));
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

module.exports = app;
