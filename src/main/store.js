"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_CATEGORY_ID = "default";
const DEFAULT_CATEGORY_NAME = "默认分组";
const EXPORT_FORMAT = "qq_group_categories_v1";

const ROLE_PRIORITY = {
    owner: 0,
    admin: 1,
    member: 2,
};

function normalizeRole(role) {
    if (role === "owner" || role === 4 || role === "4") return "owner";
    if (role === "admin" || role === 3 || role === "3") return "admin";
    return "member";
}

function formatNowLocal() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function sortGroupsInCategory(groups) {
    return [...groups].sort((a, b) => {
        const ra = ROLE_PRIORITY[normalizeRole(a.role)] ?? 2;
        const rb = ROLE_PRIORITY[normalizeRole(b.role)] ?? 2;
        if (ra !== rb) return ra - rb;
        if (Boolean(a.isTop) !== Boolean(b.isTop)) return a.isTop ? -1 : 1;
        const na = String(a.remark || a.name || a.groupCode);
        const nb = String(b.remark || b.name || b.groupCode);
        return na.localeCompare(nb, "zh-CN") || String(a.groupCode).localeCompare(String(b.groupCode));
    });
}

function parseVerifiedStoreJson(filePath) {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.accounts !== "object") {
        throw new Error("Invalid store structure");
    }
    return parsed;
}

class GroupCategoryStore {
    constructor(filePath) {
        this.filePath = filePath;
        this.backupPath = filePath.replace(/\.json$/i, ".backup.json");
        if (this.backupPath === this.filePath) {
            this.backupPath = `${this.filePath}.backup.json`;
        }
        this.data = this._load();
    }

    _defaultData() {
        return {
            version: 1,
            nextCatId: 1,
            settings: {
                overrideContactTab: true,
                showRoleBadge: true,
            },
            accounts: {},
        };
    }

    _hydrate(parsed) {
        const def = this._defaultData();
        return {
            version: 1,
            nextCatId: Math.max(1, Number(parsed.nextCatId) || 1),
            settings: Object.assign(def.settings, parsed.settings || {}),
            accounts: parsed.accounts && typeof parsed.accounts === "object" ? parsed.accounts : {},
        };
    }

    _cleanupStrayTemps() {
        const dir = path.dirname(this.filePath);
        try {
            if (!fs.existsSync(dir)) return;
            for (const f of fs.readdirSync(dir)) {
                if (f.endsWith(".tmp") || f.endsWith(".corrupt")) {
                    try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
                }
            }
        } catch { /* ignore */ }
    }

    _load() {
        this._cleanupStrayTemps();
        try {
            const parsed = parseVerifiedStoreJson(this.filePath);
            if (parsed) {
                return this._hydrate(parsed);
            }
        } catch {
            // Primary store unreadable/corrupt; fall through to verified backup recovery
        }

        try {
            const recovered = parseVerifiedStoreJson(this.backupPath);
            if (recovered) {
                const hydrated = this._hydrate(recovered);
                this._writeVerifiedFile(this.filePath, hydrated);
                return hydrated;
            }
        } catch { /* ignore */ }

        return this._defaultData();
    }

    _writeVerifiedFile(targetPath, dataObj) {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        const tmp = `${targetPath}.tmp`;
        const serialized = JSON.stringify(dataObj, null, 2);
        fs.writeFileSync(tmp, serialized, "utf-8");
        // Verify written temp file is complete & parseable before replacing target
        const check = parseVerifiedStoreJson(tmp);
        if (!check) throw new Error("Write verification failed");
        fs.renameSync(tmp, targetPath);
    }

    _save({ updateBackup = false } = {}) {
        this._writeVerifiedFile(this.filePath, this.data);
        if (updateBackup) {
            try {
                // Keep only the single latest verified recovery backup
                this._writeVerifiedFile(this.backupPath, this.data);
            } catch { /* ignore backup error if primary succeeded */ }
        }
    }

