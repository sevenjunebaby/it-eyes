# Run as Administrator on the IT EYES server PC.
# Opens the IT EYES port for the local subnet only. Everything else stays blocked by Windows Firewall.
param([int]$Port = 8443)
$name = "IT EYES Server (TCP $Port, LAN only)"
Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP -LocalPort $Port `
  -RemoteAddress LocalSubnet -Profile Domain,Private -Action Allow | Out-Null
Write-Host "Firewall rule created: $name"
Write-Host "Make sure the server's network is set to 'Private' or 'Domain' (not 'Public')."
