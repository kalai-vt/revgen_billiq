<#
.SYNOPSIS
  Builds the two Android APKs from one codebase: "BillIQ Dev" for testing and "RevGen BillIQ" for
  customers.

.DESCRIPTION
  Every value that differs between dev and prod is a parameter. The defaults come from
  android-app/environments.json (app name, package id, server address) and app.json (version), so
  a plain run builds both with the standard values:

      powershell -ExecutionPolicy Bypass -File android-app\scripts\build-apks.ps1

  Only one of them, or other values:

      ... build-apks.ps1 -Target dev
      ... build-apks.ps1 -VersionName 1.2.0 -VersionCode 3
      ... build-apks.ps1 -Target dev -DevApiUrl https://my-preview.vercel.app

  Each APK is built in its own short-path copy (D:\bq\dev, D:\bq\app): the native build fails in
  deep folders (D:\bq\BUILD-APK.md explains why). The repository itself is only read.

  The prod APK is signed with the release key (never the debug key) and comes with an .aab for
  Google Play. After each build the script opens the APK and checks the package id, version, app
  name, server address and, for prod, the signing certificate; it stops at the first mismatch.
  Passwords are passed to Gradle through environment variables and never appear in a log.

  Each build takes 30-40 minutes. Logs go to -LogDir.
#>
[CmdletBinding()]
param(
  [ValidateSet('both', 'dev', 'prod')]
  [string]$Target = 'both',

  # Version of both APKs. Default: app.json. VersionCode must go up for every customer release.
  [string]$VersionName,
  [int]$VersionCode,

  # Dev APK, for testing against the dev server. Defaults: environments.json > development.
  [string]$DevAppName,
  [string]$DevPackage,
  [string]$DevApiUrl,
  [string]$DevBuildDir = 'D:\bq\dev',
  [string]$DevOutputDir = 'D:\android\dev',

  # Prod APK, for customers. Defaults: environments.json > production.
  [string]$ProdAppName,
  [string]$ProdPackage,
  [string]$ProdApiUrl,
  [string]$ProdBuildDir = 'D:\bq\app',
  [string]$ProdOutputDir = 'D:\android\release',
  [string]$ReleaseKeyProperties = 'D:\android\release-signing\keystore.properties',

  # Toolchain.
  [string]$JavaHome = 'D:\devtools\jdk-17',
  [string]$AndroidHome = 'D:\devtools\android-sdk',
  [string]$GradleUserHome = 'D:\devtools\gradle-cache',
  [string]$Architectures = 'arm64-v8a,armeabi-v7a',
  [string]$LogDir = (Join-Path $env:TEMP 'billiq-apk-builds'),

  # Run `npm ci` in a build folder whose package-lock.json is out of date (downloads packages).
  # Without it the script stops and says so.
  [switch]$InstallDependencies
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$appDir = Split-Path -Parent $PSScriptRoot
$webSrc = Join-Path (Split-Path -Parent $appDir) 'billing-app\src'
$initScript = Join-Path $PSScriptRoot 'short-cmake-paths.gradle'

$environments = Get-Content (Join-Path $appDir 'environments.json') -Raw | ConvertFrom-Json
$expo = (Get-Content (Join-Path $appDir 'app.json') -Raw | ConvertFrom-Json).expo
if (-not $VersionName) { $VersionName = $expo.version }
if (-not $VersionCode) { $VersionCode = [int]$expo.android.versionCode }

New-Item -ItemType Directory -Force $LogDir | Out-Null
$runStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$summaryLog = Join-Path $LogDir "build-apks-$runStamp.log"
$runStart = Get-Date

function Write-Step([string]$message) {
  $line = '[{0:HH:mm:ss} +{1:N0}m] {2}' -f (Get-Date), ((Get-Date) - $runStart).TotalMinutes, $message
  Write-Host $line
  Add-Content -Path $summaryLog -Value $line -Encoding UTF8
}

# Runs a native tool and returns its standard output. Windows PowerShell turns a native tool's
# stderr into a terminating error under ErrorActionPreference=Stop (keytool warns there), so the
# call runs with Continue and the caller checks the output or $LASTEXITCODE instead.
function Invoke-Tool([scriptblock]$call) {
  $ErrorActionPreference = 'Continue'
  & $call 2>$null
}

function Get-Value([string]$given, [string]$default) {
  if ([string]::IsNullOrWhiteSpace($given)) { return $default }
  return $given.Trim()
}

# ---- what to build ----
$builds = @()
if ($Target -eq 'both' -or $Target -eq 'dev') {
  $builds += [pscustomobject]@{
    Label = 'dev'; AppEnv = 'development'
    AppName = Get-Value $DevAppName $environments.development.appName
    Package = Get-Value $DevPackage $environments.development.androidPackage
    ApiUrl = Get-Value $DevApiUrl $environments.development.apiUrl
    BuildDir = $DevBuildDir; OutputDir = $DevOutputDir; OutputName = "BillIQ-Dev-$VersionName"
    ReleaseSigned = $false
  }
}
if ($Target -eq 'both' -or $Target -eq 'prod') {
  $builds += [pscustomobject]@{
    Label = 'prod'; AppEnv = 'production'
    AppName = Get-Value $ProdAppName $environments.production.appName
    Package = Get-Value $ProdPackage $environments.production.androidPackage
    ApiUrl = Get-Value $ProdApiUrl $environments.production.apiUrl
    BuildDir = $ProdBuildDir; OutputDir = $ProdOutputDir; OutputName = "RevGen-BillIQ-$VersionName"
    ReleaseSigned = $true
  }
}

# ---- checks before spending 30 minutes ----
foreach ($b in $builds) {
  if ($b.ApiUrl -notmatch '^https://[^\s/]+') { throw "$($b.Label): the server address must start with https:// (got '$($b.ApiUrl)')." }
}
if ($builds.Count -eq 2) {
  if ($builds[0].Package -eq $builds[1].Package) { throw 'Dev and prod must have different package ids, or the dev APK would replace the customer app.' }
  if ($builds[0].ApiUrl -eq $builds[1].ApiUrl) { throw 'Dev and prod point at the same server address.' }
}
if ($VersionCode -lt 1) { throw 'VersionCode must be 1 or more.' }
foreach ($path in @("$JavaHome\bin\java.exe", "$AndroidHome\platform-tools", $initScript, $webSrc)) {
  if (-not (Test-Path $path)) { throw "Not found: $path" }
}
$buildTools = Get-ChildItem "$AndroidHome\build-tools" -Directory | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $buildTools) { throw "No Android build-tools in $AndroidHome\build-tools" }