    _ensureAccount(account) {
        const acc = String(account || "").trim();
        if (!acc) throw new Error("未检测到当前登录 QQ 号。");
        if (!this.data.accounts[acc]) {
            this.data.accounts[acc] = {
                categories: [{ id: DEFAULT_CATEGORY_ID, name: DEFAULT_CATEGORY_NAME, collapsed: false }],
                assignments: {}, // { [groupCode]: categoryId } (long-term persistent user mapping)
                groups: {}, // { [groupCode]: { groupCode, name, remark, memberCount, role, isTop } }
                updatedAt: "",
            };
        }
        const bucket = this.data.accounts[acc];
        if (!Array.isArray(bucket.categories)) bucket.categories = [];
        if (!bucket.categories.some((c) => c.id === DEFAULT_CATEGORY_ID)) {
            bucket.categories.unshift({ id: DEFAULT_CATEGORY_ID, name: DEFAULT_CATEGORY_NAME, collapsed: false });
        }
        if (!bucket.assignments || typeof bucket.assignments !== "object") bucket.assignments = {};
        if (!bucket.groups || typeof bucket.groups !== "object") bucket.groups = {};
        return bucket;
    }

    getSettings() {
        return { ...this.data.settings };
    }

    updateSettings(patch) {
        if (patch?.overrideContactTab !== undefined) {
            this.data.settings.overrideContactTab = Boolean(patch.overrideContactTab);
        }
        if (patch?.showRoleBadge !== undefined) {
            this.data.settings.showRoleBadge = Boolean(patch.showRoleBadge);
        }
        this._save();
        return this.getSettings();
    }

    /**
     * Sync QQ group metadata into local store.
     * IMPORTANT:
     * - User assignments (`bucket.assignments`) are NEVER deleted during group syncs,
     *   so partial `onGroupListUpdate` events or temporary disconnects can NEVER reset custom categories!
     * - When `replaceSnapshot` is false (default, passive incremental events), groups are merged into `bucket.groups`.
     * - When `replaceSnapshot` is true (explicit full fetch), `bucket.groups` is updated to the latest full list,
     *   while historical `bucket.assignments` remain preserved on disk.
     */
    syncGroups(account, groupList, { replaceSnapshot = false } = {}) {
        this._syncGroups(account, groupList, replaceSnapshot);
        return this.getViewModel(account);
    }

    mergePassiveGroups(account, groupList) {
        return this._syncGroups(account, groupList, false);
    }

    _syncGroups(account, groupList, replaceSnapshot) {
        const bucket = this._ensureAccount(account);
        if (!Array.isArray(groupList) || groupList.length === 0) return false;

        let changed = false;
        const validCatIds = new Set(bucket.categories.map((c) => c.id));
        const incoming = {};
        for (const raw of groupList) {
            const code = String(raw?.groupCode || "").trim();
            if (!/^[0-9]+$/.test(code)) continue;
            const prev = bucket.groups[code];
            // Preserve stronger detected role if a partial update only had unknown/member
            let role = normalizeRole(raw?.role);
            if (role === "member" && raw?.roleUnknown && prev?.role) {
                role = normalizeRole(prev.role);
            }
            incoming[code] = {
                groupCode: code,
                name: String(raw?.name || prev?.name || code),
                remark: String(raw?.remark ?? prev?.remark ?? ""),
                memberCount: Number(raw?.memberCount ?? prev?.memberCount ?? 0) || 0,
                role,
                isTop: Boolean(raw?.isTop ?? prev?.isTop ?? false),
            };

            if (Object.keys(incoming[code]).some((key) => incoming[code][key] !== prev?.[key])) {
                changed = true;
            }

            // Only assign to default if unassigned or pointing to a deleted category
            const assigned = bucket.assignments[code];
            if (!assigned || !validCatIds.has(assigned)) {
                bucket.assignments[code] = DEFAULT_CATEGORY_ID;
                changed = true;
            }
        }

        const incomingCount = Object.keys(incoming).length;
        if (!incomingCount) return false;
        if (replaceSnapshot && incomingCount !== Object.keys(bucket.groups).length) changed = true;
        if (!changed) return false;

        bucket.groups = replaceSnapshot ? incoming : { ...bucket.groups, ...incoming };
        bucket.updatedAt = formatNowLocal();
        this._save();
        return true;
    }

    /**
     * Patch detected roles from native Contacts DOM sections (e.g. 我创建的群聊 -> owner, 我管理的群聊 -> admin).
     */
    patchRoles(account, roleMap) {
        const bucket = this._ensureAccount(account);
        let changed = false;
        for (const [code, role] of Object.entries(roleMap || {})) {
            const g = bucket.groups[String(code)];
            const norm = normalizeRole(role);
            if (g && g.role !== norm) {
                g.role = norm;
                changed = true;
            }
        }
        if (changed) this._save();
        return changed;
    }

