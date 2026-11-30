// Renderer entry for QQ Group Categories (LiteLoaderQQNT v4)
// 1) Seamlessly injects custom group categories into QQ Contacts -> 群聊 tab (#/main/contact)
// 2) Provides full batch management inside QQ Settings -> LiteLoaderQQNT -> 群聊自定义分组

const api = window.qq_group_categories;

function ensureStyleLoaded() {
    const pluginPath = LiteLoader?.plugins?.qq_group_categories?.path?.plugin?.replaceAll("\\", "/");
    if (!pluginPath || document.head?.querySelector(".qqgc-css")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.className = "qqgc-css";
    link.href = `local:///${pluginPath}/src/renderer/style.css`;
    document.head.appendChild(link);
}

function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v === undefined || v === null) continue;
        if (k === "class") node.className = v;
        else if (k === "style" && typeof v === "string") node.setAttribute("style", v);
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === "checked" || k === "disabled" || k === "selected" || k === "draggable") node[k] = Boolean(v);
        else if (k === "value") node.value = v;
        else node.setAttribute(k, String(v));
    }
    for (const ch of children.flat()) {
        if (ch === undefined || ch === null || ch === false) continue;
        node.appendChild(typeof ch === "string" || typeof ch === "number" ? document.createTextNode(String(ch)) : ch);
    }
    return node;
}

function createImeInput({ placeholder, value, onQuery }) {
    let composing = false;
    const input = el("input", {
        class: "qqgc-input",
        type: "text",
        placeholder,
        value: value || "",
    });
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", (e) => {
        composing = false;
        onQuery(e.target.value);
    });
    input.addEventListener("input", (e) => {
        if (composing || e.isComposing) return;
        onQuery(e.target.value);
    });
    return input;
}

function createGroupAvatar(g, small = false) {
    const code = encodeURIComponent(String(g.groupCode || ""));
    const first = String(g.remark || g.name || g.groupCode || "群").trim().slice(0, 1);
    const wrap = el("span", { class: `qqgc-avatar${small ? " sm" : ""}` });
    const img = el("img", {
        src: `https://p.qlogo.cn/gh/${code}/${code}/100/`,
        loading: "lazy",
        referrerpolicy: "no-referrer",
        alt: first,
        onError: () => {
            img.remove();
            wrap.textContent = first;
        },
    });
    wrap.appendChild(img);
    return wrap;
}

function createRoleBadge(role, enabled = true) {
    if (!enabled) return null;
    if (role === "owner") {
        return el("span", { class: "qqgc-role-badge owner", title: "你是本群群主" }, "群主");
    }
    if (role === "admin") {
        return el("span", { class: "qqgc-role-badge admin", title: "你是本群管理员" }, "管理员");
    }
    return null;
}

function showInputModal({ title, placeholder, defaultValue = "", confirmText = "确定", onConfirm }) {
    const mask = el("div", { class: "qqgc-scope qqgc-modal-mask" });
    const input = el("input", {
        class: "qqgc-input",
        type: "text",
        placeholder,
        value: defaultValue,
    });
    const errEl = el("div", { class: "qqgc-sub", style: "color:var(--qqgc-danger);display:none" });
    const close = () => mask.remove();
    const submit = async () => {
        try {
            await onConfirm(input.value.trim());
            close();
        } catch (err) {
            errEl.textContent = err?.message || String(err);
            errEl.style.display = "block";
        }
    };
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") submit();
        if (e.key === "Escape") close();
    });
    mask.addEventListener("click", (e) => {
        if (e.target === mask) close();
    });
    mask.appendChild(
        el(
            "div",
            { class: "qqgc-modal" },
            el("div", { style: "font-size:14px;font-weight:600" }, title),
            input,
            errEl,
            el(
                "div",
                { class: "qqgc-row", style: "justify-content:flex-end" },
                el("button", { class: "qqgc-btn", type: "button", onClick: close }, "取消"),
                el("button", { class: "qqgc-btn primary", type: "button", onClick: submit }, confirmText)
            )
        )
    );
    document.body.appendChild(mask);
    setTimeout(() => {
        input.focus();
        input.select();
    }, 20);
}

function showConfirmModal({ title, message, confirmText = "确认", danger = false, onConfirm }) {
    const mask = el("div", { class: "qqgc-scope qqgc-modal-mask" });
    const close = () => mask.remove();
    mask.addEventListener("click", (e) => {
        if (e.target === mask) close();
    });
    mask.appendChild(
        el(
            "div",
            { class: "qqgc-modal" },
            el("div", { style: "font-size:14px;font-weight:600" }, title),
            el("div", { style: "font-size:13px;line-height:1.5" }, message),
            el(
                "div",
                { class: "qqgc-row", style: "justify-content:flex-end" },
                el("button", { class: "qqgc-btn", type: "button", onClick: close }, "取消"),
                el(
                    "button",
                    {
                        class: `qqgc-btn ${danger ? "danger" : "primary"}`,
                        type: "button",
                        onClick: async () => {
                            await onConfirm();
                            close();
                        },
                    },
                    confirmText
                )
            )
        )
    );
    document.body.appendChild(mask);
}