$env:JAVA_HOME = $JavaHome
$env:ANDROID_HOME = $AndroidHome
$env:ANDROID_SDK_ROOT = $AndroidHome
$env:GRADLE_USER_HOME = $GradleUserHome
$env:CI = '1'
$env:Path = "$JavaHome\bin;$AndroidHome\platform-tools;$env:Path"

# Release key for the prod APK: read here, handed to Gradle only through environment variables.
$releaseKey = $null
if ($builds | Where-Object { $_.ReleaseSigned }) {
  if (-not (Test-Path $ReleaseKeyProperties)) { throw "Release key settings not found: $ReleaseKeyProperties" }
  $props = @{}
  Get-Content $ReleaseKeyProperties | Where-Object { $_ -match '^\s*([A-Za-z]+)\s*=(.*)$' } | ForEach-Object { $props[$Matches[1]] = $Matches[2].Trim() }
  foreach ($k in 'storeFile', 'storePassword', 'keyAlias', 'keyPassword') {
    if (-not $props.ContainsKey($k) -or -not $props[$k]) { throw "$ReleaseKeyProperties has no $k" }
  }
  if (-not (Test-Path $props.storeFile)) { throw "Release key not found: $($props.storeFile)" }
  $env:BILLIQ_KS_PASS = $props.storePassword
  try {
    $listing = Invoke-Tool { keytool -list -v -keystore $props.storeFile -alias $props.keyAlias -storepass:env BILLIQ_KS_PASS }
  } finally {
    Remove-Item Env:\BILLIQ_KS_PASS -ErrorAction SilentlyContinue
  }
  $sha = ($listing | Select-String '^\s*SHA256:\s*(.+)$' | Select-Object -First 1)
  if (-not $sha) { throw 'Could not read the release key (wrong password in keystore.properties?).' }
  $releaseKey = @{ Props = $props; Sha256 = ($sha.Matches[0].Groups[1].Value.Trim() -replace ':', '').ToLower() }
}

