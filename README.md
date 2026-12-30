# Void

A private browser for Windows that forgets everything when you close it.

Vibe coded for fun.

![The Void new tab page](screenshot.png)

## What it does

- **Keeps nothing.** History, cookies and cache stay in memory and are gone when you close it. Files you download are kept.
- **Blocks ads and trackers**, using [Ghostery's blocker](https://github.com/ghostery/adblocker).
- **Asks for a password** when it opens, and can lock itself when you are away.
- **Panic key.** `Ctrl+Shift+Q` closes and wipes everything, from any app. You can choose a different key.
- **One-click VPN through [Psiphon](https://psiphon3.com).** If the connection drops, browsing is blocked until it is back or you turn the VPN off.
- **Settings** for the search engine, quick links, panic key, VPN, ad blocker and colours.

## Install

1. Download the ZIP from [Releases](../../releases/latest) and unzip it.
2. Open `Void.exe` and choose a password.

Windows may warn about an unknown publisher, because the program is not signed. You can compare the ZIP's SHA-256 with the one on the release page, or build it yourself.

The VPN button needs Psiphon, a separate free program. Void offers to download it or find it the first time you click the button.

## What it does not do

Void is private, not anonymous.

- Websites you sign in to still know who you are.
- With the VPN off, your internet provider can see which sites you visit.
- Windows can keep small traces, such as a record that the program was run.
- The password stops people opening the browser. It is not encryption, and deleting the settings file resets it.
- Camera, microphone and location are always refused, so video calls do not work.

If your safety depends on not being identified, use [Tor Browser](https://www.torproject.org).

## What it saves and sends

- Saved in `%APPDATA%\void-browser`: a hash of your password, your settings and quick links, where Psiphon is, and the ad blocker's lists.
- Void downloads new blocking lists about once a week, and asks GitHub for the latest version number each time you open it. Neither includes anything about you beyond what any web request shows, such as your IP address.

## Updates

Void does not update itself. It tells you on the new tab page when a new version is out. Please install updates, because old browser versions are not safe.

## Build it yourself

You need Windows and either [Node.js](https://nodejs.org) or [Bun](https://bun.sh).

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
```

The result is in `dist`.

## Licence

Created by Noor Butt. [MIT](LICENSE). Void includes other free software, listed in [THIRD-PARTY.md](THIRD-PARTY.md). It is not connected to Psiphon, Ghostery or DuckDuckGo.
