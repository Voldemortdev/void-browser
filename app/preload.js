'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const channels = ['init', 'unlock', 'go', 'new-tab', 'close-tab', 'select-tab', 'back', 'forward', 'reload', 'panic', 'toggle-vpn', 'vpn-off', 'find-psiphon', 'get-psiphon', 'get-update', 'set-pref', 'change-password', 'open-settings', 'lock', 'pick-psiphon'];

contextBridge.exposeInMainWorld('browser', {
  call: (channel, arg) => {
    if (!channels.includes(channel)) throw new Error('Unknown channel');
    return ipcRenderer.invoke(channel, arg);
  },
  onState: (fn) => ipcRenderer.on('state', (_e, state) => fn(state)),
  onFocusAddress: (fn) => ipcRenderer.on('focus-address', () => fn()),
});
