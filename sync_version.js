const fs = require('node:fs');
const path = require('node:path');

const manifestPath = path.join(__dirname, '..', '..', 'manifest.json');
const packagePath = path.join(__dirname, 'package.json');
const packageLockPath = path.join(__dirname, 'package-lock.json');
const rootPackagePath = path.join(__dirname, '..', 'package.json');
const rootPackageLockPath = path.join(__dirname, '..', 'package-lock.json');

if (!fs.existsSync(manifestPath)) {
  console.log('Browser Presenter manifest not found; keeping the existing Side App version.');
  process.exit(0);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const version = manifest.version;

if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Invalid Browser Presenter manifest version: ${version}`);
}

const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
const packageLock = JSON.parse(fs.readFileSync(packageLockPath, 'utf8'));
const rootPackageJson = JSON.parse(fs.readFileSync(rootPackagePath, 'utf8'));
const rootPackageLock = JSON.parse(fs.readFileSync(rootPackageLockPath, 'utf8'));

packageJson.version = version;
packageLock.version = version;
packageLock.packages[''].version = version;
rootPackageJson.version = version;
rootPackageLock.version = version;
rootPackageLock.packages[''].version = version;

fs.writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
fs.writeFileSync(packageLockPath, `${JSON.stringify(packageLock, null, 2)}\n`);
fs.writeFileSync(rootPackagePath, `${JSON.stringify(rootPackageJson, null, 2)}\n`);
fs.writeFileSync(rootPackageLockPath, `${JSON.stringify(rootPackageLock, null, 2)}\n`);

console.log(`Synced Browser Presenter Side App version to ${version}.`);
