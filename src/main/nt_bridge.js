"use strict";

const crypto = require("node:crypto");
const { ipcMain, webContents, BrowserWindow } = require("electron");
const { normalizeRole } = require("./store");

function asEntries(collection) {
    if (!collection) return [];
    if (collection instanceof Map) return Array.from(collection.entries());
    if (Array.isArray(collection)) return collection.map((v, i) => [v?.uid || v?.simpleInfo?.uid || String(i), v]);
    if (typeof collection === "object") return Object.entries(collection);
    return [];
}

function extractBuddyProfile(uid, raw) {
    if (!raw || typeof raw !== "object") return null;
    const core = raw.simpleInfo?.coreInfo || raw.coreInfo || raw;
    const uinCandidates = [core.uin, raw.simpleInfo?.uin, raw.uin, raw.baseInfo?.uin, raw.simpleInfo?.baseInfo?.uin];
    const uin = uinCandidates.map((x) => String(x ?? "").trim()).find((x) => /^[1-9][0-9]{4,14}$/.test(x)) || "";
    const resolvedUid = String(core.uid || raw.simpleInfo?.uid || raw.uid || uid || "").trim();
    const nick = String(core.nick || raw.nick || raw.nickName || "").trim();
    if (!uin) return null;
    return { uid: resolvedUid, uin, nickname: nick };
}

function inferGroupRole(raw, selfUid = "", selfUin = "") {
    if (!raw || typeof raw !== "object") return { role: "member", roleUnknown: true };
    // 1. Direct memberRole enum (QQNT: 4=KOWNER, 3=KADMIN, 2=KMEMBER)
    if (raw.memberRole !== undefined && raw.memberRole !== null && raw.memberRole !== 0) {
        const num = Number(raw.memberRole);
        if (num === 4) return { role: "owner", roleUnknown: false };
        if (num === 3) return { role: "admin", roleUnknown: false };
        if (num === 2 || num === 1) return { role: "member", roleUnknown: false };
    }
    // 2. Explicit ownerUid / ownerUin comparison
    if (selfUid && raw.ownerUid && String(raw.ownerUid) === String(selfUid)) {
        return { role: "owner", roleUnknown: false };
    }
    if (selfUin && raw.ownerUin && String(raw.ownerUin) === String(selfUin)) {
        return { role: "owner", roleUnknown: false };
    }
    // 3. String role field
    if (typeof raw.role === "string" && ["owner", "admin", "member"].includes(raw.role)) {
        return { role: raw.role, roleUnknown: false };
    }
    // 4. Boolean flags if present
    if (raw.isOwner === true) return { role: "owner", roleUnknown: false };
    if (raw.isAdmin === true) return { role: "admin", roleUnknown: false };
    // 5. privilegeFlag bitmask fallback (QQNT: bit0=owner(1), bit1=admin(2))
    if (typeof raw.privilegeFlag === "number" && raw.privilegeFlag > 0) {
        if ((raw.privilegeFlag & 1) !== 0) return { role: "owner", roleUnknown: false };
        if ((raw.privilegeFlag & 2) !== 0) return { role: "admin", roleUnknown: false };
    }
    return { role: "member", roleUnknown: true };
}

function extractGroupEntry(g, selfUid = "", selfUin = "") {
    if (!g || typeof g !== "object") return null;
    const code = String(g.groupCode || g.groupId || g.group_id || "").trim();
    if (!/^[0-9]+$/.test(code)) return null;
    const name = String(g.groupName || g.group_name || "").trim();
    const remark = String(g.remarkName || g.groupRemark || g.group_remark || "").trim();
    const { role, roleUnknown } = inferGroupRole(g, selfUid, selfUin);
    return {
        groupCode: code,
        name: name || remark || code,
        remark,
        memberCount: Number(g.memberCount || g.member_count || 0) || 0,
        role: normalizeRole(role),
        roleUnknown,
        isTop: Boolean(g.isTop),
    };
}

