const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const asar = require('@electron/asar');
const { downloadArtifact } = require('@electron/get');
const extractZip = require('extract-zip');

async function main() {
  const root = __dirname;
  const output = path.join(root, 'dist');
  const archive = path.join(root, 'pdf-extractor-windows.zip');
  const appDirectory = path.join(output, 'pdf-extractor-win32-x64');
  fs.rmSync(output, { recursive: true, force: true });
  fs.rmSync(archive, { force: true });
  const electronVersion = process.env.ELECTRON_VERSION || '25.9.8';
  const electronZip = await downloadArtifact({
    version: electronVersion,
    platform: 'win32',
    arch: 'x64',
    artifactName: 'electron'
  });
  await extractZip(electronZip, { dir: appDirectory });
  const locales = path.join(appDirectory, 'locales');
  if (fs.existsSync(locales)) {
    for (const file of fs.readdirSync(locales)) {
      if (!['en-US.pak', 'fa.pak', 'ar.pak'].includes(file)) fs.rmSync(path.join(locales, file), { force: true });
    }
  }
  for (const file of ['vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll', 'ffmpeg.dll']) {
    fs.rmSync(path.join(appDirectory, file), { force: true });
  }
  fs.renameSync(path.join(appDirectory, 'electron.exe'), path.join(appDirectory, 'pdf-extractor.exe'));
  const resources = path.join(appDirectory, 'resources');
  fs.mkdirSync(resources, { recursive: true });
  await asar.createPackage(path.join(root, 'app'), path.join(resources, 'app.asar'));
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
  const result = spawnSync('zip', ['-r', '-q', archive, path.basename(appDirectory)], { cwd: output, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('zip command failed');
  console.log(archive);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
