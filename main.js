'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, session } = require('electron');
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

function readApiKey() {
    if (process.env.SMARTSPECTRA_API_KEY) return process.env.SMARTSPECTRA_API_KEY;
    try {
        const env = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
        const match = env.match(/^SMARTSPECTRA_API_KEY=(.+)$/m);
        return match ? match[1].trim() : '';
    } catch {
        return '';
    }
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1120,
        height: 800,
        backgroundColor: '#f4f5f7',
        title: 'Pulse CAPTCHA',
        webPreferences: {
            preload: require.resolve('@smartspectra/node-sdk/preload'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
        },
    });
    bindSmartSpectraIpc(win);
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    // Development options for machines without a camera: PULSE_CAPTCHA_VIDEO plays a
    // recorded clip (labelled on screen), PULSE_CAPTCHA_ROUNDS picks which rounds run.
    const params = new URLSearchParams({ key: readApiKey() });
    if (process.env.PULSE_CAPTCHA_VIDEO) params.set('video', process.env.PULSE_CAPTCHA_VIDEO);
    if (process.env.PULSE_CAPTCHA_ROUNDS) params.set('rounds', process.env.PULSE_CAPTCHA_ROUNDS);
    win.loadFile(path.join(__dirname, 'index.html'), { hash: params.toString() });
}

app.whenReady().then(() => {
    // Camera only, and only for the bundled local page. No microphone.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });
    createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => app.quit());
