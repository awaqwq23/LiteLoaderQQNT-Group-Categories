"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ipcMain, BrowserWindow, dialog, shell } = require("electron");
const { GroupCategoryStore } = require("./store");
const { GroupNtBridge } = require("./nt_bridge");

const dataDir = LiteLoader?.plugins?.qq_group_categories?.path?.data || path.join(__dirname, "..", "..", "data");
const storePath = path.join(dataDir, "group_categories.json");
const store = new GroupCategoryStore(storePath);

const externalListeners = new Set();

function broadcastUpdate(reason = "updated") {
    for (const win of BrowserWindow.getAllWindows()) {
        try {
            if (!win.isDestroyed()) {
                win.webContents.send("qq_group_categories:changed", { reason });
            }
        } catch { /* ignore */ }
    }
    for (const fn of externalListeners) {
        try { fn(reason); } catch { /* ignore */ }
    }
}

// Expose read-only cross-plugin bridge so companion plugins (e.g. qq_broadcast)
// can seamlessly show and stay in sync with user-defined group categories.
globalThis.__qqGroupCategoriesApi = {
    version: 1,
    storePath,
    getAccountCategories(account) {
        if (!account) return null;
        return store.getCategoriesSnapshot(account);
    },
    subscribe(fn) {
        if (typeof fn !== "function") return () => {};
        externalListeners.add(fn);
        return () => externalListeners.delete(fn);
    },
};

let _initialSyncDone = false;
const bridge = new GroupNtBridge({
    onAuthUpdate(auth) {
        broadcastUpdate("auth");
        if (auth?.uin && !_initialSyncDone) {
            _initialSyncDone = true;
            setTimeout(async () => {
                try {
                    const groups = await bridge.fetchAllGroups();
                    if (groups.length) {
                        // Full fetch replaces stale group metadata while preserving all user assignments!
                        store.syncGroups(auth.uin, groups, { replaceSnapshot: true });
                        broadcastUpdate("groups_synced");
                    }
                } catch { /* ignore */ }
            }, 3000);
        }
    },
    onGroupsUpdated(account, groups) {
        if (account && groups?.length) {
            // Passive updates can be incremental (1-2 groups); ALWAYS merge, never overwrite!
            store.syncGroups(account, groups, { replaceSnapshot: false });
            broadcastUpdate("groups_passive");
        }
    },
});

bridge.init();

async function requireAccount() {
    const auth = await bridge.ensureAuth();
    if (!auth?.uin) {
        throw new Error("未检测到当前登录 QQ 号，请确认 QQ 主界面已登录。");
    }
    return auth.uin;
}

ipcMain.handle("qq_group_categories:reportAuth", (event, info) => {
    return bridge.reportRendererAuth({ ...(info || {}), webContentsId: event.sender?.id });
});

ipcMain.handle("qq_group_categories:getState", async () => {
    const auth = await bridge.ensureAuth();
    const settings = store.getSettings();
    if (!auth?.uin) {
        return { auth, settings, view: null };
    }
    let view = store.getViewModel(auth.uin);
    if (!view.totalGroups) {
        try {
            const groups = await bridge.fetchAllGroups();
            if (groups.length) view = store.syncGroups(auth.uin, groups, { replaceSnapshot: true });
        } catch { /* ignore */ }
    }
    return { auth, settings, view };
});

ipcMain.handle("qq_group_categories:refreshGroups", async () => {
    const account = await requireAccount();
    const groups = await bridge.fetchAllGroups();
    const view = store.syncGroups(account, groups, { replaceSnapshot: groups.length > 0 });
    broadcastUpdate("groups_refreshed");
    return view;
});

ipcMain.handle("qq_group_categories:patchRoles", async (_e, { roleMap }) => {
    const account = await requireAccount();
    const changed = store.patchRoles(account, roleMap);
    if (changed) broadcastUpdate("roles_patched");
    return { changed };
});

