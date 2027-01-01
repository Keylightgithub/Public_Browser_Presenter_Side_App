const { app, Tray, Menu, nativeImage, clipboard, dialog, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { Bonjour } = require('bonjour-service');
const os = require('os');
const path = require('path');
const { createHubServer } = require('./server');

const PORT = 8080;
const APP_NAME = 'Browser Presenter Side App';
const SIDE_APP_DOWNLOAD_PAGE_URL = 'https://github.com/Keylightgithub/Public_Browser_Presenter_Side_App/releases/latest';
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  let tray;
  let server;
  let bonjour;
  let assignedSideAppOutputs = new Set();
  let requiredSideAppVersion = null;
  let updateState = 'idle'; // 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error'
  let availableUpdateVersion = null;
  let updateDownloadPercent = 0;
  let lastUpdateCheckError = null;
  let updaterInitialized = false;

  function refreshTrayMenu() {
    if (tray) buildTrayMenu();
  }

  function setupAutoUpdater() {
    if (updaterInitialized) return;
    updaterInitialized = true;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      updateState = 'checking';
      lastUpdateCheckError = null;
      refreshTrayMenu();
    });

    autoUpdater.on('update-available', (info) => {
      updateState = 'available';
      availableUpdateVersion = info?.version || requiredSideAppVersion || null;
      lastUpdateCheckError = null;
      refreshTrayMenu();
    });

    autoUpdater.on('update-not-available', () => {
      if (updateState !== 'downloaded') {
        updateState = 'idle';
        availableUpdateVersion = null;
      }
      lastUpdateCheckError = null;
      refreshTrayMenu();
    });

    autoUpdater.on('download-progress', (progress) => {
      updateState = 'downloading';
      updateDownloadPercent = Math.round(progress?.percent || 0);
      refreshTrayMenu();
    });

    autoUpdater.on('update-downloaded', (info) => {
      updateState = 'downloaded';
      availableUpdateVersion = info?.version || availableUpdateVersion || requiredSideAppVersion || null;
      updateDownloadPercent = 100;
      refreshTrayMenu();
    });

    autoUpdater.on('error', (error) => {
      console.error('Auto-updater error:', error);
      lastUpdateCheckError = error?.message || 'Update failed';
      updateState = 'error';
      refreshTrayMenu();
    });
  }

  function checkForUpdates() {
    if (!app.isPackaged) {
      shell.openExternal(SIDE_APP_DOWNLOAD_PAGE_URL);
      return;
    }
    setupAutoUpdater();
    autoUpdater.checkForUpdates().catch((error) => {
      console.error('Update check failed:', error);
      lastUpdateCheckError = error?.message || 'Update check failed';
      updateState = 'error';
      refreshTrayMenu();
    });
  }

  function downloadUpdate() {
    if (!app.isPackaged) {
      shell.openExternal(SIDE_APP_DOWNLOAD_PAGE_URL);
      return;
    }
    setupAutoUpdater();
    updateState = 'downloading';
    updateDownloadPercent = 0;
    refreshTrayMenu();
    autoUpdater.downloadUpdate().catch((error) => {
      console.error('Update download failed:', error);
      lastUpdateCheckError = error?.message || 'Update download failed';
      updateState = 'error';
      refreshTrayMenu();
    });
  }

  function isPrivateIPv4(address) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
      return false;
    }

    return parts[0] === 10 ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168);
  }

  function getLocalIP() {
    const candidates = [];
    for (const interfaces of Object.values(os.networkInterfaces())) {
      for (const network of interfaces || []) {
        const isIPv4 = network.family === 'IPv4' || network.family === 4;
        if (isIPv4 && !network.internal) candidates.push(network.address);
      }
    }

    return candidates.find(isPrivateIPv4) || candidates[0] || '127.0.0.1';
  }

  function buildTrayMenu() {
    const localIp = getLocalIP();
    const localHubUrl = `http://localhost:${PORT}`;
    const networkHubUrl = `http://${localIp}:${PORT}`;

    const menuItems = [
      { label: `${APP_NAME} v${app.getVersion()}`, enabled: false },
      { type: 'separator' },
      {
        label: 'Copy Hub URL for this computer',
        click: () => clipboard.writeText(localHubUrl)
      },
      {
        label: `Copy Hub URL for the local network (${networkHubUrl})`,
        click: () => clipboard.writeText(networkHubUrl)
      },
    ];

    const displayUpdateVersion = availableUpdateVersion || requiredSideAppVersion;
    if (updateState === 'downloaded') {
      menuItems.push(
        {
          label: `Restart & Install Update${displayUpdateVersion ? ` (v${displayUpdateVersion})` : ''}`,
          click: () => autoUpdater.quitAndInstall()
        },
        { type: 'separator' }
      );
    } else if (updateState === 'downloading') {
      menuItems.push(
        {
          label: `Downloading Update (${updateDownloadPercent}%)...`,
          enabled: false
        },
        { type: 'separator' }
      );
    } else if (updateState === 'available' || requiredSideAppVersion) {
      menuItems.push(
        {
          label: `Update Available — Click to Install${displayUpdateVersion ? ` (v${displayUpdateVersion})` : ''}`,
          click: () => {
            if (updateState === 'available') {
              downloadUpdate();
            } else {
              checkForUpdates();
            }
          }
        },
        {
          label: 'Open Releases Page',
          click: () => shell.openExternal(SIDE_APP_DOWNLOAD_PAGE_URL)
        },
        { type: 'separator' }
      );
    } else if (updateState === 'checking') {
      menuItems.push(
        { label: 'Checking for Updates...', enabled: false },
        { type: 'separator' }
      );
    } else if (updateState === 'error') {
      menuItems.push(
        {
          label: 'Update Failed — Open Releases Page',
          click: () => shell.openExternal(SIDE_APP_DOWNLOAD_PAGE_URL)
        },
        {
          label: 'Retry Check for Updates',
          click: () => checkForUpdates()
        },
        { type: 'separator' }
      );
    } else {
      menuItems.push(
        {
          label: 'Check for Updates',
          click: () => checkForUpdates()
        },
        { type: 'separator' }
      );
    }

    const outputIds = [...assignedSideAppOutputs].sort((a, b) => {
      return Number(a.slice('side-app-'.length)) - Number(b.slice('side-app-'.length));
    });
    if (outputIds.length === 0) {
      menuItems.push({
        label: 'Open Browser Presenter Settings → Side App to sync outputs',
        enabled: false
      });
    } else {
      menuItems.push(
        { type: 'separator' },
        {
          label: 'Remote Control',
          submenu: [
            {
              label: `Copy Remote Control URL for local network (${localIp})`,
              click: () => clipboard.writeText(`${networkHubUrl}/remote-control`)
            },
            {
              label: 'Open Remote Control on this computer',
              click: () => shell.openExternal(`${localHubUrl}/remote-control`)
            }
          ]
        },
        { type: 'separator' }
      );
    }

    outputIds.forEach((outputId, index) => {
      const outputNumber = Number(outputId.slice('side-app-'.length));
      const outputMenu = [
        {
          label: 'Copy Overlay URL for this computer',
          click: () => clipboard.writeText(`${localHubUrl}/overlay?outputId=${outputId}`)
        },
        {
          label: `Copy Overlay URL for local network (${localIp})`,
          click: () => clipboard.writeText(`${networkHubUrl}/overlay?outputId=${outputId}`)
        }
      ];
      if (index === 0) {
        outputMenu.push(
          { type: 'separator' },
          {
            label: 'Open Overlay Preview',
            click: () => shell.openExternal(`${localHubUrl}/overlay?outputId=${outputId}`)
          }
        );
      }
      menuItems.push({ label: `Side App ${outputNumber}`, submenu: outputMenu });
    });

    menuItems.push({ type: 'separator' }, { label: 'Quit', click: () => app.quit() });
    tray.setContextMenu(Menu.buildFromTemplate(menuItems));
  }

  function startHub() {
    const hub = createHubServer({
      onUpdateRequirementChange(version) {
        if (requiredSideAppVersion === version) return;
        requiredSideAppVersion = version;
        if (version && app.isPackaged && updateState === 'idle') {
          checkForUpdates();
        }
        refreshTrayMenu();
      },
      onOutputAssignmentsChange(outputIds) {
        assignedSideAppOutputs = new Set(outputIds);
        if (tray) buildTrayMenu();
      }
    });
    server = hub.server;
    server.on('error', (error) => {
      dialog.showErrorBox(
        `${APP_NAME} could not start`,
        error.code === 'EADDRINUSE'
          ? `Port ${PORT} is already in use. Close the other app using it and restart this app.`
          : error.message
      );
      app.quit();
    });

    server.listen(PORT, '0.0.0.0', () => {
      bonjour = new Bonjour();
      bonjour.publish({ name: 'stream-text-hub', type: 'http', port: PORT });
      buildTrayMenu();
    });
  }

  app.whenReady().then(() => {
    app.dock?.hide();
    app.setAppUserModelId(APP_NAME);

    const iconPath = path.join(__dirname, 'icon.png');
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
      dialog.showErrorBox(APP_NAME, `Could not load the tray icon at ${iconPath}.`);
      app.quit();
      return;
    }

    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip(APP_NAME);
    buildTrayMenu();
    startHub();
    if (app.isPackaged) {
      setupAutoUpdater();
      autoUpdater.checkForUpdates().catch(() => {});
    }
  });

  app.on('before-quit', () => {
    if (bonjour) {
      bonjour.unpublishAll();
      bonjour.destroy();
    }
    if (server?.listening) server.close();
  });
}
