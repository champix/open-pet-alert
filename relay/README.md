# Relay

`relay.js` lets people share an adapter in one click, without a GitHub account. It checks what it receives and opens an issue. It stores nothing.

It needs two settings:

- `REPO`: `champix/open-pet-alert`
- `GITHUB_TOKEN`: a fine-grained token limited to this repository, with **Issues: read and write** and nothing else. It is a secret: never put it in a file of this repository.

Cloudflare Workers: create a Worker, paste `relay.js`, add the two settings (the token as a *secret*). Then put its address in `relay.json`, at the top of this repository. An empty address hides the button in the app.

Elsewhere, any host calling `relay.fetch(request, { REPO, GITHUB_TOKEN }, null, { who: senderAddress })` works. `who` is only used in memory, to limit how many recipes one sender can post.
