import { createApp } from 'vue'
import App from './App.vue'
import { WinUIOnWeb } from 'winuionweb'
import 'winuionweb/style.css'
import './styles/launcher.css'
import './styles/icons.css'
import './services/android-bridge.js' // Android WebView 桥接适配层

// 平台标记：让 CSS 能按 Android 移动端做布局适配（隐藏桌面标题栏、收紧间距等）
if (window.__PLATFORM === 'android') {
  document.documentElement.classList.add('platform-android')
}

const app = createApp(App)
app.use(WinUIOnWeb, { locale: 'zh-CN' })
app.mount('#app')