const MAIN_WINDOW_GROUP_PROBE_JS = `(() => {
    const out = { auth: null, groups: [] };
    try {
        const appEl = document.getElementById('app') || window.app;
        const gp = appEl?.__vue_app__?.config?.globalProperties || {};
        const roots = [gp.$store?.state, gp.$pinia?.state?.value].filter((x) => x && typeof x === 'object');
        if (!roots.length) return out;

        for (const root of roots) {
            const cands = [root.common_Auth?.authData, root.common_Login?.authData, root.common_Auth];
            for (const c of cands) {
                if (c && c.uin && /^[0-9]{5,15}$/.test(String(c.uin))) {
                    out.auth = { uid: String(c.uid || ''), uin: String(c.uin), nickName: String(c.nickName || c.nick || '') };
                    break;
                }
            }
            if (out.auth) break;
        }

        const groupMap = new Map();
        const seen = new Set(roots);
        const queue = roots.map((r) => ({ obj: r, depth: 0 }));
        let visited = 0;

        while (queue.length && visited < 4000) {
            const { obj, depth } = queue.shift();
            if (!obj || typeof obj !== 'object' || depth > 7) continue;
            visited++;

            if (!out.auth) {
                const ad = obj.authData || obj.selfInfo;
                if (ad && ad.uin && /^[0-9]{5,15}$/.test(String(ad.uin))) {
                    out.auth = { uid: String(ad.uid || ''), uin: String(ad.uin), nickName: String(ad.nickName || ad.nick || '') };
                }
            }

            if (obj.groupCode && /^[0-9]{5,15}$/.test(String(obj.groupCode)) && ('groupName' in obj || 'memberRole' in obj || 'maxMember' in obj)) {
                const code = String(obj.groupCode);
                const prev = groupMap.get(code) || {};
                groupMap.set(code, {
                    groupCode: code,
                    groupName: obj.groupName || prev.groupName || '',
                    remarkName: obj.remarkName || obj.groupRemark || prev.remarkName || '',
                    memberCount: obj.memberCount ?? prev.memberCount ?? 0,
                    memberRole: obj.memberRole || prev.memberRole || 0,
                    privilegeFlag: obj.privilegeFlag ?? prev.privilegeFlag,
                    ownerUid: obj.ownerUid || prev.ownerUid || '',
                    isTop: obj.isTop ?? prev.isTop ?? false,
                });
            }

            if (obj instanceof Map) {
                let c = 0;
                for (const v of obj.values()) {
                    if (c++ > 600) break;
                    if (v && typeof v === 'object' && !seen.has(v)) { seen.add(v); queue.push({ obj: v, depth: depth + 1 }); }
                }
            } else if (Array.isArray(obj)) {
                const lim = Math.min(obj.length, 600);
                for (let i = 0; i < lim; i++) {
                    const v = obj[i];
                    if (v && typeof v === 'object' && !seen.has(v)) { seen.add(v); queue.push({ obj: v, depth: depth + 1 }); }
                }
            } else {
                const keys = Object.keys(obj);
                for (let i = 0; i < keys.length && i < 200; i++) {
                    const k = keys[i];
                    if (k.startsWith('__') || k === 'dep' || k === 'curMsgs' || k === 'msgListRef' || k === 'aio_chatMsgArea') continue;
                    let v;
                    try { v = obj[k]; } catch { continue; }
                    if (v && typeof v === 'object' && !seen.has(v)) { seen.add(v); queue.push({ obj: v, depth: depth + 1 }); }
                }
            }
        }
        out.groups = Array.from(groupMap.values());
    } catch { /* ignore */ }
    return out;
})()`;

class GroupNtBridge {
    constructor({ onAuthUpdate, onGroupsUpdated } = {}) {
        this.onAuthUpdate = onAuthUpdate || (() => {});
        this.onGroupsUpdated = onGroupsUpdated || (() => {});
        this.primaryWebContentsId = null;
        this.auth = { uid: "", uin: "", nickName: "" };
        this.passiveGroups = new Map();
        this._hooked = false;
    }

    init() {
        if (this._hooked) return;
        const interceptor = globalThis.IpcInterceptor;
        if (!interceptor) return;
        this._hooked = true;

        interceptor.onIpcSendEvents("nodeIKernelSessionListener/onSessionInitComplete", (...args) => {
            try {
                const payload = args?.[2]?.payload || args?.[1]?.payload;
                if (payload?.uid) {
                    this.auth.uid = String(payload.uid);
                    if (payload.uin && /^[1-9][0-9]{4,14}$/.test(String(payload.uin))) {
                        this.auth.uin = String(payload.uin);
                    }
                    this._resolveSelfUinIfNeeded().catch(() => {});
                    this.onAuthUpdate(this.getAuth());
                }
            } catch { /* ignore */ }
        });

        interceptor.onIpcSendEvents("nodeIKernelGroupListener/onGroupListUpdate", (...args) => {
            try {
                const payload = args?.[2]?.payload || args?.[1]?.payload;
                const list = payload?.groupList || (Array.isArray(payload) ? payload : []);
                if (Array.isArray(list) && list.length) {
                    for (const g of list) {
                        const entry = extractGroupEntry(g, this.auth.uid, this.auth.uin);
                        if (entry) this.passiveGroups.set(entry.groupCode, entry);
                    }
                    if (this.auth.uin) {
                        this.onGroupsUpdated(this.auth.uin, Array.from(this.passiveGroups.values()));
                    }
                }
            } catch { /* ignore */ }
        });
    }

