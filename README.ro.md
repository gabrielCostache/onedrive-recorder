# OneDrive Recorder · 0.4

**[Descarcă](https://github.com/gabrielCostache/onedrive-recorder/releases/latest)** `.exe`-ul pentru Windows sau `-mac.zip`-ul pentru macOS, ambele portabile, fără instalare.

### Pe Mac

1. Descarcă `OneDrive-Recorder-…-mac.zip` și deschide-l: apare **OneDrive Recorder.app** (Apple Silicon și Intel). Mută-l în Applications sau oriunde.
2. Prima dată macOS îl blochează, pentru că aplicația nu e notarizată de Apple. Deschide **System Settings → Privacy & Security**, derulează în jos și apasă **Open Anyway**, apoi confirmă.
3. Permite **Screen & System Audio Recording**, apoi închide și redeschide aplicația. Camera și microfonul sunt cerute la prima folosire.

Cu aplicația OneDrive pentru Mac autentificată pe un cont personal, Recorder găsește `~/Library/CloudStorage/OneDrive-Personal` și salvează într-un folder `OneDrive Recorder`. Pentru link: click dreapta pe fișier în Finder → **Share** din OneDrive. Linkul dintr-un click e deocamdată doar pe Windows. După o actualizare, macOS poate cere din nou permisiunile.

Versiunea pentru Mac a fost testată doar pe mașinile macOS ale GitHub, nu încă pe un Mac folosit zilnic. Pe macOS 15 și mai nou, bara de control poate apărea în înregistrare.

Aplicație desktop pentru capturarea ecranului, a camerei și a microfonului, cu salvare în OneDrive. Camera plutitoare poate fi cerc, pătrat sau liberă, redimensionabilă, cu fundal normal, blur sau eliminat (procesare locală). Nu cere cont Microsoft în aplicație, Client ID sau Microsoft Graph.

## Cum funcționează

1. Instalează și configurează aplicația OneDrive oficială pe calculator. Autentificarea se face în OneDrive, în afara Recorder.
2. La prima pornire pe Windows, aplicația găsește OneDrive-ul personal și creează folderul `OneDrive Recorder`. Altfel, alege folderul sincronizat.
3. Alege ecran + cameră, doar ecran sau doar cameră și pornește. La ecran întreg ai halou (`Alt+Shift+1`), reflector (`2`), zonă (`3`), marker (`4`) și curățare (`0`).
4. La oprire, fișierul WebM este finalizat și salvat direct în folderul selectat. Numele este curățat pentru Windows/macOS/Linux și include o parte unică pentru a evita suprascrierile.
5. **Copiază link** așteaptă încărcarea și folosește comanda Copy Link a clientului OneDrive. De regulă, oricine are linkul poate vedea clipul. Pe macOS/Linux se selectează fișierul.

Starea încărcării și linkul vin de la clientul OneDrive pentru Windows, cu meniul în engleză sau română.

## Păstrarea configurării

Folderul ales și istoricul Recorder sunt păstrate în profilul Windows al utilizatorului, în `%APPDATA%\OneDrive Recorder`. Aceste date rămân acolo dacă muți sau redenumești fișierul `.exe`; nu muta și nu șterge folderul de date dacă vrei să păstrezi istoricul.

Recorder păstrează calea exactă a folderului video. Dacă redenumești sau muți acel folder în Explorer, alege din nou folderul cu butonul **Folder OneDrive**. Dacă vechiul folder nu mai există și clipurile sunt în folderul nou, Recorder le reconectează în istoric după numele unic al fișierului. Dacă nu au fost mutate și clipurile, istoricul rămâne, dar fișierele respective vor fi raportate ca indisponibile.

## Dezvoltare

Necesită Node.js 24 și npm:

```sh
npm ci
npm run check
npm test
npm run test:desktop
npm start
```

Testul desktop folosește Electron real și un flux video sintetic, cu folder temporar. Nu accesează un cont Microsoft real și nu validează sincronizarea OneDrive ori generarea reală a linkului.

Build pentru un singur executabil Windows portabil:

```sh
npm run dist -- --win --x64 --publish never
```

Rezultatul este `dist/OneDrive-Recorder-0.4.3-portable.exe`. Nu este semnat, deci SmartScreen avertizează la prima pornire.

Build-uri opționale pentru celelalte platforme:

```sh
npm run dist -- --mac --publish never
npm run dist -- --linux --x64 --publish never
```

Folosește runner-ele native pentru fiecare sistem de operare. Semnarea Windows și semnarea/notarizarea macOS nu sunt configurate. Workflowul GitHub Actions poate construi instalatoarele fără secrete sau variabile Client ID.

## Fișiere și recuperare

Înregistrările se scriu în profilul aplicației și se mută în folderul OneDrive după finalizare, ca să nu se încarce fișiere incomplete.

Dacă folderul dispare, devine read-only sau discul rămâne fără spațiu, Recorder afișează o eroare și păstrează fișierul parțial când sistemul permite. O înregistrare întreruptă poate să nu fie redabilă.

Folderul ales trebuie să fie sincronizat de OneDrive; un folder obișnuit păstrează clipurile doar local. Pe Linux este necesar un client de sincronizare separat.

## Limite curente

- Formatul este WebM. Playerul web OneDrive îl redă.
- Highlight-ul funcționează la ecran întreg, nu la o singură fereastră. Decuparea poate lăsa urme pe fundaluri aglomerate.
- Captura reală a ecranului și microfonului, clipurile lungi și permisiunile sistemului trebuie validate pe fiecare platformă înainte de distribuirea largă.
- Nu sunt incluse sunetul sistemului, editarea clipurilor, transcrierea sau auto-update.
