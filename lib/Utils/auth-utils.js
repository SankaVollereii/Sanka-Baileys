"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fillMissingCredsFields = exports.initAuthCreds = exports.addTransactionCapability = exports.makeCacheableSignalKeyStore = void 0;
const { AsyncLocalStorage } = require("async_hooks");
const crypto_1 = require("crypto");
const node_cache_1 = __importDefault(require("node-cache"));
const uuid_1 = require("uuid");
const Defaults_1 = require("../Defaults");
const crypto_2 = require("./crypto");
const generics_1 = require("./generics");
function makeCacheableSignalKeyStore(store, logger, _cache) {
    const cache = _cache || new node_cache_1.default({
        stdTTL: Defaults_1.DEFAULT_CACHE_TTLS.SIGNAL_STORE,
        useClones: false,
        deleteOnExpire: true,
    });
    function getUniqueId(type, id) {
        return `${type}.${id}`;
    }
    return {
        async get(type, ids) {
            const data = {};
            const idsToFetch = [];
            for (const id of ids) {
                const item = cache.get(getUniqueId(type, id));
                if (typeof item !== 'undefined') {
                    data[id] = item;
                }
                else {
                    idsToFetch.push(id);
                }
            }
            if (idsToFetch.length) {
                logger.trace({ items: idsToFetch.length }, 'loading from store');
                const fetched = await store.get(type, idsToFetch);
                for (const id of idsToFetch) {
                    const item = fetched[id];
                    if (item) {
                        data[id] = item;
                        cache.set(getUniqueId(type, id), item);
                    }
                }
            }
            return data;
        },
        async set(data) {
            await store.set(data);
            let keys = 0;
            for (const type in data) {
                for (const id in data[type]) {
                    const value = data[type][id];
                    if (value === null || typeof value === 'undefined') {
                        cache.del(getUniqueId(type, id));
                    }
                    else {
                        cache.set(getUniqueId(type, id), value);
                    }
                    keys += 1;
                }
            }
            logger.trace({ keys }, 'updated cache');
        },
        async clear() {
            var _a;
            cache.flushAll();
            await ((_a = store.clear) === null || _a === void 0 ? void 0 : _a.call(store));
        }
    };
}
exports.makeCacheableSignalKeyStore = makeCacheableSignalKeyStore;
const addTransactionCapability = (state, logger, { maxCommitRetries, delayBetweenTriesMs }) => {
    const txStorage = new AsyncLocalStorage();
    return {
        get: async (type, ids) => {
            const ctx = txStorage.getStore();
            if (ctx) {
                const dict = ctx.cache[type];
                const idsRequiringFetch = dict
                    ? ids.filter(item => typeof dict[item] === 'undefined')
                    : ids;
                if (idsRequiringFetch.length) {
                    ctx.dbQueries += 1;
                    const result = await state.get(type, idsRequiringFetch);
                    ctx.cache[type] || (ctx.cache[type] = {});
                    Object.assign(ctx.cache[type], result);
                }
                return ids.reduce((dict, id) => {
                    var _a;
                    const value = (_a = ctx.cache[type]) === null || _a === void 0 ? void 0 : _a[id];
                    if (value) {
                        dict[id] = value;
                    }
                    return dict;
                }, {});
            }
            else {
                return state.get(type, ids);
            }
        },
        set: data => {
            const ctx = txStorage.getStore();
            if (ctx) {
                logger.trace({ types: Object.keys(data) }, 'caching in transaction');
                for (const key in data) {
                    ctx.cache[key] = ctx.cache[key] || {};
                    Object.assign(ctx.cache[key], data[key]);
                    ctx.mutations[key] = ctx.mutations[key] || {};
                    Object.assign(ctx.mutations[key], data[key]);
                }
                return Promise.resolve();
            }
            else {
                return Promise.resolve(state.set(data));
            }
        },
        isInTransaction,
        async transaction(work) {
            const existingCtx = txStorage.getStore();
            if (existingCtx) {
                return work();
            }
            const ctx = {
                cache: {},
                mutations: {},
                dbQueries: 0
            };
            logger.trace('entering transaction');
            let result = await txStorage.run(ctx, work);
            if (Object.keys(ctx.mutations).length) {
                logger.trace('committing transaction');
                let tries = maxCommitRetries;
                let committed = false;
                while (tries) {
                    tries -= 1;
                    try {
                        await state.set(ctx.mutations);
                        logger.trace({ dbQueriesInTransaction: ctx.dbQueries }, 'committed transaction');
                        committed = true;
                        break;
                    }
                    catch (error) {
                        logger.warn(`failed to commit ${Object.keys(ctx.mutations).length} mutations, tries left=${tries}`);
                        await (0, generics_1.delay)(delayBetweenTriesMs);
                    }
                }
                if (!committed) {
                    throw new Error(`failed to commit ${Object.keys(ctx.mutations).length} mutations after ${maxCommitRetries} retries`);
                }
            }
            else {
                logger.trace('no mutations in transaction');
            }
            return result;
        }
    };
    function isInTransaction() {
        return !!txStorage.getStore();
    }
};
exports.addTransactionCapability = addTransactionCapability;
const initAuthCreds = () => {
    const identityKey = crypto_2.Curve.generateKeyPair();
    return {
        noiseKey: crypto_2.Curve.generateKeyPair(),
        pairingEphemeralKeyPair: crypto_2.Curve.generateKeyPair(),
        signedIdentityKey: identityKey,
        signedPreKey: (0, crypto_2.signedKeyPair)(identityKey, 1),
        registrationId: (0, generics_1.generateRegistrationId)(),
        advSecretKey: (0, crypto_1.randomBytes)(32).toString('base64'),
        processedHistoryMessages: [],
        nextPreKeyId: 1,
        firstUnuploadedPreKeyId: 1,
        accountSyncCounter: 0,
        accountSettings: {
            unarchiveChats: false
        },
        deviceId: Buffer.from((0, uuid_1.v4)().replace(/-/g, ''), 'hex').toString('base64url'),
        phoneId: (0, uuid_1.v4)(),
        identityId: (0, crypto_1.randomBytes)(20),
        registered: false,
        backupToken: (0, crypto_1.randomBytes)(20),
        registration: {},
        pairingCode: undefined,
        lastPropHash: undefined,
        routingInfo: undefined,
    };
};
exports.initAuthCreds = initAuthCreds;
const fillMissingCredsFields = (creds) => {
    let filled = false;
    if (!creds.deviceId) {
        creds.deviceId = Buffer.from((0, uuid_1.v4)().replace(/-/g, ''), 'hex').toString('base64url');
        filled = true;
    }
    if (!creds.phoneId) {
        creds.phoneId = (0, uuid_1.v4)();
        filled = true;
    }
    if (!creds.identityId) {
        creds.identityId = (0, crypto_1.randomBytes)(20);
        filled = true;
    }
    if (!creds.backupToken) {
        creds.backupToken = (0, crypto_1.randomBytes)(20);
        filled = true;
    }
    return filled;
};
exports.fillMissingCredsFields = fillMissingCredsFields;
