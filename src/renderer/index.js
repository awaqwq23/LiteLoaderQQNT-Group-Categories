// Renderer entry for QQ Group Categories (LiteLoaderQQNT v4)
// 1) Seamlessly injects custom group categories into QQ Contacts -> 群聊 tab (#/main/contact)
//    - Double-click opens group chat natively (fast-path + virtual-scroll native lookup + 发消息 fallback)
//    - Press-and-hold drag to reorder categories (just like QQ friend groups)
//    - Drag-and-drop or right-click to move groups between categories
//    - Reliable switch bar between Custom Categories and QQ Native View
// 2) Provides full batch management, long-term persistence, and JSON export/import in Settings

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

function showImportModeModal({ onSelectMode }) {
    const mask = el("div", { class: "qqgc-scope qqgc-modal-mask" });
    const close = () => mask.remove();
    mask.addEventListener("click", (e) => {
        if (e.target === mask) close();
    });
    mask.appendChild(
        el(
            "div",
            { class: "qqgc-modal" },
            el("div", { style: "font-size:14px;font-weight:600" }, "导入群聊分组配置"),
            el(
                "div",
                { style: "font-size:12.5px;line-height:1.6;color:var(--qqgc-subtext)" },
                "支持导入本插件导出的 JSON 配置文件，或历史 group_categories.json 备份文件。请选择导入方式："
            ),
            el(
                "div",
                { class: "qqgc-row", style: "justify-content:flex-end" },
                el("button", { class: "qqgc-btn", type: "button", onClick: close }, "取消"),
                el(
                    "button",
                    {
                        class: "qqgc-btn",
                        type: "button",
                        onClick: async () => {
                            close();
                            await onSelectMode("replace");
                        },
                    },
                    "覆盖导入"
                ),
                el(
                    "button",
                    {
                        class: "qqgc-btn primary",
                        type: "button",
                        onClick: async () => {
                            close();
                            await onSelectMode("merge");
                        },
                    },
                    "合并导入（推荐）"
                )
            )
        )
    );
    document.body.appendChild(mask);
}

