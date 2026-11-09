# scripts/render/synthesize_narration.ps1
# Storyboard-driven local Windows SAPI fallback speech synthesizer
param(
    [string]$Storyboard,
    [string]$OutputDir = "validation_run\narration"
)

if (-not $Storyboard) {
    Write-Error "Error (MISSING_STORYBOARD): Parameter -Storyboard <path_to_storyboard.json> is required."
    exit 2
}

if (-not (Test-Path $Storyboard)) {
    Write-Error "Error (STORYBOARD_NOT_FOUND): Storyboard file not found: '$Storyboard'"
    exit 3
}

$content = Get-Content -Raw -Path $Storyboard
$sb = $content | ConvertFrom-Json

if (-not $sb.scenes -or $sb.scenes.Count -eq 0) {
    Write-Error "Error (EMPTY_SCENES): Storyboard contains no scenes."
    exit 3
}

Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer

$voices = $s.GetInstalledVoices() | Where-Object { $_.Enabled }
$zira = $voices | Where-Object { $_.VoiceInfo.Name -like "*Zira*" } | Select-Object -First 1

if ($zira) {
    $s.SelectVoice($zira.VoiceInfo.Name)
}

$s.Rate = 2

New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

$results = @()

foreach ($scene in $sb.scenes) {
    $sceneId = $scene.id
    if (-not $scene.creative_proposal -or -not $scene.creative_proposal.voiceover_suggestion) {
        Write-Error "Error (MISSING_VOICEOVER): Scene '$sceneId' is missing creative_proposal.voiceover_suggestion. Provide voiceover text or render with --no-audio."
        exit 3
    }
    $text = $scene.creative_proposal.voiceover_suggestion.Trim()
    if ($text.Length -eq 0) {
        Write-Error "Error (EMPTY_VOICEOVER): Scene '$sceneId' has empty voiceover text."
        exit 3
    }

    $target = Join-Path $OutputDir "$sceneId.wav"
    $s.SetOutputToWaveFile($target)
    $s.Speak($text)
    $s.SetOutputToNull()

    $results += [PSCustomObject]@{
        scene_id = $sceneId
        text = $text
        file = $target
    }
    Write-Host "Generated (SAPI): $target ('$text')"
}
