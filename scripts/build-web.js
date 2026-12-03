/**
 * Copies only frontend web assets into ./www for Capacitor Android bundling.
 * Keeps server files (/api, /backend, .env, node_modules, scratch) out of the APK.
 */
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

if (fs.existsSync(wwwDir)) {
  fs.rmSync(wwwDir, { recursive: true, force: true });
}
fs.mkdirSync(wwwDir, { recursive: true });

const filesToCopy = ['index.html', 'karyakarta.html', 'manifest.json'];
for (const file of filesToCopy) {
  const srcPath = path.join(rootDir, file);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, path.join(wwwDir, file));
  }
}

const dirsToCopy = ['assets', 'js'];
for (const dir of dirsToCopy) {
  copyRecursive(path.join(rootDir, dir), path.join(wwwDir, dir));
}

console.log('Built clean frontend bundle into www/ for Capacitor.');
