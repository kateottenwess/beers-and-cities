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

## Importing existing records

The migrations create an empty schema. To associate images already uploaded
to R2 with imported locations, keep a private `private-import/locations.json`
file in this directory. The folder is gitignored because it contains personal
travel data. Each record uses `title`, `longitude`, `latitude`, `description`,
`beer_date` (`YYYY-MM-DD`), `beer_name`, `venue`, and an `images` array of
exact R2 object keys (up to three, in popup display order). Supported image
extensions are `.jpg`, `.jpeg`, `.png`, and `.webp`.

Apply migrations, generate SQL, then inspect the generated object keys before
executing it. If all objects are under the same R2 prefix, pass that prefix to
the generator (for example, `photos` for keys like `photos/london-beer.jpeg`);
leave it off for objects uploaded at the bucket root. If keys have different
prefixes, edit the corresponding `images` entries in the private manifest to
the exact R2 object keys:

```sh
npx wrangler d1 migrations apply beers-and-cities-db --remote
node scripts/generate-import-sql.js
npx wrangler d1 execute beers-and-cities-db --remote --file=private-import/import.sql
```

The import script uses stable IDs and upserts records, so rerunning it updates
the same locations instead of duplicating them. It links existing R2 objects;
it does not upload image files.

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
