$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$buffer = [System.IO.MemoryStream]::new()
try {
  $voice.SetOutputToWaveStream($buffer)
  $voice.Speak('The team will meet on Monday morning. Please send the meeting notes before Friday.')
  $voice.SetOutputToNull()
  [Convert]::ToBase64String($buffer.ToArray())
} finally {
  $voice.Dispose()
  $buffer.Dispose()
}
