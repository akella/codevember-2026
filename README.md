# Codevember 2026

https://akella.github.io/codevember-2026/

Each `NN-name` folder is one experiment, with its own dependencies. On every push to `main`,
GitHub Actions builds `01-fold` to `/1/`, `02-shatter` to `/2/`, and so on. The gallery lists all
30 prompts from `scripts/build.mjs`, and a day becomes a link once its folder exists. Build output
is never committed.

The build adds a footer to every page, linking back to the gallery, so a day needs nothing for that.

## Adding a day

1. Scaffold it with `npm create ssam@latest`, naming the folder `NN-name`.
2. In the new folder, delete `.git`, then remove `ssamGit()` and its import from `vite.config.ts`.
   That plugin runs `git init` on every dev server start, and a nested repo gets pushed as an
   empty folder. The build stops with an error if this step is missed.
3. Optional: add `public/cover.jpg` for the gallery tile.

## Local preview

```sh
npm run build
npm run preview
```

## Licence

The code and pictures here are mine, © 2026 Yuri Artiukh, under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md). In short:

- Read it, run it, change it, learn from it, show it, use it in your own noncommercial work: yes, freely. Keep the
  notice below with what you share.
- Anything commercial (a client's site, a product, an ad, a paid course, selling prints or NFTs of it): ask me first.
  Open an issue in this repository or find me through https://github.com/akella. I want to know who wants to use
  what.
- And if you make something with it that is not commercial, I would still love to see it.

Required Notice: Copyright 2026 Yuri Artiukh (https://github.com/akella/codevember-2026)

What is not mine keeps its own licence and is not covered by the above: models, clouds, motion clips, fonts and
textures by other people, each credited in its day's README.

The 3D scans of me (the `akella*.glb` models, in `22-echo`, `26-anamorph/public/models` and
`29-portal/public/models`) are not covered either.
They are here only so that the pages run: please do not reuse them, for anything, commercial or not.
