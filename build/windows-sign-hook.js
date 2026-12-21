/**
 * Hook for @electron/windows-sign, used by forge.config.ts on Windows builds.
 *
 * @electron/packager calls it for every PE file in the packaged app (.exe, .dll, .node),
 * and electron-winstaller (Squirrel) calls it for Update.exe and Setup.exe. Each file is
 * signed with jsign against the key stored in Google Cloud KMS (Cloud HSM).
 *
 * Signing everything, not only the installer, is what Smart App Control needs: it checks
 * every binary Bazecor.exe loads at runtime, native modules such as drivelist.node included.
 *
 * Configuration comes from environment variables (set by the release/staging workflows):
 *   WINDOWS_SIGN_JSIGN_JAR   path to jsign.jar
 *   WINDOWS_SIGN_KEYSTORE    KMS key ring, projects/<p>/locations/<l>/keyRings/<r>
 *   WINDOWS_SIGN_KEY_ALIAS   key name, optionally with version: <key>/cryptoKeyVersions/<n>
 *   WINDOWS_SIGN_CERT_FILE   PEM with the code signing certificate and its intermediate CA
 *   WINDOWS_SIGN_TOKEN       Google Cloud access token (gcloud auth print-access-token)
 *
 * @electron/windows-sign only logs errors thrown by a hook, it does not fail the build.
 * build/verify-windows-signatures.ps1 runs afterwards in CI and fails it if anything is unsigned.
 */
const { execFileSync } = require("child_process");
const path = require("path");

const TIMESTAMP_URL = "http://timestamp.digicert.com";

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`windows-sign-hook: environment variable ${name} is not set`);
  }
  return value;
}

/**
 * Files that already carry a valid signature are left alone: binaries signed by their vendor
 * (d3dcompiler_47.dll is signed by Microsoft) and files this hook already signed in the
 * packaging step, which Squirrel passes again when it builds the installer.
 */
function hasValidSignature(filePath) {
  try {
    const status = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-AuthenticodeSignature -LiteralPath $env:SIGN_TARGET).Status.ToString()",
      ],
      { env: { ...process.env, SIGN_TARGET: filePath }, stdio: ["ignore", "pipe", "ignore"] },
    )
      .toString()
      .trim();
    return status === "Valid";
  } catch {
    return false;
  }
}

module.exports = async function signWithJsign(filePath) {
  const name = path.basename(filePath);

  if (hasValidSignature(filePath)) {
    console.log(`windows-sign-hook: ${name} already has a valid signature, skipping`);
    return;
  }

  const args = [
    "-jar",
    requireEnv("WINDOWS_SIGN_JSIGN_JAR"),
    "--storetype",
    "GOOGLECLOUD",
    "--keystore",
    requireEnv("WINDOWS_SIGN_KEYSTORE"),
    "--alias",
    requireEnv("WINDOWS_SIGN_KEY_ALIAS"),
    "--storepass",
    requireEnv("WINDOWS_SIGN_TOKEN"),
    "--certfile",
    requireEnv("WINDOWS_SIGN_CERT_FILE"),
    "--alg",
    "SHA-256",
    "--tsmode",
    "RFC3161",
    "--tsaurl",
    TIMESTAMP_URL,
    "--tsretries",
    "5",
    "--tsretrywait",
    "10",
    // An invalid leftover signature (for example on Electron's exe after its resources were
    // edited) would otherwise be kept next to ours.
    "--replace",
    filePath,
  ];

  try {
    // Output goes to stdout only: when Squirrel signs through windows-sign's signtool shim,
    // anything written to stderr is treated as a failure.
    const output = execFileSync("java", args, { stdio: ["ignore", "pipe", "pipe"] });
    console.log(`windows-sign-hook: signed ${name}`);
    if (output.length) console.log(output.toString().trim());
  } catch (error) {
    const detail = [error.stdout, error.stderr]
      .filter(Boolean)
      .map(buffer => buffer.toString().trim())
      .join("\n");
    console.log(`windows-sign-hook: FAILED to sign ${filePath}\n${detail}`);
    throw new Error(`Failed to sign ${filePath}`);
  }
};