// =========================================================================
// Shared Press-and-Hold Drag-to-Reorder Helper for Category Headers & Cards
// =========================================================================
function bindCategoryLongPressDrag({ scrollContainer, itemEl, catId, label, itemSelector, onReorder }) {
    const LONG_PRESS_MS = 180;
    const MOVE_ACTIVATE_PX = 8;

    itemEl.addEventListener("pointerdown", (downEvent) => {
        if (downEvent.button !== 0) return;
        if (downEvent.target.closest("button, input, select, a, .qqgc-cat-ops")) return;

        const startX = downEvent.clientX;
        const startY = downEvent.clientY;
        let dragging = false;
        let ghost = null;
        let dropTargetId = "";
        let dropPosition = "after"; // "before" | "after"
        let pressTimer = null;
        let autoScrollRaf = null;
        let lastClientY = startY;

        const clearDropClasses = () => {
            for (const node of scrollContainer.querySelectorAll(itemSelector)) {
                node.classList.remove("qqgc-drop-before", "qqgc-drop-after");
            }
        };

        const updateDropTarget = (clientX, clientY) => {
            if (ghost) {
                ghost.style.transform = `translate3d(${Math.round(clientX + 12)}px, ${Math.round(clientY - 16)}px, 0)`;
            }
            const items = Array.from(scrollContainer.querySelectorAll(itemSelector)).filter(
                (n) => n.dataset.catId && n.dataset.catId !== catId
            );
            clearDropClasses();
            dropTargetId = "";
            if (!items.length) return;

            let best = null;
            let bestDist = Infinity;
            for (const n of items) {
                const r = n.getBoundingClientRect();
                const mid = r.top + r.height / 2;
                const dist = Math.abs(clientY - mid);
                if (dist < bestDist) {
                    bestDist = dist;
                    best = { node: n, pos: clientY < mid ? "before" : "after" };
                }
            }
            if (best) {
                dropTargetId = best.node.dataset.catId;
                dropPosition = best.pos;
                best.node.classList.add(best.pos === "before" ? "qqgc-drop-before" : "qqgc-drop-after");
            }
        };

        const stepAutoScroll = () => {
            if (!dragging) return;
            const rect = scrollContainer.getBoundingClientRect();
            const edge = 36;
            if (lastClientY < rect.top + edge) {
                scrollContainer.scrollTop -= 8;
            } else if (lastClientY > rect.bottom - edge) {
                scrollContainer.scrollTop += 8;
            }
            autoScrollRaf = requestAnimationFrame(stepAutoScroll);
        };

        const startDragging = (clientX, clientY) => {
            if (dragging) return;
            dragging = true;
            itemEl.classList.add("qqgc-dragging");
            document.body.style.cursor = "grabbing";
            ghost = el("div", { class: "qqgc-scope qqgc-drag-ghost" }, `⇅ ${label}`);
            document.body.appendChild(ghost);
            updateDropTarget(clientX, clientY);
            autoScrollRaf = requestAnimationFrame(stepAutoScroll);
        };

        const cleanup = (commit) => {
            if (pressTimer) {
                clearTimeout(pressTimer);
                pressTimer = null;
            }
            if (autoScrollRaf) {
                cancelAnimationFrame(autoScrollRaf);
                autoScrollRaf = null;
            }
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", onUp, true);
            window.removeEventListener("pointercancel", onCancel, true);
            window.removeEventListener("keydown", onKeyDown, true);

            if (!dragging) return;
            dragging = false;
            itemEl.classList.remove("qqgc-dragging");
            document.body.style.cursor = "";
            if (ghost) {
                ghost.remove();
                ghost = null;
            }
            clearDropClasses();

            // Suppress trailing click event so releasing drag doesn't toggle collapse
            scrollContainer.dataset.qqgcSuppressClickUntil = String(Date.now() + 260);

            if (commit && dropTargetId && dropTargetId !== catId) {
                const currentIds = Array.from(scrollContainer.querySelectorAll(itemSelector))
                    .map((n) => n.dataset.catId)
                    .filter(Boolean);
                const withoutSrc = currentIds.filter((id) => id !== catId);
                const targetIdx = withoutSrc.indexOf(dropTargetId);
                if (targetIdx !== -1) {
                    const insertAt = dropPosition === "before" ? targetIdx : targetIdx + 1;
                    withoutSrc.splice(insertAt, 0, catId);
                    if (withoutSrc.join("|") !== currentIds.join("|")) {
                        onReorder(withoutSrc);
                    }
                }
            }
        };

        const onMove = (e) => {
            lastClientY = e.clientY;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!dragging && Math.hypot(dx, dy) >= MOVE_ACTIVATE_PX) {
                if (pressTimer) {
                    clearTimeout(pressTimer);
                    pressTimer = null;
                }
                startDragging(e.clientX, e.clientY);
            }
            if (dragging) {
                e.preventDefault();
                updateDropTarget(e.clientX, e.clientY);
            }
        };

        const onUp = () => cleanup(true);
        const onCancel = () => cleanup(false);
        const onKeyDown = (e) => {
            if (e.key === "Escape") cleanup(false);
        };

        pressTimer = setTimeout(() => {
            pressTimer = null;
            startDragging(startX, lastClientY);
        }, LONG_PRESS_MS);

        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
        window.addEventListener("pointercancel", onCancel, true);
        window.addEventListener("keydown", onKeyDown, true);
    });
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

// Context menu singleton for embedded group rows & category headers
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

