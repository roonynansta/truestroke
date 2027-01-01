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

The app at [roonynansta.github.io/truestroke](https://roonynansta.github.io/truestroke/) is put there by `.github/workflows/pages.yml`. It builds and publishes `main` after every push that passes the build.

To do the same in a copy of this repository, choose **Settings > Pages > Source: GitHub Actions** once.

## Vercel

Some internet providers do not reach GitHub Pages, so a second copy is at [truestroke-five.vercel.app](https://truestroke-five.vercel.app/). It is a finished build put there by hand, so it does not change by itself: after a new version, run `npm run build` and drop the folder `apps/studio/dist` onto the project's page on Vercel.

To have your own copy updated after every push, import the repository on Vercel instead. `vercel.json` holds the settings.

## Trying the build on your computer

`npm run preview` serves the folder at `http://localhost:4173`. Opening `index.html` straight from the disk does not work, because browsers refuse modules and workers there.
