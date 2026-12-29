# Putting TrueStroke on the web

`npm run build` writes a complete static site to `apps/studio/dist`. It has no server part, and all its addresses are relative, so it works from a domain or from a folder such as `example.com/truestroke/`.

What a host must do:

- serve over **HTTPS** (needed for offline use, installing and the camera)
- serve `sw.js` from the same folder as `index.html`, and not cache it for long
- nothing else: there are no routes to rewrite and no special headers

| Host             | Build command   | Folder to publish  |
| ---------------- | --------------- | ------------------ |
| Netlify          | `npm run build` | `apps/studio/dist` |
| Cloudflare Pages | `npm run build` | `apps/studio/dist` |
| Vercel           | `npm run build` | `apps/studio/dist` |

Set the Node version to 22.

## GitHub Pages

This makes the app public, so it is not switched on in this repository. To use it, choose **Settings > Pages > Source: GitHub Actions** and add `.github/workflows/pages.yml`:

```yaml
name: Pages
on: workflow_dispatch
permissions: { contents: read, pages: write, id-token: write }
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: { name: github-pages, url: '${{ steps.d.outputs.page_url }}' }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci && npm run build
      - uses: actions/upload-pages-artifact@v3
        with: { path: apps/studio/dist }
      - id: d
        uses: actions/deploy-pages@v4
```

## Trying the build on your computer

`npm run preview` serves the folder at `http://localhost:4173`. Opening `index.html` straight from the disk does not work, because browsers refuse modules and workers there.
