"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.useMultiFileAuthState = void 0;
const async_mutex_1 = require("async-mutex");
const promises_1 = require("fs/promises");
const path_1 = require("path");
const WAProto_1 = require("../../WAProto");
const auth_utils_1 = require("./auth-utils");
const generics_1 = require("./generics");
const fileLocks = new Map();
const getFileLock = (path) => {
    let mutex = fileLocks.get(path);
    if (!mutex) {
        mutex = new async_mutex_1.Mutex();
        fileLocks.set(path, mutex);
    }
    return mutex;
};
const useMultiFileAuthState = async (folder) => {
    const writeData = async (data, file) => {
        const filePath = (0, path_1.join)(folder, fixFileName(file));
        const tmpPath = `${filePath}.tmp`;
        const mutex = getFileLock(filePath);
        return mutex.acquire().then(async (release) => {
            try {
                await (0, promises_1.writeFile)(tmpPath, JSON.stringify(data, generics_1.BufferJSON.replacer));
                const handle = await (0, promises_1.open)(tmpPath, 'r');
                try {
                    await handle.sync();
                }
                finally {
                    await handle.close();
                }
                await (0, promises_1.rename)(tmpPath, filePath);
            }
            catch (error) {
                await (0, promises_1.unlink)(tmpPath).catch(() => { });
                throw error;
            }
            finally {
                release();
            }
        });
    };
    const readData = async (file) => {
        const filePath = (0, path_1.join)(folder, fixFileName(file));
        const mutex = getFileLock(filePath);
        return await mutex.acquire().then(async (release) => {
            try {
                const data = await (0, promises_1.readFile)(filePath, { encoding: 'utf-8' });
                try {
                    return JSON.parse(data, generics_1.BufferJSON.reviver);
                }
                catch (parseError) {
                    const corruptPath = (0, path_1.join)(folder, fixFileName(`${file}.corrupt.${Date.now()}`));
                    await (0, promises_1.writeFile)(corruptPath, data).catch(() => { });
                    throw new Error(`corrupt auth file ${file} (preserved copy at ${corruptPath}): ${parseError.message}`);
                }
            }
            catch (error) {
                if (error.code === 'ENOENT') {
                    return null;
                }
                throw error;
            }
            finally {
                release();
            }
        });
    };
    const removeData = async (file) => {
        try {
            const filePath = (0, path_1.join)(folder, fixFileName(file));
            const mutex = getFileLock(filePath);
            return mutex.acquire().then(async (release) => {
                try {
                    await (0, promises_1.unlink)(filePath);
                }
                catch (_a) {
                }
                finally {
                    release();
                    if (!mutex.isLocked() && fileLocks.get(filePath) === mutex) {
                        fileLocks.delete(filePath);
                    }
                }
            });
        }
        catch (_a) {
        }
    };
    const folderInfo = await (0, promises_1.stat)(folder).catch(() => { });
    if (folderInfo) {
        if (!folderInfo.isDirectory()) {
            throw new Error(`found something that is not a directory at ${folder}, either delete it or specify a different location`);
        }
    }
    else {
        await (0, promises_1.mkdir)(folder, { recursive: true });
    }
    const fixFileName = (file) => { var _a; return (_a = file === null || file === void 0 ? void 0 : file.replace(/\//g, '__')) === null || _a === void 0 ? void 0 : _a.replace(/:/g, '-'); };
    const creds = await readData('creds.json') || (0, auth_utils_1.initAuthCreds)();
    if ((0, auth_utils_1.fillMissingCredsFields)(creds)) {
        await writeData(creds, 'creds.json');
    }
    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    await Promise.all(ids.map(async (id) => {
                        let value = await readData(`${type}-${id}.json`);
                        if (type === 'app-state-sync-key' && value) {
                            value = WAProto_1.proto.Message.AppStateSyncKeyData.fromObject(value);
                        }
                        data[id] = value;
                    }));
                    return data;
                },
                set: async (data) => {
                    const tasks = [];
                    for (const category in data) {
                        for (const id in data[category]) {
                            const value = data[category][id];
                            const file = `${category}-${id}.json`;
                            tasks.push(value ? writeData(value, file) : removeData(file));
                        }
                    }
                    await Promise.all(tasks);
                }
            }
        },
        saveCreds: async () => {
            return writeData(creds, 'creds.json');
        }
    };
};
exports.useMultiFileAuthState = useMultiFileAuthState;
