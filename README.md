<div align="center">

<img src="icons/home.svg" alt="Paw prints forming a house" width="110">

# Open Pet Alert

**Your pet is missing. Your computer can keep looking while you search outside.**

Free and open source. No account, no ads, nothing to pay.

**English** · [Français](README.fr.md)

[Install](#install) · [How it helps](#how-it-helps) · [Privacy](#privacy) · [Good to know](#good-to-know) · [Take part](#take-part)

</div>

![The search page: the closest matches first, and the websites searched](docs/search-en.webp)

Found pets are announced on dozens of websites, and some of them push worried owners to pay. Open Pet Alert finds the ones that matter around you, reads them every hour, and shows you the animals that look like yours.

> [!TIP]
> Missing since today? Search close to home first, at night and with a torch, and call the vets, shelters and town halls around. **Who to contact** in the app gives you their numbers and ready-to-send messages.

## Install

No admin rights needed. It downloads about 170 MB in all.

**Windows**: open PowerShell and paste

```powershell
irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install | iex
```

**Linux and macOS**: open a terminal and paste

```sh
curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install | sh
```

A page opens in your browser, in English or French. Add photos of your pet, say where it went missing, and that's it. Leave your computer on, with your session open: it checks by itself and notifies you.

> **Early version.** Tested on Linux, Windows 11 and macOS 12 (Intel), not yet on Apple Silicon. Please [tell us](https://github.com/champix/open-pet-alert/issues) how it goes.

## How it helps

- **Finds the websites of your area**, anywhere in the world: it searches the web, then works out by itself how to read each one. When it cannot, it gives you the link and the reason.
- **Reads them every hour**, or less often if you prefer, and keeps what was found around the place your pet went missing.
- **Sorts the photos by resemblance**, on your own computer. If you turn the AI on, it also compares them one by one and tells you why.
- **Compares side by side**, full screen, with zoom.
- **Gives you the people to call**: vets, shelters and town halls nearby, with messages ready to send.
- **Helps the next person**: one click shares how to read a website with everyone who loses a pet in your area.

![A found cat next to the lost one, full screen](docs/compare-en.webp)

It only sorts. Many pets look alike, so you always see every listing, and you make the final call.

And when your pet is home, tell the app. It will be happy for you.

## Privacy

- Your photos, settings and results stay on your computer. We have no statistics and no accounts; our only server is a small mailbox for the websites you choose to share.
- The AI is optional. If you turn it on, photos are sent to the AI model that compares them.
- The place of the loss is used in web searches and sent to the map and directory services [listed below](#how-it-works), never your name or phone number.
- Sharing a website sends how to read it and the rough area, never anything about you or your pet.
- Websites are respected: few requests, a pause between pages, and always a link to the original listing. The websites the app discovers are only read where their robots.txt allows it. One exception, built in: petalertglobal.com is read through an address that its robots.txt leaves out.

## Good to know

- It does not replace calling vets, shelters and town halls, or searching close to home.
- **How well does the sorting work?** In a first small test with real photos of one cat, taken a year apart and mixed with about 120 other found cats, two of its four photos came 2nd and 3rd, the two others 32nd and 44th. It is a way to look at the best chances first, not a proof.
- **Coverage varies.** In our tests on 16 cities, in Europe, the Americas and Oceania, it found at least one usable website in each: from one to nine, three in the middle. Small towns depend on national websites. Some websites refuse programs: the app then gives you the link.
- **The AI is free as in beer, not as in speech**: others own and run these models. The free ones often refuse. Photos then wait, and everything else keeps working. To be sure, you can connect an AI account of your own in **Settings**: OpenRouter has free models that read photos. Google Gemini works too, but its terms ask apps to use its paid plan in the EU, the United Kingdom and Switzerland. The key stays on your computer.
- **Facebook** is optional and off by default. Without an account, only the latest post of each public page can be read, and groups cannot be read at all. Facebook's terms forbid automated reading and it may block it, so you decide.
- **Update or uninstall** from **Settings**. Uninstalling removes everything the app stored.

<details>
<summary>Uninstall from a terminal</summary>

Windows:

```powershell
$env:OPA_ACTION='uninstall'; irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install.ps1 | iex
```

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install.sh | sh -s -- uninstall
```

This also deletes your settings and the photos stored by the app.

</details>

## How it works

The interface is a page served by your own computer, reachable only from it. A check runs every 15 minutes and visits the websites whose turn has come. It is started by systemd or cron on Linux, launchd on macOS and Task Scheduler on Windows.

**Reading a website.** Each one is described by a recipe: the address of its list, and where to find the link, place, date and photo of each animal. A recipe is plain data, never code, and can only talk to the website it is named after. The app writes recipes by itself, without AI: it looks for the part of the page that repeats itself, recognises dates, towns, photos and the words for "found", "lost", "cat" and "dog" in 16 languages, then tries the result on the real website and refuses it if anything looks wrong. Pages that need scripts are opened out of sight in the browser you already have. If the AI is on, it gets a try at what is left.

**Comparing photos.** Resemblance is worked out on your computer with [DINOv2](https://github.com/facebookresearch/dinov2) (Meta, Apache 2.0), run by [ONNX Runtime Web](https://onnxruntime.ai) (MIT). The optional AI goes through [OpenCode](https://opencode.ai), an open source tool that gives access to free models, listed in [models.json](models.json). OpenCode also runs the code of this project and searches the web, so nothing else is needed. If you already have OpenCode 2, it is used as is, and your own settings are not touched.

**Places and people.** Town names come from [GeoNames](https://www.geonames.org) (CC BY 4.0), places from [Photon](https://photon.komoot.io), and French departments from geo.api.gouv.fr. The map uses [Leaflet](https://leafletjs.com) and [OpenStreetMap](https://www.openstreetmap.org), which also gives the people to contact, through the Overpass API. In France they also come from the official [public service directory](https://api-lannuaire.service-public.gouv.fr) and [secondechance.org](https://www.secondechance.org). Missing phone numbers are searched on the web, and kept when two websites agree or when a page is about that very place.

## Take part

- **Share a website** with the 💚 button in the app: no account needed. It is tested automatically, and a new website is approved by a person.
- **A vet or shelter is missing?** [Add it to OpenStreetMap](https://www.openstreetmap.org), for everyone.
- **Something is wrong?** [Open an issue](https://github.com/champix/open-pet-alert/issues), with the name of the website or the town.
- **Code**: plain JavaScript, no dependencies. Run the tests with `bun test`, or `BUN_BE_BUN=1 opencode test`. Start with [src/recipes.js](src/recipes.js) (reads websites) and [src/guess.js](src/guess.js) (writes recipes).

Some of the code in this project is AI-generated.

If it helped you, or you just like the idea, you can [buy me a coffee](https://ko-fi.com/champix). ☕

The logo is the hacker emblem, a glider, made of paw prints. One more paw turns it into a house: bring your pet home. [Its origin](icons/README.md).

[MIT license](LICENSE)
