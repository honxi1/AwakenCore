$ErrorActionPreference = 'Stop'

$testsDir = $PSScriptRoot
$coreDir = Split-Path $testsDir -Parent
$incDir = Join-Path $coreDir 'include'
$thirdDir = Join-Path $coreDir 'third_party'
$buildDir = Join-Path $testsDir 'build'
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

# Locate MSVC cl.exe
$vcvars = $null
foreach ($vsRoot in @('C:\Program Files\Microsoft Visual Studio', 'C:\Program Files (x86)\Microsoft Visual Studio')) {
  if (-not (Test-Path $vsRoot)) { continue }
  $hit = Get-ChildItem -Path (Join-Path $vsRoot '*\*\VC\Auxiliary\Build\vcvars64.bat') -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ($hit) { $vcvars = $hit.FullName; break }
}
if (-not $vcvars) { throw 'Visual Studio 2022/BuildTools C++ x64 toolchain not found.' }
$vcRoot = Split-Path (Split-Path (Split-Path $vcvars -Parent) -Parent) -Parent
$vcVer = (Get-Content (Join-Path $vcRoot 'Auxiliary\Build\Microsoft.VCToolsVersion.default.txt') -Raw).Trim()
$vcTools = Join-Path $vcRoot ('Tools\MSVC\' + $vcVer)
$cl = Join-Path $vcTools 'bin\Hostx64\x64\cl.exe'

# Build against the host toolchain only.
$sdkRoot = 'C:\Program Files (x86)\Windows Kits\10'
$sdkVerDir = Get-ChildItem (Join-Path $sdkRoot 'Include') -Directory -ErrorAction SilentlyContinue |
  Where-Object { (Test-Path (Join-Path $_.FullName 'um\Windows.h')) -and (Test-Path (Join-Path $sdkRoot ('Lib\' + $_.Name + '\um\x64\kernel32.lib'))) } |
  Sort-Object Name -Descending | Select-Object -First 1
if (-not $sdkVerDir) { throw 'Windows SDK not found.' }
$sdkLibUm = Join-Path $sdkRoot ('Lib\' + $sdkVerDir.Name + '\um\x64')
$sdkLibUcrt = Join-Path $sdkRoot ('Lib\' + $sdkVerDir.Name + '\ucrt\x64')

$env:INCLUDE = (Join-Path $vcTools 'include') + ';' +
  (Join-Path $sdkVerDir.FullName 'um') + ';' +
  (Join-Path $sdkVerDir.FullName 'shared') + ';' +
  (Join-Path $sdkVerDir.FullName 'ucrt')
$env:LIB = (Join-Path $vcTools 'lib\x64') + ';' + $sdkLibUm + ';' + $sdkLibUcrt

$tests = @('test_quat_math', 'test_desktop_hands', 'test_grab_projection', 'test_grab_stream')
foreach ($name in $tests) {
  $src = Join-Path $testsDir "$name.cpp"
  $exe = Join-Path $buildDir "$name.exe"
  $obj = Join-Path $buildDir "$name.obj"
  & $cl /nologo /std:c++17 /O2 /MD /EHsc /utf-8 /DWIN32_LEAN_AND_MEAN /DNOMINMAX `
    /I "$incDir" /I "$thirdDir" /Fo:"$obj" "$src" /Fe:"$exe" /link
  if ($LASTEXITCODE -ne 0) { throw "Compile failed: $name" }
  & $exe
  if ($LASTEXITCODE -ne 0) { throw "Test failed: $name (exit $LASTEXITCODE)" }
}
Write-Host "ALL_CPP_CORE_TESTS_PASS ($($tests.Count) suites)"
