# A creature's bake on the render PC, unattended: render what views are missing, pack, train. -subject puff, roller, strider or highwalker.
# Every step leaves out what is done, so it may be started again any time (a power cut, a reboot).
#   powershell -NoProfile -ExecutionPolicy Bypass -File pc_queue.ps1 [-views 1000] [-steps 14000]
# (christmasxp roller, 2026-12-03, on the 5080: 1000 views in 20 minutes, trained in 13)
param([string]$subject = 'puff', [int]$views = 1000, [int]$steps = 14000)
$d = (Resolve-Path "$HOME\renders\burrow_$subject").Path
Set-Location $d
$b = 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe'
$py = "$HOME\renders\cocoon_hero\py\env\Scripts\python.exe"      # the cocoon bake's environment: torch (CUDA), OpenEXR, numpy
$env:PYTHONUTF8 = '1'; $env:WORKERS = '6'; $env:LIMIT_GB = '13'; $env:SUBJECT = $subject
function Say($t) { "$(Get-Date -Format HH:mm:ss) $t" | Out-File -Append -Encoding utf8 pipe.txt }
# awake while this runs (it ends with it)
$sig = '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint e);'
$p = Add-Type -MemberDefinition $sig -Name P -Namespace W -PassThru
[void]$p::SetThreadExecutionState([uint32]'0x80000001')
# only this work's own renders are waited for; nobody else's Blender is touched
function Mine { @(Get-CimInstance Win32_Process -Filter "Name='blender.exe'" | Where { $_.CommandLine -match 'render_puff.py' }).Count }
# a view is there if it was rendered here or came packed from the Mac
function Have { $h = @{}; Get-ChildItem "data/$subject/*.exr", "data/${subject}_pack/????.npz" -ErrorAction SilentlyContinue | % { $h[[int]$_.BaseName] = 1 }; $h }
Say "queue started: $views views, $steps steps"
while ((Mine) -gt 0) { Start-Sleep 20 }
for ($k = 0; $k -lt 12; $k++) {
  $there = Have
  $missing = @(0..($views - 1) | Where { -not $there[$_] })
  if ($missing.Count -eq 0) { break }
  Say "views missing: $($missing.Count)"
  # render_puff.py leaves out a view whose .exr is there; views that came packed have none, so start after them
  $from = $missing[0]
  $before = $missing.Count
  & $b -b -P render_puff.py -- data --views $views --from $from *> "log_render_$k.txt"
  $now = Have
  if (@(0..($views - 1) | Where { -not $now[$_] }).Count -eq $before) { Say 'no progress; again in 2 min'; Start-Sleep 120 }
}
Say ("views there: " + (Have).Count)
& $py train_hero.py pack *> pack.txt; Say ("packed: " + (Get-Content pack.txt -Tail 1))
for ($k = 0; $k -lt 15; $k++) {
  if (@(Select-String -Path train.txt -Pattern '^TRAINED' -ErrorAction SilentlyContinue).Count -gt 0) { break }
  cmd /c "`"$py`" -u train_hero.py --steps $steps --hidden 48 >> train.txt 2>&1"
  if (@(Select-String -Path train.txt -Pattern '^TRAINED' -ErrorAction SilentlyContinue).Count -gt 0) { break }
  Say ("training stopped (" + (Get-Content train.txt -Tail 1) + "); again in 2 min"); Start-Sleep 120
}
Say ("BAKED " + (Get-Content train.txt -Tail 3 | Select-Object -First 1))
