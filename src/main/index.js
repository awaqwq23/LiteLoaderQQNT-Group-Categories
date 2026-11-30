"use strict";

const path = require("node:path");
const { ipcMain, BrowserWindow } = require("electron");
const { GroupCategoryStore } = require("./store");
const { GroupNtBridge } = require("./nt_bridge");

const dataDir = LiteLoader?.plugins?.qq_group_categories?.path?.data || path.join(__dirname, "..", "..", "data");
const storePath = path.join(dataDir, "group_categories.json");
const store = new GroupCategoryStore(storePath);

function broadcastUpdate(reason = "updated") {
    for (const win of BrowserWindow.getAllWindows()) {
        try {
            if (!win.isDestroyed()) {
                win.webContents.send("qq_group_categories:changed", { reason });
            }
        } catch { /* ignore */ }
    }
}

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
                        store.syncGroups(auth.uin, groups);
                        broadcastUpdate("groups_synced");
                    }
                } catch { /* ignore */ }
            }, 3000);
        }
    },
    onGroupsUpdated(account, groups) {
        if (account && groups?.length) {
            store.syncGroups(account, groups);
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
            if (groups.length) view = store.syncGroups(auth.uin, groups);
        } catch { /* ignore */ }
    }
    return { auth, settings, view };
});

ipcMain.handle("qq_group_categories:refreshGroups", async () => {
    const account = await requireAccount();
    const groups = await bridge.fetchAllGroups();
    const view = store.syncGroups(account, groups);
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

function onBrowserWindowCreated(window) {
    bridge.trackWindow(window);
}

module.exports = {
    onBrowserWindowCreated,
};
