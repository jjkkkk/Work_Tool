$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$src = Join-Path $PSScriptRoot 'WorkToolkit'
$info = Get-Content -Raw -Encoding UTF8 (Join-Path $src 'manifest.json') | ConvertFrom-Json
$pref = Join-Path $env:LOCALAPPDATA 'WorkToolkit-update-folder.txt'
$dest = if (Test-Path $pref) { (Get-Content -Raw -Encoding UTF8 $pref).Trim() }
if (!$dest -or !(Test-Path -LiteralPath (Join-Path $dest 'manifest.json'))) {
  $dlg = New-Object Windows.Forms.FolderBrowserDialog
  $dlg.Description = 'Select the currently installed WorkToolkit folder containing manifest.json'
  if ($dlg.ShowDialog() -ne 'OK') { exit }
  $dest = $dlg.SelectedPath
}
$old = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $dest 'manifest.json') | ConvertFrom-Json
if ($old.name -ne $info.name -or [version]$old.version -gt [version]$info.version) { throw 'Wrong folder or newer version already installed.' }
if ((Resolve-Path $src).Path -ne (Resolve-Path $dest).Path) {
  Get-ChildItem -LiteralPath $src | Copy-Item -Destination $dest -Recurse -Force
}
Set-Content -LiteralPath $pref -Value $dest -Encoding UTF8
[Windows.Forms.MessageBox]::Show("WorkToolkit $($info.version) copied. Reload the extension in your browser.")
