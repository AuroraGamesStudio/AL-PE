﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿const { app } = require('electron');
const path = require('path');
const fs = require('fs');

app.whenReady().then(() => {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const exePath = app.getPath('exe');
  const launcherRoot = portableDir ? path.join(portableDir, 'Allay-Launcher') : path.join(path.dirname(exePath), 'Allay-Launcher');
  const themesDir = path.join(launcherRoot, 'themes');
  fs.mkdirSync(launcherRoot, { recursive: true });
  fs.writeFileSync(path.join(launcherRoot, '.debug_info.txt'), 
    \PORTABLE_EXECUTABLE_DIR=\\nexePath=\\nlauncherRoot=\\nthemesExists=\\\n);
  setTimeout(() => process.exit(0), 300);
});
