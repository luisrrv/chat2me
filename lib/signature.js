const crypto = require('crypto');

// LINE signs every webhook: x-line-signature is base64(HMAC-SHA256(raw body,
// channel secret)). Checking it proves the request came from LINE, so nobody
// who learns the URL can post fake "Luis" replies to visitors.
function isValidLineSignature(rawBody, signature, channelSecret) {
	if (!rawBody || typeof signature !== 'string' || !channelSecret) return false;
	const expected = crypto.createHmac('sha256', channelSecret).update(rawBody).digest();
	const given = Buffer.from(signature, 'base64');
	return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

module.exports = { isValidLineSignature };
