const express = require('express');
const http = require('http');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const cfg = require('./src/config');
const presence = require('./src/presence');
const premium = require('./src/premium');
const { router, userFromToken } = require('./src/routes');

async function start(port = cfg.PORT, uri = cfg.MONGODB_URI) {
  await mongoose.connect(uri);
  await Promise.all(Object.values(mongoose.models).map(m => m.init().catch(e => console.warn('index warning:', e.message))));

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://challenges.cloudflare.com'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https://flagcdn.com'],
        connectSrc: ["'self'", 'ws:', 'wss:', 'https://challenges.cloudflare.com'],
        frameSrc: ['https://challenges.cloudflare.com'],
        mediaSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
      },
    },
  }));
  // Health check for Render / Railway / load balancers
  app.get('/health', (req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.status(dbReady ? 200 : 503).json({ ok: dbReady, uptimeSec: Math.round(process.uptime()) });
  });
  // Raw body required before express.json() for HMAC webhook signature verification
  app.post('/api/premium/webhook', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res, next) => {
    try {
      const r = await premium.handleRazorpayWebhook(req.body, req.headers['x-razorpay-signature']);
      if (!r.ok) return res.status(r.status || 400).json({ error: r.error });
      res.json(r);
    } catch (e) { next(e); }
  });
  app.use(express.json({ limit: '10kb' }));
  app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }), router);
  app.use(express.static('public'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Server error' }); });

  presence.init(io);

  // Default namespace: authenticated community presence
  io.use(async (socket, next) => {
    try { socket.user = await userFromToken(socket.handshake.auth && socket.handshake.auth.token); next(); }
    catch (e) { next(new Error('Unauthorized')); }
  });
  io.on('connection', async socket => {
    const uid = String(socket.user._id);
    socket.join('user:' + uid);
    await presence.addSocket(uid, socket.id);
    socket.emit('ready', { id: uid });
    socket.on('status:set', async s => { if (['available', 'busy'].includes(s)) await presence.setStatus(uid, s); });
    socket.on('disconnect', () => presence.removeSocket(uid, socket.id).catch(console.error));
  });

  // /chat namespace: anonymous random video/text chat
  require('./src/randomChat')(io.of('/chat'));

  await new Promise(r => server.listen(port, r));
  return { app, server, io, close: async () => { presence.stop(); io.close(); await mongoose.disconnect(); } };
}

module.exports = { start };
if (require.main === module) {
  start().then(instance => {
    console.log('Cmingle running on http://localhost:' + cfg.PORT);
    const shutdown = () => instance.close().finally(() => process.exit(0));
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  }).catch(e => { console.error(e); process.exit(1); });
}
