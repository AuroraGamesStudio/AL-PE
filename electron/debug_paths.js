const { app } = require('electron')
const path = require('path')
const fs = require('fs')

const logPath = path.join(__dirname, '.debug_log.txt')

app.whenReady().then(() => {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR || '(not set)'
  const exePath = app.getPath('exe')
  const launcherRoot = path.join(path.dirname(exePath), 'Allay-Launcher')
  const themesDir = path.join(launcherRoot, 'themes')
  
  const info = {
    portableDir,
    exePath,
    launcherRoot,
    themesDir,
    themesExists: fs.existsSync(themesDir),
    launcherExists: fs.existsSync(launcherRoot),
    timestamp: new Date().toISOString()
  }
  
  fs.writeFileSync(logPath, JSON.stringify(info, null, 2))
  setTimeout(() => process.exit(0), 200)
})
