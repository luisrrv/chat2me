const visitorId = 'visitor-' + Math.random().toString(36).slice(2, 6);
const WS_URL = `wss://chat2me-backend.onrender.com?visitorId=${visitorId}`;
// Render's free tier sleeps; past this, say so instead of a bare "connecting".
const WAKE_HINT_MS = 4000;
// Matches the server's minimum gap per visitor (lib/limits.js), so normal
// typing never hits the server-side limit.
const SEND_GAP_MS = 2000;
const REJECTED_TEXT = {
    too_fast: 'not sent · wait a moment between messages',
    too_long: 'not sent · keep it under 300 characters',
    busy: 'not sent · too many messages right now, try again in a few minutes',
};

let socket;
let retryTimer = null;
let sentAny = false;
let nextSendAt = 0;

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
    sendBtn.disabled = !open || msgInputEl.value.trim() === '' || Date.now() < nextSendAt;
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

// The server refused the last message: mark it, and give the text back so
// it can be sent again.
function markLastRejected(reason) {
    const mine = chatLogEl.querySelectorAll('.msg.you');
    const last = mine[mine.length - 1];
    if (!last) return;
    last.classList.add('rejected');
    last.querySelector('.meta').textContent = REJECTED_TEXT[reason] || 'not sent';
    if (msgInputEl.value.trim() === '') {
        msgInputEl.value = last.querySelector('.bubble').textContent;
        updateSendButton();
    }
}

function connectWithRetry(retries = 5, delay = 3000) {
    retryTimer = null;
    socket = new WebSocket(WS_URL);
    setStatus('connecting', 'connecting…');
    const wakeHint = setTimeout(() => {
        if (socket.readyState === WebSocket.CONNECTING) {
            setStatus('connecting', 'waking the server, this can take up to a minute…');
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
        if (data.startsWith('{')) {
            try {
                const notice = JSON.parse(data);
                if (notice.type === 'rejected') markLastRejected(notice.reason);
            } catch { /* not a notice */ }
            return;
        }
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
    if (!msg || !socket || socket.readyState !== WebSocket.OPEN || Date.now() < nextSendAt) return;
    socket.send(msg);
    appendMessage(msg, true);
    sentAny = true;
    msgInputEl.value = '';
    nextSendAt = Date.now() + SEND_GAP_MS;
    setTimeout(updateSendButton, SEND_GAP_MS);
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