// =========================================================================
// PART 1: Quietly sync authData + Seamless QQ Contacts -> 群聊 Integration
// =========================================================================
function findAuthDataInApp() {
    try {
        const direct = window.app?.__vue_app__?.config?.globalProperties?.$store?.state?.common_Auth?.authData;
        if (direct && direct.uin) return direct;
    } catch { /* ignore */ }
    return null;
}

let _authReported = false;
function syncMainAuth() {
    if (!api || _authReported) return;
    if (!location.hash.includes("#/main")) return;
    let tries = 0;
    const t = setInterval(() => {
        tries++;
        const ad = findAuthDataInApp();
        if (ad && ad.uin) {
            clearInterval(t);
            _authReported = true;
            api.reportAuth({
                uid: String(ad.uid || ""),
                uin: String(ad.uin),
                nickName: String(ad.nickName || ad.nick || ""),
            }).catch(() => {});
        } else if (tries >= 30) {
            clearInterval(t);
        }
    }, 1000);
}

// Context menu singleton for embedded group rows
let _activeCtxMenu = null;
function closeContextMenu() {
    if (_activeCtxMenu) {
        _activeCtxMenu.remove();
        _activeCtxMenu = null;
    }
}
document.addEventListener("click", closeContextMenu);
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeContextMenu();
});

