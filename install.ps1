# Open Pet Alert installer for Windows 10 and 11. No admin rights needed.
#   install:    irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install.ps1 | iex
#   uninstall:  $env:OPA_ACTION='uninstall'; irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install.ps1 | iex
# Everything is inside a function, so a download cut short runs nothing.

function Install-OpenPetAlert {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $version = '2.7.0'
  $appUrl = if ($env:OPA_APP_URL) { $env:OPA_APP_URL } else { 'https://github.com/champix/open-pet-alert/archive/refs/heads/main.zip' }
  $root = if ($env:OPA_HOME) { $env:OPA_HOME } elseif ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'open-pet-alert' } else { throw 'LOCALAPPDATA is not set.' }
  $close = $false
  $launcher = Join-Path $root 'open-pet-alert.cmd'

  function Stop-Ours {
    # A running copy would lock the files we are about to replace: the app itself, and the OpenCode it started.
    foreach ($try in 1..20) {
      $ours = @(Get-CimInstance Win32_Process -Filter "Name='opencode.exe'" | Where-Object {
        ($_.CommandLine -and $_.CommandLine.Contains((Join-Path $root 'app'))) -or $_.ExecutablePath -eq (Join-Path $root 'bin\opencode.exe') })
      if (-not $ours) { break }
      $ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
      Start-Sleep -Milliseconds 500
    }
  }
  # Works with OpenCode 2, which must also be able to run our own code.
  function Test-OpenCode($exe) {
    # Its folders are redirected, so that nothing is left behind in the user's profile.
    $old = $env:BUN_BE_BUN
    $xdg = 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'
    $before = $xdg | ForEach-Object { [Environment]::GetEnvironmentVariable($_) }
    try {
      $xdg | ForEach-Object { [Environment]::SetEnvironmentVariable($_, (Join-Path $tmp 'h')) }
      if ((& $exe --version 2>$null | Out-String) -notmatch '(^|v)2\.') { return $false }
      $env:BUN_BE_BUN = '1'
      return ((& $exe -e 'console.log(777)' 2>$null | Out-String).Trim() -eq '777')
    } catch { return $false } finally {
      $env:BUN_BE_BUN = $old
      0..3 | ForEach-Object { [Environment]::SetEnvironmentVariable($xdg[$_], $before[$_]) }
    }
  }

  if ($env:OPA_ACTION -eq 'uninstall') {
    if (-not (Test-Path $launcher)) { throw 'Open Pet Alert is not installed.' }
    & $launcher uninstall
    Stop-Ours
    foreach ($part in 'app', 'bin', 'opencode', 'alike', 'data', 'open-pet-alert.cmd') {
      $p = Join-Path $root $part
      if (Test-Path $p) { Remove-Item $p -Recurse -Force }
    }
    if (-not (Get-ChildItem $root -Force)) { Remove-Item $root }
    'Open Pet Alert is uninstalled.'
    return
  }

  # Some remote tools run as Windows itself: that account has no Start menu and no screen, nobody would see the app.
  if ([Security.Principal.WindowsIdentity]::GetCurrent().IsSystem) {
    throw 'This terminal runs as the Windows system account, not as a person. Nothing was installed. Open PowerShell on the computer itself, with the account of the person who will use Open Pet Alert, and run the same command there.'
  }
  if (-not [Environment]::GetFolderPath('Programs')) { throw 'This Windows account has no Start menu. Nothing was installed. Please run the same command in PowerShell on the computer itself.' }
  # Session 0 has no screen: this is a remote terminal.
  $remote = (Get-Process -Id $PID).SessionId -eq 0

  $cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  switch ($cpu) {
    'AMD64' { $name = 'windows-x64-baseline'; $sum = '1f908035437f885563af1c1613b9f23d6bb88b10ce758acf3b1bc6666700b469' }
    'ARM64' { $name = 'windows-arm64'; $sum = '72c504b5b96a5bb300c0603dd97d223ebd289a9f48e38c0cd08755eca74b1b71' }
    default { throw "This processor is not supported: $cpu" }
  }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('opa-' + [guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory $tmp, $root -Force)
  try {
    # npm installs opencode as a script, so only real .exe files are considered.
    $candidates = @(Get-Command opencode.exe -CommandType Application -ErrorAction SilentlyContinue | ForEach-Object Source)
    $candidates += (Join-Path $env:USERPROFILE '.opencode\bin\opencode.exe'), (Join-Path $root 'bin\opencode.exe')
    $opencode = $candidates | Where-Object { (Test-Path $_) -and (Test-OpenCode $_) } | Select-Object -First 1
    if ($opencode) { "Using OpenCode already on this computer: $opencode" }
    else {
      "Downloading OpenCode $version (about 130 MB)..."
      $zip = Join-Path $tmp 'oc.zip'
      Invoke-WebRequest "https://github.com/anomalyco/opencode/releases/download/v$version/opencode-$name.zip" -OutFile $zip -UseBasicParsing
      if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $sum) { throw 'The OpenCode download is damaged. Please try again.' }
      Expand-Archive $zip (Join-Path $tmp 'x') -Force
      $exe = Get-ChildItem (Join-Path $tmp 'x') -Recurse -Filter opencode.exe | Select-Object -First 1
      if (-not $exe) { throw 'Unexpected OpenCode archive.' }
      Stop-Ours
      [void](New-Item -ItemType Directory (Join-Path $root 'bin') -Force)
      $opencode = Join-Path $root 'bin\opencode.exe'
      Move-Item $exe.FullName $opencode -Force
      if (-not (Test-OpenCode $opencode)) { throw 'OpenCode does not run on this computer.' }
    }

    'Installing Open Pet Alert...'
    Invoke-WebRequest $appUrl -OutFile (Join-Path $tmp 'app.zip') -UseBasicParsing
    Expand-Archive (Join-Path $tmp 'app.zip') (Join-Path $tmp 'a') -Force
    $app = Get-ChildItem (Join-Path $tmp 'a') -Directory | Select-Object -First 1
    if (-not $app -or -not (Test-Path (Join-Path $app.FullName 'src\main.js'))) { throw 'Unexpected Open Pet Alert archive.' }
    'Setting up...'
    Stop-Ours
    $dest = Join-Path $root 'app'
    if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
    Move-Item $app.FullName $dest

    $old = $env:BUN_BE_BUN
    try {
      $env:BUN_BE_BUN = '1'
      $env:BUN_RUNTIME_TRANSPILER_CACHE_PATH = '0'
      & $opencode (Join-Path $dest 'src\main.js') install
      if ($LASTEXITCODE) { throw 'The automatic check could not be set up.' }
    } finally { $env:BUN_BE_BUN = $old; $env:BUN_RUNTIME_TRANSPILER_CACHE_PATH = $null }
    "Installed in $root"
    if ($remote -and -not $env:OPA_NO_OPEN) {
      "This is a remote terminal, so no browser can open here. On the computer itself, log in as $env:USERNAME and use `"Open Pet Alert`" in the Start menu."
    } elseif (-not $env:OPA_NO_OPEN) {
      $portFile = Join-Path $root 'data\server.json'
      Remove-Item $portFile -ErrorAction SilentlyContinue
      Start-Process "$env:SystemRoot\System32\conhost.exe" "--headless cmd.exe /d /c `"`"$launcher`" ui`"" -WindowStyle Hidden
      'Your browser is opening. Next time, use "Open Pet Alert" in the Start menu.'
      # Close this window, but only once the page really answers.
      foreach ($i in 1..40) {
        Start-Sleep -Milliseconds 500
        $client = New-Object Net.Sockets.TcpClient
        try {
          $client.Connect('127.0.0.1', (Get-Content $portFile -Raw -ErrorAction Stop | ConvertFrom-Json).port)
          $close = $true
          break
        } catch { } finally { $client.Dispose() }
      }
      if (-not $close) { 'The page did not open. Please try "Open Pet Alert" in the Start menu.' }
    }
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  if ($close -and $Host.Name -eq 'ConsoleHost') {
    'This window closes in 3 seconds.'
    Start-Sleep 3
    exit
  }
}

Install-OpenPetAlert
