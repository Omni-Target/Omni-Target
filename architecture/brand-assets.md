# Omni Target brand assets

Official files, copied unchanged from the owner's `OmniTarget-Brand-Assets` package (dated 2026-12-20) on 2026-12-29.
The main logo and the SVG favicon are byte-for-byte the files used on `https://www.omnitarget.co/`.

The app uses them since Phase 7: the logo and the symbol through `src/components/shared/logo.tsx`, the browser icons and the sharing
image through `src/app/layout.tsx`. The emails and the PDF still use `public/omni_target_logo.png`, the old purple mark, until they are
redone.

## Rules from the package

- Do not recolour, stretch, rotate or crop the logo, change the gap between ring and wedge, or add effects.
- `color` is for light backgrounds, `reversed` for dark ones. `black` and `white` are one-colour versions.
- Keep clear space around the logo equal to the thickness of the ring.
- Smallest sizes: main logo 120 px wide, symbol 16 px.
- Prefer SVG. Use PNG only where SVG does not work, such as emails.

## Colours and type on the website

Read from the website's stylesheet on 2026-12-29.

| Item | Value |
|---|---|
| Ink (text, dark surfaces) | `#080A12` |
| Orange (brand colour, logo wedge) | `#FF6A00` |
| White | `#FFFFFF` |
| Border | `#080A12` at 14% opacity (`#080a1224`) |
| Body font | Geist, loaded at 400, 500, 600 and 700 |
| Number and code font | Geist Mono, loaded at 400, 500 and 600 |
| Heading font | Outfit, loaded at 600 and 700 |

The stylesheet also contains `#E05A00`, `#6C707E`, `#525665`, `#F5F4F6` and `#ECEBEF`, without named tokens.

## Fonts

The package contains no font files, so none were imported. The logo's letters are drawn as shapes and need no font.
The package says that Outfit uses the SIL Open Font License. The package says nothing about Geist. The app already
loads Geist, Geist Mono and, since Phase 7, Outfit from Google Fonts.

## Left out on purpose

- `site.webmanifest`: its icon paths expect the files at the site root, so it would point to missing files here.
- JPEG and WebP copies, large PNG sizes, Shopify listing icons and social banners: not needed inside the app.
- The package README: its rules are above.

## Files

