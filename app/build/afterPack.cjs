// Runs after electron-builder packs the app: flips Electron's fuses (switches burned into the exe) so a release build
// can't be turned into a general Node runtime or have its code swapped. https://www.electronjs.org/docs/latest/tutorial/fuses
const path = require("node:path");
const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");

exports.default = async function afterPack(ctx) {
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  await flipFuses(exe, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: false,
    [FuseV1Options.RunAsNode]: false, // ELECTRON_RUN_AS_NODE can't turn Deadbolt.exe into node.exe
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, // NODE_OPTIONS can't inject code
    [FuseV1Options.EnableNodeCliInspectArguments]: false, // no --inspect debugger
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true, // the app code can't be edited after install
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  });
};
