# Fails the build if any Windows binary Bazecor ships is not validly signed.
#
# Checks the packaged app (what goes into the .nupkg and gets installed) and the installers in out/make.
# @electron/windows-sign does not fail the build when a signature fails, and an expired certificate still
# produces a "signed" file, so this is what makes a broken signature visible before a release goes out.
param(
  [string]$OutDir = "out"
)

$ErrorActionPreference = "Stop"

$packaged = Get-ChildItem -Path $OutDir -Directory -Filter "*-win32-*" -ErrorAction SilentlyContinue
if (-not $packaged) {
  Write-Error "No packaged Windows app found under '$OutDir'"
}

$files = @()
foreach ($dir in $packaged) {
  $files += Get-ChildItem -Path $dir.FullName -Recurse -File -Include *.exe, *.dll, *.node
}
$files += Get-ChildItem -Path (Join-Path $OutDir "make") -Recurse -File -Include *.exe -ErrorAction SilentlyContinue

if (-not $files) {
  Write-Error "No Windows binaries found under '$OutDir'"
}

$failed = @()
foreach ($file in $files) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
  $signer = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { "-" }
  $timestamped = [bool]$signature.TimeStamperCertificate
  $line = "{0,-14} timestamp={1,-5} {2}  [{3}]" -f $signature.Status, $timestamped, $file.FullName, $signer
  # Our own signatures must carry a timestamp, or they stop validating when the certificate expires.
  # Vendor-signed files (d3dcompiler_47.dll from Microsoft) only need to be valid.
  $ours = $signer -like "*Dygma Lab SL*"
  if ($signature.Status -ne "Valid" -or ($ours -and -not $timestamped)) {
    $failed += $line
    Write-Host "FAIL $line"
  } else {
    Write-Host "ok   $line"
  }
}

Write-Host ""
Write-Host "$($files.Count) files checked, $($failed.Count) not validly signed and timestamped"
if ($failed.Count -gt 0) {
  Write-Error "Unsigned or invalid Windows binaries:`n$($failed -join "`n")"
}
