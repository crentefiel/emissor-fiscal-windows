$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot
try {
    $cscCandidates = @(
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
    )
    $csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $csc) {
        throw 'Compilador csc.exe (.NET Framework 4.x) não encontrado neste Windows.'
    }

    Write-Host "Compilando com: $csc"

    New-Item -ItemType Directory -Path 'bin' -Force | Out-Null

    Write-Host 'Compilando bin\FiscalBridge.exe...'
    & $csc /nologo /optimize+ /target:exe /out:bin\FiscalBridge.exe `
        /r:System.Core.dll `
        /r:System.Security.dll `
        /r:System.Web.Extensions.dll `
        /r:System.Windows.Forms.dll `
        /r:System.Drawing.dll `
        /r:System.Xml.dll `
        native\FiscalBridge.cs
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao compilar FiscalBridge.exe (exit $LASTEXITCODE)."
    }

    Write-Host 'Compilando EmissorFiscal.exe...'
    & $csc /nologo /optimize+ /target:winexe /win32icon:bin\app.ico /out:EmissorFiscal.exe `
        /r:System.Windows.Forms.dll `
        native\EmissorLauncher.cs
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao compilar EmissorFiscal.exe (exit $LASTEXITCODE)."
    }

    foreach ($exe in @('bin\FiscalBridge.exe', 'EmissorFiscal.exe')) {
        if (-not (Test-Path $exe)) {
            throw "Executável não foi gerado: $exe"
        }
        $fullPath = (Resolve-Path $exe).Path
        $vi = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($fullPath)
        Write-Host ("OK: {0} | ProductName={1} | FileVersion={2}" -f $exe, $vi.ProductName, $vi.FileVersion)
        if ($vi.ProductName -ne 'Emissor Fiscal Windows') {
            throw "ProductName inesperado em ${exe}: $($vi.ProductName)"
        }
    }
} finally {
    Pop-Location
}
