/** Where the tests find Redis. Without it they run on memory alone, which CI must not take for a pass. */
export const redisUrl = process.env.REDIS_URL;
if (process.env.CI && !redisUrl) throw new Error('Set REDIS_URL: CI runs these tests on Redis too');