    trackWindow(win) {
        if (!win || !win.webContents) return;
        const wc = win.webContents;
        const update = () => {
            try {
                const url = wc.getURL() || "";
                if (url.includes("#/main") || url.includes("#/chat")) {
                    this.primaryWebContentsId = wc.id;
                    if (!this.auth.uin) {
                        setTimeout(() => {
                            if (!this.auth.uin) this.ensureAuth().catch(() => {});
                        }, 1500);
                    }
                }
            } catch { /* ignore */ }
        };
        wc.on("did-finish-load", update);
        wc.on("did-navigate-in-page", update);
        update();
    }

    getAuth() {
        return { ...this.auth };
    }

    reportRendererAuth(info) {
        if (!info || typeof info !== "object") return this.getAuth();
        let changed = false;
        if (info.uid && info.uid !== this.auth.uid) {
            this.auth.uid = String(info.uid);
            changed = true;
        }
        if (info.uin && /^[1-9][0-9]{4,14}$/.test(String(info.uin)) && String(info.uin) !== this.auth.uin) {
            this.auth.uin = String(info.uin);
            changed = true;
        }
        if (info.nickName && info.nickName !== this.auth.nickName) {
            this.auth.nickName = String(info.nickName);
            changed = true;
        }
        if (info.webContentsId && Number.isInteger(info.webContentsId)) {
            this.primaryWebContentsId = info.webContentsId;
        }
        if (changed) this.onAuthUpdate(this.getAuth());
        return this.getAuth();
    }

    _getMainWindows() {
        const wins = [];
        try {
            for (const win of BrowserWindow.getAllWindows()) {
                if (!win || win.isDestroyed()) continue;
                const url = win.webContents.getURL() || "";
                if (url.includes("#/main") || url.includes("#/chat")) wins.push(win);
            }
        } catch { /* ignore */ }
        return wins;
    }

    _pickWebContentsId() {
        const candidates = [2];
        if (this.primaryWebContentsId && !candidates.includes(this.primaryWebContentsId)) {
            candidates.push(this.primaryWebContentsId);
        }
        for (const win of this._getMainWindows()) {
            if (!candidates.includes(win.webContents.id)) candidates.push(win.webContents.id);
        }
        try {
            for (const wc of webContents.getAllWebContents()) {
                if (!wc.isDestroyed() && !candidates.includes(wc.id)) candidates.push(wc.id);
            }
        } catch { /* ignore */ }
        for (const id of candidates) {
            const wc = webContents.fromId(id);
            if (!wc || wc.isDestroyed()) continue;
            if ((ipcMain.listeners(`RM_IPCFROM_RENDERER${id}`) || []).length > 0) return id;
        }
        return null;
    }

    invokeNt(cmdName, payload, { wait = true, timeoutMs = 8000, cmdType = "invoke", eventName = "ntApi" } = {}) {
        const interceptor = globalThis.IpcInterceptor;
        if (!interceptor) return Promise.reject(new Error("ipc_interceptor 未加载"));
        const wcId = this._pickWebContentsId();
        if (!wcId) return Promise.reject(new Error("QQ 主窗口内核通道未就绪"));
        const wc = webContents.fromId(wcId);
        const inChannel = `RM_IPCFROM_MAIN${wcId}`;
        const outChannel = `RM_IPCFROM_RENDERER${wcId}`;
        const listeners = ipcMain.listeners(outChannel);
        if (!listeners.length) return Promise.reject(new Error("QQ 内核监听未就绪"));

        const callbackId = crypto.randomUUID();
        let responsePromise = Promise.resolve(null);

        if (wait) {
            responsePromise = new Promise((resolve, reject) => {
                let settled = false;
                let unhook = () => {};
                const timer = setTimeout(() => {
                    if (settled) return;
                    settled = true;
                    unhook();
                    reject(new Error(`timeout:${cmdName}`));
                }, timeoutMs);
                const finish = (val) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    unhook();
                    resolve(val);
                };
                unhook = interceptor.interceptIpcSend((channel, ...args) => {
                    if (channel !== inChannel) return { action: "pass" };
                    if (typeof wait === "boolean") {
                        if (args[0]?.callbackId === callbackId) {
                            finish(args[1]);
                            return { action: "block" };
                        }
                    } else if (typeof wait === "string") {
                        if (args?.[1]?.cmdName === wait) {
                            finish(args[1]?.payload);
                            return { action: "pass" };
                        }
                    }
                    return { action: "pass" };
                });
            });
        }

