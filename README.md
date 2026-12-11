<p align="center"><img src="docs/anchorbox-banner.png" alt="Anchorbox — offline media & file sharing" width="100%"></p>

# ⚓ Anchorbox

**Offline media, document and file sharing for places without internet** — ships, construction and mining
sites, camps, rural schools, field hospitals, research stations, buses and planes.

One small program runs on a Windows laptop. Everyone nearby connects from a phone, tablet or computer
browser on the same Wi-Fi or hotspot to watch films, play music, open documents and send files to each
other. No installation on phones, no accounts, no cloud, no internet.

*[Türkçe açıklama aşağıda](#türkçe)*

| Laptop | Phone | Transfer |
|---|---|---|
| ![Home](docs/ekran/masaustu-ana.png) | ![Phone](docs/ekran/phone-english.png) | ![Transfer](docs/ekran/telefon-aktar.png) |

## Features

- **Films & series** — resume where you left off, subtitles (.srt), posters, "open in VLC", and one-time
  MP4 conversion (ffmpeg) for files phones can't play (MKV, x265, AC3/DTS).
- **Music & photos** — albums, lock-screen controls, pinch-zoom photo viewer.
- **Documents & tools** — optional separate password; drop in your own offline HTML tools.
- **Transfer** — device-to-device file and text sharing in the browser, like AirDrop/LocalSend but with no
  app. Compatible with the [LocalSend](https://localsend.org) app (protocol v2): phones with LocalSend see the
  laptop as "Anchorbox". Resumable uploads, multi-device send, trusted and blocked devices.
- **Android app** (optional, built in) — notifications even when locked, Share menu, saves files to the
  gallery, downloads films for offline viewing.
- **Clean, Apple-style interface** with **light, dark and night** (dim red, for night shifts) themes that follow the
  device setting; large touch targets, keyboard-friendly, undo for deletions.
- **Board** (announcements), **upload** from phones, **watch-progress sync**, "mark as watched", photo slideshow,
  **Turkish / English** UI (automatic by device language), **USB backup**.
- Single Go binary using only the standard library; runs in the system tray; fixed address
  `http://anchorbox.local:8080` (mDNS) even if the laptop's IP changes.

## Quick start

1. Download `Anchorbox.exe` from [Releases](../../releases) and put it in its own folder.
2. Run `Guvenlik Duvari Izni (bir kez calistir).bat` once as administrator (allows access from the
   local network only).
3. Start `Anchorbox.exe`. It creates `Movies`, `Series`, `Music`, `Photos`, `Books`, `Documents`, `Tools`
   and `Uploads` folders (Turkish names on a Turkish Windows). Put your files in them.
4. Phones on the same Wi-Fi or hotspot scan the QR code shown on the home screen.
5. Android users: open the portal → Menu → **Android app**.

> The program isn't code-signed, so Windows may show "Windows protected your PC" the first time:
> *More info → Run anyway*.

## Build from source

Requirements: [Go 1.24+](https://go.dev/dl/) and [Node.js 24+](https://nodejs.org) (UI build and tests).

```powershell
cd _kaynak
node web_src/build.mjs web/index.html                                   # UI (Turkish + English)
go run ./tools/rsrc -ico app.ico -ver 3.1 -out rsrc_windows_amd64.syso   # exe icon + version info
go build -trimpath -ldflags "-H=windowsgui" -o ../Anchorbox.exe .
node test/calistir.mjs ../Anchorbox.exe                                 # end-to-end tests (needs Chrome)
```

Android app (optional): JDK 17 plus Android SDK `build-tools;34.0.0` and `platforms;android-34` under
`%USERPROFILE%\android-sdk`; `_kaynak\android\derle.ps1` builds, signs and embeds the APK
(no Gradle). Keep the signing key it creates — without it the app can't be updated.

UI text is written in Turkish; the English page is generated at build time from
`_kaynak/web_src/en.json`. Adding a language means adding a similar dictionary.

| Path | Contents |
|---|---|
| `_kaynak/*.go` | Server (Go, standard library only) |
| `_kaynak/web_src` | UI sources; `build.mjs` produces single-file pages, `en.json` English dictionary |
| `_kaynak/android` | Android app (Java, framework only, no Gradle) |
| `_kaynak/test` | End-to-end test suite |
| `_kaynak/tools/rsrc` | Windows icon/version resource generator |

## License

[MIT](LICENSE) © 2026 mikailfırat. QR generator: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)
(Kazuhiko Arase, MIT). LocalSend compatibility follows LocalSend's open
[protocol specification](https://github.com/localsend/protocol); no LocalSend code is included.

---

## Türkçe

**İnternetin olmadığı yerler için çevrimdışı medya, belge ve dosya paylaşımı:** gemi, şantiye, maden, kamp,
köy okulu, sahra hastanesi, araştırma istasyonu, otobüs ve uçak.

Laptopta tek bir program çalışır; aynı Wi-Fi'deki ya da hotspot'taki herkes telefonundan tarayıcıyla bağlanıp
film izler, müzik dinler, belge açar ve birbirine dosya gönderir. Telefonlara kurulum, hesap, bulut ya da
internet gerekmez.

**Özellikler:**
- Filmler/diziler: kaldığın yerden devam, altyazı, afiş, MP4'e dönüştürme.
- Müzik ve fotoğraflar.
- Şifreli belgeler ve araçlar.
- **Aktar:** cihazdan cihaza dosya ve yazı gönderme; LocalSend uyumlu.
- **Android uygulaması:** kilitliyken bildirim, Paylaş menüsü, galeriye kaydetme.
- Açık, koyu ve gece (vardiya için kırmızı tonlu) tema; cihaz ayarını izler. Silmede "Geri al".
- Pano, telefondan yükleme, kaldığın yeri eşitleme, "izlendi" işareti, slayt gösterisi.
- Türkçe/İngilizce arayüz, USB'ye yedekleme.

**Kullanım:**
1. [Sürümler](../../releases) sayfasından `Anchorbox.exe`'yi indir.
2. Güvenlik duvarı `.bat` dosyasını bir kez yönetici olarak çalıştır.
3. Programı aç; Türkçe Windows'ta `Filmler`, `Diziler`, `Müzik`, `Fotoğraflar`, `Kitaplar`, `Belgeler` klasörleri oluşur. Dosyalarını içine koy.
4. Telefonlar ekrandaki QR kodu okutur.

Ayrıntılar için: [NASIL KULLANILIR.txt](NASIL%20KULLANILIR.txt)

**Lisans:** [MIT](LICENSE) © 2026 mikailfırat.
