# Runs a command in its own hidden console and presses Ctrl+C there when a line arrives on stdin.
# The first output line is the process ID. The command's output and exit code are passed through.
param([Parameter(Mandatory)][string]$FileName, [string]$Arguments = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -Namespace Prevue -Name Native -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool FreeConsole();
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool AttachConsole(uint processId);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool GenerateConsoleCtrlEvent(uint controlEvent, uint groupId);
'@

# A parent can leave Ctrl+C switched off, and child processes inherit that. A normal terminal has it on.
[void][Prevue.Native]::SetConsoleCtrlHandler([IntPtr]::Zero, $false)

$start = New-Object System.Diagnostics.ProcessStartInfo $FileName, $Arguments
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$process = [System.Diagnostics.Process]::Start($start)

$stdout = [Console]::OpenStandardOutput()
$line = [Text.Encoding]::ASCII.GetBytes("$($process.Id)`n")
$stdout.Write($line, 0, $line.Length)
$stdout.Flush()
$copies = @(
  $process.StandardOutput.BaseStream.CopyToAsync($stdout, 1024),
  $process.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError(), 1024)
)

# [Console]::In.ReadLineAsync() blocks, which would hide a process that exits on its own.
$request = (New-Object IO.StreamReader ([Console]::OpenStandardInput())).ReadLineAsync()
while (-not $process.WaitForExit(50)) {
  if ($null -ne $request -and $request.IsCompleted) {
    $request = $null
    [void][Prevue.Native]::FreeConsole()
    if (-not [Prevue.Native]::AttachConsole([uint32]$process.Id)) { throw 'The console is not available.' }
    [void][Prevue.Native]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
    if (-not [Prevue.Native]::GenerateConsoleCtrlEvent(0, 0)) { throw 'Ctrl+C could not be sent.' }
    [void][Prevue.Native]::FreeConsole()
  }
}
[void][Threading.Tasks.Task]::WaitAll($copies, 5000)
exit $process.ExitCode