    createCategory(account, name) {
        const bucket = this._ensureAccount(account);
        const trimmed = String(name || "").trim();
        if (!trimmed) throw new Error("分组名称不能为空。");
        if (trimmed.length > 30) throw new Error("分组名称不能超过 30 个字符。");
        if (bucket.categories.some((c) => c.name === trimmed)) {
            throw new Error("已存在同名分组。");
        }
        const cat = {
            id: `cat_${this.data.nextCatId++}`,
            name: trimmed,
            collapsed: false,
        };
        bucket.categories.push(cat);
        this._save({ updateBackup: true });
        return cat;
    }

    renameCategory(account, catId, newName) {
        const bucket = this._ensureAccount(account);
        const trimmed = String(newName || "").trim();
        if (!trimmed) throw new Error("分组名称不能为空。");
        if (trimmed.length > 30) throw new Error("分组名称不能超过 30 个字符。");
        const target = bucket.categories.find((c) => c.id === String(catId));
        if (!target) throw new Error("分组不存在。");
        if (bucket.categories.some((c) => c.name === trimmed && c.id !== target.id)) {
            throw new Error("已存在同名分组。");
        }
        target.name = trimmed;
        this._save({ updateBackup: true });
        return target;
    }

    deleteCategory(account, catId) {
        const bucket = this._ensureAccount(account);
        const id = String(catId);
        if (id === DEFAULT_CATEGORY_ID) {
            throw new Error("默认分组不可删除（但可以重命名）。");
        }
        const idx = bucket.categories.findIndex((c) => c.id === id);
        if (idx === -1) throw new Error("分组不存在。");

        let movedBack = 0;
        for (const [code, assigned] of Object.entries(bucket.assignments)) {
            if (assigned === id) {
                bucket.assignments[code] = DEFAULT_CATEGORY_ID;
                movedBack++;
            }
        }
        bucket.categories.splice(idx, 1);
        this._save({ updateBackup: true });
        return { movedBack };
    }

    reorderCategory(account, catId, direction) {
        const bucket = this._ensureAccount(account);
        const idx = bucket.categories.findIndex((c) => c.id === String(catId));
        if (idx === -1) throw new Error("分组不存在。");
        const delta = direction === "up" ? -1 : direction === "down" ? 1 : 0;
        const nextIdx = idx + delta;
        if (nextIdx < 0 || nextIdx >= bucket.categories.length) {
            return bucket.categories;
        }
        const [item] = bucket.categories.splice(idx, 1);
        bucket.categories.splice(nextIdx, 0, item);
        this._save({ updateBackup: true });
        return bucket.categories;
    }

    reorderCategories(account, orderedIds) {
        const bucket = this._ensureAccount(account);
        if (!Array.isArray(orderedIds) || !orderedIds.length) {
            return bucket.categories;
        }
        const byId = new Map(bucket.categories.map((c) => [c.id, c]));
        const next = [];
        const used = new Set();
        for (const rawId of orderedIds) {
            const id = String(rawId || "");
            if (byId.has(id) && !used.has(id)) {
                next.push(byId.get(id));
                used.add(id);
            }
        }
        for (const c of bucket.categories) {
            if (!used.has(c.id)) {
                next.push(c);
                used.add(c.id);
            }
        }
        bucket.categories = next;
        this._save({ updateBackup: true });
        return bucket.categories;
    }

    setCategoryCollapsed(account, catId, collapsed) {
        const bucket = this._ensureAccount(account);
        const cat = bucket.categories.find((c) => c.id === String(catId));
        if (!cat) return;
        cat.collapsed = Boolean(collapsed);
        this._save();
    }

    moveGroups(account, groupCodes, targetCatId) {
        const bucket = this._ensureAccount(account);
        const targetId = String(targetCatId || DEFAULT_CATEGORY_ID);
        if (!bucket.categories.some((c) => c.id === targetId)) {
            throw new Error("目标分组不存在。");
        }
        let moved = 0;
        for (const rawCode of groupCodes || []) {
            const code = String(rawCode || "").trim();
            if (!/^[0-9]+$/.test(code)) continue;
            bucket.assignments[code] = targetId;
            moved++;
        }
        if (moved > 0) this._save({ updateBackup: true });
        return { moved };
    }