        const fakeEvent = {
            sender: wc,
            reply(...replyArgs) {
                if (wc && !wc.isDestroyed()) wc.send(outChannel, ...replyArgs);
            },
        };
        const header = { peerId: wcId, callbackId, type: "request", eventName };
        const body = { cmdName, cmdType, payload };
        for (const fn of listeners) {
            try { fn(fakeEvent, header, body); } catch { /* ignore */ }
        }
        return responsePromise;
    }

    async _resolveSelfUinIfNeeded() {
        if (!this.auth.uid || this.auth.uin) return;
        try {
            const res = await this.invokeNt(
                "nodeIKernelProfileService/fetchUserDetailInfo",
                [{ callFrom: "BuddyProfileStore", uid: [this.auth.uid], bizList: [0], source: 0 }, null],
                { wait: true, timeoutMs: 8000 }
            );
            for (const [k, v] of asEntries(res?.detail || res)) {
                const prof = extractBuddyProfile(k, v);
                if (prof && prof.uin) {
                    this.auth.uin = prof.uin;
                    if (prof.nickname) this.auth.nickName = prof.nickname;
                    this.onAuthUpdate(this.getAuth());
                    break;
                }
            }
        } catch { /* ignore */ }
    }

    async probeMainWindowGroups() {
        let best = { auth: null, groups: [] };
        for (const win of this._getMainWindows()) {
            try {
                const res = await win.webContents.executeJavaScript(MAIN_WINDOW_GROUP_PROBE_JS, true);
                if (!res) continue;
                if (res.auth?.uin) {
                    this.reportRendererAuth({ ...res.auth, webContentsId: win.webContents.id });
                    best.auth = res.auth;
                }
                if (Array.isArray(res.groups) && res.groups.length > best.groups.length) {
                    best.groups = res.groups;
                }
            } catch { /* ignore */ }
        }
        return best;
    }

    async ensureAuth() {
        if (this.auth.uin) return this.getAuth();
        await this._resolveSelfUinIfNeeded();
        if (this.auth.uin) return this.getAuth();
        await this.probeMainWindowGroups();
        await this._resolveSelfUinIfNeeded();
        return this.getAuth();
    }

    async fetchAllGroups() {
        await this.ensureAuth();
        const merged = new Map();
        const put = (raw) => {
            const entry = extractGroupEntry(raw, this.auth.uid, this.auth.uin);
            if (!entry) return;
            const prev = merged.get(entry.groupCode);
            if (!prev) {
                merged.set(entry.groupCode, entry);
                return;
            }
            // Prefer known non-member role over unknown/member
            const role = !entry.roleUnknown ? entry.role : !prev.roleUnknown ? prev.role : entry.role;
            merged.set(entry.groupCode, {
                ...prev,
                ...entry,
                name: entry.name !== entry.groupCode ? entry.name : prev.name,
                remark: entry.remark || prev.remark,
                role,
                roleUnknown: entry.roleUnknown && prev.roleUnknown,
            });
        };

        // 1. Active getGroupList via QQNT kernel IPC (off main UI thread, zero renderer lag!)
        for (const args of [
            [{ force_refresh: false }, null],
            [false, null],
            [false],
        ]) {
            try {
                const payload = await this.invokeNt("nodeIKernelGroupService/getGroupList", args, {
                    wait: "nodeIKernelGroupListener/onGroupListUpdate",
                    timeoutMs: 3500,
                });
                const list = payload?.groupList || (Array.isArray(payload) ? payload : []);
                if (Array.isArray(list) && list.length) {
                    for (const g of list) {
                        put(g);
                        const e = extractGroupEntry(g, this.auth.uid, this.auth.uin);
                        if (e) this.passiveGroups.set(e.groupCode, e);
                    }
                    break;
                }
            } catch { /* try next shape */ }
        }

        // 2. Passive cache from startup onGroupListUpdate
        for (const g of this.passiveGroups.values()) put(g);

        // 3. Only probe main window Vue store if kernel IPC returned nothing (avoids UI thread traversal)
        if (merged.size === 0) {
            const probed = await this.probeMainWindowGroups();
            for (const g of probed.groups || []) put(g);
        }

        return Array.from(merged.values());
    }
}

module.exports = {
    GroupNtBridge,
    inferGroupRole,
    extractGroupEntry,
};
