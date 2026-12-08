<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/wordmark-dark.svg">
    <img alt="Barkever" src="docs/img/wordmark-light.svg">
  </picture>
</h1>

**A notebook for visual thinkers.** Keep notes and projects together on the web and Mac.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/milestones-dark.svg">
    <img alt="Barkever milestones, from groundwork to projects" src="docs/img/milestones-light.svg">
  </picture>
</p>

1. [Write offline and sync when you reconnect.](docs/decisions/0011-local-first-sync.md)
2. [Follow links between your notes.](JOURNEYS.md)
3. [Ask your notes and see the sources.](JOURNEYS.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/hero-dark.webp">
  <img alt="Sidebar, note list, editor, and link map" src="docs/img/hero-light.webp">
</picture>

## Journey targets

[![Barkever roadmap](docs/img/roadmap.svg)](docs/ROADMAP.md)

| Reward | Journey | Milestone |
|---|---|---|
| Cursor in a new note in under a second | J01 | P3 |
| Search, notebooks, tags, shortcuts, and backlinks | J02–J05 | P3 |
| An hour offline without losing edits | J10 | P3 |
| Signed Mac app using your logins | J09 | P4 |
| Answers that cite every note they used | J07 | P5 |
| Review AI edits in a diff | J08 | P5 |
| Checklists become board tasks | J06 | P6 |

[![Journey status and sign-offs](docs/img/journeys.svg)](JOURNEYS.md)

## How it fits together

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/architecture-dark.svg">
  <img alt="React runs in the browser and Electron. Offline edits sync through the Barkpark bridge." src="docs/img/architecture-light.svg">
</picture>

## Where things live

[Milestones](https://github.com/FRIKKern/barkever/milestones) mirror Barkpark goal `task-42e5633d742184c5`. See [quality](QUALITY.md), [decisions](docs/decisions/), and [contributing](CONTRIBUTING.md).

## Layout

[React app](app/), [Barkpark bridge](app/src/server/), [Mac shell](mac/), [schemas](contracts/barkpark/), and [synthetic notes](fixtures/).

## Run it

Use Node 22 and pnpm. Web dev uses `barkever/fixtures` with your `bp` login or [local configuration](app/.env.example).

```sh
pnpm install
pnpm dev        # http://localhost:3000
pnpm mac        # same app in the Mac shell
```

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/park-dark.svg"><img alt="Barkever's Cultural World Park in the Scottish Highlands with a loch and Celtic knotwork." src="docs/img/park-light.svg"></picture></p>

## Barkpark ecosystem

[barkpark](https://github.com/FRIKKern/barkpark), [agility-editor](https://github.com/FRIKKern/agility-editor), [portable-doc](https://github.com/FRIKKern/portable-doc), [barkpark-studio](https://github.com/FRIKKern/barkpark-studio), [fluid-editor](https://github.com/FRIKKern/fluid-editor), [barkever](https://github.com/FRIKKern/barkever), [barkbot](https://github.com/FRIKKern/barkbot), [barkdown](https://github.com/FRIKKern/barkdown), [minmacs](https://github.com/FRIKKern/minmacs), [barkpark-supervision](https://github.com/FRIKKern/barkpark-supervision)

Artwork from the Barkpark brand kit.
