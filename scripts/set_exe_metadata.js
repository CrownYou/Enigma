'use strict';

/*
 * Apply the Enigma icon and version metadata to the packaged Windows exe.
 * electron-builder's signAndEditExecutable is disabled in this offline build,
 * so we edit the PE resources ourselves with the `resedit` library.
 */
const fs = require('fs');
const path = require('path');
const PELibrary = require('pe-library');
const ResEdit = require('resedit');

const root = path.resolve(__dirname, '..');
const exePath = path.join(root, 'dist', 'win-unpacked', 'Enigma M56.exe');
const iconPath = path.join(root, 'build', 'icon.ico');

if (!fs.existsSync(exePath)) {
  console.error(`Missing packaged executable: ${exePath}`);
  process.exit(1);
}

const data = fs.readFileSync(exePath);
const exe = PELibrary.NtExecutable.from(data);
const res = PELibrary.NtExecutableResource.from(exe);

const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
const groups = res.entries.filter((entry) => entry.type === 14);
const groupId = groups.length ? groups[0].id : 101;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  groupId,
  1033,
  iconFile.icons.map((item) => item.data)
);

const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
if (viList.length) {
  const vi = viList[0];
  vi.setFileVersion(1, 0, 0, 0, 1033);
  vi.setProductVersion(1, 0, 0, 0, 1033);
  vi.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      FileDescription: 'Enigma M56 — Portable Cipher Machine',
      ProductName: 'Enigma M56',
      CompanyName: 'Enigma Workshop',
      LegalCopyright: 'MIT License',
      OriginalFilename: 'Enigma M56.exe',
      InternalName: 'EnigmaM56'
    }
  );
  vi.outputToResourceEntries(res.entries);
}

res.outputResource(exe);
const output = Buffer.from(exe.generate());
fs.writeFileSync(exePath, output);
console.log(`Updated icon (group ${groupId}) and metadata: ${exePath}`);
