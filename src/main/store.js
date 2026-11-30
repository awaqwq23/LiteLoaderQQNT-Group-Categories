"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_CATEGORY_ID = "default";
const DEFAULT_CATEGORY_NAME = "默认分组";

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

class GroupCategoryStore {
    constructor(filePath) {
        this.filePath = filePath;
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

    _load() {
        try {
            if (fs.existsSync(this.filePath)) {
                const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf-8"));
                if (parsed && typeof parsed === "object") {
                    const def = this._defaultData();
                    return {
                        version: 1,
                        nextCatId: Number(parsed.nextCatId) || 1,
                        settings: Object.assign(def.settings, parsed.settings || {}),
                        accounts: parsed.accounts && typeof parsed.accounts === "object" ? parsed.accounts : {},
                    };
                }
            }
        } catch {
            try {
                if (fs.existsSync(this.filePath)) {
                    fs.copyFileSync(this.filePath, this.filePath + ".corrupt");
                }
            } catch { /* ignore */ }
        }
        return this._defaultData();
    }

    _save() {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        const tmp = this.filePath + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf-8");
        fs.renameSync(tmp, this.filePath);
    }

    _ensureAccount(account) {
        const acc = String(account || "").trim();
        if (!acc) throw new Error("未检测到当前登录 QQ 号。");
        if (!this.data.accounts[acc]) {
            this.data.accounts[acc] = {
                categories: [{ id: DEFAULT_CATEGORY_ID, name: DEFAULT_CATEGORY_NAME, collapsed: false }],
                assignments: {}, // { [groupCode]: categoryId }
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

    syncGroups(account, groupList) {
        const bucket = this._ensureAccount(account);
        if (!Array.isArray(groupList)) return this.getViewModel(account);

        const nextGroups = {};
        for (const raw of groupList) {
            const code = String(raw?.groupCode || "").trim();
            if (!/^[0-9]+$/.test(code)) continue;
            const prev = bucket.groups[code];
            // Preserve stronger detected role if a partial update only had "member"
            let role = normalizeRole(raw?.role);
            if (role === "member" && raw?.roleUnknown && prev?.role) {
                role = normalizeRole(prev.role);
            }
            nextGroups[code] = {
                groupCode: code,
                name: String(raw?.name || prev?.name || code),
                remark: String(raw?.remark ?? prev?.remark ?? ""),
                memberCount: Number(raw?.memberCount ?? prev?.memberCount ?? 0) || 0,
                role,
                isTop: Boolean(raw?.isTop ?? prev?.isTop ?? false),
            };
            // Ensure assigned category still exists, otherwise default
            const assigned = bucket.assignments[code];
            if (!assigned || !bucket.categories.some((c) => c.id === assigned)) {
                bucket.assignments[code] = DEFAULT_CATEGORY_ID;
            }
        }

        // Only replace groups map if we received a non-empty snapshot; merge if partial
        if (Object.keys(nextGroups).length > 0) {
            bucket.groups = nextGroups;
            // Clean up assignments for groups no longer joined
            for (const code of Object.keys(bucket.assignments)) {
                if (!nextGroups[code]) delete bucket.assignments[code];
            }
            const d = new Date();
            const pad = (n) => String(n).padStart(2, "0");
            bucket.updatedAt = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
            this._save();
        }
        return this.getViewModel(account);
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
        this._save();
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
        this._save();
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
        this._save();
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
        this._save();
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
        if (moved > 0) this._save();
        return { moved };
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
    normalizeRole,
    sortGroupsInCategory,
};
