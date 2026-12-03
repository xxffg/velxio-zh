'use strict';
// 只暴露只读信息，界面代码不依赖它；保留给将来做「桌面模式」探测用。
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('velxioDesktop', {
  isDesktop: true,
  platform: process.platform,
});
