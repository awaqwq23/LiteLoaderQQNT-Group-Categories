# LiteLoaderQQNT-Group-Categories（群聊自定义分组）

一款面向 **LiteLoaderQQNT v4** 的纯本地 QQ 群聊分类管理插件。打破 QQ 原生只能按「我创建的群聊 / 我管理的群聊 / 我加入的群聊」固定三栏查看的限制，让你像管理好友分组一样自由分类所有 QQ 群聊。

## 主要功能

- **无缝融入 QQ 原生「联系人 → 群聊」页**：
  - 切到 QQ 左侧 **联系人 → 群聊** 自动展示你的自定义群分组列表；**单击**联动右侧群资料卡，**双击**或右键「打开群聊」直接进入群聊会话。
  - 支持一键切换 **「原生视图」** 与 **「切回自定义分组」**，随时来回切换。
  - 完整适配暗色与浅色主题（兼容 Telegram Theme 等第三方主题）。
- **自定义分组管理（长按拖动排序）**：
  - 首次安装后，所有群聊自动归入「默认分组」；
  - 自由**新建分组、修改组名、长按分组上下拖动调整顺序、删除分组**（删除分组时组内群聊自动安全归回「默认分组」，绝不退群或丢群）。
- **仿 QQ 群聊称号 UI + 组内智能置顶**：
  - 自己是 **群主** → 群名末尾显示 **黄色 `群主` 称号标签**；
  - 自己是 **管理员** → 群名末尾显示 **蓝色 `管理员` 称号标签**；
  - 每个分组内部**自动优先置顶排序**：`群主 → 管理员 → 普通成员`。
- **长期持久化存储 + 导出/导入备份**：
  - 每次调整分组都会校验写入本地持久化配置并维护最新自动恢复备份，增量群同步绝不会冲掉你的自定义分组；
  - 支持在设置页一键 **导出 JSON 配置文件** 与 **导入恢复（支持合并导入 / 覆盖导入）**，跨设备迁移轻松搞定。
- **与「QQ 群发助手」原生联动**：
  - 与 [LiteLoaderQQNT-QQ-Broadcast](https://github.com/awaqwq23/LiteLoaderQQNT-QQ-Broadcast) 搭配使用时，群发选择器自动同步展示你的自定义群聊分组并支持一键切换原生分组视图。
- **多种快捷归类方式**：
  - 联系人页**右键任意群聊**直接移动到指定分组、新建分组并移入或打开群聊；
  - 支持**直接拖拽群聊**到目标分组区域归类；
  - **设置 → LiteLoaderQQNT → 群聊自定义分组** 提供宽屏批量管理页，支持按角色（群主/管理员/普通成员）筛选、中文输入法安全搜索、长按拖动分组顺序与多选批量移动。
- **纯本地只读、零风控**：仅读取本地群列表并修改本地渲染视图，不主动向腾讯服务器发送任何消息或异常协议包。

## 前置依赖

- [LiteLoaderQQNT](https://github.com/LiteLoaderQQNT/LiteLoaderQQNT)（`manifest_version: 4`）
- [qwqnt-ipc-interceptor](https://github.com/qwqnt-community/qwqnt-ipc-interceptor)（`slug: ipc_interceptor`）

## 安装方法

1. 先安装并启用前置插件 `ipc_interceptor`。
2. 前往本仓库 [Releases](https://github.com/awaqwq23/LiteLoaderQQNT-Group-Categories/releases) 下载 `qq_group_categories.zip`。
3. 解压到 LiteLoaderQQNT 的 `plugins/qq_group_categories` 目录（确保 `manifest.json` 位于 `plugins/qq_group_categories/manifest.json`）。
4. **完全退出并重启 QQ**，点击左侧 **联系人 → 群聊** 或进入 **设置 → LiteLoaderQQNT → 群聊自定义分组** 即可使用。

## License

[MIT](./LICENSE)
