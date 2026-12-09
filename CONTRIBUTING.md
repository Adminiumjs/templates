# Contributing a template

A template is a site to start from: a small site app as data — its tables and staff pages, its
site, made-up sample rows and pictures. Someone who likes it remixes it into a new app of their
own. It is data, never code, and it is published as an add-on of its own, `template-<slug>`,
credited to you.

There are two ways in. Both get the same checks and the same review:

- **The form** at <https://adminium.dev/templates/submit/>. You need no GitHub account. Most
  people use it: pack your template with `adminium template pack --catalog` and upload the file.
- **A pull request** here, as described below.

## Your folder

`adminium template new <app>` writes a template folder from a site app of your project. Copy what
it wrote into `templates/<slug>/`, without its `manifest.json`:

```
templates/<slug>/
  app/               app.json, tables/*.json, pages/*.json, access.json and the other parts a
                     site may carry (settings, option lists, sample, add-ons, legal, automations,
                     emails)
  site/site.json     the site (its working copy)
  site/fonts/…       optional: woff2 faces of OFL fonts, their OFL.txt, and SOURCES.txt naming
                     each file's upstream address
  seeds/…            sample rows (JSON), and the pictures they add
  assets/pictures/…  spots.json, CREDITS.json and the pictures
  AUTHORS.txt        your name or studio, and a link if you like; the first line is the credit
  README.md          optional
  LICENSE            optional; the template is MIT, its fonts OFL, its pictures their own
```

- **No `manifest.json` and no `package.json`.** Both are made when the template is published.
- `<slug>` uses a–z, 0–9 and single dashes, at most 40 characters. The add-on is
  `template-<slug>`.
- **No roles, no code.** Roles, the deployment's parts (staff accounts, people, shipping, saved
  reports, documents) and anything that runs (hooks, actions, a build, built screens) are refused.
  The site's published copy is left out: a remix starts unpublished.
- **Pictures:** PNG, JPEG, WebP or GIF only (never SVG), each at most 5 MiB and 16 MiB in all.
  Each is credited in `assets/pictures/CREDITS.json` under one of these licences: `cc0`, `pdm`,
  `by`, `by-sa`, `pexels`, `unsplash`, `pixabay`, `own` (you took it) or `made` (you made it). A
  `by` or `by-sa` picture names its maker. Every picture spot has its alt text, or is marked
  decorative.
- **Sample rows are made up.** E-mail addresses only on domains kept for examples
  (`example.com`, `example.org`, `example.net`, or a `.test` or `.example` name), and phone
  numbers only in ranges kept for fiction (such as 555-0100 to 555-0199, or 07700 900000 to
  900999). No key, token or secret anywhere.
- Before you open the pull request, check and preview the template on your own machine (put a
  `manifest.json` beside it there, as `adminium template new` writes one):
  `adminium template check <folder> --catalog` and
  `ADMINIUM_EXPERIMENTAL_SITES=on adminium template preview <folder>`.

## The pull request

- **One template folder per pull request, and nothing else.** A pull request that touches a
  workflow, a script, the lock or a second folder fails its review.
- **Sign off every commit** (`git commit -s`). Your `Signed-off-by` line says:
  - you have the right to give the template, and every picture in it is yours or under the
    licence its credit names;
  - you license the template under the MIT licence, and Adminium may publish it in its catalog
    with small fixes, crediting you by the first line of `AUTHORS.txt`;
  - its fonts are OFL.

  These are the same things the form asks you to tick. There is no CLA.
- **A new version of your own template** is a pull request on your template's own folder. A
  maintainer confirms it is yours by adding the `author-confirmed` label. The review cannot pass
  until they do.

## What happens next

1. **Review** stages your folder as the package it would be and checks it with the pinned
   engine, offline: the shape check, the pictures re-encoded, `adminium template check
   --catalog`, and the site previewed and shot on desktop, tablet and phone, light and dark, with
   axe on every page.
2. **Review (trusted)** fetches your folder again and runs the same checks with trusted code. It
   posts one comment with the findings and shots, and sets the `templates/review` status. A pull
   request can be merged only when that status passes.
3. **A maintainer** reviews what is left against the checklist below.
4. **Merging publishes it.** The next version is made — its pictures re-encoded, so they carry
   nothing a camera wrote — uploaded to `downloads.adminium.dev`, recorded in `RELEASES.json`,
   and its listing shots are made. The listing starts hidden; Adminium shows it.

## The standards

**Checked automatically. All of these must pass:**

- the files a template may hold, and nothing else; the size caps;
- the app composes and validates, keeps to what a site app may do (rules that only tell staff and
  make or change rows; public entries only under `site` and `forms`), and has a table and its
  staff page;
- every data element of the site reads through one of the app's `site` entries, every form
  writes through one of its `forms` entries;
- sample rows and setting defaults made up, as above; no key or secret;
- every picture credited under a licence on the list, described, and readable once re-encoded;
- fonts: OFL, their OFL.txt beside them, each file the upstream file `SOURCES.txt` names;
- no invisible marks in the words, no name that reads as Adminium's;
- axe finds nothing serious or critical on any page.

**Flagged for the maintainer:** web addresses, e-mail addresses and phone numbers in the words; a
language that misses words.

**The maintainer's checklist:**

- [ ] It looks finished on desktop, tablet and phone, in light and dark, and in Arabic when it
      has Arabic.
- [ ] It copies no real business's look, name, words or logo.
- [ ] Its pictures are what their credits say.
- [ ] No words that would embarrass a business, or that promise something a business must keep.
- [ ] It is different enough from the templates the catalog already has.
- [ ] The credit names a person or a studio, never a customer of Adminium's.
- [ ] For a change to a listed template: the author is confirmed (label `author-confirmed`).
