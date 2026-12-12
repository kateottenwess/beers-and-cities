# Beers and Cities

This Vite + React app is deployed as a Cloudflare Worker with static assets.
The Worker API stores city coordinates, narrative, beer date, beer name, and
venue in D1 and WebP photos in a private R2 bucket. Use the city/country as the
location name; the narrative and beer details are editable as separate fields.

## Cloudflare resources

`wrangler.jsonc` connects the Worker to the `beers-and-cities-db` D1 database
and the `beers-and-cities-images` R2 bucket. Keep the bucket private; images are
served through the Worker API. Cloudflare Access should protect the Worker so
only approved visitors can access location details and photos.

Before the first deployment of the storage API, apply the schema to the
production database from this directory:

```sh
npx wrangler d1 migrations apply beers-and-cities-db --remote
```

The Worker Build deploy command should be `npx wrangler deploy`, with the
project root set to this `frontend` directory. The Vite build command is
`npm run build`. Configure `VITE_MAPBOX_ACCESS_TOKEN` as a Cloudflare build
variable so Vite can include the public Mapbox token in the browser bundle.

## Local development

The Vite development server serves the frontend directly, so no production
build is needed. It proxies `/api` requests to a local Worker using local D1
and R2 emulators; these do not read or modify the production database or bucket.
Configure `VITE_MAPBOX_ACCESS_TOKEN` in the ignored `.env.local` file, then
apply the schema to the local D1 database:

```sh
npx wrangler d1 migrations apply beers-and-cities-db --local --config wrangler.dev.jsonc
```

Run the Worker and Vite development server in separate terminals, from this
directory:

```sh
npm run dev:worker
```

```sh
npm run dev
```

Run the Worker API tests with:

```sh
npm run test:worker
```
