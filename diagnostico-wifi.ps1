# Diagnostico de Wi-Fi - so le informacoes, nao altera nada.
# Como usar: clique com o botao direito > "Executar com o PowerShell".
# O resultado vai para a Area de Trabalho: diagnostico-wifi.txt

$out = Join-Path ([Environment]::GetFolderPath('Desktop')) 'diagnostico-wifi.txt'
function Sec($t) { "`n===== $t =====" | Tee-Object -FilePath $out -Append }
function Run($t, [scriptblock]$b) { Sec $t; (& $b | Out-String) | Tee-Object -FilePath $out -Append }

"Diagnostico gerado em $(Get-Date)" | Set-Content $out

Run 'CONEXAO WI-FI ATUAL (sinal, canal, banda, velocidade)' { netsh wlan show interfaces }
Run 'REDES VIZINHAS E CANAIS (interferencia)' { netsh wlan show networks mode=bssid }
Run 'DRIVER DA PLACA WI-FI' { netsh wlan show drivers | Select-String 'Driver|Fornecedor|Vendor|Vers|Tipos de r|Radio types' }

$gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).NextHop
Run 'ENDERECO DO ROTEADOR (gateway) E DNS' { "Gateway: $gw"; Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object ServerAddresses }

function PingStats($h) {
  $r = Test-Connection $h -Count 30 -ErrorAction SilentlyContinue
  $ok = @($r).Count
  if ($ok -gt 0) {
    $t = $r | ForEach-Object { if ($_.PSObject.Properties['Latency']) { $_.Latency } else { $_.ResponseTime } }
    $m = $t | Measure-Object -Average -Maximum -Minimum
    "{0}: perda {1}%  media {2:N0} ms  min {3} ms  max {4} ms" -f $h, [math]::Round((30-$ok)/30*100), $m.Average, $m.Minimum, $m.Maximum
  } else { "${h}: sem resposta (100% de perda)" }
}
Run 'PING: ROTEADOR x INTERNET (30 pacotes cada)' { if ($gw) { PingStats $gw }; PingStats '8.8.8.8'; PingStats '1.1.1.1' }

Run 'TEMPO DE RESPOSTA DO DNS' {
  foreach ($d in 'google.com','youtube.com','netflix.com') {
    $s = Measure-Command { Resolve-DnsName $d -ErrorAction SilentlyContinue | Out-Null }
    "{0}: {1:N0} ms" -f $d, $s.TotalMilliseconds
  }
}

Run 'QUEDAS DE CONEXAO NOS ULTIMOS 7 DIAS' {
  Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-WLAN-AutoConfig/Operational'; Id=8003; StartTime=(Get-Date).AddDays(-7)} -ErrorAction SilentlyContinue |
    Select-Object -First 30 TimeCreated, Message | Format-Table -Wrap
}

Sec 'RELATORIO COMPLETO DO WINDOWS'
netsh wlan show wlanreport | Out-Null
"Relatorio HTML: C:\ProgramData\Microsoft\Windows\WlanReport\wlan-report-latest.html (precisa de admin)" | Tee-Object -FilePath $out -Append

"`nPronto! Arquivo salvo em: $out" | Write-Host -ForegroundColor Green
Read-Host 'Pressione Enter para fechar'
