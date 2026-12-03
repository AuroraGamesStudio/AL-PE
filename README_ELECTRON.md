# Allay Launcher - Electron + Vue 3 版本

基于原 .NET 10 WPF 项目的 Electron 重写版本，使用 Vue 3 + Vite 构建，WinUI on Web 风格 UI。

## 快速开始

```bash
# 安装依赖
npm install

# 开发模式运行
npm run dev

# 或同时启动 Vite + Electron
npm run electron:dev
```

## 项目结构

```
Allay-Launcher/
├── electron/                 # Electron 主进程
│   ├── main.js              # 入口，创建窗口
│   ├── preload.js           # IPC 桥接
│   └── services/            # 后端服务
│       ├── GamePaths.js     # 路径管理
│       ├── LauncherSettings.js  # 设置持久化
│       ├── MirrorService.js # 下载镜像
│       ├── DownloadService.js   # 下载服务
│       ├── DownloadManager.js # 下载任务管理
│       ├── VersionService.js    # 版本管理
│       ├── JavaService.js     # Java 探测
│       ├── LaunchService.js   # 游戏启动
│       ├── MicrosoftAuthService.js  # MS 认证
│       └── MainIPC.js       # IPC 处理器编排
├── src/                     # Vue 3 渲染进程
│   ├── main.js              # Vue 入口
│   ├── App.vue              # 主布局
│   ├── router/
│   │   └── index.js         # 路由
│   └── views/
│       ├── HomeView.vue     # 首页
│       ├── VersionsView.vue # 版本管理
│       ├── ModsView.vue     # 模组中心
│       ├── AccountsView.vue # 账户管理
│       └── SettingsView.vue # 设置
├── index.html               # HTML 模板
├── vite.config.js           # Vite 配置
├── package.json               # 构建配置（含 electron-builder 设置）
```

## 功能迁移状态

| 功能 | 原 WPF | Electron 版本 |
|------|--------|--------------|
| 版本管理 | ✅ | ✅ |
| 下载服务 | ✅ | ✅ |
| Java 探测 | ✅ | ✅ |
| 游戏启动 | ✅ | ✅ |
| Microsoft 登录 | ✅ | 🔄 (需配置 Client ID) |
| LittleSkin 登录 | ✅ | ✅ |
| 离线账户 | ✅ | ✅ |
| 模组中心 | ✅ | 🔄 (需接入 API) |
| 设置持久化 | ✅ | ✅ |
| 国内镜像 | ✅ | ✅ |

## 构建发布

```bash
# 构建生产版本
npm run build

# 打包为 Portable EXE（Windows）
npm run electron:build:win

# 输出目录：dist_portable/Allay%20Launcher.exe
```

## 配置说明

1. **Microsoft OAuth**: 在 `.env` 中配置 `VITE_MICROSOFT_CLIENT_ID`
2. **模组 API**: 当前为模拟数据，需接入 Modrinth/CurseForge 真实 API
3. **Logo**: 将应用图标 `logo.ico` 放入 `Assets/` 目录

## 依赖

- Electron 37+
- Vue 3.5+
- Vite 8+
- Vue Router 4+
