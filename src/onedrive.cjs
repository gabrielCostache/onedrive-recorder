// Talks to the OneDrive client already signed in on this PC, through Windows Explorer's own file
// properties and "Copy Link" verb. Works with personal accounts; no API, token or app registration.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const LINK = /^https:\/\/(1drv\.ms|onedrive\.live\.com|[\w-]+\.sharepoint\.com)\//i;
const isLink = text => LINK.test(String(text).trim());

function isInside(root, file) {
  const relative = path.relative(path.resolve(root), path.resolve(file));
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}
// Personal account only: the macOS client names its folder OneDrive-Personal; work accounts use OneDrive-<organisation>.
function macPersonalFolder(home = os.homedir()) {
  return [path.join(home, 'Library', 'CloudStorage', 'OneDrive-Personal'), path.join(home, 'OneDrive')]
    .find(folder => { try { return fs.statSync(folder).isDirectory(); } catch { return false; } }) || '';
}
function detectPersonalFolder() {
  if (process.platform === 'darwin') return macPersonalFolder();
  if (process.platform !== 'win32') return '';
  const candidates = [];
  try {
    const output = execFileSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\OneDrive\\Accounts\\Personal', '/v', 'UserFolder'],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    candidates.push(output.match(/REG_SZ\s+(.+?)\s*$/m)?.[1]);
  } catch {}
  candidates.push(process.env.OneDriveConsumer);
  return candidates.find(folder => folder && fs.existsSync(folder)) || '';
}
let roots = [];
function isManaged(file) {
  if (process.platform !== 'win32') return false;
  if (!roots.length) roots = [detectPersonalFolder(), process.env.OneDriveCommercial].filter(Boolean);
  return roots.some(root => isInside(root, file));
}

// The path travels through the environment, so it is never parsed as PowerShell.
function powershell(script, file, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, env: { ...process.env, RECORDER_FILE: file }, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    const timer = setTimeout(() => child.kill(), timeout);
    const kill = () => child.kill();
    process.once('exit', kill);
    const done = () => { clearTimeout(timer); process.removeListener('exit', kill); };
    child.stdout.on('data', data => output += data);
    child.on('error', error => { done(); reject(error); });
    child.on('close', () => { done(); resolve(output.trim()); });
  });
}
const OPEN = `
$shell = New-Object -ComObject Shell.Application
$folder = $shell.NameSpace([IO.Path]::GetDirectoryName($env:RECORDER_FILE))
function Get-Recording { $folder.ParseName([IO.Path]::GetFileName($env:RECORDER_FILE)) }
`;
// Bit 8 of FilePlaceholderStatus = the file exists in the cloud. Files enter the folder complete, so this means uploaded.
async function waitUntilSynced(file, seconds) {
  const output = await powershell(OPEN + `
$clock = [Diagnostics.Stopwatch]::StartNew()
do {
  if (-not [IO.File]::Exists($env:RECORDER_FILE)) { 'missing'; exit }
  $item = Get-Recording
  if ($item -and ([int]$item.ExtendedProperty('System.FilePlaceholderStatus') -band 8)) { 'synced'; exit }
  Start-Sleep -Milliseconds $(if ($clock.Elapsed.TotalSeconds -lt 60) { 800 } else { 5000 })
} while ($clock.Elapsed.TotalSeconds -lt ${Number(seconds)})
'pending'`, file, (seconds + 20) * 1000);
  return output === 'synced';
}
// Invokes OneDrive's "Copy Link"; OneDrive puts the link on the clipboard a few seconds later.
async function copyLink(file, clipboard) {
  const before = await clipboard.readText(); // asynchronous since Electron 44
  const hadLink = isLink(before);
  if (hadLink) await clipboard.clear(); // otherwise the same link copied again would look unchanged
  let invoked, settled = false;
  powershell(OPEN + `
Add-Type -AssemblyName System.Windows.Forms
$names = 'copy link', 'copiere link', 'copiați link', 'copiați linkul', 'copiază linkul', 'copiere legătură', 'copiați legătura'
$verb = @((Get-Recording).Verbs() | Where-Object { $names -contains ($_.Name -replace '&', '').Trim().ToLower() })[0]
if (-not $verb) { 'no-verb'; exit }
$verb.DoIt()
$clock = [Diagnostics.Stopwatch]::StartNew()
while ($clock.Elapsed.TotalSeconds -lt 40) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100 }
'done'`, file, 60000).then(output => { invoked = output; }, () => {}).finally(() => { settled = true; });
  while (true) {
    const text = (await clipboard.readText()).trim();
    if (isLink(text) && (hadLink || text !== before.trim())) return text;
    if (settled) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (hadLink && !await clipboard.readText()) await clipboard.writeText(before);
  throw new Error(invoked === 'no-verb'
    ? 'Comanda „Copy Link” nu este disponibilă. Verifică dacă OneDrive rulează și ești autentificat.'
    : 'OneDrive nu a returnat un link. Verifică dacă OneDrive rulează și există internet, apoi reîncearcă.');
}
module.exports = { isLink, isInside, macPersonalFolder, detectPersonalFolder, isManaged, waitUntilSynced, copyLink };