Write-Step ("Building {0} APK(s), version {1} (code {2}). Log folder: {3}" -f $builds.Count, $VersionName, $VersionCode, $LogDir)
foreach ($b in $builds) {
  Write-Step ("  {0}: '{1}'  {2}  -> {3}" -f $b.Label, $b.AppName, $b.Package, $b.ApiUrl)
}

# Runs a command with its output appended to $log and returns its exit code. It is started as a
# process of its own, not read through PowerShell: the Gradle and Kotlin daemons inherit any output
# pipe and outlive the build, so PowerShell would wait for that pipe to close forever.
function Invoke-Logged([string]$commandLine, [string]$log) {
  $start = New-Object System.Diagnostics.ProcessStartInfo 'cmd.exe', "/d /s /c `"$commandLine >> `"$log`" 2>&1`""
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $process = [System.Diagnostics.Process]::Start($start)
  $process.WaitForExit()
  return $process.ExitCode
}

function Sync-BuildFolder($b) {
  $webCopy = Join-Path (Split-Path -Parent $b.BuildDir) 'billing-app\src'
  $sourceLock = Join-Path $appDir 'package-lock.json'
  $buildLock = Join-Path $b.BuildDir 'package-lock.json'
  $hasModules = Test-Path (Join-Path $b.BuildDir 'node_modules\react-native')
  $lockChanged = (-not (Test-Path $buildLock)) -or ((Get-FileHash $sourceLock).Hash -ne (Get-FileHash $buildLock).Hash)

  if ($hasModules -and $lockChanged -and -not $InstallDependencies) {
    throw "$($b.Label): package-lock.json changed since $($b.BuildDir)\node_modules was installed. Re-run with -InstallDependencies (runs npm ci there)."
  }

  # Generated folders are skipped only at the top: modules\escpos-printer\android is source. Each is
  # named by source and destination path so /MIR neither copies nor deletes it.
  $skip = @('node_modules')
  foreach ($name in 'android', 'ios', '.expo', 'dist') { $skip += (Join-Path $appDir $name), (Join-Path $b.BuildDir $name) }
  robocopy $appDir $b.BuildDir /MIR /XD @skip /XF *.tsbuildinfo /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "$($b.Label): copying the app to $($b.BuildDir) failed (robocopy $LASTEXITCODE)" }
  robocopy $webSrc $webCopy /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "$($b.Label): copying billing-app\src to $webCopy failed (robocopy $LASTEXITCODE)" }

  if (-not $hasModules) {
    $donor = $builds | Where-Object { $_.BuildDir -ne $b.BuildDir -and (Test-Path (Join-Path $_.BuildDir 'node_modules\react-native')) } | Select-Object -First 1
    if ($donor -and -not $lockChanged) {
      Write-Step "$($b.Label): copying node_modules from $($donor.BuildDir)"
      robocopy (Join-Path $donor.BuildDir 'node_modules') (Join-Path $b.BuildDir 'node_modules') /MIR /MT:16 /NFL /NDL /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "$($b.Label): copying node_modules failed (robocopy $LASTEXITCODE)" }
    } elseif ($InstallDependencies) {
      $lockChanged = $true
    } else {
      throw "$($b.Label): $($b.BuildDir) has no node_modules. Re-run with -InstallDependencies (runs npm ci there)."
    }
  }
  if ($lockChanged -and $InstallDependencies) {
    Write-Step "$($b.Label): npm ci"
    $code = Invoke-Logged "cd /d `"$($b.BuildDir)`" && npm ci" $b.Log
    if ($code -ne 0) { throw "$($b.Label): npm ci failed (exit $code), see $($b.Log)" }
  }
}

function Read-ApkConfig([string]$apk) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($apk)
  try {
    $entry = $zip.GetEntry('assets/app.config')
    if (-not $entry) { throw "$apk has no assets/app.config" }
    $reader = New-Object System.IO.StreamReader($entry.Open())
    try { return $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
  } finally {
    $zip.Dispose()
  }
}

function Test-Apk($b, [string]$apk) {
  $aapt2 = Join-Path $buildTools.FullName 'aapt2.exe'
  $apksigner = Join-Path $buildTools.FullName 'apksigner.bat'
  $badging = (Invoke-Tool { & $aapt2 dump badging $apk }) -join "`n"
  $expect = @(
    @("package name", "package: name='$([regex]::Escape($b.Package))'"),
    @("versionCode", "versionCode='$VersionCode'"),
    @("versionName", "versionName='$([regex]::Escape($VersionName))'"),
    @("app name", "application-label:'$([regex]::Escape($b.AppName))'")
  )
  foreach ($e in $expect) {
    if ($badging -notmatch $e[1]) { throw "$($b.Label): the APK's $($e[0]) is wrong (expected $($e[1]))" }
  }
  $config = Read-ApkConfig $apk
  if ($config.extra.apiBaseUrl -ne $b.ApiUrl) { throw "$($b.Label): the APK talks to '$($config.extra.apiBaseUrl)', expected '$($b.ApiUrl)'" }
  if ($config.extra.appEnv -ne $b.AppEnv) { throw "$($b.Label): the APK is a '$($config.extra.appEnv)' build, expected '$($b.AppEnv)'" }

  $certs = (Invoke-Tool { & $apksigner verify --print-certs $apk }) -join "`n"
  # apksigner 37 prints "V2 Signer: certificate SHA-256 digest: <hex>" (older ones "Signer #1 ...").
  if ($certs -notmatch 'certificate SHA-256 digest: [0-9a-f]{64}') { throw "$($b.Label): apksigner could not verify the APK signature" }
  if ($b.ReleaseSigned) {
    if (-not ($certs -replace ':', '').ToLower().Contains($releaseKey.Sha256)) { throw "$($b.Label): the APK is not signed with the release key" }
  }

  # Only the permissions the app uses. AI Assist requests RECORD_AUDIO when a user taps its mic.
  $allowed = @('INTERNET', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'BLUETOOTH_CONNECT', 'BLUETOOTH', 'BLUETOOTH_ADMIN',
    'CAMERA', 'WRITE_EXTERNAL_STORAGE', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS') | ForEach-Object { "android.permission.$_" }
  $allowed += "$($b.Package).DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
  $declared = (Invoke-Tool { & $aapt2 dump permissions $apk }) |
    Select-String "uses-permission: name='([^']+)'" | ForEach-Object { $_.Matches[0].Groups[1].Value }
  $extra = @($declared | Where-Object { $allowed -notcontains $_ })
  if ($extra.Count -gt 0) { throw "$($b.Label): unexpected permissions: $($extra -join ', ')" }
}

$results = @()
foreach ($b in $builds) {
  $b | Add-Member -NotePropertyName Log -NotePropertyValue (Join-Path $LogDir "$($b.Label)-$runStamp.log")
  $started = Get-Date
  Write-Step "$($b.Label): copying source to $($b.BuildDir)"
  Sync-BuildFolder $b

  # The build parameters app.config.js reads (see its header).
  $env:APP_ENV = $b.AppEnv
  $env:BILLIQ_APP_NAME = $b.AppName
  $env:BILLIQ_ANDROID_PACKAGE = $b.Package
  $env:BILLIQ_API_URL = $b.ApiUrl
  $env:BILLIQ_VERSION_NAME = $VersionName
  $env:BILLIQ_VERSION_CODE = [string]$VersionCode
  Remove-Item Env:\BILLIQ_DEV_API_URL -ErrorAction SilentlyContinue
  # EXPO_PUBLIC_API_BASE_URL would replace the server address inside the bundle
  # (src/lib/serverConfig.ts), where the APK check below cannot see it.
  Remove-Item Env:\EXPO_PUBLIC_API_BASE_URL -ErrorAction SilentlyContinue
  $dotenv = @(Get-ChildItem -Path $b.BuildDir -Force -Filter '.env*' -File |
    Where-Object { Select-String -Path $_.FullName -Pattern '^\s*EXPO_PUBLIC_API_BASE_URL\s*=' -Quiet })
  if ($dotenv.Count -gt 0) { throw "$($b.Label): $($dotenv[0].FullName) sets EXPO_PUBLIC_API_BASE_URL; pass the server address as a parameter instead." }

  try {
    if ($b.ReleaseSigned) {
      $env:ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_FILE = $releaseKey.Props.storeFile
      $env:ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_PASSWORD = $releaseKey.Props.storePassword
      $env:ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_ALIAS = $releaseKey.Props.keyAlias
      $env:ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_PASSWORD = $releaseKey.Props.keyPassword
    }

    Write-Step "$($b.Label): expo prebuild"
    $code = Invoke-Logged "cd /d `"$($b.BuildDir)`" && npx expo prebuild --platform android --clean --no-install" $b.Log
    if ($code -ne 0) { throw "$($b.Label): expo prebuild failed (exit $code), see $($b.Log)" }
    $gradleFile = Get-Content (Join-Path $b.BuildDir 'android\app\build.gradle') -Raw
    if ($gradleFile -notmatch "applicationId '$([regex]::Escape($b.Package))'") { throw "$($b.Label): prebuild did not set the package id $($b.Package)" }
    if ($gradleFile -notmatch "versionCode $VersionCode\b") { throw "$($b.Label): prebuild did not set versionCode $VersionCode" }
    if ($b.ReleaseSigned -and $gradleFile -notmatch '@billiq release-signing') { throw "$($b.Label): the release-signing plugin did not run" }

    $tasks = 'assembleRelease'
    if ($b.ReleaseSigned) { $tasks = 'assembleRelease bundleRelease' }
    Write-Step "$($b.Label): gradle $tasks (about 30 minutes)"
    $gradlew = Join-Path $b.BuildDir 'android\gradlew.bat'
    $code = Invoke-Logged ("cd /d `"$($b.BuildDir)\android`" && `"$gradlew`" $tasks -Pexpo.android.cmakeObjectPathMax=200 " +
      "--init-script `"$initScript`" -PreactNativeArchitectures=$Architectures --console=plain") $b.Log
    Invoke-Logged "cd /d `"$($b.BuildDir)\android`" && `"$gradlew`" --stop" $b.Log | Out-Null
    if ($code -ne 0) { throw "$($b.Label): gradle failed (exit $code), see $($b.Log)" }
  } finally {
    Remove-Item Env:\ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_PASSWORD, Env:\ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_PASSWORD -ErrorAction SilentlyContinue
  }

  $apk = Join-Path $b.BuildDir 'android\app\build\outputs\apk\release\app-release.apk'
  if (-not (Test-Path $apk)) { throw "$($b.Label): no APK was produced, see $($b.Log)" }
  Test-Apk $b $apk
  if ($b.ReleaseSigned) {
    $aab = Join-Path $b.BuildDir 'android\app\build\outputs\bundle\release\app-release.aab'
    if (-not (Test-Path $aab)) { throw "$($b.Label): no .aab was produced" }
    $aabCerts = (Invoke-Tool { keytool -printcert -jarfile $aab }) -join "`n"
    if (-not ($aabCerts -replace ':', '').ToLower().Contains($releaseKey.Sha256)) { throw "$($b.Label): the .aab is not signed with the release key" }
  }

  New-Item -ItemType Directory -Force $b.OutputDir | Out-Null
  $outApk = Join-Path $b.OutputDir "$($b.OutputName).apk"
  Copy-Item $apk $outApk -Force
  $outputs = @($outApk)
  if ($b.ReleaseSigned) {
    $outAab = Join-Path $b.OutputDir "$($b.OutputName).aab"
    Copy-Item $aab $outAab -Force
    $outputs += $outAab
  }
  foreach ($o in $outputs) {
    "{0}  {1}" -f (Get-FileHash $o -Algorithm SHA256).Hash.ToLower(), (Split-Path -Leaf $o) | Set-Content "$o.sha256" -Encoding ASCII
  }
  $minutes = ((Get-Date) - $started).TotalMinutes
  Write-Step ("{0}: DONE in {1:N0} min, checked (package, version, name, server{2}, permissions): {3}" -f $b.Label, $minutes,
    $(if ($b.ReleaseSigned) { ', release key' } else { '' }), ($outputs -join ', '))
  $results += [pscustomobject]@{ Build = $b.Label; Name = $b.AppName; Package = $b.Package; Server = $b.ApiUrl; Apk = $outApk }
}

Write-Step 'All done.'
$results | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