function openGroupContextMenu(event, group, categories, onRefresh) {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();

    const menu = el("div", { class: "qqgc-scope qqgc-ctx-menu" });
    menu.appendChild(el("div", { class: "qqgc-ctx-title" }, "移动到分组"));

    for (const cat of categories) {
        const isCurrent = cat.id === group.categoryId;
        menu.appendChild(
            el(
                "button",
                {
                    class: "qqgc-ctx-item",
                    type: "button",
                    onClick: async () => {
                        closeContextMenu();
                        if (!isCurrent) {
                            await api.moveGroups({ groupCodes: [group.groupCode], targetCatId: cat.id });
                            onRefresh();
                        }
                    },
                },
                el("span", {}, cat.name),
                isCurrent ? el("span", { style: "color:var(--qqgc-accent);font-weight:700" }, "✓") : null
            )
        );
    }

    menu.appendChild(el("div", { class: "qqgc-ctx-sep" }));
    menu.appendChild(
        el(
            "button",
            {
                class: "qqgc-ctx-item",
                type: "button",
                onClick: () => {
                    closeContextMenu();
                    showInputModal({
                        title: "新建分组并移入当前群",
                        placeholder: "输入新分组名称，例如：学习群、游戏群",
                        confirmText: "创建并移入",
                        onConfirm: async (name) => {
                            const created = await api.createCategory({ name });
                            await api.moveGroups({ groupCodes: [group.groupCode], targetCatId: created.id });
                            onRefresh();
                        },
                    });
                },
            },
            "+ 新建分组并移入..."
        )
    );
    menu.appendChild(
        el(
            "button",
            {
                class: "qqgc-ctx-item",
                type: "button",
                onClick: () => {
                    closeContextMenu();
                    navigator.clipboard?.writeText(String(group.groupCode)).catch(() => {});
                },
            },
            `复制群号 (${group.groupCode})`
        )
    );

    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const x = Math.min(event.clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(event.clientY, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(6, x)}px`;
    menu.style.top = `${Math.max(6, y)}px`;
    _activeCtxMenu = menu;
}

/**
 * Try selecting the matching group in QQ's native Contacts -> 群聊 DOM so the right-side
 * native Group Profile panel opens immediately (with "发消息", 群公告, 群成员, etc.).
 */
function triggerNativeGroupSelect(nativeContainer, group) {
    if (!nativeContainer) return false;
    const targets = [group.remark, group.name, group.groupCode].filter(Boolean);
    const items = nativeContainer.querySelectorAll(".list-item, .contact-item, [class*='list-item']");
    for (const item of items) {
        const text = (item.textContent || "").trim();
        if (!text) continue;
        if (targets.some((t) => text.includes(t))) {
            const clickable = item.querySelector(".list-item__content") || item;
            clickable.click();
            return true;
        }
    }
    // If native collapse sections are collapsed, expand them once and retry on next frame
    const headers = nativeContainer.querySelectorAll(".q-collapse-item__header");
    let clickedHeader = false;
    for (const h of headers) {
        if (!h.classList.contains("is-active") && !h.parentElement?.classList.contains("is-active")) {
            h.click();
            clickedHeader = true;
        }
    }
    if (clickedHeader) {
        setTimeout(() => {
            const retryItems = nativeContainer.querySelectorAll(".list-item, .contact-item");
            for (const item of retryItems) {
                const text = (item.textContent || "").trim();
                if (targets.some((t) => text.includes(t))) {
                    (item.querySelector(".list-item__content") || item).click();
                    break;
                }
            }
        }, 120);
    }
    return false;
}

/**
 * Scan QQ's native Contacts -> 群聊 DOM sections ("我创建的群聊" / "我管理的群聊")
 * to cross-verify owner/admin roles in case any group lacked memberRole in cache.
 */
function harvestNativeRolesFromDom(nativeContainer, view) {
    if (!nativeContainer || !view?.categories) return;
    const allGroups = view.categories.flatMap((c) => c.groups || []);
    if (!allGroups.length) return;
    const byDisplayName = new Map();
    for (const g of allGroups) {
        if (g.remark) byDisplayName.set(g.remark, g.groupCode);
        if (g.name) byDisplayName.set(g.name, g.groupCode);
    }
    const roleMap = {};
    const sections = nativeContainer.querySelectorAll(".contact-list__collapse-item, .q-collapse-item");
    for (const sec of sections) {
        const headText = (sec.querySelector(".q-collapse-item__header")?.textContent || "").trim();
        let role = null;
        if (headText.includes("我创建的群")) role = "owner";
        else if (headText.includes("我管理的群")) role = "admin";
        if (!role) continue;
        const rows = sec.querySelectorAll(".list-item, .list-item__title");
        for (const row of rows) {
            const txt = (row.textContent || "").trim();
            for (const [label, code] of byDisplayName.entries()) {
                if (label && txt.includes(label)) {
                    roleMap[code] = role;
                }
            }
        }
    }
    if (Object.keys(roleMap).length) {
        api.patchRoles({ roleMap }).catch(() => {});
    }
}

function initContactsIntegration() {
    if (!api) return;
    ensureStyleLoaded();

    const embedded = {
        useNativeTemporarily: false,
        search: "",
        selectedCode: "",
        state: null,
        panelEl: null,
        listHostEl: null,
        nativeBarEl: null,
        mountedTabContent: null,
        draggingCode: "",
    };

    function isGroupTabActive(leftArea) {
        if (!leftArea) return false;
        const headers = leftArea.querySelectorAll(".tab-header .tab-header-item, .tab-header [role='tab'], .tab-header > div");
        for (const h of headers) {
            const text = (h.textContent || "").trim();
            const isActive =
                h.classList.contains("active") ||
                h.classList.contains("is-active") ||
                h.classList.contains("tab-header-item--active") ||
                h.getAttribute("aria-selected") === "true" ||
                Boolean(h.querySelector(".active, .is-active"));
            if (isActive && text.includes("群聊")) return true;
            if (isActive && text.includes("好友")) return false;
        }
        // Fallback: detect native group section header text inside tab-content
        const contentText = (leftArea.querySelector(".tab-content")?.textContent || "").slice(0, 300);
        return contentText.includes("我创建的群聊") || contentText.includes("我管理的群聊") || contentText.includes("我加入的群聊");
    }

    function renderEmbeddedList() {
        if (!embedded.listHostEl) return;
        const host = embedded.listHostEl;
        host.innerHTML = "";
        const view = embedded.state?.view;
        const showRoleBadge = embedded.state?.settings?.showRoleBadge !== false;
        if (!view || !view.categories) {
            host.appendChild(el("div", { style: "padding:24px 12px;text-align:center;color:var(--qqgc-subtext);font-size:12.5px" }, "正在加载群聊分组..."));
            return;
        }

        const q = embedded.search.trim().toLowerCase();
        const cats = view.categories;

        for (let idx = 0; idx < cats.length; idx++) {
            const cat = cats[idx];
            const filteredGroups = q
                ? (cat.groups || []).filter((g) => `${g.name} ${g.remark} ${g.groupCode}`.toLowerCase().includes(q))
                : cat.groups || [];
            if (q && !filteredGroups.length) continue;

            const isOpen = Boolean(q) || !cat.collapsed;

            const header = el(
                "div",
                {
                    class: "qqgc-cat-header",
                    onClick: async () => {
                        if (q) return;
                        cat.collapsed = !cat.collapsed;
                        renderEmbeddedList();
                        api.setCollapsed({ catId: cat.id, collapsed: cat.collapsed }).catch(() => {});
                    },
                    onDragover: (e) => {
                        if (!embedded.draggingCode) return;
                        e.preventDefault();
                        header.classList.add("drag-over");
                    },
                    onDragleave: () => header.classList.remove("drag-over"),
                    onDrop: async (e) => {
                        e.preventDefault();
                        header.classList.remove("drag-over");
                        const code = embedded.draggingCode || e.dataTransfer?.getData("text/plain");
                        embedded.draggingCode = "";
                        if (code) {
                            await api.moveGroups({ groupCodes: [code], targetCatId: cat.id });
                            await refreshEmbeddedState();
                        }
                    },
                },
                el("span", { class: "qqgc-cat-arrow" }, isOpen ? "▾" : "▸"),
                el("span", { class: "qqgc-cat-title", title: cat.name }, cat.name),
                el("span", { class: "qqgc-cat-count" }, `${filteredGroups.length}`),
                el(
                    "span",
                    { class: "qqgc-cat-ops", onClick: (e) => e.stopPropagation() },
                    el(
                        "button",
                        {
                            class: "qqgc-icon-btn",
                            title: "重命名分组",
                            type: "button",
                            onClick: () =>
                                showInputModal({
                                    title: "重命名分组",
                                    placeholder: "输入新的分组名称",
                                    defaultValue: cat.name,
                                    onConfirm: async (name) => {
                                        await api.renameCategory({ catId: cat.id, name });
                                        await refreshEmbeddedState();
                                    },
                                }),
                        },
                        "改名"
                    ),
                    idx > 0
                        ? el(
                              "button",
                              {
                                  class: "qqgc-icon-btn",
                                  title: "上移分组",
                                  type: "button",
                                  onClick: async () => {
                                      await api.reorderCategory({ catId: cat.id, direction: "up" });
                                      await refreshEmbeddedState();
                                  },
                              },
                              "↑"
                          )
                        : null,
                    idx < cats.length - 1
                        ? el(
                              "button",
                              {
                                  class: "qqgc-icon-btn",
                                  title: "下移分组",
                                  type: "button",
                                  onClick: async () => {
                                      await api.reorderCategory({ catId: cat.id, direction: "down" });
                                      await refreshEmbeddedState();
                                  },
                              },
                              "↓"
                          )
                        : null,
                    !cat.isDefault
                        ? el(
                              "button",
                              {
                                  class: "qqgc-icon-btn danger",
                                  title: "删除分组（组内群回到默认分组）",
                                  type: "button",
                                  onClick: () =>
                                      showConfirmModal({
                                          title: `删除分组「${cat.name}」`,
                                          message: `删除后，该分组内的 ${(cat.groups || []).length} 个群聊会自动归回「默认分组」，不会退出任何群。`,
                                          confirmText: "删除",
                                          danger: true,
                                          onConfirm: async () => {
                                              await api.deleteCategory({ catId: cat.id });
                                              await refreshEmbeddedState();
                                          },
                                      }),
                              },
                              "×"
                          )
                        : null
                )
            );
            host.appendChild(header);

            if (isOpen) {
                if (!filteredGroups.length) {
                    host.appendChild(el("div", { style: "padding:6px 26px;font-size:11.5px;color:var(--qqgc-subtext)" }, "暂无群聊（可拖拽或右键群聊移入）"));
                    continue;
                }
                for (const g of filteredGroups) {
                    const display = g.remark || g.name || g.groupCode;
                    const origSub = g.remark && g.name && g.remark !== g.name ? `${g.name} · ${g.groupCode}` : g.groupCode;
                    const row = el(
                        "div",
                        {
                            class: `qqgc-group-row${embedded.selectedCode === g.groupCode ? " selected" : ""}`,
                            draggable: true,
                            title: `${display} (${g.groupCode}) — 右键移动分组，或直接拖到分组标题上`,
                            onDragstart: (e) => {
                                embedded.draggingCode = g.groupCode;
                                e.dataTransfer?.setData("text/plain", g.groupCode);
                            },
                            onDragend: () => {
                                embedded.draggingCode = "";
                            },
                            onClick: () => {
                                embedded.selectedCode = g.groupCode;
                                renderEmbeddedList();
                                triggerNativeGroupSelect(embedded.mountedTabContent, g);
                            },
                            onContextmenu: (e) => {
                                openGroupContextMenu(e, g, cats, refreshEmbeddedState);
                            },
                        },
                        createGroupAvatar(g, false),
                        el(
                            "div",
                            { class: "qqgc-group-info" },
                            el(
                                "div",
                                { class: "qqgc-group-top" },
                                el("span", { class: "qqgc-group-name" }, display),
                                createRoleBadge(g.role, showRoleBadge)
                            ),
                            el("div", { class: "qqgc-group-sub" }, origSub)
                        )
                    );
                    host.appendChild(row);
                }
            }
        }
    }

    async function refreshEmbeddedState() {
        try {
            embedded.state = await api.getState();
            renderEmbeddedList();
            syncContactsMount();
        } catch { /* ignore */ }
    }

    function buildEmbeddedPanel() {
        const listHost = el("div", { class: "qqgc-embedded-list" });
        embedded.listHostEl = listHost;

        const searchInput = createImeInput({
            placeholder: "搜索群名、群备注或群号...",
            value: embedded.search,
            onQuery: (val) => {
                embedded.search = val;
                renderEmbeddedList();
            },
        });

        const panel = el(
            "div",
            { class: "qqgc-scope qqgc-embedded-wrap" },
            el(
                "div",
                { class: "qqgc-embedded-toolbar" },
                el(
                    "button",
                    {
                        class: "qqgc-btn primary",
                        type: "button",
                        onClick: () =>
                            showInputModal({
                                title: "新建群聊分组",
                                placeholder: "例如：工作群、课程群、游戏群",
                                confirmText: "创建",
                                onConfirm: async (name) => {
                                    await api.createCategory({ name });
                                    await refreshEmbeddedState();
                                },
                            }),
                    },
                    "+ 新建分组"
                ),
                el(
                    "button",
                    {
                        class: "qqgc-btn",
                        type: "button",
                        title: "从 QQ 重新同步最新群聊与群主/管理员身份",
                        onClick: async () => {
                            await api.refreshGroups();
                            await refreshEmbeddedState();
                        },
                    },
                    "刷新"
                ),
                el(
                    "button",
                    {
                        class: "qqgc-btn",
                        style: "margin-left:auto",
                        type: "button",
                        title: "临时切换回 QQ 原生群聊视图",
                        onClick: () => {
                            embedded.useNativeTemporarily = true;
                            syncContactsMount();
                        },
                    },
                    "原生视图"
                )
            ),
            el("div", { class: "qqgc-embedded-search" }, searchInput),
            listHost
        );
        embedded.panelEl = panel;
        return panel;
    }

    function setNativeChildrenHidden(tabContent, hide) {
        if (!tabContent) return;
        for (const child of Array.from(tabContent.children)) {
            if (child === embedded.panelEl || child === embedded.nativeBarEl) continue;
            if (hide) {
                if (child.dataset.qqgcPrevDisplay === undefined) {
                    child.dataset.qqgcPrevDisplay = child.style.display || "";
                }
                child.style.display = "none";
            } else if (child.dataset.qqgcPrevDisplay !== undefined) {
                child.style.display = child.dataset.qqgcPrevDisplay;
                delete child.dataset.qqgcPrevDisplay;
            }
        }
    }

    let _rolesHarvested = false;
    let _mountTimer = null;
    let _tabObserver = null;
    let _observedNode = null;

    function detachTabObserver() {
        if (_tabObserver) {
            _tabObserver.disconnect();
            _tabObserver = null;
            _observedNode = null;
        }
    }

    function scheduleContactsMount() {
        if (_mountTimer) return;
        _mountTimer = setTimeout(() => {
            _mountTimer = null;
            syncContactsMount();
        }, 120);
    }

    function ensureTabObserver(leftArea) {
        if (!leftArea || _observedNode === leftArea) return;
        detachTabObserver();
        _observedNode = leftArea;
        // Observe ONLY .contact-layout__left-area (NOT document.body!) with debounce
        _tabObserver = new MutationObserver(() => {
            scheduleContactsMount();
        });
        _tabObserver.observe(leftArea, { childList: true, subtree: true });
    }

    function syncContactsMount() {
        if (!location.hash.includes("#/main/contact")) {
            detachTabObserver();
            return;
        }
        const leftArea = document.querySelector(".contact-layout__left-area");
        const tabContent = leftArea?.querySelector(".tab-content");
        if (!leftArea || !tabContent) return;

        ensureTabObserver(leftArea);

        const enabled = embedded.state?.settings?.overrideContactTab !== false;
        const onGroupTab = isGroupTabActive(leftArea);

        if (!onGroupTab || !enabled) {
            setNativeChildrenHidden(tabContent, false);
            if (embedded.panelEl?.parentElement) embedded.panelEl.remove();
            if (embedded.nativeBarEl?.parentElement) embedded.nativeBarEl.remove();
            return;
        }

        embedded.mountedTabContent = tabContent;

        // Harvest native owner/admin hints AT MOST ONCE per session (prevents mutation/IPC loop!)
        if (!_rolesHarvested && embedded.state?.view) {
            _rolesHarvested = true;
            harvestNativeRolesFromDom(tabContent, embedded.state.view);
        }

        if (embedded.useNativeTemporarily) {
            setNativeChildrenHidden(tabContent, false);
            if (embedded.panelEl?.parentElement) embedded.panelEl.remove();
            if (!embedded.nativeBarEl) {
                embedded.nativeBarEl = el(
                    "div",
                    { class: "qqgc-scope qqgc-native-bar" },
                    el("span", {}, "当前为 QQ 原生群聊视图"),
                    el(
                        "button",
                        {
                            class: "qqgc-btn primary",
                            type: "button",
                            onClick: () => {
                                embedded.useNativeTemporarily = false;
                                syncContactsMount();
                            },
                        },
                        "返回自定义分组"
                    )
                );
            }
            if (embedded.nativeBarEl.parentElement !== tabContent) {
                tabContent.prepend(embedded.nativeBarEl);
            }
            return;
        }

        if (embedded.nativeBarEl?.parentElement) embedded.nativeBarEl.remove();
        if (!embedded.panelEl) buildEmbeddedPanel();
        setNativeChildrenHidden(tabContent, true);
        if (embedded.panelEl.parentElement !== tabContent) {
            tabContent.appendChild(embedded.panelEl);
            renderEmbeddedList();
        }
    }

    api.onChanged(() => {
        if (location.hash.includes("#/main/contact")) {
            refreshEmbeddedState();
        }
    });

    const onRouteChange = () => {
        if (location.hash.includes("#/main/contact")) {
            refreshEmbeddedState();
            setTimeout(syncContactsMount, 180);
            setTimeout(syncContactsMount, 500);
        } else {
            detachTabObserver();
        }
    };
    window.addEventListener("hashchange", onRouteChange);
    if (window.navigation) {
        navigation.addEventListener("navigatesuccess", onRouteChange);
    }

    if (location.hash.includes("#/main/contact")) {
        refreshEmbeddedState();
        setTimeout(syncContactsMount, 200);
    } else {
        api.getState().then((s) => { embedded.state = s; }).catch(() => {});
    }
}

try {
    if (location.pathname === "/renderer/index.html") {
        syncMainAuth();
        if (window.navigation) {
            navigation.addEventListener("navigatesuccess", () => syncMainAuth());
        }
        window.addEventListener("hashchange", () => syncMainAuth());
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", initContactsIntegration, { once: true });
        } else {
            initContactsIntegration();
        }
    }
} catch { /* ignore */ }

// =========================================================================
// PART 2: Full Batch Management Settings Page (设置 -> 群聊自定义分组)
// =========================================================================
export const onSettingWindowCreated = async (view) => {
    ensureStyleLoaded();
    if (!api) {
        view.innerHTML = `<div style="padding:16px;color:#e05252;">群聊自定义分组预加载未就绪，请完全重启 QQ 后重试。</div>`;
        return;
    }

    const ui = {
        state: null,
        notice: null,
        selectedCatId: "all", // "all" | cat.id
        roleFilter: "all", // "all" | "owner" | "admin" | "member"
        search: "",
        checkedCodes: new Set(),
        targetMoveCatId: "default",
        loading: false,
    };

    const root = el("div", { class: "qqgc-scope qqgc-settings-root" });
    view.innerHTML = "";
    view.appendChild(root);

    function setNotice(type, text) {
        ui.notice = text ? { type, text } : null;
        render();
    }

    async function reload() {
        try {
            ui.state = await api.getState();
            const cats = ui.state?.view?.categories || [];
            if (ui.selectedCatId !== "all" && !cats.some((c) => c.id === ui.selectedCatId)) {
                ui.selectedCatId = "all";
            }
            if (!cats.some((c) => c.id === ui.targetMoveCatId) && cats.length) {
                ui.targetMoveCatId = cats[0].id;
            }
            render();
        } catch (err) {
            setNotice("err", err?.message || String(err));
        }
    }

    const unsub = api.onChanged(() => {
        if (!root.isConnected) {
            unsub();
            return;
        }
        reload();
    });

    function getFilteredGroups() {
        const cats = ui.state?.view?.categories || [];
        const catNameById = new Map(cats.map((c) => [c.id, c.name]));
        let rows = [];
        if (ui.selectedCatId === "all") {
            for (const c of cats) {
                for (const g of c.groups || []) rows.push({ ...g, categoryName: c.name });
            }
        } else {
            const cat = cats.find((c) => c.id === ui.selectedCatId);
            rows = (cat?.groups || []).map((g) => ({ ...g, categoryName: cat.name }));
        }
        if (ui.roleFilter !== "all") {
            rows = rows.filter((g) => g.role === ui.roleFilter);
        }
        const q = ui.search.trim().toLowerCase();
        if (q) {
            rows = rows.filter((g) => `${g.name} ${g.remark} ${g.groupCode} ${catNameById.get(g.categoryId) || ""}`.toLowerCase().includes(q));
        }
        return rows;
    }

    function render() {
        root.innerHTML = "";
        const s = ui.state;
        const auth = s?.auth || {};
        const viewModel = s?.view;
        const settings = s?.settings || { overrideContactTab: true, showRoleBadge: true };
        const cats = viewModel?.categories || [];

        // Header
        root.appendChild(
            el(
                "div",
                { class: "qqgc-header" },
                el(
                    "div",
                    {},
                    el("div", { style: "font-size:15px;font-weight:600" }, auth.uin ? `群聊自定义分组 · ${auth.uin}${auth.nickName ? `（${auth.nickName}）` : ""}` : "群聊自定义分组（等待识别当前账号）"),
                    el(
                        "div",
                        { class: "qqgc-sub" },
                        viewModel
                            ? `共 ${viewModel.totalGroups} 个群聊（群主 ${viewModel.ownerCount} 个 · 管理员 ${viewModel.adminCount} 个）· 每个分组内自动置顶群主与管理员群聊`
                            : "纯本地分组管理，不发送任何网络协议包，零风控风险"
                    )
                ),
                el(
                    "div",
                    { class: "qqgc-row" },
                    el(
                        "label",
                        { class: "qqgc-row", style: "cursor:pointer;font-size:12.5px" },
                        el("input", {
                            type: "checkbox",
                            checked: settings.overrideContactTab,
                            onChange: async (e) => {
                                await api.updateSettings({ overrideContactTab: e.target.checked });
                                await reload();
                            },
                        }),
                        "在「联系人 → 群聊」页启用自定义分组"
                    ),
                    el(
                        "button",
                        {
                            class: "qqgc-btn primary",
                            disabled: ui.loading,
                            onClick: async () => {
                                ui.loading = true;
                                render();
                                try {
                                    await api.refreshGroups();
                                    await reload();
                                    setNotice("ok", "群聊列表与群主/管理员身份已刷新。");
                                } catch (err) {
                                    setNotice("err", err?.message || String(err));
                                } finally {
                                    ui.loading = false;
                                    render();
                                }
                            },
                        },
                        ui.loading ? "同步中..." : "刷新群聊列表"
                    )
                )
            )
        );

        if (ui.notice) {
            root.appendChild(
                el(
                    "div",
                    { class: `qqgc-notice${ui.notice.type === "err" ? " err" : ""}` },
                    el("span", {}, ui.notice.text),
                    el("button", { class: "qqgc-btn", type: "button", onClick: () => setNotice(null, "") }, "×")
                )
            );
        }

        // Left Column: Categories Management
        const leftCard = el(
            "div",
            { class: "qqgc-card" },
            el(
                "div",
                { class: "qqgc-card-head" },
                el("span", {}, `自定义分组 (${cats.length})`),
                el(
                    "button",
                    {
                        class: "qqgc-btn primary",
                        type: "button",
                        onClick: () =>
                            showInputModal({
                                title: "新建群聊分组",
                                placeholder: "例如：工作群、课程群、游戏群",
                                confirmText: "创建",
                                onConfirm: async (name) => {
                                    const created = await api.createCategory({ name });
                                    ui.selectedCatId = created.id;
                                    ui.targetMoveCatId = created.id;
                                    await reload();
                                    setNotice("ok", `已创建分组「${created.name}」。`);
                                },
                            }),
                    },
                    "+ 新建分组"
                )
            ),
            el(
                "div",
                { class: "qqgc-scroll-box" },
                el(
                    "div",
                    {
                        class: `qqgc-cat-card${ui.selectedCatId === "all" ? " active" : ""}`,
                        onClick: () => {
                            ui.selectedCatId = "all";
                            ui.checkedCodes.clear();
                            render();
                        },
                    },
                    el("span", { style: "font-weight:600" }, "全部群聊"),
                    el("span", { class: "qqgc-sub" }, `${viewModel?.totalGroups || 0}`)
                ),
                ...cats.map((cat, idx) =>
                    el(
                        "div",
                        {
                            class: `qqgc-cat-card${ui.selectedCatId === cat.id ? " active" : ""}`,
                            onClick: () => {
                                ui.selectedCatId = cat.id;
                                ui.checkedCodes.clear();
                                render();
                            },
                        },
                        el(
                            "div",
                            { style: "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" },
                            el("span", { style: "font-weight:600" }, cat.name),
                            el("span", { class: "qqgc-sub", style: "margin-left:6px" }, `(${(cat.groups || []).length})`)
                        ),
                        el(
                            "div",
                            { class: "qqgc-row", style: "gap:2px", onClick: (e) => e.stopPropagation() },
                            el(
                                "button",
                                {
                                    class: "qqgc-icon-btn",
                                    type: "button",
                                    title: "修改组名",
                                    onClick: () =>
                                        showInputModal({
                                            title: "修改分组名称",
                                            placeholder: "输入新的分组名称",
                                            defaultValue: cat.name,
                                            onConfirm: async (name) => {
                                                await api.renameCategory({ catId: cat.id, name });
                                                await reload();
                                            },
                                        }),
                                },
                                "改名"
                            ),
                            idx > 0
                                ? el(
                                      "button",
                                      {
                                          class: "qqgc-icon-btn",
                                          type: "button",
                                          title: "上移",
                                          onClick: async () => {
                                              await api.reorderCategory({ catId: cat.id, direction: "up" });
                                              await reload();
                                          },
                                      },
                                      "↑"
                                  )
                                : null,
                            idx < cats.length - 1
                                ? el(
                                      "button",
                                      {
                                          class: "qqgc-icon-btn",
                                          type: "button",
                                          title: "下移",
                                          onClick: async () => {
                                              await api.reorderCategory({ catId: cat.id, direction: "down" });
                                              await reload();
                                          },
                                      },
                                      "↓"
                                  )
                                : null,
                            !cat.isDefault
                                ? el(
                                      "button",
                                      {
                                          class: "qqgc-icon-btn danger",
                                          type: "button",
                                          title: "删除分组",
                                          onClick: () =>
                                              showConfirmModal({
                                                  title: `删除分组「${cat.name}」`,
                                                  message: `删除后，组内 ${(cat.groups || []).length} 个群聊会自动归回「默认分组」。`,
                                                  confirmText: "确认删除",
                                                  danger: true,
                                                  onConfirm: async () => {
                                                      await api.deleteCategory({ catId: cat.id });
                                                      if (ui.selectedCatId === cat.id) ui.selectedCatId = "all";
                                                      await reload();
                                                      setNotice("ok", `已删除分组「${cat.name}」，组内群聊已归回默认分组。`);
                                                  },
                                              }),
                                      },
                                      "×"
                                  )
                                : null
                        )
                    )
                )
            )
        );

        // Right Column: Batch Group Assignment (with IME-safe search!)
        const groupListHost = el("div", { class: "qqgc-scroll-box" });
        const moveBtn = el(
            "button",
            {
                class: "qqgc-btn primary",
                type: "button",
                disabled: ui.checkedCodes.size === 0,
                onClick: async () => {
                    const codes = Array.from(ui.checkedCodes);
                    if (!codes.length) return;
                    const res = await api.moveGroups({ groupCodes: codes, targetCatId: ui.targetMoveCatId });
                    ui.checkedCodes.clear();
                    await reload();
                    const catName = cats.find((c) => c.id === ui.targetMoveCatId)?.name || "目标分组";
                    setNotice("ok", `已将 ${res.moved} 个群聊移入「${catName}」。`);
                },
            },
            `批量移入（已选 ${ui.checkedCodes.size}）`
        );

        function refreshRightGroupList() {
            const rows = getFilteredGroups();
            moveBtn.textContent = `批量移入（已选 ${ui.checkedCodes.size}）`;
            moveBtn.disabled = ui.checkedCodes.size === 0;
            groupListHost.innerHTML = "";

            if (!rows.length) {
                groupListHost.appendChild(el("div", { style: "padding:24px;text-align:center;color:var(--qqgc-subtext)" }, "当前筛选条件下没有群聊"));
                return;
            }
            for (const g of rows) {
                const checked = ui.checkedCodes.has(g.groupCode);
                const display = g.remark || g.name || g.groupCode;
                const orig = g.remark && g.name && g.remark !== g.name ? ` (${g.name})` : "";
                groupListHost.appendChild(
                    el(
                        "label",
                        { class: `qqgc-group-row${checked ? " selected" : ""}`, style: "padding-left:10px" },
                        el("input", {
                            type: "checkbox",
                            checked,
                            onChange: () => {
                                if (ui.checkedCodes.has(g.groupCode)) ui.checkedCodes.delete(g.groupCode);
                                else ui.checkedCodes.add(g.groupCode);
                                refreshRightGroupList();
                            },
                        }),
                        createGroupAvatar(g, true),
                        el(
                            "div",
                            { class: "qqgc-group-info" },
                            el(
                                "div",
                                { class: "qqgc-group-top" },
                                el("span", { class: "qqgc-group-name" }, display + orig),
                                createRoleBadge(g.role, settings.showRoleBadge)
                            ),
                            el("div", { class: "qqgc-group-sub" }, `群号 ${g.groupCode} · 所属：${g.categoryName}`)
                        )
                    )
                );
            }
        }

        const roleFilterBar = el(
            "div",
            { class: "qqgc-filter-bar" },
            ...[
                ["all", "全部"],
                ["owner", "仅群主"],
                ["admin", "仅管理员"],
                ["member", "普通成员"],
            ].map(([val, label]) =>
                el(
                    "button",
                    {
                        class: `qqgc-filter-btn${ui.roleFilter === val ? " active" : ""}`,
                        type: "button",
                        onClick: (e) => {
                            ui.roleFilter = val;
                            for (const b of roleFilterBar.children) b.classList.remove("active");
                            e.currentTarget.classList.add("active");
                            refreshRightGroupList();
                        },
                    },
                    label
                )
            )
        );

        const searchInput = createImeInput({
            placeholder: "搜索群名、群备注或群号（支持中文输入法）...",
            value: ui.search,
            onQuery: (val) => {
                ui.search = val;
                refreshRightGroupList();
            },
        });

        const targetSelect = el(
            "select",
            {
                class: "qqgc-select",
                style: "flex:1;min-width:140px",
                value: ui.targetMoveCatId,
                onChange: (e) => {
                    ui.targetMoveCatId = e.target.value;
                },
            },
            ...cats.map((c) => el("option", { value: c.id, selected: c.id === ui.targetMoveCatId }, c.name))
        );

        const rightCard = el(
            "div",
            { class: "qqgc-card" },
            el(
                "div",
                { class: "qqgc-card-head" },
                el(
                    "span",
                    {},
                    ui.selectedCatId === "all"
                        ? "全部群聊（勾选可批量调整分组）"
                        : `分组「${cats.find((c) => c.id === ui.selectedCatId)?.name || ""}」内的群聊`
                ),
                el(
                    "div",
                    { class: "qqgc-row" },
                    el(
                        "button",
                        {
                            class: "qqgc-btn",
                            type: "button",
                            onClick: () => {
                                const rows = getFilteredGroups();
                                const allChecked = rows.length > 0 && rows.every((r) => ui.checkedCodes.has(r.groupCode));
                                if (allChecked) {
                                    for (const r of rows) ui.checkedCodes.delete(r.groupCode);
                                } else {
                                    for (const r of rows) ui.checkedCodes.add(r.groupCode);
                                }
                                refreshRightGroupList();
                            },
                        },
                        "全选当前列表"
                    )
                )
            ),
            roleFilterBar,
            searchInput,
            el("div", { class: "qqgc-row" }, el("span", { class: "qqgc-sub" }, "移动到："), targetSelect, moveBtn),
            groupListHost
        );

        refreshRightGroupList();
        root.appendChild(el("div", { class: "qqgc-grid" }, leftCard, rightCard));
    }

    await reload();
};
