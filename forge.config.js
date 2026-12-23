module.exports = {
  packagerConfig: {
    asar: true,
    icon: './apps/desktop/images/icon',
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
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: {},
    },
    {
      name: '@electron-forge/maker-rpm',
      config: {},
    },
  ],
  publishers: [
    {
      name: '@electron-forge/publisher-github',
      config: {
        repository: {
          owner: "jiang-ning",
          name: 'flowdelta'
        },
        prerelease: false,
        draft: true
      }
    }
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-auto-unpack-natives',
      config: {},
    },
  ],
};
