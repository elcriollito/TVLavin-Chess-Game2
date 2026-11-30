import { projectPersonalTournamentResult, projectPublicTournamentResult } from './online-tournament-chronicles-projection.js';

const ID = /^[a-z0-9][a-z0-9-]{0,79}$/iu;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const STATUS = { registration_open: 'open', scheduled: 'upcoming', active: 'active', finishing: 'active', completed: 'completed' };
const UNAVAILABLE = 'Tournament Chronicles is temporarily unavailable.';

export function createChroniclesReader({
    readEvents, readSnapshot, getViewer = async () => null,
    permissions = async () => ({}), readGame = async () => null, readDailyParticipation = async () => new Map(),
    dailyPlayable = false
}) {
    return async (req, url) => {
        if (req.method !== 'GET') return error(405, 'Use GET to read Chronicles.');
        const view = url.searchParams.get('view') || 'archive';
        if (!['archive', 'daily', 'personal', 'detail', 'game'].includes(view)) return error(400, 'Unknown view.');
        const viewer = ['personal', 'game', 'daily', 'detail'].includes(view) ? await getViewer(req) : null;
        const subject = viewer?.participantId ?? null;
        if (view === 'personal') {
            if (!viewer) return error(401, 'Sign in to see My Tournaments.');
            if (viewer.unavailable) return error(503, UNAVAILABLE);
            if (!subject) return ok({ events: [] });
        }
        if (view === 'detail' || view === 'game') {
            const id = url.searchParams.get('id');
            if (!ID.test(id || '')) return error(400, 'Invalid reference.');
            if (view === 'game') {
                const game = await readGame(id, subject);
                return game ? ok(game) : error(404, 'This game is unavailable.');
            }
            const source = await readSnapshot(id, subject);
            if (source) return ok({ ...projectPublicTournamentResult(source, await permissions(source, null)), certified: true });
            const terminal = (await readEvents({ view: 'detail', subject, tournamentId: id })).find(row =>
                row.tournamentId === id && ['completed', 'cancelled'].includes(row.status));
            return terminal ? ok({ ...eventSummary(terminal), certified: false, podium: null })
                : error(404, 'This tournament is unavailable.');
        }
        const records = await readEvents({ view, subject });
        if (view === 'daily') {
            const rows = records.filter(row => row.format === 'daily' && Object.hasOwn(STATUS, row.status));
            const own = subject ? await readDailyParticipation(subject, rows.map(row => row.tournamentId)) : new Map();
            return ok({ events: rows.map(row => ({ ...eventSummary(row), lifecycle: STATUS[row.status],
                ...(dailyPlayable ? { playable: true } : {}),
                participationState: own.get(row.tournamentId) ?? null })) });
        }
        if (view === 'personal') {
            const entries = [];
            for (const record of records) {
                const snapshot = await readSnapshot(record.tournamentId, subject, { personal: true });
                if (!snapshot) continue;
                const projected = projectPersonalTournamentResult(snapshot, subject, await permissions(snapshot, subject));
                if (projected) entries.push(projected);
            }
            return ok({ events: entries });
        }
        return archivePage(records, url.searchParams);
    };
}

function eventSummary(row) {
    return {
        tournamentId: row.tournamentId, name: row.name, format: row.format,
        classification: row.classification, status: row.status, certified: row.certified === true,
        startsAt: row.startsAt, completedAt: row.completedAt ?? null, pace: row.pace ?? null,
        daysPerMove: row.daysPerMove ?? null, groupSize: row.groupSize ?? null,
        qualifiersPerGroup: row.qualifiersPerGroup ?? null, registrationClosesAt: row.registrationClosesAt ?? null
    };
}

function archivePage(records, filter) {
    const date = filter.get('date') || '';
    const search = (filter.get('q') || '').trim().toLowerCase().slice(0, 120);
    const format = filter.get('format') || '';
    const classification = filter.get('classification') || '';
    const pace = filter.get('pace') || '';
    const cursor = filter.get('cursor');
    if ((date && !DAY.test(date)) || (cursor && !/^\d{4}-\d\d-\d\dT[0-9:.]+Z\|[a-z0-9-]{1,80}$/iu.test(cursor))) {
        return error(400, 'Invalid archive filter.');
    }
    const rows = records.filter(row => {
        if (!['completed', 'cancelled'].includes(row.status)) return false;
        const stamp = archiveDate(row);
        return (!date || stamp.startsWith(date)) && (!search || row.name.toLowerCase().includes(search))
            && (!format || row.format === format) && (!classification || row.classification === classification)
            && (!pace || row.pace === pace) && (!cursor || archiveKey(row) < cursor);
    }).sort((a, b) => archiveKey(a) < archiveKey(b) ? 1 : archiveKey(a) > archiveKey(b) ? -1 : 0);
    const page = rows.slice(0, 8);
    return ok({ events: page.map(eventSummary), nextCursor: rows.length > page.length ? archiveKey(page.at(-1)) : null });
}

const archiveDate = row => row.completedAt || row.cancelledAt || row.startsAt;
const archiveKey = row => `${archiveDate(row)}|${row.tournamentId}`;
const ok = data => ({ status: 200, data });
const error = (status, message) => ({ status, data: { error: message } });

export function sendChronicles(res, response) {
    res.statusCode = response.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Cookie, Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(response.data));
}

export function createChroniclesHandler({ reader } = {}) {
    return async (req, res) => {
        try {
            const url = new URL(req.url, 'http://localhost');
            const response = reader
                ? await reader(req, url)
                : error(503, 'Tournament Chronicles data is unavailable in this environment.');
            sendChronicles(res, response);
        } catch {
            sendChronicles(res, error(503, UNAVAILABLE));
        }
    };
}
