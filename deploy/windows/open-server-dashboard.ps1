# Open the Oracle server's dashboard on this laptop through an SSH tunnel.
# The server's address is read from the TRADING_SERVER_IP setting on this PC (set it once: see docs/runbook.md section 4).
# The dashboard on the server listens only on the server itself (127.0.0.1:8787); the tunnel forwards
# http://127.0.0.1:8788 on this laptop to it. Nothing is opened to the internet.
#
# Run:   powershell -ExecutionPolicy Bypass -File deploy\windows\open-server-dashboard.ps1
# Stop:  close the "Trading Agent tunnel" window (or press Ctrl+C in it).

param(
    [string]$Server = $env:TRADING_SERVER_IP,
    [string]$User = "ubuntu",
    [string]$Key = "$HOME\.ssh\oracle_agent",
    [int]$LocalPort = 8788
)

# The server's address is kept on this PC (an environment variable), not in this file. Stop with a plain sentence if it is missing.
$parsed = $null
if ([string]::IsNullOrWhiteSpace($Server) -or $Server.Trim() -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or -not [System.Net.IPAddress]::TryParse($Server.Trim(), [ref]$parsed) -or $parsed.AddressFamily -ne 'InterNetwork') {
    Write-Host 'The server address is not set on this PC, or it is not a valid address (four numbers with dots, like 203.0.113.10). Set it once by running:  setx TRADING_SERVER_IP "your server address"  then close this window, open a new PowerShell window and run this script again.' -ForegroundColor Red
    Read-Host "Press Enter to close"   # started from a shortcut the window would vanish before the sentence can be read
    exit 1
}
$Server = $Server.Trim()

if (-not (Test-Path $Key)) { Write-Host "SSH key not found: $Key" -ForegroundColor Red; Read-Host "Press Enter to close"; exit 1 }

# Reuse a tunnel that is already running.
$busy = Get-NetTCPConnection -LocalPort $LocalPort -State Listen -ErrorAction SilentlyContinue
if (-not $busy) {
    $sshArgs = "-i `"$Key`" -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -L ${LocalPort}:127.0.0.1:8787 $User@$Server"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$Host.UI.RawUI.WindowTitle='Trading Agent tunnel'; ssh $sshArgs"
    # Wait up to 15 s for the tunnel to come up.
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        if (Get-NetTCPConnection -LocalPort $LocalPort -State Listen -ErrorAction SilentlyContinue) { break }
    }
}

Start-Process "http://127.0.0.1:$LocalPort/"
