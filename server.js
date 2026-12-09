require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const WebSocket = require('ws');
const http = require('http');
const path = require('path');

const app = express();
const server = http.createServer(app);
const port = process.env.PORT || 3000;

const { sendToLine } = require('./lib/line');
const { isValidLineSignature } = require('./lib/signature');
const { createLimiter } = require('./lib/limits');

const limiter = createLimiter();

// Serve static files from the /public directory
app.use(express.static(path.join(__dirname, 'public')));
// Keep the raw bytes too: the webhook signature is computed over them.
app.use(bodyParser.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));

// Process metrics — used during load testing and useful in production
app.get('/metrics', (req, res) => {
  const m = process.memoryUsage();
  res.json({
    rss_mb: Math.round(m.rss / 1024 / 1024),
    heap_used_mb: Math.round(m.heapUsed / 1024 / 1024),
    heap_total_mb: Math.round(m.heapTotal / 1024 / 1024),
    active_connections: clients.size,
    uptime_s: Math.round(process.uptime()),
  });
});

// In-memory visitor connections
const clients = new Map(); // visitorId => WebSocket

// Setup WebSocket server
const wss = new WebSocket.Server({ noServer: true });

wss.on('connection', (ws, request, visitorId) => {
    clients.set(visitorId, ws);
    console.log(`✅ Connected: ${visitorId}`);

	ws.on('message', async (msg) => {
		const messageText = msg.toString();

		// Load-test path: echo ack with original timestamp for RTT measurement
		if (process.env.LOAD_TEST === '1') {
			try {
				const parsed = JSON.parse(messageText);
				if (parsed && parsed._t) {
					ws.send(JSON.stringify({ type: 'ack', _t: parsed._t }));
					return;
				}
			} catch (_) { /* not JSON — fall through to normal handling */ }
		}

		// Rejections go back as JSON; Luis's replies always start with "Luis:",
		// so the page can tell them apart.
		const text = messageText.trim();
		const rejected = limiter.check(visitorId, text);
		if (rejected) {
			if (rejected !== 'empty') ws.send(JSON.stringify({ type: 'rejected', reason: rejected }));
			console.warn(`🚫 ${visitorId}: message not forwarded (${rejected})`);
			return;
		}

		console.log(`📩 Message from ${visitorId}: ${text}`);
		await sendToLine(visitorId, text);
	});

    ws.on('close', () => {
        clients.delete(visitorId);
        limiter.forget(visitorId);
        console.log(`❌ Disconnected: ${visitorId}`);
    });
});

// Handle WebSocket upgrade
server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const visitorId = url.searchParams.get('visitorId');

    if (!visitorId) {
        socket.destroy();
        return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, visitorId);
    });
});

// Start HTTP server
server.listen(port, () => {
    console.log(`🚀 Server running on http://localhost:${port}`);
});

// Webhook endpoint for LINE messages
app.post('/webhook', async (req, res) => {
	// Load tests post unsigned webhooks and never talk to LINE, so they skip
	// the check. Everywhere else a missing secret rejects everything (fail
	// closed) rather than letting unsigned requests through.
	if (process.env.LOAD_TEST !== '1') {
		const secret = process.env.LINE_CHANNEL_SECRET;
		if (!secret) {
			console.error('❌ LINE_CHANNEL_SECRET is not set; rejecting webhook.');
			return res.sendStatus(500);
		}
		if (!isValidLineSignature(req.rawBody, req.get('x-line-signature'), secret)) {
			console.warn('⚠️ Webhook with a missing or invalid signature; rejected.');
			return res.sendStatus(401);
		}
	}

	const events = req.body.events;

	if (!Array.isArray(events)) {
		return res.sendStatus(400);
	}

	for (const event of events) {
		if (event.type !== 'message' || event.message.type !== 'text') continue;

		const replyText = event.message.text.trim();
		const match = replyText.match(/^@visitor-([a-z0-9]+)\s+(.*)/is);

		if (!match) {
			console.warn(`⚠️ Reply has no @visitor- prefix; ignoring: "${replyText}"`);
			continue;
		}

		const visitorId = `visitor-${match[1]}`;
		const messageToSend = match[2];
		const visitorSocket = clients.get(visitorId);

		if (visitorSocket && visitorSocket.readyState === 1) {
			visitorSocket.send(`Luis: @${visitorId} ${messageToSend}`);
			console.log(`🔁 Replied to ${visitorId}: ${messageToSend}`);
		} else {
			console.warn(`⚠️ Visitor ${visitorId} not connected; reply dropped.`);
		}
	}

	res.sendStatus(200);
});