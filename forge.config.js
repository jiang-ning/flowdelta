module.exports = {
  packagerConfig: {
    asar: true,
    icon: './apps/desktop/images/icon.ico',
    ignore: [/^\/(?:apps\/extension|dist|scripts|test)(?:\/|$)/]
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        "loadingGif": "./apps/desktop/images/loading.gif",
        "setupIcon": "./apps/desktop/images/icon.ico"
      },
    }
  ]
};
