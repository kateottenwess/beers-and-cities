import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const importDirectory = resolve(scriptDirectory, '..', 'private-import')
const manifestPath = resolve(importDirectory, 'locations.json')
const outputPath = resolve(importDirectory, 'import.sql')
const prefix = (process.argv[2] || '').replace(/^\/+|\/+$/g, '')

const contentTypes = new Map([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp']
])

function sqlString(value) {
  return `'${value.replace(/'/g, "''")}'`
}

function locationId(title) {
  const digest = createHash('sha1')
    .update(`beers-and-cities-import:${title.trim().toLowerCase()}`)
    .digest()
  digest[6] = (digest[6] & 0x0f) | 0x50
  digest[8] = (digest[8] & 0x3f) | 0x80
  const hex = digest.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function validateLocation(location, index) {
  const label = `locations[${index}]`
  if (!location || typeof location !== 'object' || Array.isArray(location)) {
    throw new Error(`${label} must be an object.`)
  }
  if (typeof location.title !== 'string' || !location.title.trim() || location.title.length > 120) {
    throw new Error(`${label}.title must be 1–120 characters.`)
  }
  if (
    typeof location.longitude !== 'number' ||
    !Number.isFinite(location.longitude) ||
    location.longitude < -180 ||
    location.longitude > 180
  ) {
    throw new Error(`${label}.longitude must be between -180 and 180.`)
  }
  if (
    typeof location.latitude !== 'number' ||
    !Number.isFinite(location.latitude) ||
    location.latitude < -90 ||
    location.latitude > 90
  ) {
    throw new Error(`${label}.latitude must be between -90 and 90.`)
  }
  if (typeof location.description !== 'string' || location.description.length > 4000) {
    throw new Error(`${label}.description must be text no longer than 4000 characters.`)
  }
  if (typeof location.beer_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(location.beer_date)) {
    throw new Error(`${label}.beer_date must use YYYY-MM-DD format.`)
  }
  const date = new Date(`${location.beer_date}T00:00:00.000Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== location.beer_date) {
    throw new Error(`${label}.beer_date must be a valid calendar date.`)
  }
  if (typeof location.beer_name !== 'string' || location.beer_name.length > 160) {
    throw new Error(`${label}.beer_name must be text no longer than 160 characters.`)
  }
  if (typeof location.venue !== 'string' || location.venue.length > 200) {
    throw new Error(`${label}.venue must be text no longer than 200 characters.`)
  }
  if (!Array.isArray(location.images) || location.images.length > 3) {
    throw new Error(`${label}.images must be an array with no more than three keys.`)
  }

  for (const [imageIndex, key] of location.images.entries()) {
    if (typeof key !== 'string' || !key.trim()) {
      throw new Error(`${label}.images[${imageIndex}] must be an R2 object key.`)
    }
    const extension = key.slice(key.lastIndexOf('.')).toLowerCase()
    if (!contentTypes.has(extension)) {
      throw new Error(`${label}.images[${imageIndex}] must end in .jpg, .jpeg, .png, or .webp.`)
    }
  }
}

const locations = JSON.parse(await readFile(manifestPath, 'utf8'))
if (!Array.isArray(locations) || locations.length === 0) {
  throw new Error(`${manifestPath} must contain a non-empty JSON array.`)
}

const titles = new Set()
for (const [index, location] of locations.entries()) {
  validateLocation(location, index)
  const normalizedTitle = location.title.trim().toLowerCase()
  if (titles.has(normalizedTitle)) {
    throw new Error(`Duplicate location title: ${location.title}`)
  }
  titles.add(normalizedTitle)
}

const statements = []
for (const location of locations) {
  const id = locationId(location.title)
  statements.push(
    `INSERT INTO locations (id, longitude, latitude, title, description, beer_date, beer_name, venue)
     VALUES (${sqlString(id)}, ${location.longitude}, ${location.latitude}, ${sqlString(location.title.trim())},
       ${sqlString(location.description)}, ${sqlString(location.beer_date)}, ${sqlString(location.beer_name.trim())},
       ${sqlString(location.venue.trim())})
     ON CONFLICT(id) DO UPDATE SET
       longitude = excluded.longitude,
       latitude = excluded.latitude,
       title = excluded.title,
       description = excluded.description,
       beer_date = excluded.beer_date,
       beer_name = excluded.beer_name,
       venue = excluded.venue;`
  )

  location.images.forEach((imageKey, index) => {
    const objectKey = prefix ? `${prefix}/${imageKey}` : imageKey
    const extension = imageKey.slice(imageKey.lastIndexOf('.')).toLowerCase()
    statements.push(
      `INSERT INTO location_images (location_id, slot, object_key, content_type)
       VALUES (${sqlString(id)}, ${index + 1}, ${sqlString(objectKey)}, ${sqlString(contentTypes.get(extension))})
       ON CONFLICT(location_id, slot) DO UPDATE SET
         object_key = excluded.object_key,
         content_type = excluded.content_type,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');`
    )
  })
}

await mkdir(importDirectory, { recursive: true })
await writeFile(outputPath, `${statements.join('\n\n')}\n`, 'utf8')
console.log(`Generated ${outputPath} for ${locations.length} locations and ${locations.reduce((count, location) => count + location.images.length, 0)} images.`)