function positionContextMenu(menu, event) {
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const x = Math.min(event.clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(event.clientY, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(6, x)}px`;
    menu.style.top = `${Math.max(6, y)}px`;
    _activeCtxMenu = menu;
}

function openGroupContextMenu(event, group, categories, onRefresh, onOpenChat) {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();

    const menu = el("div", { class: "qqgc-scope qqgc-ctx-menu" });
    menu.appendChild(
        el(
            "button",
            {
                class: "qqgc-ctx-item",
                type: "button",
                style: "font-weight:600",
                onClick: () => {
                    closeContextMenu();
                    onOpenChat(group);
                },
            },
            "打开群聊"
        )
    );
    menu.appendChild(el("div", { class: "qqgc-ctx-sep" }));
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

    positionContextMenu(menu, event);
}

function openCategoryContextMenu(event, cat, onRefresh) {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();

    const menu = el("div", { class: "qqgc-scope qqgc-ctx-menu" });
    menu.appendChild(el("div", { class: "qqgc-ctx-title" }, `分组：${cat.name}`));
    menu.appendChild(
        el(
            "button",
            {
                class: "qqgc-ctx-item",
                type: "button",
                onClick: () => {
                    closeContextMenu();
                    showInputModal({
                        title: "新建群聊分组",
                        placeholder: "例如：工作群、课程群、游戏群",
                        confirmText: "创建",
                        onConfirm: async (name) => {
                            await api.createCategory({ name });
                            onRefresh();
                        },
                    });
                },
            },
            "+ 新建分组"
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
                    showInputModal({
                        title: "重命名分组",
                        placeholder: "输入新的分组名称",
                        defaultValue: cat.name,
                        onConfirm: async (name) => {
                            await api.renameCategory({ catId: cat.id, name });
                            onRefresh();
                        },
                    });
                },
            },
            "重命名分组"
        )
    );
    if (!cat.isDefault) {
        menu.appendChild(el("div", { class: "qqgc-ctx-sep" }));
        menu.appendChild(
            el(
                "button",
                {
                    class: "qqgc-ctx-item danger",
                    type: "button",
                    onClick: () => {
                        closeContextMenu();
                        showConfirmModal({
                            title: `删除分组「${cat.name}」`,
                            message: `删除后，该分组内的 ${(cat.groups || []).length} 个群聊会自动归回「默认分组」，不会退出任何群。`,
                            confirmText: "删除",
                            danger: true,
                            onConfirm: async () => {
                                await api.deleteCategory({ catId: cat.id });
                                onRefresh();
                            },
                        });
                    },
                },
                "删除分组"
            )
        );
    }

    positionContextMenu(menu, event);
}

// =========================================================================
// Native QQ Contacts -> 群聊 Lookup, Select & Double-Click Open Chat Helpers
// =========================================================================
function extractVueGroupCode(node) {
    try {
        const candidates = [node?.__vueParentComponent, ...(Array.isArray(node?.__VUE__) ? node.__VUE__ : [])];
        for (const inst of candidates) {
            if (!inst) continue;
            const props = inst.props || inst.proxy?.$props || {};
            const sources = [props, props.item, props.data, props.group, props.contact, inst.setupState];
            for (const s of sources) {
                if (s && typeof s === "object") {
                    const code = s.groupCode || s.peerUid || s.uid;
                    if (code && /^[0-9]{5,15}$/.test(String(code))) {
                        return String(code);
                    }
                }
            }
        }
    } catch { /* ignore */ }
    return "";
}

function getNativeItemTitle(item) {
    const titleEl = item.querySelector(".list-item__title, .group-name, .name, [class*='title'], [class*='name']");
    return (titleEl?.textContent || item.textContent || "").trim();
}

function findNativeGroupItemInDom(nativeContainer, group) {
    if (!nativeContainer || !group) return null;
    const items = nativeContainer.querySelectorAll(".list-item, .contact-item, [class*='list-item']");
    const code = String(group.groupCode || "");
    const exactLabels = [group.remark, group.name, code].map((s) => String(s || "").trim()).filter(Boolean);

    // Pass 1: exact Vue groupCode match (100% unambiguous)
    for (const item of items) {
        if (item.closest(".qqgc-scope")) continue;
        if (code && extractVueGroupCode(item) === code) return item;
    }
    // Pass 2: exact title match
    for (const item of items) {
        if (item.closest(".qqgc-scope")) continue;
        const title = getNativeItemTitle(item);
        if (title && exactLabels.includes(title)) return item;
    }
    // Pass 3: substring fallback
    for (const item of items) {
        if (item.closest(".qqgc-scope")) continue;
        const text = (item.textContent || "").trim();
        if (text && exactLabels.some((t) => text.includes(t))) return item;
    }
    return null;
}

function findNativeScrollable(nativeContainer) {
    if (!nativeContainer) return null;
    const candidates = [
        ...nativeContainer.querySelectorAll(".q-scroll-view, .viewport-list, [class*='scroll'], [class*='list']"),
    ].filter((n) => !n.closest(".qqgc-scope"));
    let best = null;
    let bestDelta = 0;
    for (const c of candidates) {
        const delta = c.scrollHeight - c.clientHeight;
        if (delta > bestDelta && c.clientHeight > 40) {
            best = c;
            bestDelta = delta;
        }
    }
    return best;
}

function expandNativeCollapseSections(nativeContainer, preferredRole = "") {
    if (!nativeContainer) return false;
    const headers = Array.from(nativeContainer.querySelectorAll(".q-collapse-item__header")).filter(
        (h) => !h.closest(".qqgc-scope")
    );
    let expandedAny = false;
    const preferText =
        preferredRole === "owner"
            ? "我创建的群"
            : preferredRole === "admin"
            ? "我管理的群"
            : preferredRole === "member"
            ? "我加入的群"
            : "";

    // Expand preferred section first, then any remaining collapsed sections
    const sorted = [...headers].sort((a, b) => {
        const at = (a.textContent || "").includes(preferText) ? 0 : 1;
        const bt = (b.textContent || "").includes(preferText) ? 0 : 1;
        return at - bt;
    });
    for (const h of sorted) {
        const isActive = h.classList.contains("is-active") || h.parentElement?.classList.contains("is-active");
        if (!isActive) {
            h.click();
            expandedAny = true;
        }
    }
    return expandedAny;
}

function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function findNativeGroupItemWithScroll(nativeContainer, group) {
    if (!nativeContainer || !group) return null;
    let found = findNativeGroupItemInDom(nativeContainer, group);
    if (found) return found;

    if (expandNativeCollapseSections(nativeContainer, group.role)) {
        await new Promise((r) => setTimeout(r, 110));
        found = findNativeGroupItemInDom(nativeContainer, group);
        if (found) return found;
    }

    // Step-scroll through native virtual list (invisible to user because visibility:hidden)
    const scroller = findNativeScrollable(nativeContainer);
    if (!scroller) return null;
    const origTop = scroller.scrollTop;
    const step = Math.max(160, Math.floor(scroller.clientHeight * 0.72));
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    let steps = 0;

    for (let pos = 0; pos <= maxScroll + step && steps < 45; pos += step, steps++) {
        scroller.scrollTop = Math.min(pos, maxScroll);
        scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
        await nextFrame();
        found = findNativeGroupItemInDom(nativeContainer, group);
        if (found) return found;
        if (pos >= maxScroll) break;
    }

    scroller.scrollTop = origTop;
    return null;
}

function clickRightPanelSendMessage(group) {
    const rightArea = document.querySelector(".contact-layout__right-area, .contact-layout__main, .contact-profile");
    if (!rightArea) return false;
    const rightText = rightArea.textContent || "";
    const code = String(group?.groupCode || "");
    const name = String(group?.name || "");
    const remark = String(group?.remark || "");
    // Ensure right panel actually corresponds to this group before clicking "发消息"
    const matchesGroup =
        (code && rightText.includes(code)) ||
        (remark && rightText.includes(remark)) ||
        (name && rightText.includes(name));
    if (!matchesGroup) return false;

    const buttons = rightArea.querySelectorAll("button, .q-button, [role='button']");
    for (const btn of buttons) {
        const txt = (btn.textContent || "").replace(/\s+/g, "");
        if (txt === "发消息" || txt === "发送消息") {
            btn.click();
            return true;
        }
    }
    return false;
}

function dispatchNativeDblClick(item) {
    if (!item) return;
    const targets = [item.querySelector(".list-item__content"), item].filter(Boolean);
    for (const t of targets) {
        t.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 2, view: window }));
        t.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, detail: 2, view: window }));
        t.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2, view: window }));
    }
    // Also invoke Vue vnode onDblclick directly if bound on the component element
    try {
        const inst = item.__vueParentComponent || item.__VUE__?.[0];
        const fn = inst?.vnode?.props?.onDblclick || inst?.vnode?.props?.onDblClick;
        if (typeof fn === "function") {
            fn(new MouseEvent("dblclick", { bubbles: true, cancelable: true, view: window }));
        }
    } catch { /* ignore */ }
}

async function triggerNativeGroupSelect(nativeContainer, group) {
    if (!nativeContainer || !group) return false;
    const item = await findNativeGroupItemWithScroll(nativeContainer, group);
    if (!item) return false;
    (item.querySelector(".list-item__content") || item).click();
    return true;
}

async function openGroupChat(nativeContainer, group) {
    if (!group) return false;

    // Layer 1 (Fastest): Right-side Group Profile already shows this group -> click native "发消息"!
    if (clickRightPanelSendMessage(group)) {
        return true;
    }

    // Layer 2: Locate matching native group row (including virtual-scrolled items) & trigger native dblclick
    const item = await findNativeGroupItemWithScroll(nativeContainer, group);
    if (item) {
        const clickable = item.querySelector(".list-item__content") || item;
        clickable.click();
        dispatchNativeDblClick(item);

        // Layer 3: If dblclick selected the group on the right without navigating away, click "发消息" once rendered
        for (const delay of [140, 320, 560]) {
            await new Promise((r) => setTimeout(r, delay));
            if (!location.hash.includes("#/main/contact")) return true;
            if (clickRightPanelSendMessage(group)) return true;
        }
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
        if (sec.closest(".qqgc-scope")) continue;
        const headText = (sec.querySelector(".q-collapse-item__header")?.textContent || "").trim();
        let role = null;
        if (headText.includes("我创建的群")) role = "owner";
        else if (headText.includes("我管理的群")) role = "admin";
        if (!role) continue;
        const rows = sec.querySelectorAll(".list-item, .list-item__title");
        for (const row of rows) {
            const code = extractVueGroupCode(row);
            if (code) {
                roleMap[code] = role;
                continue;
            }
            const txt = (row.textContent || "").trim();
            for (const [label, c] of byDisplayName.entries()) {
                if (label && txt.includes(label)) {
                    roleMap[c] = role;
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
        lastClickedTab: "", // "friend" | "group" | ""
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

        // 1. Inspect ONLY leaf tab items inside .tab-header (NEVER match parent wrappers containing BOTH 好友 and 群聊!)
        const tabHeader = leftArea.querySelector(".tab-header, .q-tabs, [class*='tab-header']");
        if (tabHeader) {
            const candidates = tabHeader.querySelectorAll(".tab-header-item, [role='tab'], div, span, button");
            let friendTab = null;
            let groupTab = null;
            for (const h of candidates) {
                if (h.closest(".qqgc-scope")) continue;
                const text = (h.textContent || "").trim();
                if (!text || text.length > 12) continue;
                const hasGroup = text.includes("群聊");
                const hasFriend = text.includes("好友");
                // Skip container elements that hold both tabs
                if (hasGroup === hasFriend) continue;
                const cls = String(h.className || "");
                const isActive =
                    /active|selected|current/i.test(cls) ||
                    h.getAttribute("aria-selected") === "true" ||
                    Boolean(h.querySelector("[class*='active'], [class*='selected']"));
                if (hasFriend && !friendTab) friendTab = { el: h, isActive };
                if (hasGroup && !groupTab) groupTab = { el: h, isActive };
                if (isActive && hasFriend) return false;
                if (isActive && hasGroup) return true;
            }
            // If neither exposed an explicit active class, check parent tab items for active class
            if (friendTab && groupTab) {
                const fParentActive = /active|selected|current/i.test(String(friendTab.el.parentElement?.className || ""));
                const gParentActive = /active|selected|current/i.test(String(groupTab.el.parentElement?.className || ""));
                if (fParentActive !== gParentActive) return gParentActive;
            }
        }

        // 2. Inspect ONLY currently visible (display !== "none") native panes inside .tab-content
        //    (Our plugin hides native panes with visibility:hidden, NEVER display:none,
        //     so QQNT's Vue v-show display:none reliably distinguishes active vs inactive panes!)
        const tabContent = leftArea.querySelector(".tab-content");
        if (tabContent) {
            let visibleNativeText = "";
            for (const ch of Array.from(tabContent.children)) {
                if (ch.classList?.contains("qqgc-scope")) continue;
                if (ch.style.display === "none") continue;
                try {
                    if (getComputedStyle(ch).display === "none") continue;
                } catch { /* ignore */ }
                visibleNativeText += (ch.textContent || "").slice(0, 1500);
            }
            if (visibleNativeText) {
                if (
                    visibleNativeText.includes("我创建的群聊") ||
                    visibleNativeText.includes("我管理的群聊") ||
                    visibleNativeText.includes("我加入的群聊")
                ) {
                    return true;
                }
                // Visible pane has friend content, NOT group sections -> definitely 好友 tab
                return false;
            }
        }

        // 3. Final fallback: explicit last clicked tab (defaults to false so 好友 tab is never hijacked)
        return embedded.lastClickedTab === "group";
    }

    function updateSelectedRowHighlight(groupCode) {
        embedded.selectedCode = groupCode;
        if (!embedded.listHostEl) return;
        const prev = embedded.listHostEl.querySelector(".qqgc-group-row.selected");
        if (prev) prev.classList.remove("selected");
        const next = embedded.listHostEl.querySelector(`.qqgc-group-row[data-group-code="${CSS.escape(groupCode)}"]`);
        if (next) next.classList.add("selected");
    }

    function renderEmbeddedList() {
        if (!embedded.listHostEl) return;
        const host = embedded.listHostEl;
        const prevScroll = host.scrollTop;
        host.innerHTML = "";
        const view = embedded.state?.view;
        const showRoleBadge = embedded.state?.settings?.showRoleBadge !== false;
        if (!view || !view.categories) {
            host.appendChild(
                el(
                    "div",
                    { style: "padding:24px 12px;text-align:center;color:var(--qqgc-subtext);font-size:12.5px" },
                    "正在加载群聊分组..."
                )
            );
            return;
        }

        const q = embedded.search.trim().toLowerCase();
        const cats = view.categories;

        for (const cat of cats) {
            const filteredGroups = q
                ? (cat.groups || []).filter((g) => `${g.name} ${g.remark} ${g.groupCode}`.toLowerCase().includes(q))
                : cat.groups || [];
            if (q && !filteredGroups.length) continue;

            const isOpen = Boolean(q) || !cat.collapsed;

            const section = el("div", {
                class: "qqgc-cat-section",
                "data-cat-id": cat.id,
                onDragover: (e) => {
                    if (!embedded.draggingCode) return;
                    e.preventDefault();
                    section.classList.add("drag-over");
                },
                onDragleave: (e) => {
                    if (!section.contains(e.relatedTarget)) {
                        section.classList.remove("drag-over");
                    }
                },
                onDrop: async (e) => {
                    if (!embedded.draggingCode) return;
                    e.preventDefault();
                    section.classList.remove("drag-over");
                    const code = embedded.draggingCode || e.dataTransfer?.getData("text/plain");
                    embedded.draggingCode = "";
                    if (code) {
                        await api.moveGroups({ groupCodes: [code], targetCatId: cat.id });
                        await refreshEmbeddedState();
                    }
                },
            });

            const header = el(
                "div",
                {
                    class: "qqgc-cat-header",
                    "data-cat-id": cat.id,
                    title: `${cat.name}（长按可拖动调整分组顺序，右键可管理分组）`,
                    onClick: () => {
                        const suppressUntil = Number(host.dataset.qqgcSuppressClickUntil || 0);
                        if (Date.now() < suppressUntil) return;
                        if (q) return;
                        cat.collapsed = !cat.collapsed;
                        renderEmbeddedList();
                        api.setCollapsed({ catId: cat.id, collapsed: cat.collapsed }).catch(() => {});
                    },
                    onContextmenu: (e) => {
                        openCategoryContextMenu(e, cat, refreshEmbeddedState);
                    },
                },
                el("span", { class: "qqgc-cat-arrow" }, isOpen ? "▾" : "▸"),
                el("span", { class: "qqgc-cat-title" }, cat.name),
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

            // Press-and-hold drag to reorder categories (when not searching)
            if (!q) {
                bindCategoryLongPressDrag({
                    scrollContainer: host,
                    itemEl: header,
                    catId: cat.id,
                    label: cat.name,
                    itemSelector: ".qqgc-cat-header[data-cat-id]",
                    onReorder: async (orderedIds) => {
                        const byId = new Map(cats.map((c) => [c.id, c]));
                        view.categories = orderedIds.map((id) => byId.get(id)).filter(Boolean);
                        renderEmbeddedList();
                        await api.reorderCategories({ orderedIds });
                    },
                });
            }

            section.appendChild(header);

            if (isOpen) {
                if (!filteredGroups.length) {
                    section.appendChild(
                        el(
                            "div",
                            { style: "padding:6px 26px;font-size:11.5px;color:var(--qqgc-subtext)" },
                            "暂无群聊（可拖拽或右键群聊移入）"
                        )
                    );
                } else {
                    for (const g of filteredGroups) {
                        const display = g.remark || g.name || g.groupCode;
                        const origSub =
                            g.remark && g.name && g.remark !== g.name ? `${g.name} · ${g.groupCode}` : g.groupCode;
                        const row = el(
                            "div",
                            {
                                class: `qqgc-group-row${embedded.selectedCode === g.groupCode ? " selected" : ""}`,
                                "data-group-code": g.groupCode,
                                draggable: true,
                                title: `${display} (${g.groupCode}) — 双击打开群聊，右键或拖拽切换分组`,
                                onDragstart: (e) => {
                                    embedded.draggingCode = g.groupCode;
                                    e.dataTransfer?.setData("text/plain", g.groupCode);
                                },
                                onDragend: () => {
                                    embedded.draggingCode = "";
                                    for (const s of host.querySelectorAll(".qqgc-cat-section.drag-over")) {
                                        s.classList.remove("drag-over");
                                    }
                                },
                                onClick: () => {
                                    // Update selected highlight in-place (NEVER destroy DOM on click so dblclick works!)
                                    updateSelectedRowHighlight(g.groupCode);
                                    triggerNativeGroupSelect(embedded.mountedTabContent, g);
                                },
                                onDblclick: (e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    updateSelectedRowHighlight(g.groupCode);
                                    openGroupChat(embedded.mountedTabContent, g);
                                },
                                onContextmenu: (e) => {
                                    openGroupContextMenu(e, g, cats, refreshEmbeddedState, (targetGroup) => {
                                        updateSelectedRowHighlight(targetGroup.groupCode);
                                        openGroupChat(embedded.mountedTabContent, targetGroup);
                                    });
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
                        section.appendChild(row);
                    }
                }
            }
            host.appendChild(section);
        }

        host.scrollTop = prevScroll;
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
                        title: "临时切换回 QQ 原生群聊视图（顶部随时可一键切回）",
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

    // Hide native group children via visibility+absolute instead of display:none so QQ's virtual list
    // keeps its layout box & scrollability for single-click profile sync and double-click openGroupChat!
    function setNativeChildrenHidden(tabContent, hide) {
        if (!tabContent) return;
        if (hide) {
            if (tabContent.dataset.qqgcPrevPos === undefined) {
                tabContent.dataset.qqgcPrevPos = tabContent.style.position || "";
            }
            if (getComputedStyle(tabContent).position === "static") {
                tabContent.style.position = "relative";
            }
        } else if (tabContent.dataset.qqgcPrevPos !== undefined) {
            tabContent.style.position = tabContent.dataset.qqgcPrevPos;
            delete tabContent.dataset.qqgcPrevPos;
        }

        for (const child of Array.from(tabContent.children)) {
            if (child === embedded.panelEl || child === embedded.nativeBarEl) continue;
            if (hide) {
                if (child.dataset.qqgcHidden !== "1") {
                    child.dataset.qqgcHidden = "1";
                    child.dataset.qqgcPrevVis = child.style.visibility || "";
                    child.dataset.qqgcPrevPe = child.style.pointerEvents || "";
                    child.dataset.qqgcPrevPos = child.style.position || "";
                    child.dataset.qqgcPrevInset = child.style.inset || "";
                    child.dataset.qqgcPrevZ = child.style.zIndex || "";
                }
                child.style.visibility = "hidden";
                child.style.pointerEvents = "none";
                child.style.position = "absolute";
                child.style.inset = "0";
                child.style.zIndex = "0";
            } else if (child.dataset.qqgcHidden === "1") {
                child.style.visibility = child.dataset.qqgcPrevVis || "";
                child.style.pointerEvents = child.dataset.qqgcPrevPe || "";
                child.style.position = child.dataset.qqgcPrevPos || "";
                child.style.inset = child.dataset.qqgcPrevInset || "";
                child.style.zIndex = child.dataset.qqgcPrevZ || "";
                delete child.dataset.qqgcHidden;
                delete child.dataset.qqgcPrevVis;
                delete child.dataset.qqgcPrevPe;
                delete child.dataset.qqgcPrevPos;
                delete child.dataset.qqgcPrevInset;
                delete child.dataset.qqgcPrevZ;
            }
        }
    }

    let _rolesHarvested = false;
    let _mountTimer = null;
    let _tabObserver = null;
    let _headerAttrObserver = null;
    let _observedNode = null;
    let _clickBoundNode = null;

    function detachTabObserver() {
        if (_tabObserver) {
            _tabObserver.disconnect();
            _tabObserver = null;
            _observedNode = null;
        }
        if (_headerAttrObserver) {
            _headerAttrObserver.disconnect();
            _headerAttrObserver = null;
        }
    }

    function scheduleContactsMount(delay = 100) {
        if (_mountTimer) return;
        _mountTimer = setTimeout(() => {
            _mountTimer = null;
            syncContactsMount();
        }, delay);
    }

    function ensureTabObserver(leftArea) {
        if (!leftArea) return;
        if (_clickBoundNode !== leftArea) {
            _clickBoundNode = leftArea;
            // Track explicit tab clicks (好友 vs 群聊) and re-sync immediately
            leftArea.addEventListener("click", (e) => {
                if (e.target.closest(".qqgc-scope")) return;
                const tabItem = e.target.closest(".tab-header-item, [role='tab'], .tab-header > div");
                if (tabItem) {
                    const txt = (tabItem.textContent || "").trim();
                    const hasGroup = txt.includes("群聊");
                    const hasFriend = txt.includes("好友");
                    if (hasFriend && !hasGroup) embedded.lastClickedTab = "friend";
                    else if (hasGroup && !hasFriend) embedded.lastClickedTab = "group";
                }
                scheduleContactsMount(40);
                setTimeout(syncContactsMount, 140);
            });
        }
        if (_observedNode === leftArea) return;
        detachTabObserver();
        _observedNode = leftArea;
        _tabObserver = new MutationObserver(() => {
            scheduleContactsMount(100);
        });
        _tabObserver.observe(leftArea, { childList: true, subtree: true });

        // Also observe class/aria-selected changes on the tiny .tab-header bar (2 items only, zero perf cost)
        const tabHeader = leftArea.querySelector(".tab-header, .q-tabs, [class*='tab-header']");
        if (tabHeader) {
            _headerAttrObserver = new MutationObserver(() => {
                scheduleContactsMount(40);
            });
            _headerAttrObserver.observe(tabHeader, {
                attributes: true,
                subtree: true,
                attributeFilter: ["class", "aria-selected", "style"],
            });
        }
    }

    function ensureNativeBar() {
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
                    "切回自定义分组"
                )
            );
        }
        return embedded.nativeBarEl;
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

        // Harvest native owner/admin hints AT MOST ONCE per session
        if (!_rolesHarvested && embedded.state?.view) {
            _rolesHarvested = true;
            harvestNativeRolesFromDom(tabContent, embedded.state.view);
        }

        if (embedded.useNativeTemporarily) {
            setNativeChildrenHidden(tabContent, false);
            if (embedded.panelEl?.parentElement) embedded.panelEl.remove();
            const bar = ensureNativeBar();
            // Mount OUTSIDE .tab-content (directly before .tab-content inside leftArea)
            // so QQ's native virtual scroller or absolute children can NEVER cover it!
            const hostParent = tabContent.parentElement || leftArea;
            if (bar.parentElement !== hostParent || bar.nextElementSibling !== tabContent) {
                hostParent.insertBefore(bar, tabContent);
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
            setTimeout(syncContactsMount, 160);
            setTimeout(syncContactsMount, 480);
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
            rows = rows.filter((g) =>
                `${g.name} ${g.remark} ${g.groupCode} ${catNameById.get(g.categoryId) || ""}`.toLowerCase().includes(q)
            );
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
                    el(
                        "div",
                        { style: "font-size:15px;font-weight:600" },
                        auth.uin
                            ? `群聊自定义分组 · ${auth.uin}${auth.nickName ? `（${auth.nickName}）` : ""}`
                            : "群聊自定义分组（等待识别当前账号）"
                    ),
                    el(
                        "div",
                        { class: "qqgc-sub" },
                        viewModel
                            ? `共 ${viewModel.totalGroups} 个群聊（群主 ${viewModel.ownerCount} 个 · 管理员 ${viewModel.adminCount} 个）· 已长期持久化至本地并自动备份`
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
                            class: "qqgc-btn",
                            type: "button",
                            title: "将当前账号的分组顺序与群归属导出为 JSON 备份文件",
                            onClick: async () => {
                                try {
                                    const res = await api.exportConfig();
                                    if (!res?.canceled) {
                                        setNotice("ok", `已导出 ${res.categoriesCount} 个分组（${res.assignedCount} 条群归属）到：${res.filePath}`);
                                    }
                                } catch (err) {
                                    setNotice("err", `导出失败：${err?.message || err}`);
                                }
                            },
                        },
                        "导出分组"
                    ),
                    el(
                        "button",
                        {
                            class: "qqgc-btn",
                            type: "button",
                            title: "从 JSON 配置文件或历史备份导入群聊分组",
                            onClick: () =>
                                showImportModeModal({
                                    onSelectMode: async (mode) => {
                                        try {
                                            const res = await api.importConfig({ mode });
                                            if (!res?.canceled) {
                                                await reload();
                                                setNotice(
                                                    "ok",
                                                    `已${res.mode === "replace" ? "覆盖" : "合并"}导入：共 ${res.categoriesCount} 个分组，应用 ${res.assignedCount} 条群归属。`
                                                );
                                            }
                                        } catch (err) {
                                            setNotice("err", `导入失败：${err?.message || err}`);
                                        }
                                    },
                                }),
                        },
                        "导入分组"
                    ),
                    el(
                        "button",
                        {
                            class: "qqgc-btn",
                            type: "button",
                            title: "在资源管理器中打开本地持久化配置文件所在位置",
                            onClick: () => api.openDataFolder().catch(() => {}),
                        },
                        "本地文件"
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
                                    setNotice("ok", "群聊列表与群主/管理员身份已刷新（自定义分组已保留）。");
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

        // Left Column: Categories Management (Press-and-hold drag to reorder!)
        const catScrollBox = el("div", { class: "qqgc-scroll-box" });
        catScrollBox.appendChild(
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
            )
        );

        for (const cat of cats) {
            const card = el(
                "div",
                {
                    class: `qqgc-cat-card${ui.selectedCatId === cat.id ? " active" : ""}`,
                    "data-cat-id": cat.id,
                    title: `${cat.name}（长按拖动可调整顺序）`,
                    onClick: () => {
                        const suppressUntil = Number(catScrollBox.dataset.qqgcSuppressClickUntil || 0);
                        if (Date.now() < suppressUntil) return;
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
            );

            bindCategoryLongPressDrag({
                scrollContainer: catScrollBox,
                itemEl: card,
                catId: cat.id,
                label: cat.name,
                itemSelector: ".qqgc-cat-card[data-cat-id]",
                onReorder: async (orderedIds) => {
                    await api.reorderCategories({ orderedIds });
                    await reload();
                },
            });

            catScrollBox.appendChild(card);
        }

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
            el("div", { class: "qqgc-drag-hint" }, "提示：长按任意分组并上下拖动即可调整顺序"),
            catScrollBox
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
                    setNotice("ok", `已将 ${res.moved} 个群聊移入「${catName}」并持久保存。`);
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
                groupListHost.appendChild(
                    el("div", { style: "padding:24px;text-align:center;color:var(--qqgc-subtext)" }, "当前筛选条件下没有群聊")
                );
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
