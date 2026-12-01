param([string]$seq)
Add-Type -AssemblyName System.Windows.Forms
foreach ($k in $seq.Split(',')) {
  switch ($k) {
    'DOWN' { [System.Windows.Forms.SendKeys]::SendWait('{DOWN}') }
    'RIGHT' { [System.Windows.Forms.SendKeys]::SendWait('{RIGHT}') }
    'ENTER' { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
    'ESC' { [System.Windows.Forms.SendKeys]::SendWait('{ESC}') }
  }
  Start-Sleep -Milliseconds 350
}
Write-Output "ok $seq"
