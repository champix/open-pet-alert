# Open Pet Alert

Free, open source help for finding a lost pet. No account, no ads, nothing to pay.

> **Status: early version.** Tested on Linux and Windows 11. The macOS version has not been tested yet: please [report](https://github.com/champix/open-pet-alert/issues) how it goes.

## Install

No admin rights needed. It downloads about 130 MB, unless you already have OpenCode 2.

**Windows**: open PowerShell and paste

```powershell
irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install | iex
```

**Linux and macOS**: open a terminal and paste

```sh
curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install | sh
```

A page then opens in your browser: add photos of your pet, say where it went missing, and that's it. Your computer must be on, with your session open, for the hourly checks to run.

## The idea

Found-pet listings are scattered across many websites, and some of them push worried owners to pay. Open Pet Alert runs on your own computer and:

- check several found-pet websites every hour, around the place your pet went missing;
- compare the photos of each new listing with photos of your pet, using an AI model that is free *as in beer*, not as in speech;
- show the closest matches first, with a link to the original listing;
- notify you when something looks promising.

The AI only sorts the listings. Many pets look alike, so you always see every listing and you make the final call.

## Principles

- **Free.** This tool is free as in speech *and* as in beer. The AI models it uses are only free as in beer: you pay nothing, but others own and run them, and they could stop being free. If none is available, you still get every new listing, just unsorted.
- **Private.** Your settings and results stay on your computer. Photos are only sent to the AI model that compares them.
- **Respectful of the websites.** Few requests, no republished listings, always a link to the source.

## Good to know

- It covers cats, dogs and other pets, in France. Websites checked: petalert.fr, petalertglobal.com and alerte-animal.fr. Facebook is not covered.
- It does not replace calling local vets, shelters and town halls, or searching close to home.
- The free AI has a usage limit. When it is reached, photos wait and are compared later. You still see the listings right away.
- The matching has only been tried on a few cats so far. Treat scores as a sorting order, not as proof.

## How it works

The interface is a page served by your own computer, reachable only from it. The hourly check uses systemd or cron on Linux, launchd on macOS and Task Scheduler on Windows.

The AI comparison goes through [OpenCode](https://opencode.ai), an open source AI tool that gives access to free models. If OpenCode 2 is already installed, it is used as is, with separate folders: your own settings and sessions are not touched. Otherwise a private copy is downloaded and its checksum verified. OpenCode also runs the code of this project, so nothing else is needed.

The model used is listed in [models.json](models.json), which the app reads from this repository. If a free model disappears, changing that file fixes it for everyone.

## Uninstall

Windows:

```powershell
$env:OPA_ACTION='uninstall'; irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install.ps1 | iex
```

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install.sh | sh -s -- uninstall
```

This also deletes your settings and photos stored by the app.

## Development

Plain JavaScript, no dependencies. Run the tests with `bun test`, or `BUN_BE_BUN=1 opencode test`. Each website has a small adapter in [src/sources.js](src/sources.js).

## Transparency

Some of the code in this project is AI-generated.

## License

[MIT](LICENSE)
