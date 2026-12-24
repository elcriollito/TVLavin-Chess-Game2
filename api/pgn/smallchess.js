/* Retained only as an explicit tombstone for old clients. The authoritative
 * collections are served from CAISSA-owned storage; this legacy public proxy
 * must not be reactivated without shared admission and bounded streaming. */
const RETIRED_FILES = new Set([
    "Adolf Anderssen.pgn",
    "Alexander Alekhine.pgn",
    "Alexander Grischuk.pgn",
    "Alexander Morozevich.pgn",
    "Alexandra Kosteniuk.pgn",
    "Alexey Shirov.pgn",
    "Alireza Firouzja.pgn",
    "Anatoly Karpov.pgn",
    "Anish Giri.pgn",
    "Arjun Erigaisi.pgn",
    "Bobby Fischer.pgn",
    "Boris Gelfand.pgn",
    "Boris Spassky.pgn",
    "Daniil Dubov.pgn",
    "David Janowski.pgn",
    "Ding Liren.pgn",
    "Dommaraju Gukesh.pgn",
    "Emanuel Lasker.pgn",
    "Fabiano Caruana.pgn",
    "Frank Marshall.pgn",
    "Garry Kasparov.pgn",
    "Gata Kamsky.pgn",
    "Hans Niemann.pgn",
    "Hikaru Nakamura.pgn",
    "Hou Yifan.pgn",
    "Ian Nepomniachtchi.pgn",
    "Jan-Krzysztof Duda.pgn",
    "Johannes Zukertort.pgn",
    "Ju Wenjun.pgn",
    "Judit Polgar.pgn",
    "Levon Aronian.pgn",
    "Loek van Wely.pgn",
    "Magnus Carlsen.pgn",
    "Max Euwe.pgn",
    "Maxime Vachier-Lagrave.pgn",
    "Michael Adams.pgn",
    "Mikhail Botvinnik.pgn",
    "Mikhail Tal.pgn",
    "Nigel Short.pgn",
    "Nodirbek Abdusattorov.pgn",
    "Paul Keres.pgn",
    "Paul Morphy.pgn",
    "Peter Leko.pgn",
    "Peter Svidler.pgn",
    "Rameshbabu Praggnanandhaa.pgn",
    "Richard Rapport.pgn",
    "Samuel Reshevsky.pgn",
    "Samuel Shankland.pgn",
    "Sergey Karjakin.pgn",
    "Shakhriyar Mamedyarov.pgn",
    "Siegbert Tarrasch.pgn",
    "Teimour Radjabov.pgn",
    "Tigran Petrosian.pgn",
    "Vasily Smyslov.pgn",
    "Vassily Ivanchuk.pgn",
    "Veselin Topalov.pgn",
    "Viktor Korchnoi.pgn",
    "Vincent Keymer.pgn",
    "Viswanathan Anand.pgn",
    "Vladimir Kramnik.pgn",
    "Wang Hao.pgn",
    "Wei Yi.pgn",
    "Wesley So.pgn",
    "Wilhelm Steinitz.pgn",
    "Yu Yangyi.pgn"
]);
export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const requested = Array.isArray(req.query?.file) ? req.query.file[0] : req.query?.file;
    if (!requested || !RETIRED_FILES.has(requested)) {
        return res.status(404).json({ error: 'Unknown PGN collection' });
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.status(410).json({ error: 'Legacy PGN proxy retired' });
}
