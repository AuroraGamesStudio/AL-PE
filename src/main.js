import { createApp } from 'vue'
import App from './App.vue'
import { WinUIOnWeb } from 'winuionweb'
import 'winuionweb/style.css'
import './styles/launcher.css'
import './styles/icons.css'
import './services/android-bridge.js' // Android WebView 桥接适配层

const app = createApp(App)
app.use(WinUIOnWeb, { locale: 'zh-CN' })
app.mount('#app')
