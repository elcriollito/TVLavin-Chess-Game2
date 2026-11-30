import { authorizeChroniclesScheduler, getChroniclesProduction } from '../_lib/chronicles-production.js';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    }
    const runtime = getChroniclesProduction();
    if (!runtime) return res.status(404).json({ code: 'NOT_FOUND' });
    if (!authorizeChroniclesScheduler(req.headers.authorization, process.env.CAISSA_CHRONICLES_SCHEDULER_TOKEN)) {
        return res.status(401).json({ code: 'AUTH_REQUIRED' });
    }
    try {
        return res.status(200).json(await runtime.drain());
    } catch {
        return res.status(503).json({ code: 'CHRONICLES_PUBLISH_UNAVAILABLE' });
    }
}
