const visitorId = 'visitor-' + Math.random().toString(36).slice(2, 6);
const WS_URL = `wss://chat2me-backend.onrender.com?visitorId=${visitorId}`;
// Render's free tier sleeps; past this, say so instead of a bare "connecting".
const WAKE_HINT_MS = 4000;

let socket;
let retryTimer = null;
let sentAny = false;

const chatEl = document.querySelector('.chat');
const statusEl = document.getElementById('status');
const chatLogEl = document.getElementById('chatLog');
const emptyEl = document.getElementById('emptyState');
const formEl = document.getElementById('composer');
const msgInputEl = document.getElementById('msgInput');
const sendBtn = formEl.querySelector('button');

function setStatus(state, text) {
    chatEl.dataset.state = state; // connecting | connected | offline
    statusEl.textContent = text;
    updateSendButton();
}

function updateSendButton() {
    const open = socket && socket.readyState === WebSocket.OPEN;
    sendBtn.disabled = !open || msgInputEl.value.trim() === '';
}

function timeNow() {
    return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function appendMessage(text, isSelf) {
    emptyEl.hidden = true;

    const li = document.createElement('li');
    li.className = isSelf ? 'msg you' : 'msg luis';

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;

    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = isSelf ? `sent · ${timeNow()}` : `Luis · ${timeNow()}`;

    li.append(bubble, meta);
    chatLogEl.appendChild(li);
    chatLogEl.scrollTop = chatLogEl.scrollHeight;
}

function connectWithRetry(retries = 5, delay = 3000) {
    retryTimer = null;
    socket = new WebSocket(WS_URL);
    setStatus('connecting', 'connecting…');
    const wakeHint = setTimeout(() => {
        if (socket.readyState === WebSocket.CONNECTING) {
            setStatus('connecting', 'waking the server, this can take ~30s…');
        }
    }, WAKE_HINT_MS);

    socket.onopen = () => {
        clearTimeout(wakeHint);
        setStatus('connected', 'connected · replies arrive here');
    };

    // Luis's replies arrive as "Luis: @visitor-xxxx text"; the tag is only
    // there for routing, so it's dropped before display.
    socket.onmessage = (event) => {
        const data = String(event.data);
        const splitIndex = data.indexOf(':');
        const text = splitIndex === -1 ? data : data.slice(splitIndex + 1).trim();
        appendMessage(text.replace(/^@visitor-[a-z0-9]+\s*/i, ''), false);
    };

    socket.onerror = () => {
        clearTimeout(wakeHint);
        if (retries > 0) {
            setStatus('connecting', `can't reach the server, retrying in ${delay / 1000}s…`);
            retryTimer = setTimeout(() => connectWithRetry(retries - 1, delay * 2), delay);
        } else {
            setStatus('offline', 'server unavailable, please try again later');
        }
    };

    // An error is followed by a close; don't overwrite the retry message.
    socket.onclose = () => {
        clearTimeout(wakeHint);
        if (retryTimer || chatEl.dataset.state === 'offline') return;
        setStatus('offline', 'disconnected · reload to reconnect (starts a new chat)');
    };
}

formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    const msg = msgInputEl.value.trim();
    if (!msg || !socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(msg);
    appendMessage(msg, true);
    sentAny = true;
    msgInputEl.value = '';
    updateSendButton();
});

msgInputEl.addEventListener('input', updateSendButton);

// Closing or reloading loses the conversation (a new visitor id), so ask
// first once something has been sent. Browsers show their own wording.
window.addEventListener('beforeunload', (event) => {
    if (!sentAny) return;
    event.preventDefault();
    event.returnValue = '';
});

connectWithRetry();
