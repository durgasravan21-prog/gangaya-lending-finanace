$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $Root
$Sdk = "C:\Users\durga\AppData\Local\Android\Sdk"
$PlatformJar = "$Sdk\platforms\android-36\android.jar"
$BuildTools = "$Sdk\build-tools\36.0.0"

$BuildDir = "$Root\build"
if (Test-Path $BuildDir) { Remove-Item $BuildDir -Recurse -Force }
New-Item -ItemType Directory -Path "$BuildDir\res_flat","$BuildDir\gen","$BuildDir\classes","$BuildDir\dex" | Out-Null

if (-not (Test-Path "$Root\res\mipmap-xxxhdpi\ic_launcher.png")) {
  foreach ($d in @("mipmap-mdpi","mipmap-hdpi","mipmap-xhdpi","mipmap-xxhdpi","mipmap-xxxhdpi")) {
    New-Item -ItemType Directory -Path "$Root\res\$d" -Force | Out-Null
    Copy-Item "$RepoRoot\icon-192.png" "$Root\res\$d\ic_launcher.png" -Force
  }
}

& "$BuildTools\aapt2.exe" compile --dir "$Root\res" -o "$BuildDir\res_compiled.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

& "$BuildTools\aapt2.exe" link `
  -I $PlatformJar `
  --manifest "$Root\AndroidManifest.xml" `
  --auto-add-overlay `
  --java "$BuildDir\gen" `
  -o "$BuildDir\app-unaligned.apk" `
  "$BuildDir\res_compiled.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

$JavaFiles = @(
  "$Root\src\in\gangayafinance\app\MainActivity.java",
  "$BuildDir\gen\in\gangayafinance\app\R.java"
)
& javac -source 1.8 -target 1.8 -Xlint:-options -classpath $PlatformJar -d "$BuildDir\classes" @JavaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

$ClassFiles = Get-ChildItem "$BuildDir\classes" -Recurse -Filter "*.class" | ForEach-Object { $_.FullName }
& "$BuildTools\d8.bat" --lib $PlatformJar --min-api 24 --output "$BuildDir\dex" @ClassFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Copy-Item "$BuildDir\app-unaligned.apk" "$BuildDir\app-dex.apk" -Force
Push-Location "$BuildDir\dex"
& jar uf "$BuildDir\app-dex.apk" classes.dex
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "jar add dex failed" }

& "$BuildTools\zipalign.exe" -f -p 4 "$BuildDir\app-dex.apk" "$BuildDir\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

$Keystore = "$Root\gangaya-debug.jks"
$KsPass = $env:GANGAYA_KEYSTORE_PASS
if (-not $KsPass) {
  $sec = Read-Host "Enter Android Keystore Password" -AsSecureString
  $KsPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
if (-not (Test-Path $Keystore)) {
  & keytool -genkeypair -v -keystore $Keystore -storepass $KsPass -keypass $KsPass `
    -alias gangaya -keyalg RSA -keysize 2048 -validity 10000 `
    -dname "CN=Gangaya Finance, O=Gangaya Finance, L=Vijayawada, ST=AP, C=IN"
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$OutApk = "$RepoRoot\GangayaFinance.apk"
& "$BuildTools\apksigner.bat" sign --ks $Keystore --ks-pass "pass:$KsPass" --key-pass "pass:$KsPass" --out $OutApk "$BuildDir\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

& "$BuildTools\apksigner.bat" verify --verbose $OutApk
Write-Host "BUILT APK: $OutApk"
