import type { ModMarketEntry } from '../types';

// Installed packages and their data stay in the original browser database, including legacy Aurora installs.
export const WEB_MOD_DB = 'folia-web-mods';
export const WEB_MOD_STORE = 'installed';

export interface BrowserModFile {
    version: string;
    source: string;
    enabled: boolean;
    archive?: Uint8Array;
    entry?: ModMarketEntry;
}

const openDatabase = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(WEB_MOD_DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(WEB_MOD_STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Web mod storage is blocked'));
});

const transact = async <T>(
    mode: IDBTransactionMode,
    issue: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
    const db = await openDatabase();
    try {
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(WEB_MOD_STORE, mode);
            const request = issue(tx.objectStore(WEB_MOD_STORE));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error ?? request.error ?? new Error('Web mod storage transaction aborted'));
        });
    } finally {
        db.close();
    }
};

export const readBrowserMod = async (id: string): Promise<BrowserModFile | undefined> => {
    const file: unknown = await transact('readonly', store => store.get(id));
    if (!file || typeof file !== 'object') return undefined;
    const { version, source, enabled, archive, entry } = file as Partial<BrowserModFile>;
    return typeof version === 'string' && typeof source === 'string' && typeof enabled === 'boolean'
        ? { version, source, enabled, ...(archive && entry ? { archive, entry } : {}) }
        : undefined;
};

const matchesExpected = (value: unknown, expected: BrowserModFile | null): boolean => {
    if (expected === null) return value === undefined;
    if (!value || typeof value !== 'object') return false;
    const current = value as Partial<BrowserModFile>;
    const entry = current.entry as Partial<ModMarketEntry> | undefined;
    return current.version === expected.version && current.enabled === expected.enabled && current.source === expected.source
        && entry?.digest === expected.entry?.digest && entry?.download?.sha256 === expected.entry?.download.sha256;
};

// The read and conditional write share one transaction, so a stale tab never overwrites an update or removal.
const commitBrowserMod = async (id: string, expected: BrowserModFile | null, next: BrowserModFile | null): Promise<void> => {
    const db = await openDatabase();
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(WEB_MOD_STORE, 'readwrite');
            const store = tx.objectStore(WEB_MOD_STORE);
            const request: IDBRequest<unknown> = store.get(id);
            let failure: Error | undefined;
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(failure ?? new Error('Web mod storage transaction aborted', { cause: tx.error }));
            request.onsuccess = () => {
                if (!matchesExpected(request.result, expected)) {
                    failure = new Error('web-mod-stale');
                    tx.abort();
                    return;
                }
                if (next) store.put(next, id);
                else store.delete(id);
            };
        });
    } finally { db.close(); }
};

export const saveBrowserMod = async (id: string, file: BrowserModFile, expected?: BrowserModFile | null): Promise<void> => {
    if (expected !== undefined) await commitBrowserMod(id, expected, file);
    else await transact('readwrite', store => store.put(file, id));
};

export const removeBrowserMod = async (id: string, expected?: BrowserModFile): Promise<void> => {
    if (expected) await commitBrowserMod(id, expected, null);
    else await transact('readwrite', store => store.delete(id));
};

export const listBrowserMods = async (): Promise<Array<[string, BrowserModFile]>> => {
    const entries = await transact('readonly', store => store.getAllKeys());
    const mods: Array<[string, BrowserModFile]> = [];
    for (const key of entries) {
        if (typeof key !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(key)) continue;
        const value = await readBrowserMod(key);
        if (value) mods.push([key, value]);
    }
    return mods;
};
