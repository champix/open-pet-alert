<img src="icons/home.svg" alt="Paw prints forming a house" width="110" align="right">

# Open Pet Alert

Free, open source help for finding a lost pet. No account needed, no ads, nothing to pay.

> **Status: early version.** Tested on Linux, Windows 11 and macOS 12 (Intel). It has not been tried on Apple Silicon yet: please [report](https://github.com/champix/open-pet-alert/issues) how it goes.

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

A page then opens in your default browser, in your language if it is English or French, otherwise in English: add photos of your pet, say where it went missing, and that's it. Your computer must be on, with your session open, for the automatic checks to run.

## The idea

Found-pet listings are scattered across many websites, and some of them push worried owners to pay. Open Pet Alert runs on your own computer and:

- check several found-pet websites every hour, or less often if you prefer, around the place your pet went missing;
- compare the photos of each new listing with photos of your pet, using an AI model that is free *as in beer*, not as in speech;
- show the closest matches first, with a link to the original listing;
- notify you when something looks promising;
- list the town halls, shelters and vets nearby, with ready-to-send messages.

The AI only sorts the listings. Many pets look alike, so you always see every listing and you make the final call.

## Principles

- **Free.** This tool is free as in speech *and* as in beer. The AI models it uses are only free as in beer: you pay nothing, but others own and run them, and they could stop being free. If none is available, you still get every new listing, just unsorted.
- **Private.** Your settings and results stay on your computer. Photos are only sent to the AI model that compares them. The place of the loss is sent to the map and directory services listed below, never your name or phone number.
- **Respectful of the websites.** Few requests, no republished listings, always a link to the source.

## Good to know

- It covers cats, dogs and other pets. You can search anywhere in the world, but coverage depends on the websites it knows:
  - **France:** petalert.fr, alerte-animal.fr and petalertglobal.com.
  - **Elsewhere:** petalertglobal.com only, which has listings in Belgium, Switzerland and Spain, and few or none in many other countries. The page tells you when coverage is thin. More websites are [welcome](#adding-a-website).
- **Facebook (optional, off by default):** it can read public pages without an account: the Pet Alert pages of nearby French departments, and pages you add yourself, 4 at most. Only the latest post of each page is visible that way, so some posts will be missed. Groups cannot be read. Facebook's terms forbid automated reading and it may block it, so you decide.
- It does not replace calling local vets, shelters and town halls, or searching close to home.
- OpenCode's free models often refuse. Photos then wait and are compared later, and you still see the listings right away. To be sure, you can connect an AI account of your own in **Settings**: OpenRouter has free models that read photos. Google Gemini works too, but its terms ask apps to use its paid plan in the EU, the United Kingdom and Switzerland. The key stays on your computer.
- The matching has only been tried on a few cats so far. Treat scores as a sorting order, not as proof.

## How it works

The interface is a page served by your own computer, reachable only from it. The check runs every 15 minutes, and each website is visited once an hour (Facebook pages every 15 minutes), or less often if you choose so on the page. It uses systemd or cron on Linux, launchd on macOS and Task Scheduler on Windows.

The AI comparison goes through [OpenCode](https://opencode.ai), an open source AI tool that gives access to free models. If OpenCode 2 is already installed, it is used as is, with separate folders: your own settings and sessions are not touched. Otherwise a private copy is downloaded and its checksum verified. OpenCode also runs the code of this project, so nothing else is needed.

The model used is listed in [models.json](models.json), which the app reads from this repository. If a free model disappears, changing that file fixes it for everyone.

Town names come from [GeoNames](https://www.geonames.org) (CC BY 4.0). Places are found with [Photon](https://photon.komoot.io), based on OpenStreetMap, and French departments with geo.api.gouv.fr. The map uses [Leaflet](https://leafletjs.com) and OpenStreetMap.

The people to contact come from OpenStreetMap, through the Overpass API; in France, also from the official [public service directory](https://api-lannuaire.service-public.gouv.fr) and [secondechance.org](https://www.secondechance.org). Missing phone numbers are then searched on the web with OpenCode's search tool, which sends the names of places and towns to search services such as Exa. A number is kept when two websites agree on it, or when it is the only one on a page about that place. If the AI is on, it reads the pages found to add places nobody listed, and anything not really written in those pages is thrown away. If a vet or shelter near you is missing, you can [add it to OpenStreetMap](https://www.openstreetmap.org) for everyone.

## Adding a website

Each website is described by a recipe in [recipes.json](recipes.json): the address of its search page and where to find the link, place, date and photo of each listing. A recipe is plain data, never code, and can only talk to the website it is named after. The app reads the list from this repository, so a new or repaired recipe reaches everyone without an update.

## Update

Open **Settings** on the page and choose *Check for updates*. Running the install command again also works, and keeps your settings.

## Uninstall

Use **Settings**, then *Uninstall*. Or from a terminal:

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

Plain JavaScript, no dependencies. Run the tests with `bun test`, or `BUN_BE_BUN=1 opencode test`. The recipe engine is in [src/recipes.js](src/recipes.js).

## Transparency

Some of the code in this project is AI-generated.

The logo is the hacker emblem, a glider, made of paw prints. One more paw turns it into a house: bring your pet home. Its origin and the credit for the paw are in [icons](icons/README.md).

## Support

Open Pet Alert is free and stays free. If it helped you, or you just like the idea, you can [buy me a coffee](https://ko-fi.com/champix). ☕

## License

[MIT](LICENSE)