ipcMain.handle("qq_group_categories:createCategory", async (_e, { name }) => {
    const account = await requireAccount();
    const cat = store.createCategory(account, name);
    broadcastUpdate("category_created");
    return cat;
});

ipcMain.handle("qq_group_categories:renameCategory", async (_e, { catId, name }) => {
    const account = await requireAccount();
    const cat = store.renameCategory(account, catId, name);
    broadcastUpdate("category_renamed");
    return cat;
});

ipcMain.handle("qq_group_categories:deleteCategory", async (_e, { catId }) => {
    const account = await requireAccount();
    const res = store.deleteCategory(account, catId);
    broadcastUpdate("category_deleted");
    return res;
});

ipcMain.handle("qq_group_categories:reorderCategory", async (_e, { catId, direction }) => {
    const account = await requireAccount();
    const cats = store.reorderCategory(account, catId, direction);
    broadcastUpdate("category_reordered");
    return cats;
});

ipcMain.handle("qq_group_categories:reorderCategories", async (_e, { orderedIds }) => {
    const account = await requireAccount();
    const cats = store.reorderCategories(account, orderedIds);
    broadcastUpdate("category_reordered");
    return cats;
});

ipcMain.handle("qq_group_categories:setCollapsed", async (_e, { catId, collapsed }) => {
    const account = await requireAccount();
    store.setCategoryCollapsed(account, catId, collapsed);
    return { ok: true };
});

ipcMain.handle("qq_group_categories:moveGroups", async (_e, { groupCodes, targetCatId }) => {
    const account = await requireAccount();
    const res = store.moveGroups(account, groupCodes, targetCatId);
    broadcastUpdate("groups_moved");
    return res;
});

ipcMain.handle("qq_group_categories:updateSettings", async (_e, patch) => {
    const saved = store.updateSettings(patch || {});
    broadcastUpdate("settings_updated");
    return saved;
});

ipcMain.handle("qq_group_categories:exportConfig", async (event) => {
    const account = await requireAccount();
    const payload = store.exportAccountConfig(account);
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || null;
    const res = await dialog.showSaveDialog(win, {
        title: "导出群聊自定义分组配置",
        defaultPath: `qq-group-categories-${account}-${stamp}.json`,
        filters: [{ name: "JSON 配置文件", extensions: ["json"] }],
    });
    if (res.canceled || !res.filePath) {
        return { canceled: true };
    }
    fs.writeFileSync(res.filePath, JSON.stringify(payload, null, 2), "utf-8");
    return {
        canceled: false,
        filePath: res.filePath,
        categoriesCount: payload.categories.length,
        assignedCount: Object.keys(payload.assignments).length,
    };
});

ipcMain.handle("qq_group_categories:importConfig", async (event, { mode = "merge" } = {}) => {
    const account = await requireAccount();
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || null;
    const res = await dialog.showOpenDialog(win, {
        title: "导入群聊自定义分组配置",
        properties: ["openFile"],
        filters: [{ name: "JSON 配置文件", extensions: ["json"] }],
    });
    if (res.canceled || !res.filePaths?.length) {
        return { canceled: true };
    }
    const filePath = res.filePaths[0];
    let parsed;
    try {
        parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    } catch {
        throw new Error("所选文件不是有效的 JSON 文件。");
    }
    const summary = store.importAccountConfig(account, parsed, { mode });
    broadcastUpdate("config_imported");
    return {
        canceled: false,
        filePath,
        ...summary,
    };
});

ipcMain.handle("qq_group_categories:openDataFolder", async () => {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    if (fs.existsSync(storePath)) {
        shell.showItemInFolder(storePath);
    } else {
        await shell.openPath(path.dirname(storePath));
    }
    return { ok: true, storePath };
});

function onBrowserWindowCreated(window) {
    bridge.trackWindow(window);
}

module.exports = {
    onBrowserWindowCreated,
};