| Original file in the package | Copy | Use | SHA-256 (start) |
|---|---|---|---|
| `app-icons/rounded/omnitarget-app-icon-dark-rounded-128px.png` | `public/brand/app-icon/omnitarget-app-icon-dark-rounded-128px.png` | Dark app tile, rounded (PNG for emails and PDF) | `c078063fc487` |
| `app-icons/rounded/omnitarget-app-icon-dark-rounded-256px.png` | `public/brand/app-icon/omnitarget-app-icon-dark-rounded-256px.png` | Dark app tile, rounded (PNG for emails and PDF) | `9fcdf5745a5a` |
| `app-icons/omnitarget-app-icon-dark-rounded.svg` | `public/brand/app-icon/omnitarget-app-icon-dark-rounded.svg` | Dark app tile, rounded | `a9f056a38bd0` |
| `app-icons/omnitarget-app-icon-dark.svg` | `public/brand/app-icon/omnitarget-app-icon-dark.svg` | Dark app tile, square | `55ab8e470feb` |
| `app-icons/rounded/omnitarget-app-icon-light-rounded-128px.png` | `public/brand/app-icon/omnitarget-app-icon-light-rounded-128px.png` | Light app tile, rounded (PNG for emails and PDF) | `ee4c993c6a4e` |
| `app-icons/rounded/omnitarget-app-icon-light-rounded-256px.png` | `public/brand/app-icon/omnitarget-app-icon-light-rounded-256px.png` | Light app tile, rounded (PNG for emails and PDF) | `f416cb013cd3` |
| `app-icons/omnitarget-app-icon-light-rounded.svg` | `public/brand/app-icon/omnitarget-app-icon-light-rounded.svg` | Light app tile, rounded | `43586905a879` |
| `app-icons/omnitarget-app-icon-light.svg` | `public/brand/app-icon/omnitarget-app-icon-light.svg` | Light app tile, square | `a03559256139` |
| `favicon/android-chrome-192x192.png` | `public/brand/favicon/android-chrome-192x192.png` | Installed web app icon | `222f1697f387` |
| `favicon/android-chrome-512x512.png` | `public/brand/favicon/android-chrome-512x512.png` | Installed web app icon | `bf6df65f6ad5` |
| `favicon/apple-touch-icon.png` | `public/brand/favicon/apple-touch-icon.png` | iPhone and iPad home screen icon | `55910f4d84aa` |
| `favicon/favicon-16x16.png` | `public/brand/favicon/favicon-16x16.png` | Browser tab icon | `eaac94d2d3c2` |
| `favicon/favicon-32x32.png` | `public/brand/favicon/favicon-32x32.png` | Browser tab icon | `3a9a99732240` |
| `favicon/favicon-48x48.png` | `public/brand/favicon/favicon-48x48.png` | Browser tab icon | `d41c4db2da6f` |
| `favicon/favicon-96x96.png` | `public/brand/favicon/favicon-96x96.png` | Browser tab icon | `b700340b9199` |
| `favicon/favicon.ico` | `public/brand/favicon/favicon.ico` | Browser tab icon | `944edba49ffd` |
| `favicon/favicon.svg` | `public/brand/favicon/favicon.svg` | Browser tab icon; changes by itself for dark mode | `697bcc9dc95d` |
| `favicon/maskable-icon-512x512.png` | `public/brand/favicon/maskable-icon-512x512.png` | Installed web app icon | `f94bc2594e95` |
| `svg/omnitarget-logo-horizontal-black.svg` | `public/brand/logo/omnitarget-logo-horizontal-black.svg` | Main logo, one colour, for light backgrounds | `c25bd13c07d6` |
| `png/logo-horizontal/omnitarget-logo-horizontal-color-800w.png` | `public/brand/logo/omnitarget-logo-horizontal-color-800w.png` | Main logo, for light backgrounds (PNG for emails and other places without SVG) | `8dbc07ec779f` |
| `svg/omnitarget-logo-horizontal-color.svg` | `public/brand/logo/omnitarget-logo-horizontal-color.svg` | Main logo, for light backgrounds | `cdbfdacfad97` |
| `png/logo-horizontal/omnitarget-logo-horizontal-reversed-800w.png` | `public/brand/logo/omnitarget-logo-horizontal-reversed-800w.png` | Main logo, for dark backgrounds (PNG for emails and other places without SVG) | `e6d459657512` |
| `svg/omnitarget-logo-horizontal-reversed.svg` | `public/brand/logo/omnitarget-logo-horizontal-reversed.svg` | Main logo, for dark backgrounds | `0bdb9772c531` |
| `svg/omnitarget-logo-horizontal-white.svg` | `public/brand/logo/omnitarget-logo-horizontal-white.svg` | Main logo, one colour, for dark backgrounds | `6633e63faddf` |
| `svg/omnitarget-logo-stacked-black.svg` | `public/brand/logo/omnitarget-logo-stacked-black.svg` | Stacked logo for narrow or square spaces, one colour, for light backgrounds | `3a9480757352` |
| `svg/omnitarget-logo-stacked-color.svg` | `public/brand/logo/omnitarget-logo-stacked-color.svg` | Stacked logo for narrow or square spaces, for light backgrounds | `2b09e445ebe9` |
| `svg/omnitarget-logo-stacked-reversed.svg` | `public/brand/logo/omnitarget-logo-stacked-reversed.svg` | Stacked logo for narrow or square spaces, for dark backgrounds | `2508a3a61c81` |
| `svg/omnitarget-logo-stacked-white.svg` | `public/brand/logo/omnitarget-logo-stacked-white.svg` | Stacked logo for narrow or square spaces, one colour, for dark backgrounds | `c93b6d256eae` |
| `svg/omnitarget-mark-black.svg` | `public/brand/logo/omnitarget-mark-black.svg` | Symbol only, one colour, for light backgrounds | `0f5fc44c3eaa` |
| `svg/omnitarget-mark-color.svg` | `public/brand/logo/omnitarget-mark-color.svg` | Symbol only, for light backgrounds | `9274f650f3c7` |
| `svg/omnitarget-mark-reversed.svg` | `public/brand/logo/omnitarget-mark-reversed.svg` | Symbol only, for dark backgrounds | `6bccb90b5978` |
| `svg/omnitarget-mark-white.svg` | `public/brand/logo/omnitarget-mark-white.svg` | Symbol only, one colour, for dark backgrounds | `8b8e11ad1674` |
| `svg/omnitarget-wordmark-black.svg` | `public/brand/logo/omnitarget-wordmark-black.svg` | Name only, one colour, for light backgrounds | `88fa7f2815b6` |
| `svg/omnitarget-wordmark-white.svg` | `public/brand/logo/omnitarget-wordmark-white.svg` | Name only, one colour, for dark backgrounds | `378b6214fdf2` |
| `social/omnitarget-og-image-1200x630.jpg` | `public/brand/social/omnitarget-og-image-1200x630.jpg` | Link preview image | `537d34472b01` |
