<div align="center">

<img src="icons/home.svg" alt="Des empreintes de pattes qui forment une maison" width="110">

# Open Pet Alert

**Ton animal a disparu. Ton ordinateur peut continuer à chercher pendant que tu cherches dehors.**

Gratuit et open source. Sans compte, sans pub, rien à payer.

[English](README.md) · **Français**

[Installer](#installer) · [Ce que ça fait](#ce-que-ça-fait) · [Vie privée](#vie-privée) · [Bon à savoir](#bon-à-savoir) · [Participer](#participer)

</div>

![La page de recherche : les plus ressemblants d'abord, et les sites consultés](docs/search-fr.webp)

Les animaux trouvés sont annoncés sur des dizaines de sites, et certains poussent des propriétaires inquiets à payer. Open Pet Alert trouve ceux qui comptent près de chez toi, les lit toutes les heures et te montre les animaux qui ressemblent au tien.

> [!TIP]
> Disparu aujourd'hui ? Cherche d'abord tout près de chez toi, la nuit et avec une lampe, et appelle les vétérinaires, refuges et mairies du coin. **Qui contacter**, dans l'appli, te donne leurs numéros et des messages prêts à envoyer.

## Installer

Pas besoin d'être administrateur. Environ 170 Mo à télécharger en tout.

**Windows** : ouvre PowerShell et colle

```powershell
irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install | iex
```

**Linux et macOS** : ouvre un terminal et colle

```sh
curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install | sh
```

Une page s'ouvre dans ton navigateur, en français ou en anglais. Ajoute des photos de ton animal, dis où il a disparu, et c'est tout. Laisse ton ordinateur allumé, session ouverte : il vérifie tout seul et te prévient.

> **Version jeune.** Testée sous Linux, Windows 11 et macOS 12 (Intel), pas encore sur Apple Silicon. [Dis-nous](https://github.com/champix/open-pet-alert/issues) comment ça se passe.

## Ce que ça fait

- **Trouve les sites de ton secteur**, partout dans le monde : l'appli cherche sur le web, puis comprend toute seule comment lire chaque site. Quand elle n'y arrive pas, elle te donne le lien et la raison.
- **Les lit toutes les heures**, ou moins souvent si tu préfères, et garde ce qui a été trouvé autour du lieu de la disparition.
- **Trie les photos par ressemblance**, sur ton propre ordinateur. Si tu actives l'IA, elle les compare aussi une par une et explique pourquoi.
- **Compare côte à côte**, en plein écran, avec zoom.
- **Te donne qui appeler** : vétérinaires, refuges et mairies du coin, avec des messages prêts à envoyer.
- **Aide la personne suivante** : un clic partage la façon de lire un site avec tous ceux qui perdent un animal dans ton secteur.

![Un chat trouvé à côté du chat perdu, en plein écran](docs/compare-fr.webp)

L'appli ne fait que trier. Beaucoup d'animaux se ressemblent : tu vois toujours toutes les annonces, et c'est toi qui décides.

Et quand ton animal est rentré, dis-le à l'appli. Elle sera contente pour vous.

## Vie privée

- Tes photos, tes réglages et tes résultats restent sur ton ordinateur. Nous n'avons ni statistiques, ni comptes ; notre seul serveur est une petite boîte aux lettres pour les sites que tu choisis de partager.
- L'IA est facultative. Si tu l'actives, les photos sont envoyées au modèle d'IA qui les compare.
- Le lieu de la disparition sert aux recherches sur le web et est envoyé aux services de carte et d'annuaire [cités plus bas](#comment-ça-marche), jamais ton nom ni ton téléphone.
- Partager un site envoie la façon de le lire et le secteur approximatif, jamais rien sur toi ni sur ton animal.
- Les sites sont respectés : peu de requêtes, une pause entre les pages, et toujours un lien vers l'annonce d'origine. Les sites que l'appli découvre ne sont lus que là où leur robots.txt le permet. Une exception, intégrée : petalertglobal.com est lu par une adresse que son robots.txt exclut.

## Bon à savoir

- Ça ne remplace pas les appels aux vétérinaires, refuges et mairies, ni les recherches près de chez toi.
- **Le tri marche-t-il bien ?** Dans un premier petit test, avec de vraies photos d'un seul chat prises à un an d'écart et mélangées à environ 120 autres chats trouvés, deux de ses quatre photos sont arrivées 2e et 3e, les deux autres 32e et 44e. C'est une façon de regarder d'abord les meilleures chances, pas une preuve.
- **La couverture varie.** Dans nos essais sur 16 villes, en Europe, en Amérique et en Océanie, l'appli a trouvé au moins un site utilisable dans chacune : d'un à neuf, trois au milieu. Les petites communes dépendent des sites nationaux. Certains sites refusent les programmes : l'appli te donne alors le lien.
- **L'IA est gratuite, mais pas libre** : ces modèles appartiennent à d'autres, qui les font tourner. Les gratuits refusent souvent. Les photos attendent alors, et tout le reste continue de marcher. Pour être sûr, tu peux connecter ton propre compte d'IA dans **Réglages** : OpenRouter a des modèles gratuits qui lisent les photos. Google Gemini marche aussi, mais ses conditions demandent aux applis d'utiliser son offre payante dans l'UE, au Royaume-Uni et en Suisse. La clé reste sur ton ordinateur.
- **Facebook** est facultatif et désactivé au départ. Sans compte, seule la dernière publication de chaque page publique est lisible, et les groupes ne le sont pas du tout. Les conditions de Facebook interdisent la lecture automatique et il peut la bloquer : à toi de voir.
- **Mettre à jour ou désinstaller** se fait dans **Réglages**. La désinstallation enlève tout ce que l'appli a gardé.

<details>
<summary>Désinstaller depuis un terminal</summary>

Windows :

```powershell
$env:OPA_ACTION='uninstall'; irm https://raw.githubusercontent.com/champix/open-pet-alert/main/install.ps1 | iex
```

Linux et macOS :

```sh
curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install.sh | sh -s -- uninstall
```

Cela supprime aussi tes réglages et les photos gardées par l'appli.

</details>

## Comment ça marche

L'interface est une page servie par ton propre ordinateur, accessible seulement depuis lui. Une vérification se lance toutes les 15 minutes et visite les sites dont c'est le tour. Elle est démarrée par systemd ou cron sous Linux, launchd sous macOS et le Planificateur de tâches sous Windows.

**Lire un site.** Chaque site est décrit par une recette : l'adresse de sa liste, et où trouver le lien, le lieu, la date et la photo de chaque animal. Une recette n'est que des données, jamais du code, et ne peut parler qu'au site dont elle porte le nom. L'appli écrit les recettes toute seule, sans IA : elle cherche la partie de la page qui se répète, reconnaît les dates, les villes, les photos et les mots « trouvé », « perdu », « chat » et « chien » dans 16 langues, puis essaie le résultat sur le vrai site et le refuse si quelque chose cloche. Les pages qui ont besoin de scripts sont ouvertes en arrière-plan dans le navigateur que tu as déjà. Si l'IA est activée, elle tente sa chance sur ce qui reste.

**Comparer les photos.** La ressemblance est calculée sur ton ordinateur avec [DINOv2](https://github.com/facebookresearch/dinov2) (Meta, Apache 2.0), via [ONNX Runtime Web](https://onnxruntime.ai) (MIT). L'IA facultative passe par [OpenCode](https://opencode.ai), un outil open source qui donne accès à des modèles gratuits, listés dans [models.json](models.json). OpenCode fait aussi tourner le code de ce projet et cherche sur le web : rien d'autre n'est nécessaire. Si tu as déjà OpenCode 2, il est utilisé tel quel, sans toucher à tes réglages.

**Les lieux et les gens.** Les noms de villes viennent de [GeoNames](https://www.geonames.org) (CC BY 4.0), les lieux de [Photon](https://photon.komoot.io), et les départements français de geo.api.gouv.fr. La carte utilise [Leaflet](https://leafletjs.com) et [OpenStreetMap](https://www.openstreetmap.org), qui donne aussi les contacts, par l'API Overpass. En France, ils viennent aussi de l'[annuaire officiel du service public](https://api-lannuaire.service-public.gouv.fr) et de [secondechance.org](https://www.secondechance.org). Les téléphones manquants sont cherchés sur le web, et gardés quand deux sites sont d'accord ou quand la page parle précisément de ce lieu.

## Participer

- **Partage un site** avec le bouton 💚 de l'appli : aucun compte nécessaire. Il est testé automatiquement, et un nouveau site est approuvé par une personne.
- **Il manque un vétérinaire ou un refuge ?** [Ajoute-le à OpenStreetMap](https://www.openstreetmap.org), pour tout le monde.
- **Quelque chose cloche ?** [Ouvre un ticket](https://github.com/champix/open-pet-alert/issues), avec le nom du site ou de la commune.
- **Code** : du JavaScript simple, sans dépendances. Lance les tests avec `bun test`, ou `BUN_BE_BUN=1 opencode test`. Commence par [src/recipes.js](src/recipes.js) (lit les sites) et [src/guess.js](src/guess.js) (écrit les recettes).

Une partie du code de ce projet est générée par IA.

Si l'appli t'a aidé, ou si tu aimes simplement l'idée, tu peux [m'offrir un café](https://ko-fi.com/champix). ☕

Le logo est l'emblème des hackers, un planeur, fait d'empreintes de pattes. Une patte de plus en fait une maison : ramène ton animal chez toi. [Son origine](icons/README.md).

[Licence MIT](LICENSE)
