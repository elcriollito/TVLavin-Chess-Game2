export function validLibraryDeletions(items) {
    if (!Array.isArray(items) || items.length > 200 || Buffer.byteLength(JSON.stringify(items)) > 1024 * 1024) return false;
    return items.every(item => {
        if (!item || Buffer.byteLength(JSON.stringify(item)) > 64 * 1024 || !['position', 'collection'].includes(item.type)) return false;
        if (item.localId !== undefined && item.local_id !== undefined && item.localId !== item.local_id) return false;
        const id = item.localId ?? item.local_id;
        return (typeof id === 'string' && id.trim() && Buffer.byteLength(id) <= 256) ||
            (Number.isSafeInteger(id) && id >= 0);
    });
}