    exportAccountConfig(account) {
        const bucket = this._ensureAccount(account);
        const validIds = new Set(bucket.categories.map((c) => c.id));
        const cleanAssignments = {};
        for (const [code, catId] of Object.entries(bucket.assignments)) {
            if (/^[0-9]+$/.test(code) && validIds.has(catId)) {
                cleanAssignments[code] = catId;
            }
        }
        const groupsMeta = {};
        for (const [code, g] of Object.entries(bucket.groups)) {
            groupsMeta[code] = {
                name: g.name || code,
                remark: g.remark || "",
                role: normalizeRole(g.role),
            };
        }
        return {
            format: EXPORT_FORMAT,
            version: 1,
            exportedAt: formatNowLocal(),
            account: String(account),
            categories: bucket.categories.map((c) => ({
                id: c.id,
                name: c.name,
                collapsed: Boolean(c.collapsed),
            })),
            assignments: cleanAssignments,
            groupsMeta,
        };
    }

    importAccountConfig(account, payload, { mode = "merge" } = {}) {
        const bucket = this._ensureAccount(account);
        if (!payload || typeof payload !== "object") {
            throw new Error("导入文件内容无效，必须是 JSON 对象。");
        }

        // Support both single-account export format and raw group_categories.json backup file!
        let srcCategories = null;
        let srcAssignments = null;
        if (Array.isArray(payload.categories) && payload.assignments && typeof payload.assignments === "object") {
            srcCategories = payload.categories;
            srcAssignments = payload.assignments;
        } else if (payload.accounts && typeof payload.accounts === "object") {
            const accData = payload.accounts[String(account)] || Object.values(payload.accounts)[0];
            if (accData && Array.isArray(accData.categories) && accData.assignments && typeof accData.assignments === "object") {
                srcCategories = accData.categories;
                srcAssignments = accData.assignments;
            }
        }

        if (!srcCategories || !srcAssignments) {
            throw new Error("文件格式不正确：未找到有效的 categories 和 assignments 字段。");
        }

        const cleanMode = mode === "replace" ? "replace" : "merge";
        const idMap = new Map(); // source catId -> target catId

        const allocCatId = (preferredId, existingIds) => {
            if (preferredId === DEFAULT_CATEGORY_ID) return DEFAULT_CATEGORY_ID;
            const m = /^cat_(\d+)$/.exec(String(preferredId || ""));
            if (m) {
                const n = Number(m[1]);
                if (n >= this.data.nextCatId) this.data.nextCatId = n + 1;
            }
            if (preferredId && !existingIds.has(preferredId) && /^[a-zA-Z0-9_-]{1,40}$/.test(String(preferredId))) {
                return String(preferredId);
            }
            let fresh = `cat_${this.data.nextCatId++}`;
            while (existingIds.has(fresh)) fresh = `cat_${this.data.nextCatId++}`;
            return fresh;
        };

        if (cleanMode === "replace") {
            const nextCats = [];
            const usedIds = new Set();
            const usedNames = new Set();

            for (const rawCat of srcCategories) {
                const rawName = String(rawCat?.name || "").trim().slice(0, 30);
                if (!rawName) continue;
                const isDef = rawCat?.id === DEFAULT_CATEGORY_ID;
                if (isDef && usedIds.has(DEFAULT_CATEGORY_ID)) continue;
                let finalName = rawName;
                if (usedNames.has(finalName)) {
                    let suffix = 2;
                    while (usedNames.has(`${rawName}_${suffix}`)) suffix++;
                    finalName = `${rawName}_${suffix}`.slice(0, 30);
                }
                const assignedId = allocCatId(isDef ? DEFAULT_CATEGORY_ID : rawCat?.id, usedIds);
                usedIds.add(assignedId);
                usedNames.add(finalName);
                nextCats.push({
                    id: assignedId,
                    name: finalName,
                    collapsed: Boolean(rawCat?.collapsed),
                });
                if (rawCat?.id) idMap.set(String(rawCat.id), assignedId);
            }

            if (!usedIds.has(DEFAULT_CATEGORY_ID)) {
                nextCats.unshift({ id: DEFAULT_CATEGORY_ID, name: DEFAULT_CATEGORY_NAME, collapsed: false });
                usedIds.add(DEFAULT_CATEGORY_ID);
            }
            idMap.set(DEFAULT_CATEGORY_ID, DEFAULT_CATEGORY_ID);

            const nextAssignments = {};
            let assignedCount = 0;
            for (const [code, srcCatId] of Object.entries(srcAssignments)) {
                const cleanCode = String(code || "").trim();
                if (!/^[0-9]+$/.test(cleanCode)) continue;
                const mapped = idMap.get(String(srcCatId)) || DEFAULT_CATEGORY_ID;
                nextAssignments[cleanCode] = usedIds.has(mapped) ? mapped : DEFAULT_CATEGORY_ID;
                assignedCount++;
            }
            for (const code of Object.keys(bucket.groups)) {
                if (!nextAssignments[code]) nextAssignments[code] = DEFAULT_CATEGORY_ID;
            }

            bucket.categories = nextCats;
            bucket.assignments = nextAssignments;
            this._save({ updateBackup: true });
            return {
                mode: cleanMode,
                categoriesCount: bucket.categories.length,
                assignedCount,
            };
        }

        // Merge mode: preserve existing categories & assignments, add/map imported categories by name or default id
        const existingIds = new Set(bucket.categories.map((c) => c.id));
        const byName = new Map(bucket.categories.map((c) => [c.name, c]));
        idMap.set(DEFAULT_CATEGORY_ID, DEFAULT_CATEGORY_ID);

        for (const rawCat of srcCategories) {
            const rawId = String(rawCat?.id || "");
            const rawName = String(rawCat?.name || "").trim().slice(0, 30);
            if (!rawName) continue;
            if (rawId === DEFAULT_CATEGORY_ID) {
                idMap.set(DEFAULT_CATEGORY_ID, DEFAULT_CATEGORY_ID);
                continue;
            }
            const existing = byName.get(rawName);
            if (existing) {
                if (rawId) idMap.set(rawId, existing.id);
                continue;
            }
            const newId = allocCatId(rawId, existingIds);
            existingIds.add(newId);
            const created = { id: newId, name: rawName, collapsed: Boolean(rawCat?.collapsed) };
            bucket.categories.push(created);
            byName.set(rawName, created);
            if (rawId) idMap.set(rawId, newId);
        }

        let assignedCount = 0;
        for (const [code, srcCatId] of Object.entries(srcAssignments)) {
            const cleanCode = String(code || "").trim();
            if (!/^[0-9]+$/.test(cleanCode)) continue;
            const mapped = idMap.get(String(srcCatId));
            if (mapped && existingIds.has(mapped)) {
                bucket.assignments[cleanCode] = mapped;
                assignedCount++;
            }
        }

        this._save({ updateBackup: true });
        return {
            mode: cleanMode,
            categoriesCount: bucket.categories.length,
            assignedCount,
        };
    }

