# Anchorbox Android uygulamasını derler (Gradle'sız: aapt2 + javac + d8 + zipalign + apksigner).
# Çıktı: _kaynak\web\Anchorbox.apk (portal exe'sine gömülür, telefonlar /app.apk adresinden indirir).
# İmza anahtarı $Sdk\anchorbox.keystore'da durur; KAYBEDİLİRSE telefonlardaki uygulama güncellenemez
# (kaldırıp yeniden kurmak gerekir). Bu yüzden anahtar depoda değil, SDK klasöründe saklanır.
param([string]$Sdk = (Join-Path $env:USERPROFILE "android-sdk"))
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$jdk = Join-Path $Sdk 'jdk-17'
$bt = Join-Path $Sdk 'build-tools\34.0.0'
$pj = Join-Path $Sdk 'platforms\android-34\android.jar'
foreach ($x in $jdk, $bt, $pj) { if (-not (Test-Path $x)) { throw "Eksik: $x" } }
$env:JAVA_HOME = $jdk
$env:Path = "$jdk\bin;$bt;$env:Path"
# Android araçları (aapt2) Türkçe karakterli yolları ("Portalı") açamıyor: iş ASCII bir geçici klasörde yapılır.
$work = Join-Path $env:TEMP 'anchorbox_android_build'
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force $work | Out-Null
Copy-Item "$here\AndroidManifest.xml" $work; Copy-Item "$here\res", "$here\src" $work -Recurse
$src = $work
$out = Join-Path $work 'out'
New-Item -ItemType Directory -Force "$out\gen", "$out\classes", "$out\dex" | Out-Null

# javac'ın stderr'e yazdığı "Note:" satırları hata sayılmasın; başarı çıkış koduna göre değerlendirilir
function Run($exe, [string[]]$a) { $ErrorActionPreference = 'Continue'; & $exe @a 2>&1 | ForEach-Object { "$_" }; if ($LASTEXITCODE -ne 0) { throw "$exe başarısız ($LASTEXITCODE)" } }

Write-Host '1/6 kaynaklar'
Run "$bt\aapt2.exe" @('compile', '--dir', "$src\res", '-o', "$out\res.zip")
Run "$bt\aapt2.exe" @('link', '-o', "$out\base.apk", '-I', $pj, '--manifest', "$src\AndroidManifest.xml",
  '--min-sdk-version', '24', '--target-sdk-version', '34', '--java', "$out\gen", "$out\res.zip")

Write-Host '2/6 java'
$srcs = @(Get-ChildItem "$src\src", "$out\gen" -Recurse -Filter *.java | ForEach-Object FullName)
Run "$jdk\bin\javac.exe" (@('-encoding', 'UTF-8', '--release', '8', '-Xlint:-options', '-nowarn', '-classpath', $pj, '-d', "$out\classes") + $srcs)

Write-Host '3/6 dex'
$classes = @(Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object FullName)
Run "$bt\d8.bat" (@('--release', '--lib', $pj, '--min-api', '24', '--output', "$out\dex") + $classes)

Write-Host '4/6 paketleme'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::Open("$out\base.apk", 'Update')
[void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, "$out\dex\classes.dex", 'classes.dex')
$z.Dispose()
Run "$bt\zipalign.exe" @('-f', '-p', '4', "$out\base.apk", "$out\aligned.apk")

Write-Host '5/6 imza'
$ks = Join-Path $Sdk 'anchorbox.keystore'
$pw = Join-Path $Sdk 'anchorbox.keystore.sifre'
if (-not (Test-Path $ks)) {
  $b = New-Object byte[] 18; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  [Convert]::ToBase64String($b) -replace '[^A-Za-z0-9]', 'x' | Set-Content -NoNewline -Encoding ascii $pw
  $p = Get-Content $pw
  Run "$jdk\bin\keytool.exe" @('-genkeypair', '-keystore', $ks, '-alias', 'anchorbox', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-storepass', $p, '-keypass', $p, '-dname', 'CN=Anchorbox, O=Anchorbox')
}
Run "$bt\apksigner.bat" @('sign', '--ks', $ks, '--ks-pass', "file:$pw", '--out', "$out\Anchorbox.apk", "$out\aligned.apk")
Run "$bt\apksigner.bat" @('verify', '--print-certs', "$out\Anchorbox.apk")

Write-Host '6/6 portala koy'
Copy-Item "$out\Anchorbox.apk" (Join-Path $here '..\web\Anchorbox.apk') -Force
# portal, telefondaki uygulamanın sürümüyle karşılaştırıp "yeni sürüm var" der
$mf = [IO.File]::ReadAllText("$here\AndroidManifest.xml")
$code = [int]([regex]::Match($mf, 'versionCode="(\d+)"').Groups[1].Value); $vname = [regex]::Match($mf, 'versionName="([^"]+)"').Groups[1].Value
[IO.File]::WriteAllText((Join-Path $here '..\web\Anchorbox.apk.json'), (@{code = $code; name = $vname} | ConvertTo-Json -Compress))
$len = (Get-Item "$out\Anchorbox.apk").Length
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Write-Host ("Tamam: Anchorbox.apk ({0:N0} KB)" -f ($len / 1KB))
