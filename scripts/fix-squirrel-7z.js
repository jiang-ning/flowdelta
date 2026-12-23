const fs = require('fs');
const path = require('path');

const vendorDir = path.join(__dirname, '..', 'node_modules', 'electron-winstaller', 'vendor');
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';

if (fs.existsSync(vendorDir)) {
  ['exe', 'dll'].forEach((ext) => {
    const src = path.join(vendorDir, `7z-${arch}.${ext}`);
    const dest = path.join(vendorDir, `7z.${ext}`);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      console.log(`Copied 7z-${arch}.${ext} to 7z.${ext}`);
    }
  });
}