    /**
     * Lightweight read-only snapshot used by companion plugins (e.g. qq_broadcast).
     */
    getCategoriesSnapshot(account) {
        const acc = String(account || "").trim();
        if (!acc || !this.data.accounts[acc]) return null;
        const bucket = this._ensureAccount(acc);
        const roles = {};
        for (const [code, g] of Object.entries(bucket.groups)) {
            roles[code] = normalizeRole(g.role);
        }
        return {
            account: acc,
            categories: bucket.categories.map((c) => ({
                id: c.id,
                name: c.name,
                isDefault: c.id === DEFAULT_CATEGORY_ID,
            })),
            assignments: { ...bucket.assignments },
            roles,
        };
    }

    getViewModel(account) {
        const bucket = this._ensureAccount(account);
        const validIds = new Set(bucket.categories.map((c) => c.id));
        const buckets = new Map(bucket.categories.map((c) => [c.id, []]));

        for (const g of Object.values(bucket.groups)) {
            const assigned = bucket.assignments[g.groupCode];
            const catId = assigned && validIds.has(assigned) ? assigned : DEFAULT_CATEGORY_ID;
            buckets.get(catId).push({ ...g, categoryId: catId });
        }

        const categories = bucket.categories.map((c) => {
            const sorted = sortGroupsInCategory(buckets.get(c.id) || []);
            return {
                id: c.id,
                name: c.name,
                isDefault: c.id === DEFAULT_CATEGORY_ID,
                collapsed: Boolean(c.collapsed),
                groups: sorted,
            };
        });

        const totalGroups = Object.keys(bucket.groups).length;
        const ownerCount = Object.values(bucket.groups).filter((g) => g.role === "owner").length;
        const adminCount = Object.values(bucket.groups).filter((g) => g.role === "admin").length;

        return {
            account: String(account),
            updatedAt: bucket.updatedAt,
            storagePath: this.filePath,
            totalGroups,
            ownerCount,
            adminCount,
            categories,
        };
    }
}

module.exports = {
    GroupCategoryStore,
    DEFAULT_CATEGORY_ID,
    DEFAULT_CATEGORY_NAME,
    EXPORT_FORMAT,
    normalizeRole,
    sortGroupsInCategory,
};
