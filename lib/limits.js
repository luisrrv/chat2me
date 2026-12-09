// Server-side limits on visitor messages. Every message becomes a LINE push
// message, which counts against the channel's monthly quota and lands on
// Luis's phone, so the server, not the browser, decides what gets through.
//
// - per visitor: a minimum gap between messages, and a length cap
// - global: a ceiling per minute and per day across all visitors. Visitor
//   ids are chosen by the client (a script can open many), so only a global
//   ceiling actually bounds what reaches LINE. Per-IP limits were left out:
//   behind Render's proxies the client IP isn't reliable without more setup.

const LIMITS = {
	maxLength: 300,
	minGapMs: 2000,
	perMinute: 20,
	perDay: 100,
};

function createLimiter(limits = LIMITS, now = () => Date.now()) {
	const lastByVisitor = new Map();
	let minute = { start: 0, count: 0 };
	let day = { start: 0, count: 0 };

	// Returns null if the message may go to LINE, or a reason it may not.
	function check(visitorId, text) {
		const t = now();
		if (text.length === 0) return 'empty';
		if (text.length > limits.maxLength) return 'too_long';

		const last = lastByVisitor.get(visitorId);
		if (last !== undefined && t - last < limits.minGapMs) return 'too_fast';

		if (t - minute.start >= 60_000) minute = { start: t, count: 0 };
		if (t - day.start >= 86_400_000) day = { start: t, count: 0 };
		if (minute.count >= limits.perMinute || day.count >= limits.perDay) return 'busy';

		lastByVisitor.set(visitorId, t);
		minute.count++;
		day.count++;
		return null;
	}

	function forget(visitorId) {
		lastByVisitor.delete(visitorId);
	}

	return { check, forget };
}

module.exports = { LIMITS, createLimiter };
