"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("qq_group_categories", {
    reportAuth: (info) => ipcRenderer.invoke("qq_group_categories:reportAuth", info),
    getState: () => ipcRenderer.invoke("qq_group_categories:getState"),
    refreshGroups: () => ipcRenderer.invoke("qq_group_categories:refreshGroups"),
    patchRoles: (payload) => ipcRenderer.invoke("qq_group_categories:patchRoles", payload),
    createCategory: (payload) => ipcRenderer.invoke("qq_group_categories:createCategory", payload),
    renameCategory: (payload) => ipcRenderer.invoke("qq_group_categories:renameCategory", payload),
    deleteCategory: (payload) => ipcRenderer.invoke("qq_group_categories:deleteCategory", payload),
    reorderCategory: (payload) => ipcRenderer.invoke("qq_group_categories:reorderCategory", payload),
    reorderCategories: (payload) => ipcRenderer.invoke("qq_group_categories:reorderCategories", payload),
    setCollapsed: (payload) => ipcRenderer.invoke("qq_group_categories:setCollapsed", payload),
    moveGroups: (payload) => ipcRenderer.invoke("qq_group_categories:moveGroups", payload),
    updateSettings: (patch) => ipcRenderer.invoke("qq_group_categories:updateSettings", patch),
    exportConfig: () => ipcRenderer.invoke("qq_group_categories:exportConfig"),
    importConfig: (payload) => ipcRenderer.invoke("qq_group_categories:importConfig", payload),
    openDataFolder: () => ipcRenderer.invoke("qq_group_categories:openDataFolder"),
    onChanged: (callback) => {
        const handler = (_e, data) => callback(data);
        ipcRenderer.on("qq_group_categories:changed", handler);
        return () => ipcRenderer.removeListener("qq_group_categories:changed", handler);
    },
});
