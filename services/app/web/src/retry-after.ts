/** Every 429 says in Retry-After how many seconds to wait: a minute, or until the daily limits start again at 00:00 UTC. */
export const IN_A_MINUTE = { "retry-after": "60" };
export const untilMidnight = (now = Date.now()) => ({ "retry-after": String(Math.max(60, Math.ceil((864e5 - (now % 864e5)) / 1000))) });
