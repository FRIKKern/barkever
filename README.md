<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/img/wordmark-light.svg">
    <img src="docs/img/wordmark-light.svg" alt="Barkever">
  </picture>
</h1>

**Barkever is a notebook for people who plan projects visually, on the web and Mac.** Write offline, follow links on a map, and sync through [Barkpark](https://github.com/FRIKKern/barkpark) when you reconnect.

<p align="center">
  <a href="docs/ROADMAP.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/img/milestones-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/img/milestones-light.svg">
      <img src="docs/img/milestones-light.svg" alt="Barkever milestones and progress">
    </picture>
  </a>
</p>

### Three things matter most

1. [Keep writing without a connection.](app/e2e/j10/j10.test.ts)
2. [See which notes link back to yours.](app/e2e/j05-offline.spec.ts)
3. [Open a task at its exact line in a note.](app/e2e/j06-plan.spec.ts)

<a href="docs/images/hero.svg">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/brand/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/brand/hero-light.svg">
    <img src="docs/images/brand/hero-light.svg" alt="Cliff walk links to Neist Point and Tide times on the map. Three packing tasks are checked.">
  </picture>
</a>

*Plan a walk on Skye offline. Reconnect and the note syncs.*

## Run it

With Node 22 and pnpm 9, try [sample notes](CONTRIBUTING.md#see-screens-without-barkpark) without signing in.

```sh
pnpm install --frozen-lockfile
pnpm dev:standin
```

Open the printed app URL. Restarting resets the sample.

## Where we are

| [Roadmap](docs/ROADMAP.md) | Status |
|---|---|
| Web, offline sync, tasks and cited answers | Signed off |
| [Signed Mac app with automatic updates](RELEASING.md) | In progress |

## How we build it

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/img/architecture-light.svg">
  <img src="docs/img/architecture-light.svg" alt="Browser and Mac share local storage code and a Barkpark bridge">
</picture>

[Offline design](docs/decisions/0011-local-first-sync.md) · [Journeys](JOURNEYS.md) · [Decisions](docs/decisions/) · [Quality](QUALITY.md) · [Contributing](CONTRIBUTING.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/park-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/img/park-light.svg">
  <img src="docs/img/park-light.svg" alt="Maske by a Highland loch">
</picture>

## Barkpark family

[Barkpark](https://github.com/FRIKKern/barkpark) · [Agility Editor](https://github.com/FRIKKern/agility-editor) · [PortableDoc](https://github.com/FRIKKern/portable-doc) · [Studio](https://github.com/FRIKKern/barkpark-studio) · [Fluid Editor](https://github.com/FRIKKern/fluid-editor) · [Barkever](https://github.com/FRIKKern/barkever) · [BarkBot](https://github.com/FRIKKern/barkbot) · [Barkdown](https://github.com/FRIKKern/barkdown) · [minmacs](https://github.com/FRIKKern/minmacs) · [Supervision](https://github.com/FRIKKern/barkpark-supervision)

Knitted lettering and rose stitch by Barkpark. [Geist fonts](scripts/hero/Geist-OFL.txt) under the SIL Open Font License. No repository license declared.
